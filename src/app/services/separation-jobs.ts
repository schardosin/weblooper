// Every long-running task (stem separation in the browser, on this computer
// or in Colab, YouTube capture, song analysis, lyrics, guitar split) is a Job
// with one shape, so one Activity indicator can show and control them all.
// Logic is lifted from the original app without its DOM.
import { batch, computed, signal } from '@preact/signals'
import type { StemSessionMeta } from '../../stems/persistence'
import type { StemEngine } from '../../stems/types'
import type { SongStructure } from '../../structure/types'

export type JobKind = 'separate-browser' | 'separate-local' | 'separate-colab' | 'capture-youtube' | 'upload' | 'analyze' | 'lyrics' | 'split-guitar'
export type JobStatus = 'queued' | 'running' | 'waiting' | 'done' | 'error' | 'cancelled'

export type StemTrack = { name: string; buffer: AudioBuffer }

export interface JobResult {
  sessionId?: string
  meta?: StemSessionMeta
  stems?: StemTrack[]
  structure?: SongStructure
  /** Text the Activity row shows next to "Open" (e.g. a command to copy). */
  note?: string
}

export interface Job {
  id: string
  kind: JobKind
  title: string
  status: JobStatus
  progress: number | null
  step: string
  error: string | null
  result: JobResult | null
  /** Extra details for the Activity row (command to copy, Colab link). */
  detail?: { command?: string; link?: { label: string; url: string } }
  createdAt: number
  cancel(): void
  retry(): void
}

export const jobs = signal<Job[]>([])
export const activeJobs = computed(() => jobs.value.filter(j => j.status === 'running' || j.status === 'waiting' || j.status === 'queued'))
export const averageProgress = computed(() => {
  const list = activeJobs.value
  if (!list.length) return null
  const known = list.map(j => j.progress).filter((p): p is number => typeof p === 'number')
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null
})

type Listener = (job: Job) => void
const finishListeners = new Set<Listener>()
/** Called once when a job reaches done (used for the "is ready" toast). */
export function onJobFinished(cb: Listener) { finishListeners.add(cb); return () => { finishListeners.delete(cb) } }

let seq = 0

interface JobContext {
  signal: AbortSignal
  update(patch: Partial<Pick<Job, 'progress' | 'step' | 'status' | 'detail'>>): void
  isCancelled(): boolean
}

type Runner = (ctx: JobContext) => Promise<JobResult | void>

function updateJob(id: string, patch: Partial<Job>) {
  jobs.value = jobs.value.map(j => (j.id === id ? { ...j, ...patch } : j))
}

export function getJob(id: string) { return jobs.value.find(j => j.id === id) }

export function clearFinished() {
  jobs.value = jobs.value.filter(j => j.status === 'running' || j.status === 'waiting' || j.status === 'queued')
}

export function removeJob(id: string) { jobs.value = jobs.value.filter(j => j.id !== id) }

/** Start a job; resolves with the result (or null when cancelled/failed). */
export function startJob(kind: JobKind, title: string, run: Runner, opts: { onCancel?: () => void } = {}): { id: string; done: Promise<JobResult | null> } {
  const id = `job-${++seq}-${Date.now().toString(36)}`
  let controller = new AbortController()
  let resolveDone!: (r: JobResult | null) => void
  const done = new Promise<JobResult | null>(r => { resolveDone = r })

  const execute = async () => {
    controller = new AbortController()
    const signal = controller.signal
    updateJob(id, { status: 'running', error: null, progress: null, step: 'Starting…' })
    const ctx: JobContext = {
      signal,
      update: patch => { if (!signal.aborted) updateJob(id, patch) },
      isCancelled: () => signal.aborted,
    }
    try {
      const result = (await run(ctx)) || {}
      if (signal.aborted) return
      updateJob(id, { status: 'done', progress: 1, step: 'Done', result })
      const job = getJob(id)
      if (job) finishListeners.forEach(cb => cb(job))
      resolveDone(result)
    } catch (err: any) {
      if (signal.aborted || err?.name === 'AbortError') return
      console.error(`[jobs] ${kind} failed`, err)
      updateJob(id, { status: 'error', error: err?.message || String(err), step: 'Failed' })
      resolveDone(null)
    }
  }

  const job: Job = {
    id, kind, title, status: 'queued', progress: null, step: 'Waiting…', error: null, result: null, createdAt: Date.now(),
    cancel: () => {
      controller.abort()
      opts.onCancel?.()
      updateJob(id, { status: 'cancelled', step: 'Cancelled' })
      resolveDone(null)
    },
    retry: () => { void execute() },
  }
  batch(() => { jobs.value = [...jobs.value, job] })
  void execute()
  return { id, done }
}

