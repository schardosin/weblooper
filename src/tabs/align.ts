/**
 * Tab ↔ audio alignment (pure, no DOM — runs in a Worker and in Node/tsx).
 *
 * Pipeline:
 *   1. Score features: a chromagram + onset curve synthesised from the tab's
 *      note events (pitch, start, duration in score ms).
 *   2. Audio features: chroma + spectral-flux onsets from the isolated guitar
 *      stem (STFT at 22.05 kHz).
 *   3. DTW (subsequence: free start/end in the audio, so a solo-only tab or a
 *      lead-in finds its place; anchors split the problem into pinned segments).
 *   4. Bar start times read off the warping path, refined to the nearest note
 *      attack (5.8 ms resolution), then snapped to Song Map downbeats (±90 ms).
 *   5. One alphaTab sync point per played bar + a confidence rating.
 */

import type { SyncConfidence, TabSyncPoint } from './types'

export interface ScoreNote {
  pitch: number
  startMs: number
  durMs: number
}

export interface PlayedBar {
  barIndex: number
  barOccurence: number
  startMs: number
  endMs: number
}

export interface Features {
  hopSec: number
  /** Time (s) of frame 0's centre. */
  offsetSec: number
  frames: number
  /** frames × 12, L2-normalised per frame. */
  chroma: Float32Array
  /** frames, 0..1. */
  onset: Float32Array
}

export interface AudioFeatures extends Features {
  /** Fine attack-strength curve (FINE_HOP samples per frame) for bar refinement. */
  fine: Float32Array
  sampleRate: number
}

export interface AlignAnchor {
  /** Score time of the anchored bar start (ms). */
  scoreMs: number
  /** Audio time the user pinned it to (ms). */
  audioMs: number
}

export const ALIGN_SR = 22050
export const WIN = 4096
export const FINE_HOP = 128
const CHROMA_MIN_HZ = 55
const CHROMA_MAX_HZ = 2000
const ONSET_WEIGHT = 0.3
const MAX_CELLS = 40e6

// ---------------------------------------------------------------- FFT

const fftCache = new Map<number, { cos: Float64Array; sin: Float64Array; rev: Uint32Array }>()
function fftTables(n: number) {
  let t = fftCache.get(n)
  if (t) return t
  const bits = Math.log2(n)
  const rev = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    let x = i, y = 0
    for (let b = 0; b < bits; b++) { y = (y << 1) | (x & 1); x >>= 1 }
    rev[i] = y
  }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2)
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n) }
  t = { cos, sin, rev }
  fftCache.set(n, t)
  return t
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  const { cos, sin, rev } = fftTables(n)
  for (let i = 0; i < n; i++) {
    const j = rev[i]
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size
    for (let s = 0; s < n; s += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = sin[k * step]
        const a = s + k, b = a + half
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr; im[b] = im[a] - xi
        re[a] += xr; im[a] += xi
      }
    }
  }
}

// ---------------------------------------------------------------- helpers

function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x
  const n = Math.floor((x.length * to) / from)
  const out = new Float32Array(n)
  const r = from / to
  for (let i = 0; i < n; i++) {
    const p = i * r, i0 = Math.floor(p), f = p - i0
    out[i] = (x[i0] ?? 0) * (1 - f) + (x[i0 + 1] ?? 0) * f
  }
  return out
}

function percentile(values: Float32Array, q: number): number {
  if (!values.length) return 0
  const sorted = Float32Array.from(values).sort()
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}

function normaliseFrames(chroma: Float32Array, frames: number): void {
  for (let f = 0; f < frames; f++) {
    let s = 0
    for (let c = 0; c < 12; c++) s += chroma[f * 12 + c] ** 2
    const n = Math.sqrt(s) + 1e-3
    for (let c = 0; c < 12; c++) chroma[f * 12 + c] /= n
  }
}

