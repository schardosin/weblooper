/// <reference lib="webworker" />
/**
 * Web Worker: split a guitar stem into lead + rhythm with Mel-Band RoFormer
 * Lead/Rhythm Guitar (listra92, OpenRAIL++) on ONNX Runtime Web (WebGPU, WASM
 * fallback).
 *
 * The graph (served with the app) keeps every weight as external data pointing
 * into the original, unmodified checkpoint, which is downloaded once from
 * Hugging Face and kept in Cache Storage.
 *
 *   in:  { type: 'split', left, right }
 *   out: { type: 'progress', phase, progress, message }
 *        | { type: 'result', lead: { left, right }, rhythm: { left, right } }
 *        | { type: 'error', error }
 */
import * as ort from 'onnxruntime-web/webgpu'
import {
  LR_CHUNK, LR_FRAMES, applyMasks, gatherBands, lrChunkStarts, lrChunkWeight, parseBands, stftChannel,
  type LeadRhythmBands,
} from '../lead-rhythm-dsp'

/** Original checkpoint, pinned to a Hugging Face commit. */
export const LEAD_RHYTHM_WEIGHTS_URL =
  'https://huggingface.co/listra92/MyModels/resolve/aae55d81e0bce315bcb17bcf46c40f23cce41f5b/misc/model_mel_band_roformer_ep_72_sdr_3.2232.ckpt'
const WEIGHTS_SIZE = 337_073_664
const MODEL_CACHE = 'weblooper-models-v1'
const ORT_WASM_PATHS = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.26.0/dist/'

const ctx = self as unknown as DedicatedWorkerGlobalScope
let session: ort.InferenceSession | null = null
let bands: LeadRhythmBands | null = null

function progress(phase: 'download' | 'processing', value: number, message: string) {
  ctx.postMessage({ type: 'progress', phase, progress: value, message })
}

async function loadWeights(): Promise<Uint8Array> {
  const cache = typeof caches !== 'undefined' ? await caches.open(MODEL_CACHE).catch(() => null) : null
  const cached = await cache?.match(LEAD_RHYTHM_WEIGHTS_URL)
  if (cached) {
    progress('download', 0.08, 'Loading lead/rhythm guitar model from cache…')
    return new Uint8Array(await cached.arrayBuffer())
  }
  const resp = await fetch(LEAD_RHYTHM_WEIGHTS_URL)
  if (!resp.ok || !resp.body) throw new Error(`Failed to download the lead/rhythm guitar model: ${resp.status} ${resp.statusText}`)
  const total = Number(resp.headers.get('content-length')) || WEIGHTS_SIZE
  const reader = resp.body.getReader()
  const bytes = new Uint8Array(total)
  let received = 0, lastReport = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (received + value.length > bytes.length) throw new Error('Lead/rhythm model download is larger than expected')
    bytes.set(value, received)
    received += value.length
    if (received - lastReport > 4 * 1024 * 1024) {
      lastReport = received
      progress('download', 0.02 + 0.08 * (received / total), `Downloading lead/rhythm guitar model — ${(received / 1048576).toFixed(0)} / ${(total / 1048576).toFixed(0)} MB (first time only)`)
    }
  }
  if (received !== WEIGHTS_SIZE) throw new Error(`Lead/rhythm model download incomplete (${received} of ${WEIGHTS_SIZE} bytes)`)
  try { await cache?.put(LEAD_RHYTHM_WEIGHTS_URL, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })) } catch (e) {
    console.warn('[lead-rhythm-worker] Could not cache model (storage quota?)', e)
  }
  return bytes
}