// ---------------------------------------------------------------------------
// Browser separation (engine + fallback + guitar split)
// ---------------------------------------------------------------------------

export interface BrowserSupport { ok: boolean; reason: string | null; webgpu: boolean; memoryGb: number | null }

/** Can this browser separate stems? (WebGPU via BS-RoFormer or htdemucs.) */
export async function browserSupport(): Promise<BrowserSupport> {
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null
  const hooks = (globalThis as { __weblooperTestHooks?: { roformerSupported?: boolean; webgpu?: boolean } }).__weblooperTestHooks
  const webgpu = typeof hooks?.webgpu === 'boolean' ? hooks.webgpu : !!(navigator as any).gpu
  if (typeof hooks?.roformerSupported === 'boolean' && hooks.roformerSupported) return { ok: true, reason: null, webgpu: true, memoryGb: mem }
  if (!webgpu) return { ok: false, reason: 'This browser doesn’t support WebGPU. Use Chrome or Edge, or choose This computer or Cloud.', webgpu, memoryGb: mem }
  try {
    const { createBestStemEngine } = await import('../../stems/engine')
    const engine = await createBestStemEngine()
    if (!engine) return { ok: false, reason: 'No graphics adapter is available to this browser. Choose This computer or Cloud.', webgpu, memoryGb: mem }
  } catch {
    return { ok: false, reason: 'In-browser separation couldn’t start here. Choose This computer or Cloud.', webgpu, memoryGb: mem }
  }
  return { ok: true, reason: null, webgpu, memoryGb: mem }
}

/** Rough wall-clock estimate (same heuristic as before: about real time). */
export function estimateMinutes(durationSeconds: number): number {
  return Math.max(1, Math.round(durationSeconds / 60))
}

/** Run an engine; if BS-RoFormer fails (not a cancel), retry once with htdemucs_6s. */
export async function separateWithEngineFallback(
  engine: StemEngine,
  buffer: AudioBuffer,
  statusEl: { textContent: string | null } | null,
  options: { signal?: AbortSignal; onProgress?: (progress: number, stage: string) => void },
) {
  const { engineModelId, createFallbackStemEngine, BROWSER_MODEL_ROFORMER } = await import('../../stems/engine')
  try {
    const result = await engine.separate(buffer, options)
    return { result, modelId: engineModelId(engine) }
  } catch (err: any) {
    if (options.signal?.aborted || err?.name === 'AbortError' || engineModelId(engine) !== BROWSER_MODEL_ROFORMER) throw err
    console.warn('[stems] BS-RoFormer SW failed; retrying with htdemucs_6s', err)
    const fallback = await createFallbackStemEngine()
    if (!fallback) throw err
    if (statusEl) statusEl.textContent = 'Retrying with the lighter model…'
    const result = await fallback.separate(buffer, options)
    return { result, modelId: engineModelId(fallback) }
  }
}

/**
 * Split the guitar stem into lead + rhythm where the browser model runs well.
 * Lead + rhythm replace "guitar" for playback; the full guitar is kept (extra).
 */
