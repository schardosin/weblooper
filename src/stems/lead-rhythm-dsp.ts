/**
 * DSP for Mel-Band RoFormer Lead/Rhythm Guitar (listra92) in the browser.
 *
 * The ONNX graph (public/models/guitar-lead-rhythm/lead_rhythm_core.onnx) is
 * the model's band-split → transformers → mask estimator. Everything around
 * it — STFT, gathering the mel-band frequency bins, averaging the band masks
 * back onto the spectrum and the iSTFT — is done here, exactly as in
 * MelBandRoformer.forward (torch.stft n_fft 2048, hop 441, win 2048, hann,
 * center=True, reflect padding; stereo bins interleaved as f*2+channel).
 *
 * Pure functions, no DOM; used by the worker and tests.
 */
import { HANN, ROFORMER_N_FFT as N, fft } from './roformer-dsp'

export const LR_SAMPLE_RATE = 44100
export const LR_HOP = 441
export const LR_BINS = N / 2 + 1
/** Fixed chunk the graph was traced with: 3 s (config audio.chunk_size). */
export const LR_CHUNK = 132300
export const LR_FRAMES = 1 + Math.floor(LR_CHUNK / LR_HOP)
const HALF = N / 2

export interface LeadRhythmBands {
  /** Indices into the stereo-interleaved spectrum (f*2+ch), one per band entry. */
  freqIndices: Int32Array
  /** How many bands cover each frequency bin (mask averaging denominator). */
  bandsPerFreq: Float32Array
}

/** Parse bands.bin: [count:int32, bins:int32, freqIndices:int32[count], bandsPerFreq:float32[bins]]. */
export function parseBands(buf: ArrayBuffer): LeadRhythmBands {
  const head = new Int32Array(buf, 0, 2)
  const count = head[0], bins = head[1]
  if (bins !== LR_BINS) throw new Error(`bands.bin: expected ${LR_BINS} bins, got ${bins}`)
  return {
    freqIndices: new Int32Array(buf.slice(8, 8 + count * 4)),
    bandsPerFreq: new Float32Array(buf.slice(8 + count * 4, 8 + count * 4 + bins * 4)),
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

/** STFT of one channel → re/im laid out [frame][bin]. */
export function stftChannel(x: Float32Array, frames = LR_FRAMES): { re: Float32Array; im: Float32Array } {
  const len = x.length
  const outRe = new Float32Array(frames * LR_BINS)
  const outIm = new Float32Array(frames * LR_BINS)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let t = 0; t < frames; t++) {
    const start = t * LR_HOP - HALF
    for (let i = 0; i < N; i++) {
      re[i] = x[reflectIndex(start + i, len)] * HANN[i]
      im[i] = 0
    }
    fft(re, im)
    outRe.set(re.subarray(0, LR_BINS), t * LR_BINS)
    outIm.set(im.subarray(0, LR_BINS), t * LR_BINS)
  }
  return { re: outRe, im: outIm }
}

/** iSTFT of one channel from [frame][bin] spectra; returns `length` samples. */
export function istftChannel(specRe: Float32Array, specIm: Float32Array, frames: number, length: number): Float32Array {
  const total = (frames - 1) * LR_HOP + N
  const acc = new Float64Array(total)
  const env = new Float64Array(total)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let t = 0; t < frames; t++) {
    const o = t * LR_BINS
    for (let f = 0; f < LR_BINS; f++) { re[f] = specRe[o + f]; im[f] = -specIm[o + f] }
    for (let f = LR_BINS; f < N; f++) { re[f] = re[N - f]; im[f] = -im[N - f] }
    im[0] = 0
    im[HALF] = 0
    fft(re, im)
    const start = t * LR_HOP
    for (let i = 0; i < N; i++) {
      const w = HANN[i]
      acc[start + i] += (re[i] / N) * w
      env[start + i] += w * w
    }
  }
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const j = i + HALF
    out[i] = env[j] > 1e-11 ? acc[j] / env[j] : 0
  }
  return out
}

/** Model input [1, frames, entries*2]: gathered bins, (real, imag) interleaved. */
export function gatherBands(stft: Array<{ re: Float32Array; im: Float32Array }>, bands: LeadRhythmBands, frames = LR_FRAMES): Float32Array {
  const k = bands.freqIndices.length
  const x = new Float32Array(frames * k * 2)
  for (let t = 0; t < frames; t++) {
    const row = t * k * 2
    const o = t * LR_BINS
    for (let j = 0; j < k; j++) {
      const idx = bands.freqIndices[j]
      const ch = idx & 1, f = idx >> 1
      x[row + 2 * j] = stft[ch].re[o + f]
      x[row + 2 * j + 1] = stft[ch].im[o + f]
    }
  }
  return x
}

/**
 * Apply the model's band masks to the spectrum and resynthesise the target
 * (lead) for each channel. `mask` is [1, frames, entries*2].
 */
export function applyMasks(
  stft: Array<{ re: Float32Array; im: Float32Array }>,
  mask: Float32Array,
  bands: LeadRhythmBands,
  length: number,
  frames = LR_FRAMES,
): Float32Array[] {
  const k = bands.freqIndices.length
  const bins2 = LR_BINS * 2
  const mRe = new Float32Array(frames * bins2)
  const mIm = new Float32Array(frames * bins2)
  for (let t = 0; t < frames; t++) {
    const row = t * k * 2
    const o = t * bins2
    for (let j = 0; j < k; j++) {
      const idx = bands.freqIndices[j]
      mRe[o + idx] += mask[row + 2 * j]
      mIm[o + idx] += mask[row + 2 * j + 1]
    }
  }
  return stft.map((s, ch) => {
    const re = new Float32Array(frames * LR_BINS)
    const im = new Float32Array(frames * LR_BINS)
    for (let t = 0; t < frames; t++) {
      for (let f = 0; f < LR_BINS; f++) {
        const d = Math.max(1e-8, bands.bandsPerFreq[f])
        const mi = t * bins2 + f * 2 + ch
        const ar = mRe[mi] / d, ai = mIm[mi] / d
        const p = t * LR_BINS + f
        const sr = s.re[p], si = s.im[p]
        re[p] = sr * ar - si * ai
        im[p] = sr * ai + si * ar
      }
    }
    return istftChannel(re, im, frames, length)
  })
}

/** Chunk starts with 50 % overlap (2 overlaps, as audio-separator's default). */
export function lrChunkStarts(length: number): number[] {
  const step = LR_CHUNK / 2
  const starts = [0]
  while (starts[starts.length - 1] + LR_CHUNK < length) starts.push(starts[starts.length - 1] + step)
  return starts
}

/** Cross-fade weight (Hann; flat at the song's first/last half chunk). */
export function lrChunkWeight(i: number, k: number, count: number): number {
  const half = LR_CHUNK / 2
  if ((k === 0 && i < half) || (k === count - 1 && i >= half)) return 1
  return Math.max(1e-4, 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / LR_CHUNK))
}
