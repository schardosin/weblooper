/**
 * BS-RoFormer SW adapter — best open 6-stem model, run in the browser with
 * ONNX Runtime Web on WebGPU. Same 6 stem names as htdemucs_6s.
 */
import type { StemTrack } from './stem-player'
import { isLowMemoryDevice } from '../audio/device-memory'
import { ROFORMER_SAMPLE_RATE, ROFORMER_STEM_ORDER } from './roformer-dsp'

export interface RoformerProgress { phase: 'download' | 'processing'; progress: number; message?: string }
export interface RoformerSeparateOptions { onProgress?: (info: RoformerProgress) => void; signal?: AbortSignal }

interface TestHooks {
  roformerSupported?: boolean
  roformerSeparate?: (buffer: AudioBuffer) => Promise<StemTrack[]>
}
const hooks = (): TestHooks | undefined => (globalThis as { __weblooperTestHooks?: TestHooks }).__weblooperTestHooks

/** Output order of the model mapped to weblooper's display order. */
const DISPLAY_ORDER = ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'] as const

export function getRoformerModelLabel(): string {
  return 'BS-RoFormer SW'
}

/** WebGPU adapter present and the device is not low-memory (model is ~336 MB). */
export async function isRoformerSupported(): Promise<boolean> {
  const forced = hooks()?.roformerSupported
  if (typeof forced === 'boolean') return forced
  if (typeof WebAssembly === 'undefined' || isLowMemoryDevice()) return false
  try {
    const gpu = (navigator as any).gpu
    if (!gpu?.requestAdapter) return false
    return !!(await gpu.requestAdapter())
  } catch {
    return false
  }
}

async function to44100Stereo(buffer: AudioBuffer): Promise<{ left: Float32Array; right: Float32Array }> {
  if (buffer.sampleRate === ROFORMER_SAMPLE_RATE) {
    const l = buffer.getChannelData(0)
    const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l
    return { left: new Float32Array(l), right: new Float32Array(r) }
  }
  const offline = new OfflineAudioContext(2, Math.ceil(buffer.duration * ROFORMER_SAMPLE_RATE), ROFORMER_SAMPLE_RATE)
  const src = offline.createBufferSource()
  src.buffer = buffer
  src.connect(offline.destination)
  src.start()
  const rendered = await offline.startRendering()
  return { left: new Float32Array(rendered.getChannelData(0)), right: new Float32Array(rendered.getChannelData(rendered.numberOfChannels > 1 ? 1 : 0)) }
}

function toAudioBuffer(left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>): AudioBuffer {
  const b = new AudioBuffer({ length: Math.max(1, left.length), sampleRate: ROFORMER_SAMPLE_RATE, numberOfChannels: 2 })
  b.copyToChannel(left, 0)
  b.copyToChannel(right, 1)
  return b
}

export async function separateWithRoformer(audioBuffer: AudioBuffer, options: RoformerSeparateOptions = {}): Promise<StemTrack[]> {
  const stub = hooks()?.roformerSeparate
  if (stub) return stub(audioBuffer)

  const { onProgress, signal } = options
  onProgress?.({ phase: 'download', progress: 0, message: 'Starting BS-RoFormer SW worker…' })
  const { left, right } = await to44100Stereo(audioBuffer)
  // NOTE: single expression so Vite bundles the worker.
  const worker = new Worker(new URL('./workers/roformer-worker.ts', import.meta.url), { type: 'module' })
  try {
    return await new Promise<StemTrack[]>((resolve, reject) => {
      const timeoutMs = Math.max(20 * 60_000, audioBuffer.duration * 4 * 60_000)
      const timer = setTimeout(() => reject(new Error(`BS-RoFormer separation timed out after ${Math.round(timeoutMs / 60000)} minutes`)), timeoutMs)
      const abort = () => { clearTimeout(timer); reject(new DOMException('Separation cancelled', 'AbortError')) }
      signal?.addEventListener('abort', abort, { once: true })
      worker.onmessage = (ev: MessageEvent) => {
        const m = ev.data
        if (m.type === 'progress') onProgress?.(m)
        else if (m.type === 'ready') worker.postMessage({ type: 'separate', audio: { left, right } }, [left.buffer, right.buffer])
        else if (m.type === 'result') {
          clearTimeout(timer)
          const byName = new Map<string, StemTrack>((m.stems as Array<{ name: string; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }>)
            .map(s => [s.name, { name: s.name, buffer: toAudioBuffer(s.left, s.right) }]))
          const missing = ROFORMER_STEM_ORDER.filter(n => !byName.has(n))
          if (missing.length) { reject(new Error(`BS-RoFormer output missing stems: ${missing.join(', ')}`)); return }
          resolve(DISPLAY_ORDER.map(n => byName.get(n)!))
        } else if (m.type === 'error') {
          clearTimeout(timer)
          reject(new Error(String(m.error || 'BS-RoFormer worker error')))
        }
      }
      worker.onerror = e => { clearTimeout(timer); reject(new Error(e.message || 'BS-RoFormer worker failed to start')) }
      worker.postMessage({ type: 'init' })
    })
  } finally {
    worker.terminate()
  }
}