export async function splitGuitarAfterSeparation(
  stems: StemTrack[],
  statusEl: { textContent: string | null } | null,
  signal?: AbortSignal,
): Promise<{ play: StemTrack[]; extra: StemTrack[] }> {
  const guitar = stems.find(s => s.name === 'guitar')
  if (!guitar) return { play: stems, extra: [] }
  const { isRoformerSupported } = await import('../../stems/roformer-adapter')
  if (!(await isRoformerSupported())) return { play: stems, extra: [] }
  try {
    const { splitGuitarLeadRhythm } = await import('../../stems/lead-rhythm-adapter')
    const { lead, rhythm } = await splitGuitarLeadRhythm(guitar.buffer, {
      signal,
      onProgress: p => { if (statusEl) statusEl.textContent = p.message || 'Splitting guitar into lead + rhythm…' },
    })
    const play = stems.flatMap(s => (s.name === 'guitar' ? [{ name: 'guitar_lead', buffer: lead }, { name: 'guitar_rhythm', buffer: rhythm }] : [s]))
    return { play, extra: [guitar] }
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') throw err
    console.warn('[stems] lead/rhythm guitar split failed; keeping the single guitar stem', err)
    return { play: stems, extra: [] }
  }
}

/** Friendly step text for engine stages. */
function plainStage(stage: string): string {
  const s = stage.toLowerCase()
  if (s.includes('download') || s.includes('model')) return 'Downloading the separation model (first time only)…'
  if (s.includes('resampl') || s.includes('prepar')) return 'Preparing audio…'
  if (s.includes('retry')) return 'Retrying with the lighter model…'
  return 'Separating instruments…'
}

async function saveAndUpload(meta: Omit<StemSessionMeta, 'id' | 'createdAt'>, play: StemTrack[], extra: StemTrack[], overrideId?: string): Promise<StemSessionMeta> {
  const { saveStemSession } = await import('../../stems/persistence')
  const id = await saveStemSession(meta, [...play, ...extra], overrideId)
  const saved: StemSessionMeta = { ...meta, id, createdAt: Date.now() }
  const { backgroundUpload, refresh } = await import('./library')
  void backgroundUpload(saved, [...play, ...extra])
  void refresh()
  return saved
}

export interface SeparationInput {
  buffer: AudioBuffer
  fileName: string
  duration: number
  youtubeVideoId?: string
  youtubeVideoTitle?: string
}

/** In-browser separation of a decoded file (or captured YouTube audio). */
export function runBrowserSeparation(input: SeparationInput, title = input.youtubeVideoTitle || input.fileName) {
  return startJob('separate-browser', title, async ctx => {
    const { createBestStemEngine } = await import('../../stems/engine')
    ctx.update({ step: 'Preparing the separation model…', progress: 0.02 })
    const engine = await createBestStemEngine()
    if (!engine) throw new Error('Stem separation needs WebGPU, which this browser doesn’t support. Choose This computer or Cloud.')
    let shown = 0.02
    const status = { textContent: '' as string | null }
    const { result, modelId } = await separateWithEngineFallback(engine, input.buffer, status, {
      signal: ctx.signal,
      onProgress: (p, stage) => {
        shown = Math.max(shown, Math.min(0.92, p * 0.92))
        ctx.update({ progress: shown, step: plainStage(stage) })
      },
    })
    if (ctx.isCancelled()) return
    ctx.update({ progress: 0.94, step: 'Splitting guitar into lead and rhythm…' })
    const split = await splitGuitarAfterSeparation(result.stems.map(s => ({ name: s.name, buffer: s.audioBuffer })), status, ctx.signal)
    if (ctx.isCancelled()) return
    ctx.update({ progress: 0.98, step: 'Saving to this device…' })
    const meta = await saveAndUpload({
      fileName: input.fileName,
      duration: input.duration,
      stemNames: split.play.map(s => s.name),
      model: modelId,
      ...(input.youtubeVideoId ? { youtubeVideoId: input.youtubeVideoId, youtubeVideoTitle: input.youtubeVideoTitle } : {}),
    }, split.play, split.extra)
    return { sessionId: meta.id, meta, stems: split.play }
  })
}

// ---------------------------------------------------------------------------
// YouTube capture → browser separation
// ---------------------------------------------------------------------------

export interface CaptureHooks {
  /** Prepare the hidden/visible player and start it from 0 at 1×, full volume. */
  startPlayback: () => Promise<void>
  /** Restore the player afterwards. */
  restore: () => void
  /** Register a callback fired when the video ends. */
  onEnded: (cb: (() => void) | null) => void
}

