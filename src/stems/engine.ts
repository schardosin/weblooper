/**
 * StemEngine — 6 stems (drums, bass, guitar, piano, vocals, other).
 *
 * Preferred: BS-RoFormer SW (ONNX Runtime Web, WebGPU).
 * Fallback: demucs-rs htdemucs_6s (no WebGPU adapter for ORT, low memory, or failure).
 */

import type { StemEngine } from './types'
import { separateWithDemucsRs, isDemucsRsSupported, getDemucsRsModelLabel } from './demucs-rs-adapter'
import { separateWithRoformer, isRoformerSupported, getRoformerModelLabel } from './roformer-adapter'

/** Model ids stored in session meta for browser separations. */
export const BROWSER_MODEL_ROFORMER = 'bs_roformer_sw (browser)'
export const BROWSER_MODEL_DEMUCS = 'htdemucs_6s (browser)'

/** BS-RoFormer SW — best open 6-stem model, in the browser via WebGPU. */
export class RoformerEngine implements StemEngine {
  readonly modelId = BROWSER_MODEL_ROFORMER
  async isSupported(): Promise<boolean> { return isRoformerSupported() }
  getName(): string { return `${getRoformerModelLabel()} 6-stem (WebGPU)` }
  async estimateProcessingTime(audioDurationSec: number): Promise<number> { return Math.ceil(audioDurationSec * 0.6) }
  async separate(buffer: AudioBuffer, options?: any) {
    const started = Date.now()
    const raw = await separateWithRoformer(buffer, {
      onProgress: (info) => options?.onProgress?.(info.progress, info.message || info.phase),
      signal: options?.signal,
    })
    return {
      stems: raw.map(s => ({ name: s.name, audioBuffer: s.buffer, duration: s.buffer.duration })),
      sourceDuration: buffer.duration,
      modelUsed: this.getName(),
      processedAt: Date.now(),
      processingTimeMs: Date.now() - started,
    }
  }
  dispose() {}
}

/**
 * The one and only stem separation engine: demucs-rs + htdemucs_6s.
 * Full 6 stems: drums, bass, guitar, piano, vocals, other.
 */
export class DemucsRsEngine implements StemEngine {
  readonly modelId = BROWSER_MODEL_DEMUCS
  private model: 'htdemucs' | 'htdemucs_6s' | 'htdemucs_ft' = 'htdemucs_6s'

  constructor(model: 'htdemucs' | 'htdemucs_6s' | 'htdemucs_ft' = 'htdemucs_6s') {
    this.model = model
  }

  async isSupported(): Promise<boolean> {
    return isDemucsRsSupported()
  }

  getName(): string {
    return `demucs-rs 6-stem (${getDemucsRsModelLabel(this.model)})`
  }

  async estimateProcessingTime(audioDurationSec: number): Promise<number> {
    return Math.ceil(audioDurationSec * 1.0)
  }

  async separate(buffer: AudioBuffer, options?: any) {
    const onProgress = options?.onProgress
    const stub = (globalThis as { __weblooperTestHooks?: { demucsSeparate?: (b: AudioBuffer) => Promise<Array<{ name: string; buffer: AudioBuffer }>> } }).__weblooperTestHooks?.demucsSeparate

    const rawStems = stub ? await stub(buffer) : await separateWithDemucsRs(buffer, {
      model: this.model,
      onProgress: (info) => onProgress?.(info.progress, info.message || info.phase),
      signal: options?.signal,
    })

    const stems = rawStems.map(s => ({
      name: s.name,
      audioBuffer: s.buffer,
      duration: s.buffer.duration,
    }))

    return {
      stems,
      sourceDuration: buffer.duration,
      modelUsed: this.getName(),
      processedAt: Date.now(),
      processingTimeMs: 0,
    }
  }

  dispose() {}
}

let engineInstance: StemEngine | null = null

/**
 * Best engine for this device: BS-RoFormer SW when WebGPU + enough memory,
 * otherwise demucs-rs htdemucs_6s. Null when neither can run.
 */
export async function createBestStemEngine(): Promise<StemEngine | null> {
  if (engineInstance) return engineInstance

  if (await isRoformerSupported()) {
    console.log('[stems] Using BS-RoFormer SW 6-stem (ONNX WebGPU)')
    engineInstance = new RoformerEngine()
    return engineInstance
  }

  return createFallbackStemEngine()
}

/** The lighter htdemucs_6s engine (also used to retry after a BS-RoFormer failure). */
export async function createFallbackStemEngine(): Promise<StemEngine | null> {
  if (await isDemucsRsSupported()) {
    console.log('[stems] Using demucs-rs htdemucs_6s (fallback)')
    return new DemucsRsEngine('htdemucs_6s')
  }
  console.warn('[stems] No stem engine supported in this browser (needs WebGPU)')
  return null
}

/** Test-only: forget the cached engine so capability changes are picked up. */
export function resetStemEngineForTests(): void {
  engineInstance = null
}

/** Session-meta model id for an engine (falls back to the demucs id). */
export function engineModelId(engine: StemEngine): string {
  return (engine as { modelId?: string }).modelId ?? BROWSER_MODEL_DEMUCS
}

/**
 * Quick synchronous check for the minimal requirements before we even try loading models.
 * This lets us show a friendly "your browser/device isn't ready yet" message early.
 */
export function hasMinimumBrowserCapabilities(): boolean {
  const hasSharedArrayBuffer = typeof SharedArrayBuffer !== 'undefined'
  const hasWebWorker = typeof Worker !== 'undefined'
  const hasWebAssembly = typeof WebAssembly !== 'undefined'

  return hasSharedArrayBuffer && hasWebWorker && hasWebAssembly
}