/** Feature hop: 512 samples (~23 ms) for normal songs, coarser for very long ones. */
export function chooseHop(scoreSec: number, audioSec: number): number {
  for (const hop of [512, 1024, 2048]) {
    const s = scoreSec * ALIGN_SR / hop, a = audioSec * ALIGN_SR / hop
    if (s * a <= MAX_CELLS) return hop
  }
  return 4096
}

// ---------------------------------------------------------------- features

/** Chromagram + onset curve synthesised from score notes (score time). */
export function scoreChroma(notes: ScoreNote[], hopSec: number, totalMs: number): Features {
  const offsetSec = WIN / 2 / ALIGN_SR
  const frames = Math.max(1, Math.ceil((totalMs / 1000) / hopSec) + 1)
  const chroma = new Float32Array(frames * 12)
  const onset = new Float32Array(frames)
  for (const n of notes) {
    const start = n.startMs / 1000, dur = Math.max(0.05, n.durMs / 1000)
    const f0 = Math.max(0, Math.round(start / hopSec))
    const f1 = Math.min(frames - 1, Math.ceil((start + dur) / hopSec))
    for (let k = 0; k < 4; k++) {
      const pc = ((Math.round(n.pitch + 12 * Math.log2(k + 1)) % 12) + 12) % 12
      const w = 0.6 ** k
      for (let f = f0; f <= f1; f++) {
        const t = f * hopSec - start
        chroma[f * 12 + pc] += w * Math.max(0.35, Math.exp(-t / 0.8))
      }
    }
    if (f0 < frames) onset[f0] = 1
    if (f0 + 1 < frames) onset[f0 + 1] = Math.max(onset[f0 + 1], 0.5)
    if (f0 > 0) onset[f0 - 1] = Math.max(onset[f0 - 1], 0.5)
  }
  for (let i = 0; i < chroma.length; i++) chroma[i] = Math.log1p(5 * chroma[i])
  normaliseFrames(chroma, frames)
  return { hopSec, offsetSec, frames, chroma, onset }
}