export function captureYouTube(videoId: string, title: string, duration: number, hooks: CaptureHooks) {
  return startJob('capture-youtube', title, async ctx => {
    ctx.update({ step: 'Choose this tab in the sharing prompt and allow audio…', progress: 0.01 })
    const stop = new AbortController()
    hooks.onEnded(() => stop.abort())
    ctx.signal.addEventListener('abort', () => stop.abort())
    try {
      const { youtubeVideoToAudioBuffer } = await import('../../youtube/youtube-to-audio')
      const captured = await youtubeVideoToAudioBuffer(videoId, (message, percent) => {
        ctx.update({ step: message, progress: percent != null ? Math.min(0.99, percent / 100) : null })
      }, { durationSeconds: duration, signal: stop.signal, onPermissionGranted: hooks.startPlayback })
      if (ctx.isCancelled()) return
      return { stems: [{ name: 'mix', buffer: captured.decoded.buffer }] }
    } finally {
      hooks.onEnded(null)
      hooks.restore()
    }
  }, { onCancel: () => hooks.restore() })
}

// ---------------------------------------------------------------------------
// This computer (uvx helper) and Colab — Drive handoff + polling
// ---------------------------------------------------------------------------

async function ensureSignedIn() {
  const d = await import('../../drive')
  if (!d.isSignedIn()) {
    await d.signIn()
    if (!d.isSignedIn()) throw new Error('Sign in to Google Drive first.')
  }
  return d
}

async function downloadFinishedStems(folderId: string, stemNames: string[]): Promise<StemTrack[]> {
  const { downloadStemFile } = await import('../../drive/sync')
  const audioCtx = new AudioContext({ sampleRate: 44100 })
  const stems: StemTrack[] = []
  try {
    for (const name of stemNames) {
      const data = await downloadStemFile(folderId, name)
      if (!data) { console.warn(`[stems] Could not download ${name}.webm`); continue }
      stems.push({ name, buffer: await audioCtx.decodeAudioData(data) })
    }
  } finally { void audioCtx.close() }
  return stems
}

async function finishExternal(sessionId: string, videoId: string, title: string, duration: number, model: string, stems: StemTrack[], songStructure?: SongStructure): Promise<JobResult> {
  const { saveStemSession, updateStemSessionStructure } = await import('../../stems/persistence')
  const fileName = `YouTube — ${title}`
  await saveStemSession({ youtubeVideoId: videoId, youtubeVideoTitle: title, fileName, duration: duration || stems[0].buffer.duration, stemNames: stems.map(s => s.name), model }, stems, sessionId)
  if (songStructure) updateStemSessionStructure(sessionId, songStructure)
  try {
    const { updateCloudStemMeta } = await import('../../drive')
    await updateCloudStemMeta(sessionId, { stemNames: stems.map(s => s.name), ...(songStructure ? { songStructure } : {}) })
  } catch {}
  const { refresh, getLocalSession } = await import('./library')
  await refresh()
  const meta = getLocalSession(sessionId)
  return { sessionId, meta, stems }
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })) }, { once: true })
  })
}

