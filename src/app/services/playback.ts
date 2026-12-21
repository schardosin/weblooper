// One playback interface for both song kinds. The Practice screen talks to a
// PlaybackAdapter and never cares whether stems or a YouTube player play.
import { signal, type Signal } from '@preact/signals'
import type { StemPlayer } from '../../stems/stem-player'

export interface PlaybackAdapter {
  kind: 'stems' | 'youtube'
  time: Signal<number>
  playing: Signal<boolean>
  duration: Signal<number>
  /** Speed/key change in progress (stems re-process audio). */
  stretching: Signal<{ active: boolean; pending: boolean; progress: number | null }>
  ready: Signal<boolean>
  play(): void
  pause(): void
  toggle(): void
  seek(t: number): void
  /** Restart from the loop start when looping, otherwise from 0, and play. */
  restart(): void
  setLoop(start: number, end: number, on: boolean): void
  setRate(r: number): void
  setPitch(n: number): Promise<void>
  isRateLocked(): boolean
  getTime(): number
  dispose(): void
}

declare global {
  interface Window {
    __currentStemTime?: number
    YT: any
    __weblooperTestHooks?: Record<string, any>
  }
}

// ---------------------------------------------------------------------------
// Stems
// ---------------------------------------------------------------------------

export interface StemPlayback extends PlaybackAdapter {
  kind: 'stems'
  player: StemPlayer
}

export function createStemPlayback(player: StemPlayer): StemPlayback {
  const time = signal(player.getCurrentTime())
  const playing = signal(player.isCurrentlyPlaying())
  const duration = signal(player.getDuration())
  const stretching = signal<{ active: boolean; pending: boolean; progress: number | null }>({ active: false, pending: false, progress: null })
  const ready = signal(true)

  const unsub = player.on(ev => {
    if (ev.type === 'time') {
      time.value = ev.time
      window.__currentStemTime = ev.time
    } else if (ev.type === 'play' || ev.type === 'pause' || ev.type === 'ended') {
      playing.value = player.isCurrentlyPlaying()
    } else if (ev.type === 'stretching') {
      stretching.value = ev.active
        ? { active: true, pending: ev.phase === 'pending', progress: ev.progress ?? null }
        : { active: false, pending: false, progress: null }
    }
  })

  return {
    kind: 'stems',
    player,
    time, playing, duration, stretching, ready,
    play: () => player.play(),
    pause: () => player.pause(),
    toggle: () => player.togglePlayPause(),
    seek: t => player.seek(Math.max(0, Math.min(t, duration.value))),
    restart: () => player.restart(),
    setLoop: (start, end, on) => {
      player.setLoop(start, end)
      player.setIsLooping(on)
    },
    setRate: r => { if (!player.isPlaybackRateLocked()) void player.setPlaybackRate(r) },
    setPitch: n => (player.isPlaybackRateLocked() ? Promise.resolve() : player.setPitch(n)),
    isRateLocked: () => player.isPlaybackRateLocked(),
    getTime: () => player.getCurrentTime(),
    dispose: () => { unsub(); player.dispose() },
  }
}

// ---------------------------------------------------------------------------
// YouTube
// ---------------------------------------------------------------------------

const YT_PLAYING = 1
const YT_ENDED = 0

export interface YouTubePlayback extends PlaybackAdapter {
  kind: 'youtube'
  /** The underlying YT.Player (or the test fake). */
  getPlayer(): any
  /** Called when the video ends (used by audio capture). */
  onEnded(cb: (() => void) | null): void
  setMuted(muted: boolean): void
  setVolume(v: number): void
  getVolume(): number
  isMuted(): boolean
  /** Temporarily stop the loop monitor (e.g. while recording the full video). */
  suspendLoop(suspended: boolean): void
}

function waitForYT(timeoutMs = 15000): Promise<any> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      if (window.YT?.Player) return resolve(window.YT)
      if (Date.now() - started > timeoutMs) return reject(new Error('The YouTube player could not load. Check your connection.'))
      setTimeout(check, 100)
    }
    check()
  })
}

