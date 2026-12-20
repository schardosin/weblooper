/**
 * STFT / iSTFT matching torch.stft(n_fft=2048, hop=512, win=hann(periodic),
 * center=True, reflect padding, normalized=False) — the I/O contract of the
 * BS-RoFormer SW ONNX export (huggingface.co/elicwhite/bs-roformer-sw-6stem-onnx).
 * Pure functions, no DOM; usable in workers and tests.
 */

export const ROFORMER_SAMPLE_RATE = 44100
export const ROFORMER_N_FFT = 2048
export const ROFORMER_HOP = 512
export const ROFORMER_BINS = ROFORMER_N_FFT / 2 + 1
/** Fixed trace length of the ONNX graph: 4 s at 44.1 kHz. */
export const ROFORMER_CHUNK = 176400
/** Frames per chunk with center=True: 1 + chunk / hop. */
export const ROFORMER_FRAMES = 1 + Math.floor(ROFORMER_CHUNK / ROFORMER_HOP)
/** Output stem order of the BS-RoFormer SW training config. */
export const ROFORMER_STEM_ORDER = ['bass', 'drums', 'other', 'vocals', 'guitar', 'piano'] as const

const N = ROFORMER_N_FFT
const HALF = N / 2

/** Periodic Hann window (torch.hann_window default). */
export const HANN: Float64Array = (() => {
  const w = new Float64Array(N)
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)
  return w
})()

const BITREV: Uint32Array = (() => {
  const r = new Uint32Array(N)
  const bits = Math.log2(N)
  for (let i = 0; i < N; i++) {
    let x = i, y = 0
    for (let b = 0; b < bits; b++) { y = (y << 1) | (x & 1); x >>= 1 }
    r[i] = y
  }
  return r
})()

const COS = new Float64Array(HALF)
const SIN = new Float64Array(HALF)
for (let i = 0; i < HALF; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / N)
  SIN[i] = -Math.sin((2 * Math.PI * i) / N)
}

/** In-place forward FFT (size 2048) on re/im. */
export function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < N; i++) {
    const j = BITREV[i]
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t
      t = im[i]; im[i] = im[j]; im[j] = t
    }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1
    const step = N / size
    for (let start = 0; start < N; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = COS[k * step], wi = SIN[k * step]
        const a = start + k, b = a + half
        const xr = re[b] * wr - im[b] * wi
        const xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr; im[b] = im[a] - xi
        re[a] += xr; im[a] += xi
      }
    }
  }
}

function reflectIndex(p: number, len: number): number {
  if (len === 1) return 0
  while (p < 0 || p >= len) {
    if (p < 0) p = -p
    if (p >= len) p = 2 * (len - 1) - p
  }
  return p
}

/**
 * STFT of a stereo chunk. Returns real/imag laid out [ch][bin][frame]
 * (i.e. the [1, 2, 1025, T] input tensor without the batch dim).
 */
export function stftStereo(channels: Float32Array[]): { real: Float32Array; imag: Float32Array; frames: number } {
  const len = channels[0].length
  const frames = 1 + Math.floor(len / ROFORMER_HOP)
  const real = new Float32Array(channels.length * ROFORMER_BINS * frames)
  const imag = new Float32Array(real.length)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  channels.forEach((x, c) => {
    for (let t = 0; t < frames; t++) {
      const start = t * ROFORMER_HOP - HALF
      for (let i = 0; i < N; i++) {
        re[i] = x[reflectIndex(start + i, len)] * HANN[i]
        im[i] = 0
      }
      fft(re, im)
      for (let f = 0; f < ROFORMER_BINS; f++) {
        const idx = (c * ROFORMER_BINS + f) * frames + t
        real[idx] = re[f]
        imag[idx] = im[f]
      }
    }
  })
  return { real, imag, frames }
}

/**
 * Inverse STFT of one channel from [bin][frame] spectra starting at `offset`
 * in the given arrays. Returns `length` samples (center padding removed).
 */
export function istft(real: ArrayLike<number>, imag: ArrayLike<number>, offset: number, frames: number, length: number): Float32Array {
  const total = (frames - 1) * ROFORMER_HOP + N
  const acc = new Float64Array(total)
  const env = new Float64Array(total)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let t = 0; t < frames; t++) {
    // Hermitian spectrum, conjugated for inverse-via-forward FFT.
    for (let f = 0; f < ROFORMER_BINS; f++) {
      const idx = offset + f * frames + t
      re[f] = real[idx]
      im[f] = -imag[idx]
    }
    for (let f = ROFORMER_BINS; f < N; f++) {
      re[f] = re[N - f]
      im[f] = -im[N - f]
    }
    im[0] = 0
    im[HALF] = 0
    fft(re, im)
    const start = t * ROFORMER_HOP
    for (let i = 0; i < N; i++) {
      const w = HANN[i]
      acc[start + i] += (re[i] / N) * w
      env[start + i] += w * w
    }
  }
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const j = i + HALF
    const e = env[j]
    out[i] = e > 1e-11 ? acc[j] / e : 0
  }
  return out
}

/** Chunk start positions with 50% overlap covering `length` samples. */
export function chunkStarts(length: number, chunk = ROFORMER_CHUNK): number[] {
  const step = chunk / 2
  const starts: number[] = [0]
  while (starts[starts.length - 1] + chunk < length) starts.push(starts[starts.length - 1] + step)
  return starts
}

/** Cross-fade weight for sample i of chunk k (Hann, flat at the song's edges). */
export function chunkWeight(i: number, k: number, count: number, chunk = ROFORMER_CHUNK): number {
  const half = chunk / 2
  if ((k === 0 && i < half) || (k === count - 1 && i >= half)) return 1
  return Math.max(1e-4, 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / chunk))
}
