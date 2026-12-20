/**
 * In-browser beats/bars preview using Beat This! in a Web Worker.
 * Produces a SongStructure with source 'beat-this' and no sections.
 */
import { fromAllInOne } from './model'
import type { SongStructure } from './types'

export const BEAT_THIS_SAMPLE_RATE = 22050
export const BEAT_PREVIEW_TIMEOUT_MS = 3 * 60_000

export type BeatPreviewProgress = (message: string, fraction: number | null) => void

interface TestHooks { analyzeBeatsInBrowser?: (buffer: AudioBuffer) => Promise<SongStructure> }

/** Downmix to mono and resample to 22.05 kHz. */
export async function toMono22k(buffer: AudioBuffer): Promise<Float32Array> {
  const length = Math.max(1, Math.ceil(buffer.duration * BEAT_THIS_SAMPLE_RATE))
  const offline = new OfflineAudioContext(1, length, BEAT_THIS_SAMPLE_RATE)
  const src = offline.createBufferSource()
  src.buffer = buffer
  src.connect(offline.destination)
  src.start()
  const rendered = await offline.startRendering()
  return rendered.getChannelData(0).slice()
}

/** Sum several (stem) buffers into one buffer for analysis. */
export function mixBuffers(buffers: AudioBuffer[]): AudioBuffer {
  const first = buffers[0]
  const length = Math.max(...buffers.map(b => b.length))
  const out = new AudioBuffer({ length, sampleRate: first.sampleRate, numberOfChannels: 1 })
  const data = out.getChannelData(0)
  for (const b of buffers) {
    for (let c = 0; c < b.numberOfChannels; c++) {
      const ch = b.getChannelData(c)
      const g = 1 / b.numberOfChannels
      for (let i = 0; i < ch.length; i++) data[i] += ch[i] * g
    }
  }
  return out
}

export async function analyzeBeatsInBrowser(buffer: AudioBuffer, onProgress?: BeatPreviewProgress): Promise<SongStructure> {
  const hook = (globalThis as { __weblooperTestHooks?: TestHooks }).__weblooperTestHooks?.analyzeBeatsInBrowser
  if (hook) return hook(buffer)

  onProgress?.('Preparing audio…', null)
  const samples = await toMono22k(buffer)
  const worker = new Worker(new URL('./workers/beat-this-worker.ts', import.meta.url), { type: 'module' })
  try {
    const { beats, downbeats } = await new Promise<{ beats: number[]; downbeats: number[] }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Beat detection timed out')), BEAT_PREVIEW_TIMEOUT_MS)
      worker.onmessage = (ev: MessageEvent) => {
        const m = ev.data
        if (m.type === 'progress') {
          onProgress?.(m.stage === 'Loading beat model' ? 'Loading beat model (~83 MB first time)…' : 'Finding beats and bars…', m.total ? m.completed / m.total : null)
        } else if (m.type === 'result') {
          clearTimeout(timer)
          resolve({ beats: m.beats, downbeats: m.downbeats })
        } else if (m.type === 'error') {
          clearTimeout(timer)
          reject(new Error(m.message))
        }
      }
      worker.onerror = e => { clearTimeout(timer); reject(new Error(e.message || 'Beat worker failed')) }
      worker.postMessage({ type: 'analyze', samples }, [samples.buffer])
    })
    if (beats.length < 2) throw new Error('No beats found in this song')
    // BPM comes from the median beat interval (fromAllInOne) when not given.
    const structure = fromAllInOne({ beats, downbeats, segments: [] }, buffer.duration, 'beat-this')
    return { ...structure, model: 'beat-this-final0', processedAt: new Date().toISOString() }
  } finally {
    worker.terminate()
  }
}