/** Chroma + onset features of the (guitar stem) audio, resampled to 22.05 kHz. */
export function audioFeatures(samples: Float32Array, sr: number, hop = 512): AudioFeatures {
  const x = resample(samples, sr, ALIGN_SR)
  let peak = 0
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]))
  const gain = peak > 0 ? 1 / peak : 1
  const hopSec = hop / ALIGN_SR
  const frames = Math.max(1, Math.floor((x.length - 1) / hop) + 1)
  const binHz = ALIGN_SR / WIN
  const kMin = Math.ceil(CHROMA_MIN_HZ / binHz), kMax = Math.floor(CHROMA_MAX_HZ / binHz)
  const fluxMax = Math.floor(4000 / binHz)
  const pcOfBin = new Int8Array(kMax + 1).fill(-1)
  for (let k = kMin; k <= kMax; k++) {
    const midi = 69 + 12 * Math.log2((k * binHz) / 440)
    pcOfBin[k] = ((Math.round(midi) % 12) + 12) % 12
  }
  const hann = new Float64Array(WIN)
  for (let i = 0; i < WIN; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN)
  const raw = new Float32Array(frames * 12)
  const flux = new Float32Array(frames)
  const re = new Float64Array(WIN), im = new Float64Array(WIN)
  // Onsets use a short window centred on the same frame centre (sharper timing).
  const SW = 1024, sOff = (WIN - SW) / 2
  const shann = new Float64Array(SW)
  for (let i = 0; i < SW; i++) shann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SW)
  const sre = new Float64Array(SW), sim = new Float64Array(SW)
  const sBins = Math.floor(6000 / (ALIGN_SR / SW))
  let prev = new Float32Array(sBins + 1), cur = new Float32Array(sBins + 1)
  void fluxMax
  for (let f = 0; f < frames; f++) {
    // Frame f is centred at f*hop + WIN/2 (offsetSec).
    const start = f * hop
    for (let i = 0; i < WIN; i++) { re[i] = (x[start + i] ?? 0) * gain * hann[i]; im[i] = 0 }
    fft(re, im)
    for (let k = kMin; k <= kMax; k++) {
      if (pcOfBin[k] < 0) continue
      raw[f * 12 + pcOfBin[k]] += re[k] * re[k] + im[k] * im[k]
    }
    for (let i = 0; i < SW; i++) { sre[i] = (x[start + sOff + i] ?? 0) * gain * shann[i]; sim[i] = 0 }
    fft(sre, sim)
    let fl = 0
    for (let k = 1; k <= sBins; k++) {
      cur[k] = Math.log1p(10 * Math.hypot(sre[k], sim[k]))
      if (f > 0) fl += Math.max(0, cur[k] - prev[k])
    }
    flux[f] = fl
    const t = prev; prev = cur; cur = t
  }
  const energies = new Float32Array(frames)
  for (let f = 0; f < frames; f++) { let s = 0; for (let c = 0; c < 12; c++) s += raw[f * 12 + c]; energies[f] = s }
  const ref = Math.max(1e-9, percentile(energies, 0.95) / 12)
  const chroma = new Float32Array(frames * 12)
  for (let i = 0; i < raw.length; i++) chroma[i] = Math.log1p((20 * raw[i]) / ref)
  normaliseFrames(chroma, frames)
  const onRef = Math.max(1e-9, percentile(flux, 0.95))
  const onset = new Float32Array(frames)
  for (let f = 0; f < frames; f++) onset[f] = Math.min(1, flux[f] / onRef)

  // Fine attack curve: spectral flux of a 512-sample window every 128 samples (5.8 ms),
  // value k describes an attack around sample k*FINE_HOP.
  const FW = 512
  const nFine = Math.max(0, Math.floor((x.length - FW) / FINE_HOP))
  const fhann = new Float64Array(FW)
  for (let i = 0; i < FW; i++) fhann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FW)
  const fre = new Float64Array(FW), fim = new Float64Array(FW)
  const fBins = Math.floor(5000 / (ALIGN_SR / FW))
  let fp = new Float32Array(fBins + 1), fc = new Float32Array(fBins + 1)
  const rawFine = new Float32Array(nFine + FW / FINE_HOP / 2)
  for (let k = 0; k < nFine; k++) {
    const st = k * FINE_HOP
    for (let i = 0; i < FW; i++) { fre[i] = x[st + i] * gain * fhann[i]; fim[i] = 0 }
    fft(fre, fim)
    let fl = 0
    for (let b = 2; b <= fBins; b++) {
      fc[b] = Math.log1p(20 * Math.hypot(fre[b], fim[b]))
      if (k > 0) fl += Math.max(0, fc[b] - fp[b])
    }
    // Window centre is st + FW/2 → index shift of FW/2/FINE_HOP.
    rawFine[k + FW / 2 / FINE_HOP] = fl
    const t = fp; fp = fc; fc = t
  }
  const fineRef = Math.max(1e-9, percentile(rawFine, 0.98))
  const fine = new Float32Array(rawFine.length)
  for (let k = 0; k < rawFine.length; k++) fine[k] = rawFine[k] / fineRef
  return { hopSec, offsetSec: WIN / 2 / ALIGN_SR, frames, chroma, onset, fine, sampleRate: ALIGN_SR }
}

// ---------------------------------------------------------------- DTW

export interface DtwResult {
  /** Pairs (scoreFrame, audioFrame), monotonic. */
  path: Int32Array
  cost: number
  /** Local cost along the path, one per path pair. */
  pathCost: Float32Array
}

function localCost(s: Features, a: Features, i: number, j: number): number {
  let d = 0
  const si = i * 12, aj = j * 12
  for (let c = 0; c < 12; c++) d += s.chroma[si + c] * a.chroma[aj + c]
  return 1 - d + ONSET_WEIGHT * Math.abs(s.onset[i] - a.onset[j])
}

