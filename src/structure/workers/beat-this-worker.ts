/// <reference lib="webworker" />
/**
 * Beat This! worker: finds beats and downbeats in mono 22.05 kHz audio.
 * Tries WebGPU first, then WASM. Message contract mirrors the stem workers:
 *   in:  { type: 'analyze', samples: Float32Array }
 *   out: { type: 'progress', stage, completed, total } | { type: 'result', beats, downbeats, provider } | { type: 'error', message }
 */
import { createBeatThis, type BeatThis } from '@jgorset/beat-this'

/** Verified FP32 export of the official CPJKU `final0` checkpoint (MIT), served with CORS. */
export const BEAT_THIS_MODEL_URL = 'https://huggingface.co/openmirlab/beat-this-onnx/resolve/main/beat_this_final0.onnx'
/** onnxruntime-web runtime files matching the version bundled by @jgorset/beat-this. */
const ORT_WASM_PATHS = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/'

const ctx = self as unknown as DedicatedWorkerGlobalScope

async function load(provider: 'webgpu' | 'wasm'): Promise<BeatThis> {
  return createBeatThis({ modelUrl: BEAT_THIS_MODEL_URL, executionProvider: provider, wasmPaths: ORT_WASM_PATHS })
}

ctx.onmessage = async (ev: MessageEvent<{ type: 'analyze'; samples: Float32Array }>) => {
  if (ev.data?.type !== 'analyze') return
  let tracker: BeatThis | null = null
  let provider: 'webgpu' | 'wasm' = 'webgpu'
  try {
    ctx.postMessage({ type: 'progress', stage: 'Loading beat model', completed: 0, total: 1 })
    const hasGpu = typeof (navigator as any).gpu !== 'undefined'
    if (hasGpu) {
      try { tracker = await load('webgpu') } catch (e) { console.warn('[beat-this] WebGPU unavailable, using WASM', e) }
    }
    if (!tracker) { provider = 'wasm'; tracker = await load('wasm') }
    const result = await tracker.analyze(ev.data.samples, {
      onProgress: (stage, completed, total) => ctx.postMessage({ type: 'progress', stage, completed, total }),
    })
    ctx.postMessage({ type: 'result', beats: result.beats, downbeats: result.downbeats, provider })
  } catch (e: any) {
    ctx.postMessage({ type: 'error', message: e?.message || String(e) })
  } finally {
    try { await tracker?.dispose() } catch {}
  }
}
