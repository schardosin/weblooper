/**
 * Stem (audio) time ↔ tab-score time, from the same sync points the 2D
 * alphaTab cursor uses: one point per played bar, `points[i]` ↔ `bars[i]`.
 * Piecewise linear between bar starts; rate 1 before the first point and after
 * the last bar. Pure, no DOM.
 */
import type { PlayedBar } from './align'
import type { TabSyncPoint } from './types'

interface Segment { a0: number; a1: number; t0: number; t1: number }

/** Linear segments (audio ms → tab ms) between consecutive bar starts. */
function segments(points: TabSyncPoint[], bars: PlayedBar[]): Segment[] {
  const n = Math.min(points.length, bars.length)
  const out: Segment[] = []
  for (let i = 0; i + 1 < n; i++) {
    out.push({ a0: points[i].millisecondOffset, a1: points[i + 1].millisecondOffset, t0: bars[i].startMs, t1: bars[i + 1].startMs })
  }
  return out
}

const ratio = (s: Segment) => (s.t1 - s.t0) / Math.max(1, s.a1 - s.a0)

export function audioToTabMs(points: TabSyncPoint[], bars: PlayedBar[], audioMs: number): number {
  const n = Math.min(points.length, bars.length)
  if (!n) return audioMs
  const first = points[0].millisecondOffset
  if (n === 1 || audioMs <= first) return bars[0].startMs + (audioMs - first)
  const segs = segments(points, bars)
  for (const s of segs) {
    if (audioMs <= s.a1) return s.t0 + (audioMs - s.a0) * ratio(s)
  }
  // After the last bar start: keep the last segment's tempo through the bar, then rate 1.
  const last = segs[segs.length - 1]
  const r = ratio(last)
  const lastBar = bars[n - 1]
  const lastAudio = points[n - 1].millisecondOffset
  const barEndAudio = lastAudio + (lastBar.endMs - lastBar.startMs) / Math.max(1e-6, r)
  if (audioMs <= barEndAudio) return lastBar.startMs + (audioMs - lastAudio) * r
  return lastBar.endMs + (audioMs - barEndAudio)
}

export function tabToAudioMs(points: TabSyncPoint[], bars: PlayedBar[], tabMs: number): number {
  const n = Math.min(points.length, bars.length)
  if (!n) return tabMs
  const first = points[0].millisecondOffset
  if (n === 1 || tabMs <= bars[0].startMs) return first + (tabMs - bars[0].startMs)
  const segs = segments(points, bars)
  for (const s of segs) {
    if (tabMs <= s.t1) return s.a0 + (tabMs - s.t0) / Math.max(1e-6, ratio(s))
  }
  const last = segs[segs.length - 1]
  const r = Math.max(1e-6, ratio(last))
  const lastBar = bars[n - 1]
  const lastAudio = points[n - 1].millisecondOffset
  if (tabMs <= lastBar.endMs) return lastAudio + (tabMs - lastBar.startMs) / r
  return lastAudio + (lastBar.endMs - lastBar.startMs) / r + (tabMs - lastBar.endMs)
}
