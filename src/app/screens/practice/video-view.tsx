// Video view. YouTube songs own the player here; stem songs that came from
// YouTube show a muted video that follows the stems (within 0.25 s).
import { effect } from '@preact/signals'
import { Widget } from '../../ui/mount-widget'
import { createYouTubePlayback, type YouTubePlayback } from '../../services/playback'
import { toast } from '../../ui/kit/overlays'
import type { PracticeController } from './controller'

const YT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
const nearestRate = (r: number) => YT_RATES.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a), 1)

function fit16x9(host: HTMLElement, frame: HTMLElement) {
  const apply = () => {
    const w = host.clientWidth, h = host.clientHeight
    if (!w || !h) return
    const width = Math.min(w, (h * 16) / 9)
    frame.style.width = `${Math.floor(width)}px`
    frame.style.height = `${Math.floor((width * 9) / 16)}px`
  }
  apply()
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null
  ro?.observe(host)
  return () => ro?.disconnect()
}

function showError(host: HTMLElement, videoId: string, message: string) {
  host.querySelector('.wl-video__error')?.remove()
  const box = document.createElement('div')
  box.className = 'wl-video__error'
  box.innerHTML = `<h3>This video can’t play here</h3><p></p><a class="wl-btn wl-btn--secondary wl-btn--md" target="_blank" rel="noopener noreferrer">Open on YouTube</a>`
  box.querySelector('p')!.textContent = message
  box.querySelector('a')!.href = `https://www.youtube.com/watch?v=${videoId}`
  host.appendChild(box)
}

function mountVideo(host: HTMLElement, ctl: PracticeController) {
  host.classList.add('wl-video')
  const frame = document.createElement('div')
  frame.className = 'wl-video__frame'
  frame.dataset.role = 'video-frame'
  host.appendChild(frame)
  const stopFit = fit16x9(host, frame)
  const song = ctl.song
  const disposers: Array<() => void> = [stopFit]

  if (song.kind === 'youtube') {
    const yt: YouTubePlayback = createYouTubePlayback(frame, song.videoId, {
      onReady: d => { song.onDuration(d); ctl.attachYouTube(yt) },
      onError: m => { toast({ message: m, tone: 'red' }); showError(host, song.videoId, m) },
    })
    ;(window as any).__weblooperYouTubePlayback = yt
    disposers.push(() => { ctl.attachYouTube(null); yt.dispose() })
  } else if (song.youtubeVideoId) {
    // Muted follower: mirrors the stems, never drives them.
    const stems = song.playback
    const follower = createYouTubePlayback(frame, song.youtubeVideoId, { muted: true, onError: m => showError(host, song.youtubeVideoId!, m) })
    disposers.push(effect(() => {
      const playing = stems.playing.value
      if (!follower.ready.value) return
      if (playing) follower.play(); else follower.pause()
    }))
    disposers.push(effect(() => {
      const r = ctl.session.rate.value
      if (follower.ready.value) follower.setRate(nearestRate(r))
    }))
    const timer = setInterval(() => {
      if (!follower.ready.value) return
      const t = stems.getTime()
      if (Math.abs(follower.getTime() - t) > 0.25) follower.seek(t)
    }, 250)
    disposers.push(() => clearInterval(timer), () => follower.dispose())
  }
  return { destroy: () => disposers.forEach(d => d()) }
}

export function VideoView({ ctl }: { ctl: PracticeController }) {
  return <Widget mount={mountVideo} props={ctl} class="wl-video-host" data-view="video" />
}