async function init(baseUrl: string) {
  if (session && bands) return
  ort.env.wasm.wasmPaths = ORT_WASM_PATHS
  ort.env.wasm.numThreads = 1
  progress('download', 0.02, 'Preparing the lead/rhythm guitar model…')
  const dir = `${baseUrl}models/guitar-lead-rhythm/`
  const [graph, bandsBuf] = await Promise.all([
    fetch(`${dir}lead_rhythm_core.onnx`).then(r => { if (!r.ok) throw new Error(`lead_rhythm_core.onnx: ${r.status}`); return r.arrayBuffer() }),
    fetch(`${dir}bands.bin`).then(r => { if (!r.ok) throw new Error(`bands.bin: ${r.status}`); return r.arrayBuffer() }),
  ])
  bands = parseBands(bandsBuf)
  const weights = await loadWeights()
  progress('processing', 0.1, 'Starting the lead/rhythm guitar model…')
  const opts = (ep: string): ort.InferenceSession.SessionOptions => ({
    executionProviders: [ep],
    graphOptimizationLevel: 'all',
    externalData: [{ path: 'weights.ckpt', data: weights }],
  })
  try {
    session = await ort.InferenceSession.create(new Uint8Array(graph), opts('webgpu'))
  } catch (e) {
    console.warn('[lead-rhythm-worker] WebGPU unavailable, using WASM', e)
    session = await ort.InferenceSession.create(new Uint8Array(graph), opts('wasm'))
  }
}

async function split(left: Float32Array, right: Float32Array) {
  if (!session || !bands) throw new Error('Lead/rhythm model not initialized')
  const length = left.length
  const starts = lrChunkStarts(length)
  const lead = [new Float32Array(length), new Float32Array(length)]
  const weights = new Float32Array(length)
  for (let k = 0; k < starts.length; k++) {
    const s0 = starts[k]
    const l = new Float32Array(LR_CHUNK)
    const r = new Float32Array(LR_CHUNK)
    l.set(left.subarray(s0, Math.min(length, s0 + LR_CHUNK)))
    r.set(right.subarray(s0, Math.min(length, s0 + LR_CHUNK)))
    const stft = [stftChannel(l), stftChannel(r)]
    const x = gatherBands(stft, bands)
    const input = new ort.Tensor('float32', x, [1, LR_FRAMES, bands.freqIndices.length * 2])
    const res = await session.run({ x: input })
    const mask = res.mask.data as Float32Array
    const [ol, or] = applyMasks(stft, mask, bands, LR_CHUNK)
    input.dispose()
    res.mask.dispose?.()
    const valid = Math.min(LR_CHUNK, length - s0)
    for (let i = 0; i < valid; i++) {
      const w = lrChunkWeight(i, k, starts.length)
      lead[0][s0 + i] += ol[i] * w
      lead[1][s0 + i] += or[i] * w
      weights[s0 + i] += w
    }
    progress('processing', 0.12 + 0.86 * ((k + 1) / starts.length), `Splitting guitar into lead + rhythm (${k + 1}/${starts.length})`)
  }
  const rhythm = [new Float32Array(length), new Float32Array(length)]
  for (let c = 0; c < 2; c++) {
    const src = c === 0 ? left : right
    for (let i = 0; i < length; i++) {
      const v = lead[c][i] / (weights[i] || 1)
      lead[c][i] = v
      // The model predicts the lead; rhythm is the rest of the guitar stem
      // (same as audio-separator's secondary stem), so lead + rhythm = guitar.
      rhythm[c][i] = src[i] - v
    }
  }
  return { lead: { left: lead[0], right: lead[1] }, rhythm: { left: rhythm[0], right: rhythm[1] } }
}

ctx.onmessage = async (ev: MessageEvent) => {
  const m = ev.data
  try {
    if (m.type === 'split') {
      await init(m.baseUrl || '/')
      const out = await split(m.left, m.right)
      ctx.postMessage({ type: 'result', ...out }, [out.lead.left.buffer, out.lead.right.buffer, out.rhythm.left.buffer, out.rhythm.right.buffer])
    } else if (m.type === 'chunk') {
      // Test hook: run one chunk and return the lead only.
      await init(m.baseUrl || '/')
      const out = await split(m.left, m.right)
      ctx.postMessage({ type: 'chunk-result', lead: out.lead }, [out.lead.left.buffer, out.lead.right.buffer])
    }
  } catch (e: any) {
    ctx.postMessage({ type: 'error', error: e?.message || String(e), stack: e?.stack })
  }
}
