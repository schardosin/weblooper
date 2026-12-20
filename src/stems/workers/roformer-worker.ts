/// <reference lib="webworker" />
/**
 * Web Worker for BS-RoFormer SW 6-stem separation (ONNX Runtime Web, WebGPU).
 * Message contract matches demucs-rs-worker.ts:
 *   in:  { type: 'init' } | { type: 'separate', audio: { left, right } }
 *   out: { type: 'ready' } | { type: 'progress', phase, progress, message }
 *        | { type: 'result', stems: [{ name, left, right }] } | { type: 'error', error }
 */
import * as ort from 'onnxruntime-web/webgpu'
import {
  ROFORMER_BINS, ROFORMER_CHUNK, ROFORMER_FRAMES, ROFORMER_STEM_ORDER,
  chunkStarts, chunkWeight, istft, stftStereo,
} from '../roformer-dsp'

export const ROFORMER_MODEL_URL = 'https://huggingface.co/elicwhite/bs-roformer-sw-6stem-onnx/resolve/main/bs_roformer_sw_6stem_fp16.onnx'
const MODEL_CACHE = 'weblooper-models-v1'
const ORT_WASM_PATHS = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.26.0/dist/'

const ctx = self as unknown as DedicatedWorkerGlobalScope
let session: ort.InferenceSession | null = null

function progress(phase: 'download' | 'processing', value: number, message: string) {
  ctx.postMessage({ type: 'progress', phase, progress: value, message })
}

/** Download (or read from Cache Storage) the model, reporting MB progress. */
async function loadModelBytes(): Promise<Uint8Array> {
  const cache = typeof caches !== 'undefined' ? await caches.open(MODEL_CACHE).catch(() => null) : null
  const cached = await cache?.match(ROFORMER_MODEL_URL)
  if (cached) {
    progress('download', 0.08, 'Loading BS-RoFormer SW from cache…')
    return new Uint8Array(await cached.arrayBuffer())
  }
  const resp = await fetch(ROFORMER_MODEL_URL)
  if (!resp.ok || !resp.body) throw new Error(`Failed to download BS-RoFormer SW model: ${resp.status} ${resp.statusText}`)
  const total = Number(resp.headers.get('content-length')) || 352_778_874
  const reader = resp.body.getReader()
  const parts: Uint8Array[] = []
  let received = 0
  let lastReport = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    received += value.length
    if (received - lastReport > 4 * 1024 * 1024) {
      lastReport = received
      progress('download', 0.02 + 0.08 * (received / total), `Downloading BS-RoFormer SW — ${(received / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB (first time only)`)
    }
  }
  const bytes = new Uint8Array(received)
  let o = 0
  for (const p of parts) { bytes.set(p, o); o += p.length }
  try { await cache?.put(ROFORMER_MODEL_URL, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })) } catch (e) {
    console.warn('[roformer-worker] Could not cache model (storage quota?)', e)
  }
  return bytes
}

async function init() {
  if (session) return
  ort.env.wasm.wasmPaths = ORT_WASM_PATHS
  ort.env.wasm.numThreads = 1
  progress('download', 0.02, 'Preparing BS-RoFormer SW…')
  const bytes = await loadModelBytes()
  progress('processing', 0.1, 'Starting WebGPU session…')
  session = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' })
}

async function separate(left: Float32Array, right: Float32Array) {
  if (!session) throw new Error('BS-RoFormer session not initialized')
  const length = left.length
  const starts = chunkStarts(length)
  const stemCount = ROFORMER_STEM_ORDER.length
  const out = Array.from({ length: stemCount }, () => [new Float32Array(length), new Float32Array(length)])
  const weights = new Float32Array(length)

  for (let k = 0; k < starts.length; k++) {
    const s0 = starts[k]
    const l = new Float32Array(ROFORMER_CHUNK)
    const r = new Float32Array(ROFORMER_CHUNK)
    l.set(left.subarray(s0, Math.min(length, s0 + ROFORMER_CHUNK)))
    r.set(right.subarray(s0, Math.min(length, s0 + ROFORMER_CHUNK)))
    const spec = stftStereo([l, r])
    const dims = [1, 2, ROFORMER_BINS, ROFORMER_FRAMES]
    const feeds = {
      spec_real: new ort.Tensor('float32', spec.real, dims),
      spec_imag: new ort.Tensor('float32', spec.imag, dims),
    }
    const res = await session.run(feeds)
    const outReal = res.out_spec_real.data as Float32Array
    const outImag = res.out_spec_imag.data as Float32Array
    const plane = ROFORMER_BINS * ROFORMER_FRAMES
    const valid = Math.min(ROFORMER_CHUNK, length - s0)
    for (let s = 0; s < stemCount; s++) {
      for (let c = 0; c < 2; c++) {
        const wav = istft(outReal, outImag, (s * 2 + c) * plane, ROFORMER_FRAMES, ROFORMER_CHUNK)
        const dst = out[s][c]
        for (let i = 0; i < valid; i++) dst[s0 + i] += wav[i] * chunkWeight(i, k, starts.length)
      }
    }
    for (let i = 0; i < valid; i++) weights[s0 + i] += chunkWeight(i, k, starts.length)
    feeds.spec_real.dispose(); feeds.spec_imag.dispose()
    res.out_spec_real.dispose?.(); res.out_spec_imag.dispose?.()
    progress('processing', 0.12 + 0.86 * ((k + 1) / starts.length), `Separating with BS-RoFormer SW (chunk ${k + 1}/${starts.length})`)
  }
  for (const [l, r] of out) {
    for (let i = 0; i < length; i++) {
      const w = weights[i] || 1
      l[i] /= w
      r[i] /= w
    }
  }
  return ROFORMER_STEM_ORDER.map((name, s) => ({ name, left: out[s][0], right: out[s][1] }))
}

ctx.onmessage = async (ev: MessageEvent) => {
  const m = ev.data
  try {
    if (m.type === 'init') {
      await init()
      ctx.postMessage({ type: 'ready' })
    } else if (m.type === 'separate') {
      const stems = await separate(m.audio.left, m.audio.right)
      ctx.postMessage({ type: 'result', stems }, stems.flatMap(s => [s.left.buffer, s.right.buffer]))
    }
  } catch (e: any) {
    ctx.postMessage({ type: 'error', error: e?.message || String(e), stack: e?.stack })
  }
}
