// Load a song for the Practice screen: a stem session (local or Drive) or a
// YouTube video. Restores loop, speed, key, saved loops and mix exactly the
// way the original app did, and keeps saving them in the same keys.
import { effect, signal, type Signal } from '@preact/signals'
import type { StemSessionMeta } from '../../../stems/persistence'
import type { CloudSession } from '../../../drive/sync'
import type { LoopPreset, StemMixState } from '../../../stems/types'
import { alignSectionsToBars, isValidStructure } from '../../../structure/model'
import { createPracticeSession, type PracticeSession } from '../../services/practice-session'
import { createStemPlayback, type StemPlayback } from '../../services/playback'
import { getCloudSession, getLocalSession, getVideoState, openStemSession, refresh, setVideoState, findSong } from '../../services/library'
import { patch, patchMixDebounced } from '../../services/session-meta'

export type StemTrack = { name: string; buffer: AudioBuffer }

export interface StemSong {
  kind: 'stems'
  id: string
  title: string
  meta: StemSessionMeta
  stems: StemTrack[]
  playback: StemPlayback
  session: PracticeSession
  youtubeVideoId?: string
  /** Full guitar kept after a lead/rhythm split (tab sync aligns to it). */
  fullGuitar: AudioBuffer | null
  /** Bumps when stems are replaced (guitar split) so views re-read `stems`. */
  stemsVersion: Signal<number>
  /** Save the current mix (this device now, the session meta and Drive after 800 ms). */
  saveMix(): void
  dispose(): void
}

export interface YouTubeSong {
  kind: 'youtube'
  id: string
  videoId: string
  title: string
  session: PracticeSession
  /** Call once the player knows the real duration. */
  onDuration(d: number): void
  dispose(): void
}

export type LoadedSong = StemSong | YouTubeSong
export type LoadFailure = { error: 'not-found'; cloud?: CloudSession } | { error: 'failed'; message: string }
export type LoadResult = LoadedSong | LoadFailure

interface StemLoopState {
  start: number
  end: number
  isLooping: boolean
  playbackRate: number
  pitchSemitones?: number
  presets: LoopPreset[]
  stemMix?: StemMixState
}

/** Same key the legacy stem view used: hash of the session's file name. */
export function stemStateKey(fileName: string): string {
  let hash = 0
  for (let i = 0; i < fileName.length; i++) hash = ((hash << 5) - hash + fileName.charCodeAt(i)) | 0
  return 'weblooper_stem_state_' + Math.abs(hash).toString(36)
}

export const sessionDisplayName = (meta: StemSessionMeta) => meta.fileName || meta.youtubeVideoTitle || 'Stem Session'

export const youtubeIdFromSongId = (id: string) => (id.startsWith('yt-') ? id.slice(3) : null)

export async function loadSong(id: string, onProgress?: (message: string, fraction?: number) => void): Promise<LoadResult> {
  const videoId = youtubeIdFromSongId(id)
  if (videoId) return loadYouTube(id, videoId)
  return loadStems(id, onProgress)
}