export function createYouTubePlayback(
  el: HTMLElement,
  videoId: string,
  opts: { onReady?: (duration: number) => void; onError?: (message: string) => void; muted?: boolean } = {},
): YouTubePlayback {
  const time = signal(0)
  const playing = signal(false)
  const duration = signal(0)
  const stretching = signal({ active: false, pending: false, progress: null as number | null })
  const ready = signal(false)
  let player: any = null
  let monitor: ReturnType<typeof setInterval> | null = null
  let loop = { start: 0, end: 0, on: false }
  let loopSuspended = false
  let endedCb: (() => void) | null = null
  let disposed = false
  let pendingRate: number | null = null

  const seek = (t: number) => {
    if (!player || !ready.value) return
    try { player.seekTo(t, true) } catch {}
    time.value = t
  }

  const startMonitor = () => {
    if (monitor) clearInterval(monitor)
    monitor = setInterval(() => {
      if (!player || !ready.value) return
      try {
        const t = player.getCurrentTime() || 0
        time.value = t
        if (!loopSuspended && loop.on && loop.end > loop.start && t >= loop.end - 0.08) seek(loop.start)
      } catch {}
    }, 80)
  }

  const finishSetup = () => {
    if (disposed) return
    const d = player?.getDuration?.() || 0
    if (d <= 1) { setTimeout(finishSetup, 180); return }
    duration.value = d
    ready.value = true
    if (pendingRate != null) { try { player.setPlaybackRate(pendingRate) } catch {} }
    if (opts.muted) { try { player.mute?.() } catch {} }
    startMonitor()
    opts.onReady?.(d)
  }

  const onStateChange = (event: any) => {
    const state = event?.data
    if (state === YT_ENDED) {
      if (loop.on && !loopSuspended) {
        seek(loop.start)
        setTimeout(() => player?.playVideo?.(), 60)
      }
      const cb = endedCb
      endedCb = null
      cb?.()
    }
    playing.value = state === YT_PLAYING
  }

  const host = document.createElement('div')
  host.className = 'wl-yt-host'
  el.appendChild(host)

  const factory = window.__weblooperTestHooks?.youtubePlayer as ((el: HTMLElement, cfg: any) => any) | undefined
  const config = {
    videoId,
    width: '100%',
    height: '100%',
    playerVars: { autoplay: 0, controls: 1, modestbranding: 1, rel: 0, fs: 1, playsinline: 1 },
    events: {
      onReady: () => finishSetup(),
      onStateChange,
      onError: (e: any) => opts.onError?.(`YouTube can't play this video (error ${e?.data ?? 'unknown'}). It may be private, removed or blocked from embedding.`),
    },
  }

  if (factory) {
    player = factory(host, config)
  } else {
    waitForYT().then(YT => {
      if (disposed) return
      player = new YT.Player(host, config)
    }).catch(err => opts.onError?.(err.message))
  }

  return {
    kind: 'youtube',
    time, playing, duration, stretching, ready,
    getPlayer: () => player,
    play: () => { try { player?.playVideo?.() } catch {} },
    pause: () => { try { player?.pauseVideo?.() } catch {} },
    toggle: () => {
      if (!player || !ready.value) return
      try { player.getPlayerState() === YT_PLAYING ? player.pauseVideo() : player.playVideo() } catch {}
    },
    seek,
    restart: () => {
      if (!ready.value) return
      seek(loop.on ? loop.start : 0)
      setTimeout(() => player?.playVideo?.(), 30)
    },
    setLoop: (start, end, on) => {
      const wasOn = loop.on
      loop = { start, end, on }
      if (on && ready.value) {
        const t = player?.getCurrentTime?.() ?? 0
        if ((!wasOn && (t < start || t >= end)) || t < start - 0.25 || t > end) seek(start)
      }
    },
    setRate: r => {
      pendingRate = r
      if (player && ready.value) { try { player.setPlaybackRate(r) } catch {} }
    },
    setPitch: () => Promise.resolve(),
    isRateLocked: () => false,
    getTime: () => { try { return player?.getCurrentTime?.() ?? time.value } catch { return time.value } },
    onEnded: cb => { endedCb = cb },
    setMuted: m => { try { m ? player?.mute?.() : player?.unMute?.() } catch {} },
    setVolume: v => { try { player?.setVolume?.(v) } catch {} },
    getVolume: () => { try { return player?.getVolume?.() ?? 100 } catch { return 100 } },
    isMuted: () => { try { return !!player?.isMuted?.() } catch { return false } },
    suspendLoop: s => { loopSuspended = s },
    dispose: () => {
      disposed = true
      if (monitor) clearInterval(monitor)
      try { player?.destroy?.() } catch {}
      host.remove()
    },
  }
}