/**
 * DTW of score frames [i0, i1] against audio frames [j0, j1] with steps
 * (1,1), (1,2), (2,1) (slope 0.5–2, symmetric cell weighting).
 * freeStart / freeEnd let the path start / end anywhere in the audio range.
 */
function dtwSegment(s: Features, a: Features, i0: number, i1: number, j0: number, j1: number, freeStart: boolean, freeEnd: boolean): { pairs: number[]; cost: number } {
  const N = i1 - i0 + 1, M = j1 - j0 + 1
  if (N <= 0 || M <= 0) return { pairs: [], cost: 0 }
  const INF = 1e30
  const back = new Uint8Array(N * M) // 1=(1,1) 2=(1,2) 3=(2,1)
  let rowPrev2 = new Float64Array(M).fill(INF)
  let rowPrev = new Float64Array(M).fill(INF)
  let row = new Float64Array(M)
  let cPrev = new Float64Array(M) // local cost of previous row
  let cRow = new Float64Array(M)
  for (let ii = 0; ii < N; ii++) {
    const i = i0 + ii
    for (let jj = 0; jj < M; jj++) cRow[jj] = localCost(s, a, i, j0 + jj)
    for (let jj = 0; jj < M; jj++) {
      const c = cRow[jj]
      if (ii === 0) {
        row[jj] = freeStart || jj === 0 ? c : INF
        continue
      }
      let best = INF, b = 0
      if (jj >= 1 && rowPrev[jj - 1] + c < best) { best = rowPrev[jj - 1] + c; b = 1 }
      if (jj >= 2 && rowPrev[jj - 2] + cRow[jj - 1] + c < best) { best = rowPrev[jj - 2] + cRow[jj - 1] + c; b = 2 }
      if (ii >= 2 && jj >= 1 && rowPrev2[jj - 1] + cPrev[jj] + c < best) { best = rowPrev2[jj - 1] + cPrev[jj] + c; b = 3 }
      row[jj] = best
      back[ii * M + jj] = b
    }
    const t = rowPrev2; rowPrev2 = rowPrev; rowPrev = row; row = t
    const tc = cPrev; cPrev = cRow; cRow = tc
  }
  // rowPrev now holds the last row.
  let jEnd = M - 1
  if (freeEnd) {
    let best = INF
    for (let jj = 0; jj < M; jj++) if (rowPrev[jj] < best) { best = rowPrev[jj]; jEnd = jj }
  }
  const total = rowPrev[jEnd]
  if (!(total < INF)) {
    // Infeasible slope constraints (e.g. anchors too close): fall back to a straight line.
    const pairs: number[] = []
    for (let ii = 0; ii < N; ii++) pairs.push(i0 + ii, j0 + Math.round((ii / Math.max(1, N - 1)) * (M - 1)))
    return { pairs, cost: 1 }
  }
  const rev: number[] = []
  let ii = N - 1, jj = jEnd
  while (ii >= 0) {
    rev.push(j0 + jj, i0 + ii)
    if (ii === 0) break
    const b = back[ii * M + jj]
    if (b === 1) { ii -= 1; jj -= 1 } else if (b === 2) { ii -= 1; jj -= 2 } else if (b === 3) { ii -= 2; jj -= 1 } else break
  }
  rev.reverse()
  return { pairs: rev, cost: total / N }
}

