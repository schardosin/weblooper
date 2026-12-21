// Key change for YouTube songs (no stems): record the video's audio once,
// pitch-shift it locally, cache it (OPFS + Drive) and play it in sync with a
// muted video. Same pipeline and cache layout as the original app.
import { signal } from '@preact/signals'
import type { YouTubePlayback } from './playback'

export interface VideoPitchDeps {
  playback: YouTubePlayback
  videoId: string
  getRate: () => number
  /** Ask the user before recording the full video once. */
  requestRecordingConsent: () => Promise<boolean>
  onProgress?: (message: string, fraction?: number) => void
  onError?: (message: string) => void
}

export type VideoPitchController = ReturnType<typeof createVideoPitch>

async function decodeOpus(opus: ArrayBuffer): Promise<AudioBuffer> {
  const ctx = new AudioContext()
  try { return await ctx.decodeAudioData(opus.slice(0)) } finally { try { await ctx.close() } catch {} }
}

export function createVideoPitch(deps: VideoPitchDeps) {
  const { playback, videoId } = deps
  const pitch = signal(0)
  const busy = signal<string | null>(null)
  let rawBuffer: AudioBuffer | null = null
  let ctx: AudioContext | null = null
  let source: AudioBufferSourceNode | null = null
  let syncTimer: ReturnType<typeof setInterval> | null = null
  let generation = 0

  function stopPlayback() {
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null }
    if (source) { try { source.stop() } catch {} source = null }
    if (ctx) { try { void ctx.close() } catch {} ctx = null }
  }

  /** Play a pre-stretched buffer synced to the (muted) video, correcting drift > 0.15 s. */
  function startPlayback(buffer: AudioBuffer) {
    stopPlayback()
    playback.setMuted(true)
    const audio = new AudioContext()
    ctx = audio
    const rate = deps.getRate()
    const toBuffer = (t: number) => (Math.abs(rate - 1) < 0.01 ? t : t / rate)
    const toLogical = (t: number) => (Math.abs(rate - 1) < 0.01 ? t : t * rate)
    let startCtx = audio.currentTime
    let startLogical = 0
    const restartFrom = (logical: number) => {
      if (source) { try { source.stop() } catch {} }
      const s = audio.createBufferSource()
      s.buffer = buffer
      s.connect(audio.destination)
      s.start(0, Math.max(0, Math.min(toBuffer(logical), buffer.duration - 0.01)))
      source = s
      startCtx = audio.currentTime
      startLogical = logical
    }
    if (playback.playing.value) restartFrom(playback.getTime())
    syncTimer = setInterval(() => {
      if (!ctx) return
      try {
        const isPlaying = playback.playing.value
        if (isPlaying && audio.state === 'suspended') { void audio.resume(); restartFrom(playback.getTime()) }
        else if (!isPlaying && audio.state === 'running') void audio.suspend()
        if (isPlaying && !source) restartFrom(playback.getTime())
        if (isPlaying && source) {
          const yt = playback.getTime()
          const pos = startLogical + toLogical(audio.currentTime - startCtx)
          if (Math.abs(yt - pos) > 0.15) restartFrom(yt)
        }
      } catch {}
    }, 100)
  }

  async function ensureRaw(): Promise<void> {
    if (rawBuffer) return
    try {
      const { loadRawAudio } = await import('../../audio/pitch-cache')
      const opus = await loadRawAudio(videoId)
      if (opus) rawBuffer = await decodeOpus(opus)
    } catch (err) {
      console.warn('[pitch] Failed to load raw buffer for speed changes:', err)
    }
  }

  async function playShifted(shifted: AudioBuffer, semitones: number) {
    const rate = deps.getRate()
    if (Math.abs(rate - 1) >= 0.01) {
      await ensureRaw()
      const { timeStretch } = await import('../../audio/time-stretch')
      startPlayback(rawBuffer ? timeStretch(rawBuffer, rate, semitones) : timeStretch(shifted, rate, 0))
    } else {
      void ensureRaw()
      startPlayback(shifted)
    }
    pitch.value = semitones
  }

  async function generate(semitones: number, raw: AudioBuffer) {
    rawBuffer = raw
    deps.onProgress?.('Changing key…')
    const { timeStretch } = await import('../../audio/time-stretch')
    const { encodeToOpusWebM } = await import('../../audio/opus-encoder')
    const { savePitchedAudio } = await import('../../audio/pitch-cache')
    const shifted = timeStretch(raw, 1.0, semitones)
    const opus = await encodeToOpusWebM(shifted, { bitrate: 128_000 })
    await savePitchedAudio(videoId, semitones, opus)
    import('../../drive').then(({ isSignedIn, uploadPitchedAudio }) => {
      if (isSignedIn()) uploadPitchedAudio(videoId, semitones, opus).catch(err => console.warn('[pitch] Background pitch upload failed:', err))
    }).catch(() => {})
    const rate = deps.getRate()
    startPlayback(Math.abs(rate - 1) >= 0.01 ? timeStretch(raw, rate, semitones) : shifted)
    pitch.value = semitones
  }

  /** Record the full video once through tab audio capture. */
  async function record(): Promise<AudioBuffer | null> {
    const duration = playback.duration.value
    if (!(duration > 0)) { deps.onError?.('Play the video for a moment first, then try again.'); return null }
    const abort = new AbortController()
    const prevVolume = playback.getVolume()
    const prevMuted = playback.isMuted()
    playback.suspendLoop(true)
    playback.onEnded(() => abort.abort())
    const restore = () => {
      playback.onEnded(null)
      playback.suspendLoop(false)
      playback.pause()
      playback.setMuted(prevMuted)
      playback.setVolume(prevVolume)
    }
    try {
      const { captureTabAudio } = await import('../../youtube/tab-audio-capture')
      const result = await captureTabAudio({
        durationSeconds: duration,
        signal: abort.signal,
        onPermissionGranted: async () => {
          playback.setMuted(false)
          playback.setVolume(100)
          playback.seek(0)
          playback.setRate(1)
          playback.play()
          await new Promise(r => setTimeout(r, 450))
        },
        onProgress: info => deps.onProgress?.(info.phase === 'processing' ? 'Processing recording…' : info.message, info.percent != null ? info.percent / 100 : undefined),
      })
      restore()
      playback.setRate(deps.getRate())
      return result.buffer
    } catch (err: any) {
      restore()
      if (err?.message?.includes('cancelled') || err?.message?.includes('abort')) return null
      deps.onError?.(`Couldn't record the audio: ${err?.message || err}`)
      return null
    }
  }

  /** Change the key (semitones). 0 returns to the video's own audio. */
  async function setPitch(semitones: number): Promise<void> {
    const gen = ++generation
    if (semitones === 0) {
      stopPlayback()
      rawBuffer = null
      pitch.value = 0
      playback.setMuted(false)
      return
    }
    busy.value = 'Changing key…'
    try {
      const cache = await import('../../audio/pitch-cache')
      if (cache.hasPitchedAudio(videoId, semitones)) {
        const opus = await cache.loadPitchedAudio(videoId, semitones)
        if (opus && gen === generation) { await playShifted(await decodeOpus(opus), semitones); return }
      }
      try {
        const d = await import('../../drive')
        if (d.isSignedIn()) {
          const entry = d.getPitchCacheEntry(videoId)
          if (entry?.generatedKeys.includes(semitones)) {
            deps.onProgress?.('Downloading key change from Google Drive…')
            const opus = await d.downloadPitchedAudio(videoId, semitones)
            if (opus && gen === generation) {
              await cache.savePitchedAudio(videoId, semitones, opus)
              await playShifted(await decodeOpus(opus), semitones)
              return
            }
          }
          if (!cache.hasRawAudio(videoId) && entry?.hasRaw) {
            const raw = await d.downloadPitchRawAudio(videoId)
            if (raw && gen === generation) {
              await cache.saveRawAudio(videoId, raw, entry.duration)
              await generate(semitones, await decodeOpus(raw))
              return
            }
          }
        }
      } catch (err) {
        console.warn('[pitch] Drive check failed, falling back to local:', err)
      }
      if (cache.hasRawAudio(videoId)) {
        const raw = await cache.loadRawAudio(videoId)
        if (raw && gen === generation) { await generate(semitones, await decodeOpus(raw)); return }
      }
      busy.value = null
      if (!(await deps.requestRecordingConsent())) return
      busy.value = 'Recording…'
      const raw = await record()
      if (!raw || gen !== generation) return
      const { encodeToOpusWebM } = await import('../../audio/opus-encoder')
      const rawOpus = await encodeToOpusWebM(raw, { bitrate: 128_000 })
      await cache.saveRawAudio(videoId, rawOpus, raw.duration)
      import('../../drive').then(({ isSignedIn, uploadPitchRawAudio }) => {
        if (isSignedIn()) uploadPitchRawAudio(videoId, rawOpus, raw.duration).catch(err => console.warn('[pitch] Background raw upload failed:', err))
      }).catch(() => {})
      await generate(semitones, raw)
    } catch (err: any) {
      console.error('[pitch] Key change failed:', err)
      deps.onError?.(`Couldn't change the key: ${err?.message || err}`)
    } finally {
      if (gen === generation) busy.value = null
    }
  }

  /** Speed changed while a key change is active: re-stretch for the new tempo. */
  async function onRateChange(rate: number) {
    if (pitch.value === 0 || !rawBuffer) return
    const gen = ++generation
    busy.value = 'Adjusting speed…'
    try {
      await new Promise(r => setTimeout(r, 0))
      if (gen !== generation) return
      const { timeStretch } = await import('../../audio/time-stretch')
      const stretched = timeStretch(rawBuffer, Math.abs(rate - 1) >= 0.01 ? rate : 1.0, pitch.value)
      if (gen !== generation) return
      startPlayback(stretched)
    } catch (err) {
      console.error('[pitch] Failed to re-stretch audio:', err)
    } finally {
      if (gen === generation) busy.value = null
    }
  }

  return {
    pitch, busy, setPitch, onRateChange,
    dispose: () => { generation++; stopPlayback() },
  }
}
