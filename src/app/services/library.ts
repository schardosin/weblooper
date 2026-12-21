// One Library: recent YouTube videos + local and Drive stem sessions merged
// into a single list of songs. Storage formats are unchanged
// (weblooper_state_v1 for videos, weblooper_stem_sessions_v1 for sessions).
import { batch, signal } from '@preact/signals'
import type { StemSessionMeta } from '../../stems/persistence'
import type { CloudSession } from '../../drive/sync'
import type { LoopPreset } from '../../stems/types'

export const VIDEO_STATE_KEY = 'weblooper_state_v1'
export const SESSIONS_KEY = 'weblooper_stem_sessions_v1'

export interface VideoState {
  videoId: string
  title?: string
  duration?: number
  start?: number
  end?: number
  isLooping?: boolean
  playbackRate?: number
  presets?: LoopPreset[]
  lastVisited?: number
}

export interface LibrarySong {
  id: string
  title: string
  duration?: number
  source: 'youtube' | 'stems'
  youtubeVideoId?: string
  sessionId?: string
  hasStems: boolean
  hasTabs: boolean
  hasLyrics: boolean
  hasSongMap: boolean
  inCloud: boolean
  localAvailable: boolean
  updatedAt: number
  thumbnail?: string
  stemCount?: number
  presetCount?: number
}

// ---------------------------------------------------------------------------
// Video states (same rules as the legacy app)
// ---------------------------------------------------------------------------

const VIDEO_KEYS = ['videoId', 'title', 'duration', 'start', 'end', 'isLooping', 'playbackRate', 'presets', 'lastVisited'] as const

export function sanitizeVideoState(raw: unknown): Partial<VideoState> {
  if (!raw || typeof raw !== 'object') return {}
  const src = raw as Record<string, unknown>
  const clean: Record<string, unknown> = {}
  for (const k of VIDEO_KEYS) if (k in src) clean[k] = src[k]
  if (src.videoId) clean.videoId = src.videoId
  return clean as Partial<VideoState>
}

function readVideoStates(): Record<string, Partial<VideoState>> {
  try {
    const all = JSON.parse(localStorage.getItem(VIDEO_STATE_KEY) || '{}')
    return all && typeof all === 'object' ? all : {}
  } catch { return {} }
}

export function getVideoState(videoId: string): Partial<VideoState> | null {
  return readVideoStates()[videoId] || null
}

function uploadVideoStatesInBackground(states: Record<string, unknown>) {
  import('../../drive').then(({ isSignedIn, uploadVideoStates }) => {
    if (!isSignedIn()) return
    const clean: Record<string, unknown> = {}
    for (const [id, s] of Object.entries(states || {})) clean[id] = sanitizeVideoState(s)
    uploadVideoStates(clean).catch((err: unknown) => console.warn('[drive-sync] Background video states upload failed:', err))
  }).catch(() => {})
}

/** Merge into the saved state for a video; keeps the 15 most recent videos. */
export function setVideoState(videoId: string, state: Partial<VideoState>, opts: { sync?: boolean } = {}) {
  try {
    const all = readVideoStates()
    const existing = sanitizeVideoState(all[videoId] || {})
    const merged = { ...existing, ...state, videoId, lastVisited: Date.now(), title: state.title || existing.title || undefined }
    all[videoId] = sanitizeVideoState(merged)
    let toWrite: Record<string, Partial<VideoState>> = all
    const entries = Object.values(all)
    if (entries.length > 15) {
      entries.sort((a, b) => (b.lastVisited || 0) - (a.lastVisited || 0))
      toWrite = {}
      for (const e of entries.slice(0, 15)) if (e.videoId) toWrite[e.videoId] = sanitizeVideoState(e)
    }
    localStorage.setItem(VIDEO_STATE_KEY, JSON.stringify(toWrite))
    if (opts.sync !== false) uploadVideoStatesInBackground(toWrite)
  } catch (e) {
    console.warn('Failed to save state', e)
  }
}

export function removeVideoState(videoId: string) {
  try {
    const all = readVideoStates()
    delete all[videoId]
    localStorage.setItem(VIDEO_STATE_KEY, JSON.stringify(all))
  } catch {}
}

export function recentVideoEntries(limit = 60): Partial<VideoState>[] {
  const entries = Object.values(readVideoStates()).map(sanitizeVideoState).filter(e => e.videoId)
  entries.sort((a, b) => (b.lastVisited || 0) - (a.lastVisited || 0))
  return entries.slice(0, limit)
}