export function dtwAlign(s: Features, a: Features, opts: { band?: [number, number]; anchors?: Array<{ scoreFrame: number; audioFrame: number }> } = {}): DtwResult {
  const jMin = Math.max(0, opts.band?.[0] ?? 0)
  const jMax = Math.min(a.frames - 1, opts.band?.[1] ?? a.frames - 1)
  const anchors = (opts.anchors ?? [])
    .filter(x => x.scoreFrame >= 0 && x.scoreFrame < s.frames && x.audioFrame >= jMin && x.audioFrame <= jMax)
    .sort((x, y) => x.scoreFrame - y.scoreFrame)
  const pts = [{ i: 0, j: jMin, free: true }, ...anchors.map(x => ({ i: x.scoreFrame, j: x.audioFrame, free: false })), { i: s.frames - 1, j: jMax, free: true }]
  const all: number[] = []
  let costSum = 0, costN = 0
  for (let k = 0; k < pts.length - 1; k++) {
    const A = pts[k], B = pts[k + 1]
    if (B.i <= A.i && k > 0) continue
    const seg = dtwSegment(s, a, A.i, B.i, A.j, Math.max(A.j, B.j), k === 0 && A.free, k === pts.length - 2 && B.free)
    const start = all.length && seg.pairs.length && seg.pairs[0] === all[all.length - 2] ? 2 : 0
    for (let p = start; p < seg.pairs.length; p++) all.push(seg.pairs[p])
    costSum += seg.cost * (B.i - A.i + 1); costN += B.i - A.i + 1
  }
  const path = Int32Array.from(all)
  const pathCost = new Float32Array(path.length / 2)
  for (let p = 0; p < pathCost.length; p++) pathCost[p] = localCost(s, a, path[2 * p], path[2 * p + 1])
  return { path, cost: costN ? costSum / costN : 1, pathCost }
}

// ---------------------------------------------------------------- bars

/** Audio frame (fractional) for every score frame along the path. */
function audioIndexOfScoreFrame(path: Int32Array, scoreFrames: number): Float64Array {
  const sum = new Float64Array(scoreFrames), cnt = new Float64Array(scoreFrames)
  for (let p = 0; p < path.length; p += 2) { sum[path[p]] += path[p + 1]; cnt[path[p]] += 1 }
  const out = new Float64Array(scoreFrames).fill(NaN)
  for (let i = 0; i < scoreFrames; i++) if (cnt[i]) out[i] = sum[i] / cnt[i]
  // Fill rows the (2,1) steps jumped over.
  let last = -1
  for (let i = 0; i < scoreFrames; i++) {
    if (Number.isNaN(out[i])) continue
    if (last >= 0 && i - last > 1) for (let k = last + 1; k < i; k++) out[k] = out[last] + ((out[i] - out[last]) * (k - last)) / (i - last)
    last = i
  }
  const first = out.findIndex(v => !Number.isNaN(v))
  for (let i = 0; i < first; i++) out[i] = out[first]
  for (let i = last + 1; i < scoreFrames; i++) out[i] = out[last]
  return out
}

/** Audio time (ms) of each played bar's start, read off the warping path; monotonic. */
export function barTimesFromPath(bars: PlayedBar[], path: Int32Array, s: Features, a: Features): number[] {
  const idx = audioIndexOfScoreFrame(path, s.frames)
  const times = bars.map(b => {
    const fi = Math.max(0, Math.min(s.frames - 1, b.startMs / 1000 / s.hopSec))
    const i0 = Math.floor(fi), i1 = Math.min(s.frames - 1, i0 + 1), f = fi - i0
    const aj = idx[i0] * (1 - f) + idx[i1] * f
    return (aj * a.hopSec + a.offsetSec) * 1000
  })
  for (let i = 1; i < times.length; i++) times[i] = Math.max(times[i], times[i - 1] + 1)
  return times
}

