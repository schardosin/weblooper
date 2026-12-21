// Test-only API (DEV builds, or production with ?test): stable handles for
// browser tests instead of patching source files.
import { navigate, route } from './services/routes'
import * as library from './services/library'
import * as jobs from './services/separation-jobs'
import * as prefs from './services/prefs'
import * as lyrics from './services/lyrics'
import type { StemSessionMeta } from '../stems/persistence'

export interface WebLooperTestApi {
  navigate: typeof navigate
  route: typeof route
  library: typeof library
  jobs: typeof jobs
  prefs: typeof prefs
  separateWithEngineFallback: typeof jobs.separateWithEngineFallback
  splitGuitarAfterSeparation: typeof jobs.splitGuitarAfterSeparation
  [key: string]: unknown
}

declare global {
  interface Window { __weblooper?: WebLooperTestApi }
}

const SESSIONS_KEY = 'weblooper_stem_sessions_v1'

function writeManifestEntry(meta: StemSessionMeta) {
  const list: StemSessionMeta[] = JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]')
  localStorage.setItem(SESSIONS_KEY, JSON.stringify([meta, ...list.filter(s => s.id !== meta.id)]))
}

async function waitFor<T>(fn: () => T | null | undefined | false, timeout = 20000): Promise<T> {
  const start = Date.now()
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() - start > timeout) throw new Error('Timed out waiting for the Practice screen')
    await new Promise(r => setTimeout(r, 25))
  }
}

/**
 * Open a stem song in Practice. By default the stems stay in memory (fast);
 * `persist: true` saves them to OPFS too, so a reload can reopen the song.
 */
async function openStemSong(meta: Partial<StemSessionMeta> & { id: string; duration: number }, stems: Array<{ name: string; buffer: AudioBuffer }>, opts: { persist?: boolean; view?: string } = {}) {
  const { memorySessions } = await import('./screens/practice/load-song')
  const { currentPractice } = await import('./screens/practice/controller')
  const full: StemSessionMeta = { ...meta, createdAt: meta.createdAt ?? Date.now(), model: meta.model ?? 'test', stemNames: meta.stemNames ?? stems.map(s => s.name) }
  if (opts.persist) {
    const { saveStemSession } = await import('../stems/persistence')
    await saveStemSession(full, stems, full.id)
  }
  writeManifestEntry(full)
  if (!opts.persist) memorySessions.set(full.id, { meta: full, stems })
  else memorySessions.delete(full.id)
  currentPractice.value?.pause()
  if (route.value.name === 'song' && route.value.id === full.id) {
    // Reopen: leave the song first so the Practice screen really reloads it.
    navigate({ name: 'library' })
    await waitFor(() => currentPractice.value?.song.id !== full.id && route.value.name === 'library')
    await new Promise(r => setTimeout(r, 0))
  }
  navigate({ name: 'song', id: full.id, ...(opts.view ? { view: opts.view as never } : {}) })
  return waitFor(() => currentPractice.value?.song.id === full.id && currentPractice.value)
}

async function openYouTubeSong(videoId: string) {
  const { currentPractice } = await import('./screens/practice/controller')
  library.setVideoState(videoId, {}, { sync: false })
  navigate({ name: 'song', id: `yt-${videoId}`, view: 'video' })
  return waitFor(() => currentPractice.value?.song.id === `yt-${videoId}` && currentPractice.value)
}

export function installTestApi(extra: Record<string, unknown> = {}) {
  if (!(import.meta.env.DEV || new URLSearchParams(location.search).has('test'))) return
  let practiceMod: typeof import('./screens/practice/controller') | null = null
  void import('./screens/practice/controller').then(m => { practiceMod = m })
  window.__weblooper = {
    ...(window.__weblooper ?? {}),
    navigate, route, library, jobs, prefs, lyrics,
    separateWithEngineFallback: jobs.separateWithEngineFallback,
    splitGuitarAfterSeparation: jobs.splitGuitarAfterSeparation,
    openStemSong,
    openYouTubeSong,
    practice: () => practiceMod?.currentPractice.value ?? null,
    playback: () => practiceMod?.currentPractice.value?.playback.value ?? null,
    tabView: () => (window as unknown as { __weblooperTabView?: unknown }).__weblooperTabView ?? null,
    ...extra,
  } as WebLooperTestApi
}

export function extendTestApi(extra: Record<string, unknown>) {
  if (!window.__weblooper) return
  Object.assign(window.__weblooper, extra)
}