async function loadStems(id: string, onProgress?: (message: string, fraction?: number) => void): Promise<LoadResult> {
  if (!getLocalSession(id) && !memorySessions.has(id)) {
    await refresh().catch(() => {})
    const cloud = getCloudSession(id)
    return { error: 'not-found', cloud }
  }
  let opened: { meta: StemSessionMeta; stems: StemTrack[] } | null
  try {
    onProgress?.('Loading stems…', 0.05)
    opened = memorySessions.get(id) ?? (await openStemSession(id, onProgress))
  } catch (err: any) {
    return { error: 'failed', message: err?.message || String(err) }
  }
  if (!opened) return { error: 'failed', message: 'The saved audio for this song couldn’t be read from this device.' }
  const meta = { ...(getLocalSession(id) ?? opened.meta) }
  const stems = opened.stems
  onProgress?.('Preparing the player…', 0.92)

  const { StemPlayer } = await import('../../../stems/stem-player')
  const player = new StemPlayer()
  player.loadStems(stems)
  const fileName = sessionDisplayName(meta)
  const key = stemStateKey(fileName)
  let saved: Partial<StemLoopState> | null = null
  try { saved = JSON.parse(localStorage.getItem(key) || 'null') } catch {}
  const duration = meta.duration || player.getDuration()
  const presets = meta.presets?.length ? [...meta.presets] : [...(saved?.presets ?? [])]
  const mix = meta.stemMix ?? saved?.stemMix
  if (mix && Object.keys(mix).length) player.applyStemMix(mix)
  const structure = meta.songStructure && isValidStructure(meta.songStructure) ? alignSectionsToBars(meta.songStructure) : undefined
  const session = createPracticeSession({
    duration,
    loopStart: saved?.start ?? 0,
    loopEnd: saved?.end ?? duration,
    isLooping: saved?.isLooping ?? false,
    rate: saved?.playbackRate ?? 1,
    pitch: saved?.pitchSemitones ?? 0,
    presets,
    structure,
  })
  player.setLoop(session.loopStart.value, session.loopEnd.value)
  player.setIsLooping(session.isLooping.value)
  await player.setPlaybackRate(session.rate.value, { immediate: true })
  if (session.pitch.value !== 0) await player.setPitch(session.pitch.value, { immediate: true })
  // Reopened with a loop on: put the playhead at the loop start (as if the section was just tapped).
  if (session.isLooping.value) player.seek(session.loopStart.value)
  const playback = createStemPlayback(player)

  // Persist the same shape as before on every change; presets also go to the session meta (and Drive).
  let lastPresets = session.presets.value
  const stopPersist = effect(() => {
    session.version.value
    const state: StemLoopState = {
      start: session.loopStart.value, end: session.loopEnd.value, isLooping: session.isLooping.value,
      playbackRate: session.rate.value, pitchSemitones: session.pitch.value, presets: session.presets.value,
      stemMix: player.getStemMix(),
    }
    try { localStorage.setItem(key, JSON.stringify(state)) } catch {}
    if (session.presets.value !== lastPresets) {
      lastPresets = session.presets.value
      meta.presets = lastPresets
      void patch(id, { presets: lastPresets })
    }
  })

  const song: StemSong = {
    kind: 'stems', id, title: meta.youtubeVideoTitle || (meta.fileName || '').replace(/^YouTube — /, '') || 'Untitled song',
    meta, stems, playback, session, youtubeVideoId: meta.youtubeVideoId,
    fullGuitar: stems.find(s => s.name === 'guitar')?.buffer ?? null,
    stemsVersion: signal(0),
    saveMix: () => {
      const state: StemLoopState = {
        start: session.loopStart.value, end: session.loopEnd.value, isLooping: session.isLooping.value,
        playbackRate: session.rate.value, pitchSemitones: session.pitch.value, presets: session.presets.value,
        stemMix: player.getStemMix(),
      }
      try { localStorage.setItem(key, JSON.stringify(state)) } catch {}
      patchMixDebounced(id, () => player.getStemMix(), mix => { meta.stemMix = mix })
    },
    dispose: () => { stopPersist(); playback.dispose() },
  }
  if (!song.fullGuitar && stems.some(s => s.name === 'guitar_lead') && !memorySessions.has(id)) {
    import('../../../stems/persistence').then(({ loadSessionStemPcm }) => loadSessionStemPcm(id, 'guitar')).then(b => { if (b) song.fullGuitar = b }).catch(() => {})
  }
  return song
}

async function loadYouTube(id: string, videoId: string): Promise<LoadResult> {
  const saved = getVideoState(videoId)
  const hasSavedLoop = saved?.start != null && saved?.end != null
  const PLACEHOLDER = 36000
  const session = createPracticeSession({
    duration: PLACEHOLDER,
    loopStart: hasSavedLoop ? saved!.start : 0,
    loopEnd: hasSavedLoop ? saved!.end : 30,
    isLooping: hasSavedLoop ? saved!.isLooping ?? false : false,
    rate: hasSavedLoop ? saved!.playbackRate ?? 1 : 1,
    presets: hasSavedLoop ? saved!.presets ?? [] : saved?.presets ?? [],
  })
  let title = saved?.title || findSong(id)?.title || `YouTube video ${videoId}`
  let ready = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const persist = () => {
    if (!ready) return
    setVideoState(videoId, {
      start: session.loopStart.value, end: session.loopEnd.value, isLooping: session.isLooping.value,
      playbackRate: session.rate.value, presets: session.presets.value, duration: session.duration.value, title,
    })
  }
  const stopPersist = effect(() => {
    session.version.value
    if (timer) clearTimeout(timer)
    timer = setTimeout(persist, 250)
  })
  const song: YouTubeSong = {
    kind: 'youtube', id, videoId, title, session,
    onDuration: (d: number) => {
      if (ready || !(d > 0)) return
      session.setDuration(d)
      if (hasSavedLoop) session.setRegion(saved!.start!, Math.min(saved!.end!, d))
      else session.setRegion(0, Math.min(30, d))
      ready = true
      persist()
    },
    dispose: () => { stopPersist(); if (timer) { clearTimeout(timer); persist() } },
  }
  if (!saved?.title) {
    fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data?.title) { title = data.title; song.title = data.title; setVideoState(videoId, { title: data.title }, { sync: false }) }
      })
      .catch(() => {})
  }
  return song
}

/** Test-only: sessions opened from memory (no OPFS round trip). */
export const memorySessions = new Map<string, { meta: StemSessionMeta; stems: StemTrack[] }>()