/** Move each bar start to the strongest nearby note attack (≤50 ms) when the bar starts with a note. */
export function refineToAttacks(times: number[], a: AudioFeatures, barHasDownbeatNote: boolean[], radiusMs = 130): number[] {
  const msPerFine = (FINE_HOP / a.sampleRate) * 1000
  const out = times.slice()
  for (let b = 0; b < times.length; b++) {
    if (!barHasDownbeatNote[b]) continue
    const c = times[b] / msPerFine
    const r = radiusMs / msPerFine
    let best = 0, bestK = -1
    for (let k = Math.max(2, Math.floor(c - r)); k <= Math.min(a.fine.length - 1, Math.ceil(c + r)); k++) {
      const score = a.fine[k] * Math.exp(-(((k - c) * msPerFine) ** 2) / (2 * 70 * 70))
      if (score > best) { best = score; bestK = k }
    }
    if (bestK >= 0 && a.fine[bestK] > 0.3) out[b] = bestK * msPerFine
  }
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + 1)
  return out
}

/**
 * Snap bar starts to Song Map downbeats within ±toleranceMs (each downbeat used
 * once, order kept). Unsnapped bars between snapped ones get the interpolated
 * correction of their neighbours.
 */
export function snapToDownbeats(times: number[], downbeatsSec: number[], toleranceMs = 90, locked: boolean[] = []): { times: number[]; snapped: boolean[] } {
  const db = downbeatsSec.map(t => t * 1000).sort((x, y) => x - y)
  const out = times.slice()
  const snapped = times.map(() => false)
  if (!db.length) return { times: out, snapped }
  const used = new Set<number>()
  for (let b = 0; b < times.length; b++) {
    if (locked[b]) { snapped[b] = true; continue }
    let lo = 0, hi = db.length - 1
    while (lo < hi) { const mid = (lo + hi) >> 1; if (db[mid] < times[b]) lo = mid + 1; else hi = mid }
    let best = -1, bestD = Infinity
    for (const k of [lo - 1, lo, lo + 1]) {
      if (k < 0 || k >= db.length || used.has(k)) continue
      const d = Math.abs(db[k] - times[b])
      if (d < bestD) { bestD = d; best = k }
    }
    if (best >= 0 && bestD <= toleranceMs && (b === 0 || db[best] > out[b - 1])) {
      out[b] = db[best]; snapped[b] = true; used.add(best)
    }
  }
  // Gap filling: when the downbeats strictly between two snapped bars match the
  // number of unsnapped bars between them one-to-one, those bars belong on them
  // (their DTW estimate was just outside the tolerance, e.g. a muted/bent bar).
  const idxOf = new Map<number, number>()
  for (const k of used) idxOf.set(db[k], k)
  {
    let p = -1
    for (let b = 0; b < out.length; b++) {
      if (!snapped[b]) continue
      const gap = b - p - 1
      if (p >= 0 && gap > 0) {
        const ka = idxOf.get(out[p]), kb = idxOf.get(out[b])
        if (ka !== undefined && kb !== undefined && kb - ka - 1 === gap) {
          for (let g = 1; g <= gap; g++) {
            const k = ka + g
            if (used.has(k) || Math.abs(db[k] - times[p + g]) > 4 * toleranceMs) continue
            out[p + g] = db[k]; snapped[p + g] = true; used.add(k)
          }
        }
      }
      p = b
    }
  }
  const delta = out.map((t, i) => t - times[i])
  let prev = -1
  for (let b = 0; b < out.length; b++) {
    if (!snapped[b]) continue
    if (prev >= 0 && b - prev > 1) {
      for (let k = prev + 1; k < b; k++) out[k] = times[k] + delta[prev] + ((delta[b] - delta[prev]) * (k - prev)) / (b - prev)
    }
    prev = b
  }
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + 1)
  return { times: out, snapped }
}

