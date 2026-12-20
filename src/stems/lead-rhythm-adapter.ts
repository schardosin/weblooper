/**
 * Browser lead/rhythm guitar split: runs Mel-Band RoFormer Lead/Rhythm Guitar
 * on an existing guitar stem (any session that has one) in a Web Worker.
 */
import { LR_SAMPLE_RATE } from './lead-rhythm-dsp'

export interface LeadRhythmProgress { phase: 'download' | 'processing'; progress: number; message?: string }
export interface LeadRhythmResult { lead: AudioBuffer; rhythm: AudioBuffer }

interface TestHooks {
  leadRhythmSplit?: (guitar: AudioBuffer) => Promise<LeadRhythmResult>
}
const hooks = (): TestHooks | undefined => (globalThis as { __weblooperTestHooks?: TestHooks }).__weblooperTestHooks

async function toStereo44100(buffer: AudioBuffer): Promise<{ left: Float32Array; right: Float32Array }> {
  if (buffer.sampleRate === LR_SAMPLE_RATE) {
    const l = buffer.getChannelData(0)
    const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l
    return { left: new Float32Array(l), right: new Float32Array(r) }
  }
  const offline = new OfflineAudioContext(2, Math.ceil(buffer.duration * LR_SAMPLE_RATE), LR_SAMPLE_RATE)
  const src = offline.createBufferSource()
  src.buffer = buffer
  src.connect(offline.destination)
  src.start()
  const rendered = await offline.startRendering()
  return { left: new Float32Array(rendered.getChannelData(0)), right: new Float32Array(rendered.getChannelData(1)) }
}

function toBuffer(left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>): AudioBuffer {
  const b = new AudioBuffer({ length: Math.max(1, left.length), sampleRate: LR_SAMPLE_RATE, numberOfChannels: 2 })
  b.copyToChannel(left, 0)
  b.copyToChannel(right, 1)
  return b
}

function startWorker(): Worker {
  // NOTE: single expression so Vite bundles the worker.
  return new Worker(new URL('./workers/lead-rhythm-worker.ts', import.meta.url), { type: 'module' })
}

const baseUrl = () => ((import.meta as any).env?.BASE_URL as string | undefined) ?? '/'

/** Split `guitar` into lead + rhythm. Lead + rhythm sum back to the input. */
export async function splitGuitarLeadRhythm(
  guitar: AudioBuffer,
  options: { onProgress?: (p: LeadRhythmProgress) => void; signal?: AbortSignal } = {},
): Promise<LeadRhythmResult> {
  const stub = hooks()?.leadRhythmSplit
  if (stub) return stub(guitar)
  const { left, right } = await toStereo44100(guitar)
  const worker = startWorker()
  try {
    return await new Promise<LeadRhythmResult>((resolve, reject) => {
      const abort = () => reject(new DOMException('Guitar split cancelled', 'AbortError'))
      options.signal?.addEventListener('abort', abort, { once: true })
      worker.onmessage = (ev: MessageEvent) => {
        const m = ev.data
        if (m.type === 'progress') options.onProgress?.(m)
        else if (m.type === 'result') resolve({ lead: toBuffer(m.lead.left, m.lead.right), rhythm: toBuffer(m.rhythm.left, m.rhythm.right) })
        else if (m.type === 'error') reject(new Error(String(m.error || 'Lead/rhythm worker error')))
      }
      worker.onerror = e => reject(new Error(e.message || 'Lead/rhythm worker failed to start'))
      worker.postMessage({ type: 'split', left, right, baseUrl: baseUrl() }, [left.buffer, right.buffer])
    })
  } finally {
    worker.terminate()
  }
}

/** Test helper: run the real model on one stereo chunk; returns the lead. */
export async function runLeadRhythmChunkForTests(left: Float32Array, right: Float32Array): Promise<{ left: Float32Array; right: Float32Array }> {
  const worker = startWorker()
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = (ev: MessageEvent) => {
        const m = ev.data
        if (m.type === 'chunk-result') resolve(m.lead)
        else if (m.type === 'error') reject(new Error(m.error))
      }
      worker.postMessage({ type: 'chunk', left, right, baseUrl: baseUrl() })
    })
  } finally {
    worker.terminate()
  }
}