/** Run on this computer: show a one-line command, then poll Drive every 10 s (up to 60 min). */
export function runLocalCli(videoId: string, title: string, duration: number) {
  return startJob('separate-local', title, async ctx => {
    ctx.update({ step: 'Preparing a job in your Google Drive…', progress: null })
    const d = await ensureSignedIn()
    const sessionId = `local-stems-${videoId}-${Date.now().toString(36)}`
    const sync = await import('../../drive/sync')
    const cli = await import('../../stems/local-cli')
    const folderId = await sync.createExternalStemSession(sessionId, videoId, title, duration, { source: 'local-cli' })
    const accessToken = await d.getValidToken()
    const job = cli.buildLocalCliJob({ folderId, sessionId, youtubeVideoId: videoId, title, accessToken, tokenExpiresAt: d.getTokenExpiry() || Date.now() + 50 * 60_000, model: 'bs_roformer_sw' })
    const command = cli.formatUvxCommand(job, cli.detectHostOs())
    const startedAt = new Date().toISOString()
    ctx.update({ status: 'waiting', step: 'Run the command in your terminal. This updates when it finishes.', detail: { command } })
    const deadline = Date.now() + 60 * 60_000
    await sleep(3000, ctx.signal)
    while (Date.now() < deadline) {
      try {
        const progress = await sync.getExternalStemProgress(folderId)
        if (progress?.status === 'error') ctx.update({ step: `The helper reported an error: ${progress.error || 'unknown'}. Copy a fresh command and try again.` })
        else if (progress && (progress.stage || progress.progress != null)) {
          ctx.update({ status: 'running', step: `On your computer: ${progress.stage || 'processing'}…`, progress: progress.progress ?? null })
        }
        const result = await sync.checkExternalStemStatus(folderId, startedAt)
        if (result) {
          ctx.update({ status: 'running', step: 'Downloading stems…', progress: 0.95 })
          const stems = await downloadFinishedStems(folderId, result.stemNames)
          if (!stems.length) throw new Error('The helper finished but no stem files could be downloaded.')
          return finishExternal(sessionId, videoId, title, duration, result.model || 'local-bs_roformer_sw', stems, result.songStructure)
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') throw err
        if (err?.message?.startsWith('The helper finished')) throw err
        console.debug('[local-cli-stems poll] Error:', err)
      }
      await sleep(10_000, ctx.signal)
    }
    throw new Error('Still waiting after an hour. The sign-in token may have expired — start again for a fresh command.')
  })
}

/** Cloud (Colab): upload a ready notebook, open it, poll Drive every 15 s (up to 10 min). */
export function runColab(videoId: string, title: string, duration: number) {
  return startJob('separate-colab', title, async ctx => {
    ctx.update({ step: 'Preparing a Colab notebook in your Google Drive…' })
    await ensureSignedIn()
    const sessionId = `colab-stems-${videoId}-${Date.now().toString(36)}`
    const sync = await import('../../drive/sync')
    const folderId = await sync.createStemColabSession(sessionId, videoId, title, duration)
    const notebookId = await sync.createStemColabNotebook(sessionId, folderId, videoId)
    const url = `https://colab.research.google.com/drive/${notebookId}`
    const startedAt = new Date().toISOString()
    try { window.open(url, '_blank') } catch {}
    ctx.update({ status: 'waiting', step: 'In Colab choose Runtime › Change runtime type › T4 GPU, then Run all.', detail: { link: { label: 'Open Colab', url } } })
    const deadline = Date.now() + 10 * 60_000
    while (Date.now() < deadline) {
      await sleep(15_000, ctx.signal)
      try {
        const result = await sync.checkStemColabStatus(folderId, startedAt)
        if (!result) continue
        ctx.update({ status: 'running', step: 'Downloading stems…', progress: 0.95 })
        const stems = await downloadFinishedStems(folderId, result.stemNames)
        if (!stems.length) throw new Error('Colab finished but no stem files could be downloaded.')
        return finishExternal(sessionId, videoId, title, duration, 'colab-bs_roformer_sw', stems, result.songStructure)
      } catch (err: any) {
        if (err?.name === 'AbortError' || err?.message?.startsWith('Colab finished')) throw err
        console.debug('[colab-stems poll] Error:', err)
      }
    }
    throw new Error('Colab didn’t finish within 10 minutes. Check the notebook, then try again.')
  })
}

// ---------------------------------------------------------------------------
// Song analysis (Song Map) and guitar split
// ---------------------------------------------------------------------------

export interface AnalysisTarget {
  meta: StemSessionMeta
  stems: StemTrack[]
  /** Apply the new structure to the open song. */
  apply: (s: SongStructure, opts: { upload: boolean }) => Promise<void> | void
  hasFullStructure: () => boolean
}

/** Quick beats & bars in the browser (Beat This!). */
export function runQuickBeats(target: AnalysisTarget, onMessage?: (m: string) => void) {
  return startJob('analyze', `Beats & bars · ${target.meta.youtubeVideoTitle || target.meta.fileName || 'Song'}`, async ctx => {
    const { analyzeBeatsInBrowser, mixBuffers } = await import('../../structure/beat-preview')
    const mixed = mixBuffers(target.stems.map(s => s.buffer))
    const result = await analyzeBeatsInBrowser(mixed, (message, fraction) => {
      onMessage?.(fraction != null ? `${message} ${Math.round(fraction * 100)}%` : message)
      ctx.update({ step: message, progress: fraction })
    })
    let cloudHas = false
    try {
      const d = await import('../../drive')
      if (d.isSignedIn() && d.isSessionInCloud(target.meta.id)) {
        const { loadSongStructureFromCloud } = await import('../../drive/sync')
        cloudHas = !!(await loadSongStructureFromCloud(target.meta.id))
      }
    } catch {}
    await target.apply(result, { upload: !cloudHas })
    return { structure: result }
  })
}

/** Full song analysis (sections) in Colab, or the helper's `analyze` command. Polls 15 s, up to 15 min. */
export function runAnalysis(target: AnalysisTarget, onMessage?: (m: string) => void) {
  return startJob('analyze', `Song Map · ${target.meta.youtubeVideoTitle || target.meta.fileName || 'Song'}`, async ctx => {
    const d = await ensureSignedIn()
    const say = (m: string) => { onMessage?.(m); ctx.update({ step: m }) }
    say('Preparing the analysis notebook…')
    const sync = await import('../../drive/sync')
    const findFolder = async () => (await sync.fetchCloudSessions()).find(s => s.id === target.meta.id)?.driveFolderId
    let folderId = await findFolder()
    if (!folderId) {
      say('Uploading stems to Google Drive…')
      await d.uploadStemSession(target.meta, target.stems)
      folderId = await findFolder()
    }
    if (!folderId) throw new Error('This song isn’t in Google Drive yet.')
    const fileId = await sync.createSongAnalysisColabNotebook(target.meta.id, folderId, target.meta.youtubeVideoId)
    const url = `https://colab.research.google.com/drive/${fileId}`
    let command: string | undefined
    try {
      const cli = await import('../../stems/local-cli')
      command = cli.formatUvxCommand(cli.buildLocalCliJob({
        folderId, sessionId: target.meta.id, youtubeVideoId: target.meta.youtubeVideoId || '',
        title: target.meta.youtubeVideoTitle || target.meta.fileName || 'Song', accessToken: await d.getValidToken(),
        tokenExpiresAt: d.getTokenExpiry() || Date.now() + 50 * 60_000, model: 'bs_roformer_sw',
      }), undefined, 'analyze')
    } catch {}
    const startedAt = new Date().toISOString()
    try { window.open(url, '_blank') } catch {}
    ctx.update({ status: 'waiting', step: 'Run the Colab notebook (or the command on your computer). The Song Map loads when it finishes.', detail: { command, link: { label: 'Open Colab', url } } })
    onMessage?.('Waiting for the analysis (loads automatically)…')
    const deadline = Date.now() + 15 * 60_000
    while (Date.now() < deadline) {
      await sleep(15_000, ctx.signal)
      try {
        const res = await sync.checkSongStructureStatus(folderId, startedAt)
        if (res.status === 'ready') {
          await target.apply(res.songStructure, { upload: true })
          return { structure: res.songStructure }
        }
      } catch (e) { console.debug('[song-map] poll error', e) }
    }
    throw new Error('The analysis timed out. Run the notebook, then try again.')
  })
}

/** Split a session's guitar into lead + rhythm on demand (Mixer › guitar ⋯). */
export function runSplitGuitar(title: string, guitar: AudioBuffer) {
  return startJob('split-guitar', `Split guitar · ${title}`, async ctx => {
    const { splitGuitarLeadRhythm } = await import('../../stems/lead-rhythm-adapter')
    const { lead, rhythm } = await splitGuitarLeadRhythm(guitar, {
      signal: ctx.signal,
      onProgress: p => ctx.update({
        step: p.phase === 'download' ? 'Downloading the guitar model (first time only)…' : 'Splitting guitar into lead and rhythm…',
        progress: Math.max(0, Math.min(1, p.progress)),
      }),
    })
    return { stems: [{ name: 'guitar_lead', buffer: lead }, { name: 'guitar_rhythm', buffer: rhythm }] }
  })
}