/** Best start for bar 0: maximise attack strength at its notes' predicted onsets. */
function fitFirstBar(times: number[], bars: PlayedBar[], notes: ScoreNote[], a: AudioFeatures): number {
  const b0 = bars[0]
  const rel = notes.filter(n => n.startMs >= b0.startMs - 1 && n.startMs < b0.endMs - 1).map(n => n.startMs - b0.startMs)
  if (!rel.length) return times[0]
  const d0 = b0.endMs - b0.startMs
  const msPerFine = (FINE_HOP / a.sampleRate) * 1000
  const at = (ms: number) => {
    const k = Math.round(ms / msPerFine)
    let m = 0
    for (let j = k - 2; j <= k + 2; j++) m = Math.max(m, a.fine[j] ?? 0)
    return m
  }
  let best = times[0], bestScore = -1
  const lo = Math.max(0, times[0] - 400), hi = Math.min(times[1] - 0.5 * d0, times[0] + 400)
  for (let t0 = lo; t0 <= hi; t0 += msPerFine) {
    const scale = (times[1] - t0) / d0
    if (scale < 0.6 || scale > 1.6) continue
    let sc = 0
    for (const r of rel) sc += at(t0 + r * scale)
    // Mild preference for the DTW estimate breaks ties.
    sc -= 0.001 * Math.abs(t0 - times[0])
    if (sc > bestScore) { bestScore = sc; best = t0 }
  }
  return best
}

/**
 * Mean local cost of the score against audio frames picked at random from the
 * aligned region: what a match "by chance" costs for *this* recording. Real
 * guitar stems (distortion, mutes, bends, bleed) raise every cost, so the
 * aligned cost is judged relative to this baseline instead of in absolute terms.
 */
export function chanceCost(s: Features, a: Features, path: Int32Array): number {
  const n = path.length / 2
  if (n < 2) return 1
  const j0 = path[1], j1 = Math.max(j0 + 1, path[path.length - 1])
  const span = j1 - j0 + 1
  let seed = 0x9e3779b9
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  let sum = 0, cnt = 0
  const step = Math.max(1, Math.floor(n / 4000))
  for (let p = 0; p < n; p += step) {
    for (let r = 0; r < 4; r++) {
      sum += localCost(s, a, path[2 * p], Math.min(a.frames - 1, j0 + Math.floor(rnd() * span)))
      cnt++
    }
  }
  return cnt ? sum / cnt : 1
}

/** 0 = no better than chance, 1 = perfect. */
export function matchContrast(meanCost: number, baseline: number): number {
  if (!Number.isFinite(meanCost) || !Number.isFinite(baseline) || baseline <= 0) return 0
  return Math.max(0, Math.min(1, 1 - meanCost / baseline))
}

/**
 * Confidence is about *where the bars land*, not how clean the guitar sounds.
 * - With Song Map downbeats: the share of bars that landed on a downbeat is the
 *   main evidence; the note match only has to be clearly better than chance.
 * - Without downbeats: judged on how much better than chance the match is.
 * Absolute DTW cost is not used: distortion, palm mutes, bends and bleed raise
 * it on real stems even when the alignment is exact.
 */
export function confidenceFrom(contrast: number, snappedRatio: number, hasDownbeats: boolean): SyncConfidence {
  if (!Number.isFinite(contrast)) return 'none'
  if (hasDownbeats) {
    if (snappedRatio >= 0.7 && contrast >= 0.25) return 'high'
    if ((snappedRatio >= 0.4 && contrast >= 0.15) || contrast >= 0.4) return 'medium'
    return 'low'
  }
  if (contrast >= 0.4) return 'high'
  if (contrast >= 0.25) return 'medium'
  return 'low'
}

// ---------------------------------------------------------------- orchestrator

export interface AlignInput {
  notes: ScoreNote[]
  bars: PlayedBar[]
  samples: Float32Array
  sampleRate: number
  /** Song Map downbeats (s). */
  downbeats?: number[]
  /** Restrict the search to this audio window (ms), e.g. the looped Solo section. */
  sectionWindowMs?: [number, number] | null
  anchors?: Array<{ barIndex: number; barOccurence: number; ms: number }>
  offsetMs?: number
  onProgress?: (stage: 'features' | 'dtw' | 'snap', fraction: number) => void
}

