/// <reference lib="webworker" />
/**
 * Alignment worker: tab notes + guitar stem → alphaTab sync points.
 *   in:  { type: 'align', samples, sr, notes, bars, downbeats, sectionWindowMs, anchors, offsetMs }
 *   out: { type: 'progress', stage, fraction } | { type: 'result', syncPoints, confidence, barTimesMs, meanCost, contrast, snappedRatio } | { type: 'error', message }
 */
import { alignTab, type PlayedBar, type ScoreNote } from '../align'

const ctx = self as unknown as DedicatedWorkerGlobalScope

interface AlignMessage {
  type: 'align'
  samples: Float32Array
  sr: number
  notes: ScoreNote[]
  bars: PlayedBar[]
  downbeats?: number[]
  sectionWindowMs?: [number, number] | null
  anchors?: Array<{ barIndex: number; barOccurence: number; ms: number }>
  offsetMs?: number
}

ctx.onmessage = (ev: MessageEvent<AlignMessage>) => {
  const m = ev.data
  if (m?.type !== 'align') return
  try {
    const result = alignTab({
      notes: m.notes,
      bars: m.bars,
      samples: m.samples,
      sampleRate: m.sr,
      downbeats: m.downbeats,
      sectionWindowMs: m.sectionWindowMs,
      anchors: m.anchors,
      offsetMs: m.offsetMs,
      onProgress: (stage, fraction) => ctx.postMessage({ type: 'progress', stage, fraction }),
    })
    ctx.postMessage({ type: 'result', ...result })
  } catch (e: any) {
    ctx.postMessage({ type: 'error', message: e?.message || String(e) })
  }
}