/** Same rules as the legacy parser: bare id, watch?v=, youtu.be/, embed/, shorts/. */
export function parseYouTubeId(urlOrId: string): string | null {
  const trimmed = (urlOrId || '').trim()
  if (!trimmed) return null
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed
  for (const re of [/[?&]v=([a-zA-Z0-9_-]{11})/, /youtu\.be\/([a-zA-Z0-9_-]{11})/, /embed\/([a-zA-Z0-9_-]{11})/, /shorts\/([a-zA-Z0-9_-]{11})/, /live\/([a-zA-Z0-9_-]{11})/]) {
    const m = trimmed.match(re)
    if (m) return m[1]
  }
  return null
}

export const youtubeThumbnail = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`

// ---------------------------------------------------------------------------
// Pure merge
// ---------------------------------------------------------------------------

function sessionTitle(s: StemSessionMeta): string {
  return s.youtubeVideoTitle || (s.fileName || '').replace(/^YouTube — /, '') || 'Untitled song'
}

/**
 * Merge recent videos with local and cloud stem sessions into one song list.
 * A stem session made from YouTube video V absorbs recent video V (one card).
 */
export function buildSongs(
  recentVideos: Partial<VideoState>[],
  localSessions: StemSessionMeta[],
  cloudSessions: StemSessionMeta[] = [],
  cloudVideoStates: Record<string, Partial<VideoState>> = {},
): LibrarySong[] {
  const songs: LibrarySong[] = []
  const localIds = new Set(localSessions.map(s => s.id))
  const cloudIds = new Set(cloudSessions.map(s => s.id))
  const absorbed = new Set<string>()
  const videoById = new Map<string, Partial<VideoState>>()
  for (const v of recentVideos) if (v.videoId) videoById.set(v.videoId, v)
  for (const [id, v] of Object.entries(cloudVideoStates)) if (!videoById.has(id)) videoById.set(id, { ...sanitizeVideoState(v), videoId: id })

  const sessions: Array<{ meta: StemSessionMeta; local: boolean }> = [
    ...localSessions.map(meta => ({ meta, local: true })),
    ...cloudSessions.filter(s => !localIds.has(s.id)).map(meta => ({ meta, local: false })),
  ]

  for (const { meta, local } of sessions) {
    const vid = meta.youtubeVideoId
    const video = vid ? videoById.get(vid) : undefined
    if (vid) absorbed.add(vid)
    songs.push({
      id: meta.id,
      title: sessionTitle(meta) || video?.title || 'Untitled song',
      duration: meta.duration || video?.duration,
      source: 'stems',
      youtubeVideoId: vid,
      sessionId: meta.id,
      hasStems: true,
      hasTabs: !!meta.tabSheet,
      hasLyrics: !!meta.lyricTrack?.segments?.length,
      hasSongMap: !!meta.songStructure,
      inCloud: cloudIds.has(meta.id),
      localAvailable: local,
      updatedAt: Math.max(meta.createdAt || 0, video?.lastVisited || 0),
      thumbnail: vid ? youtubeThumbnail(vid) : undefined,
      stemCount: meta.stemNames?.length,
      presetCount: meta.presets?.length,
    })
  }

  for (const [id, v] of videoById) {
    if (absorbed.has(id)) continue
    songs.push({
      id: `yt-${id}`,
      title: v.title || `YouTube ${id}`,
      duration: v.duration,
      source: 'youtube',
      youtubeVideoId: id,
      hasStems: false,
      hasTabs: false,
      hasLyrics: false,
      hasSongMap: false,
      inCloud: id in cloudVideoStates,
      localAvailable: recentVideos.some(r => r.videoId === id),
      updatedAt: v.lastVisited || 0,
      thumbnail: youtubeThumbnail(id),
      presetCount: v.presets?.length,
    })
  }

  return songs.sort((a, b) => b.updatedAt - a.updatedAt)
}

// ---------------------------------------------------------------------------
// Live library state
// ---------------------------------------------------------------------------

export type DriveStatus = 'signed-out' | 'signing-in' | 'syncing' | 'synced' | 'error'

export const songs = signal<LibrarySong[]>([])
export const loading = signal(true)
export const drive = {
  status: signal<DriveStatus>('signed-out'),
  account: signal<string | null>(null),
  lastSync: signal<number | null>(null),
  signedIn: signal(false),
}

let cloudSessionsCache: CloudSession[] = []
let cloudVideoStatesCache: Record<string, Partial<VideoState>> = {}

function listLocalSessions(): StemSessionMeta[] {
  try {
    const list = JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]')
    return Array.isArray(list) ? list : []
  } catch { return [] }
}

export function getLocalSession(id: string): StemSessionMeta | undefined {
  return listLocalSessions().find(s => s.id === id)
}
export function getCloudSession(id: string): CloudSession | undefined {
  return cloudSessionsCache.find(s => s.id === id)
}
export function findSong(id: string): LibrarySong | undefined {
  return songs.value.find(s => s.id === id || s.sessionId === id)
}

/** Pull newer cloud video states into local storage (legacy merge rule). */
function mergeCloudVideoStates(cloud: Record<string, Partial<VideoState>>) {
  try {
    const local = readVideoStates()
    let changed = false
    for (const [id, raw] of Object.entries(cloud)) {
      const c = sanitizeVideoState(raw)
      const l = sanitizeVideoState(local[id] || {})
      const cHas = Array.isArray(c.presets) && c.presets.length > 0
      const lHas = Array.isArray(l.presets) && l.presets.length > 0
      if (!local[id]) continue
      if ((c.lastVisited || 0) > (l.lastVisited || 0) || (cHas && !lHas)) {
        local[id] = sanitizeVideoState({ ...l, ...c, lastVisited: Math.max(c.lastVisited || 0, l.lastVisited || 0) })
        changed = true
      }
    }
    if (changed) localStorage.setItem(VIDEO_STATE_KEY, JSON.stringify(local))
  } catch (e) {
    console.warn('[video-sync] Failed to merge cloud video states into local', e)
  }
}

function rebuild() {
  songs.value = buildSongs(recentVideoEntries(60), listLocalSessions(), cloudSessionsCache, cloudVideoStatesCache)
}

let refreshing: Promise<void> | null = null
/** Rebuild from local data immediately, then merge Drive data when signed in. */
export function refresh(): Promise<void> {
  rebuild()
  if (refreshing) return refreshing
  refreshing = (async () => {
    try {
      const d = await import('../../drive')
      drive.signedIn.value = d.isSignedIn()
      if (d.isSignedIn()) {
        drive.status.value = 'syncing'
        const [sessions, states] = await Promise.all([
          d.fetchCloudSessions().catch(() => [] as CloudSession[]),
          d.fetchCloudVideoStates().catch(() => ({})),
        ])
        cloudSessionsCache = sessions
        cloudVideoStatesCache = states as Record<string, Partial<VideoState>>
        mergeCloudVideoStates(cloudVideoStatesCache)
        drive.status.value = 'synced'
        drive.lastSync.value = Date.now()
      } else {
        cloudSessionsCache = []
        cloudVideoStatesCache = {}
        drive.status.value = 'signed-out'
      }
    } catch {
      // Drive unavailable (no client id, offline): local library still works.
      if (drive.status.value === 'syncing') drive.status.value = 'error'
    } finally {
      batch(() => { rebuild(); loading.value = false })
      refreshing = null
    }
  })()
  return refreshing
}

let authWired = false
/** Subscribe to Drive sign-in changes and try a silent sign-in once. */
export async function initDrive() {
  if (authWired) return
  authWired = true
  try {
    const d = await import('../../drive')
    drive.signedIn.value = d.isSignedIn()
    d.onAuthChange(signedIn => {
      drive.signedIn.value = signedIn
      drive.status.value = signedIn ? 'synced' : 'signed-out'
      if (!signedIn) drive.account.value = null
      void refresh()
    })
    if (!d.isSignedIn()) {
      d.tryAutoLogin().then(() => { if (d.isSignedIn()) void refresh() }).catch(() => {})
    }
  } catch {}
}

export async function signIn(): Promise<boolean> {
  const prev = drive.status.value
  drive.status.value = 'signing-in'
  try {
    const d = await import('../../drive')
    await d.signIn()
    drive.signedIn.value = d.isSignedIn()
    await refresh()
    return d.isSignedIn()
  } catch (e) {
    console.warn('[drive] Sign-in failed:', e)
    drive.status.value = prev === 'signing-in' ? 'signed-out' : prev
    return false
  }
}

export async function signOut() {
  const d = await import('../../drive')
  d.signOut()
  drive.signedIn.value = false
  drive.status.value = 'signed-out'
  drive.account.value = null
  cloudSessionsCache = []
  cloudVideoStatesCache = {}
  rebuild()
}

/**
 * Delete a song. Local data always; Drive copy only when `cloud` is set
 * (same calls the legacy list used).
 */
export async function deleteSong(song: LibrarySong, opts: { cloud?: boolean } = {}): Promise<{ ok: boolean; warnings: string[] }> {
  const warnings: string[] = []
  let ok = true
  if (song.source === 'stems' && song.sessionId) {
    if (song.localAvailable) {
      const { deleteStemSession } = await import('../../stems/persistence')
      await deleteStemSession(song.sessionId)
    }
    if (opts.cloud && song.inCloud) {
      const { deleteCloudSession } = await import('../../drive')
      const res = await deleteCloudSession(song.sessionId)
      if (!(res.manifestUpdated || res.folderDeleted)) ok = false
      warnings.push(...res.warnings)
      cloudSessionsCache = cloudSessionsCache.filter(s => s.id !== song.sessionId)
    }
    if (song.youtubeVideoId) removeVideoState(song.youtubeVideoId)
  } else if (song.youtubeVideoId) {
    removeVideoState(song.youtubeVideoId)
    if (opts.cloud && song.inCloud) {
      const { deleteCloudVideoState } = await import('../../drive')
      await deleteCloudVideoState(song.youtubeVideoId)
      delete cloudVideoStatesCache[song.youtubeVideoId]
    }
  }
  rebuild()
  return { ok, warnings }
}

export interface OpenedSession {
  meta: StemSessionMeta
  stems: Array<{ name: string; buffer: AudioBuffer }>
}

/** Load a session from this device, or download it from Drive and cache it locally. */
export async function openStemSession(id: string, onProgress?: (message: string, fraction?: number) => void): Promise<OpenedSession | null> {
  const local = getLocalSession(id)
  if (local) {
    const { loadStemSession } = await import('../../stems/persistence')
    const loaded = await loadStemSession(id, p => onProgress?.(p.message, 0.1 + (p.stemIndex / Math.max(1, p.totalStems)) * 0.8))
    if (loaded && loaded.stems.length) return { meta: loaded.meta, stems: loaded.stems }
    return null
  }
  let cloud = getCloudSession(id)
  if (!cloud) {
    try {
      const d = await import('../../drive')
      if (d.isSignedIn()) {
        cloudSessionsCache = await d.fetchCloudSessions()
        cloud = getCloudSession(id)
      }
    } catch {}
  }
  if (!cloud) return null
  return downloadCloudSession(cloud, onProgress)
}

export async function downloadCloudSession(session: CloudSession, onProgress?: (message: string, fraction?: number) => void): Promise<OpenedSession | null> {
  const { downloadStemSession } = await import('../../drive')
  onProgress?.('Connecting to Google Drive…', 0.05)
  const stems = await downloadStemSession(session, p => onProgress?.(p.message, Math.min(0.7, (p.percent ?? 15) / 100)))
  if (!stems?.length) return null
  onProgress?.('Saving to this device…', 0.75)
  try {
    const { saveStemSession } = await import('../../stems/persistence')
    await saveStemSession({
      fileName: session.fileName, duration: session.duration, stemNames: session.stemNames, model: session.model,
      youtubeVideoId: session.youtubeVideoId, youtubeVideoTitle: session.youtubeVideoTitle,
      presets: session.presets, stemMix: session.stemMix,
      ...(session.songStructure ? { songStructure: session.songStructure } : {}),
      ...(session.lyricTrack ? { lyricTrack: session.lyricTrack } : {}),
      ...(session.tabSheet ? { tabSheet: session.tabSheet } : {}),
    } as Parameters<typeof saveStemSession>[0], stems, session.id)
  } catch (e) {
    console.warn('[drive-sync] Failed to cache cloud session locally:', e)
  }
  rebuild()
  const meta = getLocalSession(session.id) ?? session
  return { meta, stems }
}

/** Upload a session to Drive in the background (non-blocking). */
export async function backgroundUpload(meta: StemSessionMeta, stems: Array<{ name: string; buffer: AudioBuffer }>, onProgress?: (message: string) => void): Promise<boolean> {
  try {
    const { isSignedIn, uploadStemSession } = await import('../../drive')
    if (!isSignedIn()) return false
    drive.status.value = 'syncing'
    await uploadStemSession(meta, stems, p => onProgress?.(p.message))
    drive.status.value = 'synced'
    drive.lastSync.value = Date.now()
    await refresh()
    return true
  } catch (err) {
    console.error('[drive-sync] Background upload failed:', err)
    drive.status.value = 'error'
    return false
  }
}

/** Sync a song to Drive: stem sessions upload their audio; videos upload loop states. */
export async function syncSong(song: LibrarySong): Promise<boolean> {
  if (song.source === 'stems' && song.sessionId) {
    const meta = getLocalSession(song.sessionId)
    if (!meta) return false
    const { loadStemSession } = await import('../../stems/persistence')
    const loaded = await loadStemSession(song.sessionId)
    if (!loaded?.stems.length) return false
    return backgroundUpload(loaded.meta, loaded.stems)
  }
  try {
    const { isSignedIn, uploadVideoStates } = await import('../../drive')
    if (!isSignedIn()) return false
    await uploadVideoStates(readVideoStates())
    await refresh()
    return true
  } catch { return false }
}