export interface AlignResult {
  syncPoints: TabSyncPoint[]
  confidence: SyncConfidence
  barTimesMs: number[]
  meanCost: number
  /** How much better than chance the match is (0–1). */
  contrast: number
  /** Share of bars that landed on a Song Map downbeat (0 without downbeats). */
  snappedRatio: number
}

export function alignTab(input: AlignInput): AlignResult {
  const { notes, bars } = input
  if (!bars.length) return { syncPoints: [], confidence: 'none', barTimesMs: [], meanCost: 1, contrast: 0, snappedRatio: 0 }
  const scoreEnd = Math.max(bars[bars.length - 1].endMs, ...notes.map(n => n.startMs + n.durMs))
  const audioSec = input.samples.length / input.sampleRate
  const hop = chooseHop(scoreEnd / 1000, audioSec)
  input.onProgress?.('features', 0)
  const a = audioFeatures(input.samples, input.sampleRate, hop)
  const s = scoreChroma(notes, a.hopSec, scoreEnd)
  input.onProgress?.('dtw', 0.4)

  const toFrame = (ms: number) => Math.round(ms / 1000 / a.hopSec)
  const toAudioFrame = (ms: number) => Math.max(0, Math.round((ms / 1000 - a.offsetSec) / a.hopSec))
  const band: [number, number] | undefined = input.sectionWindowMs
    ? [toAudioFrame(input.sectionWindowMs[0] - 2000), Math.min(a.frames - 1, toAudioFrame(input.sectionWindowMs[1] + 2000))]
    : undefined
  const anchorFor = (bi: number) => input.anchors?.find(x => x.barIndex === bars[bi].barIndex && x.barOccurence === bars[bi].barOccurence)
  const dtwAnchors = bars.flatMap((b, bi) => {
    const an = anchorFor(bi)
    return an ? [{ scoreFrame: toFrame(b.startMs), audioFrame: toAudioFrame(an.ms) }] : []
  })
  const dtw = dtwAlign(s, a, { band, anchors: dtwAnchors })
  input.onProgress?.('snap', 0.85)

  let times = barTimesFromPath(bars, dtw.path, s, a)
  const startsWithNote = bars.map(b => notes.some(n => Math.abs(n.startMs - b.startMs) < 15))
  const locked = bars.map((_, bi) => !!anchorFor(bi))
  times = refineToAttacks(times, a, startsWithNote.map((v, i) => v && !locked[i]))
  // The free start of subsequence DTW is least reliable for the first bar: fit
  // bar 0's note-onset pattern (stretched to end at bar 1) to the attack curve.
  if (bars.length >= 2 && !locked[0]) times[0] = fitFirstBar(times, bars, notes, a)
  bars.forEach((_, bi) => { const an = anchorFor(bi); if (an) times[bi] = an.ms })
  let snappedRatio = 0
  if (input.downbeats?.length) {
    const r = snapToDownbeats(times, input.downbeats, 90, locked)
    times = r.times
    snappedRatio = r.snapped.filter(Boolean).length / Math.max(1, bars.length)
  }
  const offset = input.offsetMs ?? 0
  const syncPoints: TabSyncPoint[] = bars.map((b, i) => ({
    barIndex: b.barIndex,
    barOccurence: b.barOccurence,
    barPosition: 0,
    millisecondOffset: Math.round(times[i] + offset),
  }))
  // Mean local cost over the part of the path that covers the score (excludes free lead-in).
  let sum = 0
  for (let p = 0; p < dtw.pathCost.length; p++) sum += dtw.pathCost[p]
  const meanCost = dtw.pathCost.length ? sum / dtw.pathCost.length : 1
  const contrast = matchContrast(meanCost, chanceCost(s, a, dtw.path))
  return { syncPoints, confidence: confidenceFrom(contrast, snappedRatio, !!input.downbeats?.length), barTimesMs: times, meanCost, contrast, snappedRatio }
}
