// Practice controller: one object that ties the loaded song, its practice
// session and its playback together. Components call these actions; the
// effects below keep the player in step with the session.
import { batch, computed, effect, signal, type Signal } from '@preact/signals'
import type { LoopPreset } from '../../../stems/types'
import type { SongMapHandle } from '../../../structure/song-map'
import type { PracticeView } from '../../services/routes'
import type { PlaybackAdapter, YouTubePlayback } from '../../services/playback'
import { createVideoPitch, type VideoPitchController } from '../../services/video-pitch'
import { inspectorOpen } from '../../services/prefs'
import { dialogs } from '../../ui/dialogs'
import { toast } from '../../ui/kit/overlays'
import type { LoadedSong } from './load-song'

export interface PracticeController {
  song: LoadedSong
  session: LoadedSong['session']
  playback: Signal<PlaybackAdapter | null>
  view: Signal<PracticeView>
  views: PracticeView[]
  wide: Signal<boolean>
  overlayOpen: Signal<boolean>
  inspectorVisible: Signal<boolean>
  shortcutsOpen: Signal<boolean>
  videoPitch: Signal<VideoPitchController | null>
  songMap: { current: SongMapHandle | null }
  /** Views the switcher shows but can't select right now, with the reason (e.g. 3D for drum parts). */
  disabledViews: Signal<Partial<Record<PracticeView, string>>>
  /** Extra hooks registered by views (tabs focus view, etc.). */
  hooks: { focusView?: () => boolean; escape?: () => boolean; scrollToTime?: (t: number) => void }
  time: () => number
  toggle(): void
  play(): void
  pause(): void
  restart(): void
  seek(t: number): void
  seekFromTimeline(t: number): void
  setStartNow(): void
  setEndNow(): void
  toggleLoop(): void
  clearLoop(): void
  selectRange(start: number, end: number): void
  loadPreset(p: LoopPreset): void
  setRate(r: number): void
  stepRate(dir: 1 | -1): void
  setPitch(n: number): Promise<void>
  toggleInspector(): void
  setView(v: PracticeView): void
  attachYouTube(pb: YouTubePlayback | null): void
  dispose(): void
}

export function availableViews(song: LoadedSong): PracticeView[] {
  if (song.kind === 'youtube') return ['video', 'tabs3d', 'tabs2d']
  return [...(song.youtubeVideoId ? (['video'] as const) : []), 'tabs3d', 'tabs2d', 'mixer', 'lyrics']
}

const WIDE_QUERY = '(min-width: 1024px)'

/** The Practice screen currently on screen (test API, keyboard). */
export const currentPractice = signal<PracticeController | null>(null)

export function createController(song: LoadedSong, initialView: PracticeView, onViewChange: (v: PracticeView) => void): PracticeController {
  const session = song.session
  const playback = signal<PlaybackAdapter | null>(song.kind === 'stems' ? song.playback : null)
  const view = signal<PracticeView>(initialView)
  const mq = typeof matchMedia === 'function' ? matchMedia(WIDE_QUERY) : null
  const wide = signal(mq ? mq.matches : true)
  const overlayOpen = signal(false)
  const onMq = () => { wide.value = !!mq?.matches; if (wide.value) overlayOpen.value = false }
  mq?.addEventListener?.('change', onMq)
  const inspectorVisible = computed(() => (wide.value ? inspectorOpen.value : overlayOpen.value))
  const shortcutsOpen = signal(false)
  const videoPitch = signal<VideoPitchController | null>(null)
  const songMap: { current: SongMapHandle | null } = { current: null }
  const hooks: PracticeController['hooks'] = {}
  const disabledViews = signal<Partial<Record<PracticeView, string>>>({})

  const time = () => playback.value?.getTime() ?? 0
  const pb = () => playback.value

  // Keep the player's loop in step with the session.
  const stopLoop = effect(() => {
    const p = playback.value
    const s = session.loopStart.value, e = session.loopEnd.value, on = session.isLooping.value
    p?.setLoop(s, e, on)
    songMap.current?.setLoop()
  })
  const stopRate = effect(() => {
    const p = playback.value
    const r = session.rate.value
    if (!p) return
    p.setRate(r)
    songMap.current?.setRate(r)
    void videoPitch.peek()?.onRateChange(r)
  })
  const stopPitch = effect(() => {
    const p = playback.value
    const n = session.pitch.value
    if (p?.kind === 'stems') void p.setPitch(n)
  })
  // Section label for the summary strip comes from the Song Map selection.
  const stopLabel = effect(() => {
    session.loopStart.value; session.loopEnd.value; session.isLooping.value; session.structure.value
    session.sectionLabel.value = songMap.current?.getSelectionLabel() ?? null
  })

  /** Looping with the playhead outside the loop (e.g. a reopened song at 0:00): start at the loop start. */
  const enterLoop = () => {
    const p = pb()
    if (!p || !session.isLooping.value) return
    const t = p.getTime(), s = session.loopStart.value, e = session.loopEnd.value
    if (t < s - 0.05 || t >= e - 0.05) p.seek(s)
  }

  const ctl: PracticeController = {
    song, session, playback, view, views: availableViews(song), wide, overlayOpen, inspectorVisible, shortcutsOpen, videoPitch, songMap, hooks, disabledViews,
    time,
    toggle: () => {
      const p = pb()
      if (!p) return
      if (p.playing.value) p.pause()
      else { enterLoop(); p.play() }
    },
    play: () => { enterLoop(); pb()?.play() },
    pause: () => pb()?.pause(),
    restart: () => pb()?.restart(),
    seek: t => pb()?.seek(Math.max(0, Math.min(t, session.duration.value))),
    seekFromTimeline: t => {
      let to = Math.max(0, Math.min(t, session.duration.value))
      if (session.isLooping.value) to = Math.max(session.loopStart.value, Math.min(to, session.loopEnd.value))
      pb()?.seek(to)
    },
    setStartNow: () => session.setStartAt(time()),
    setEndNow: () => session.setEndAt(time()),
    toggleLoop: () => session.toggleLoop(),
    clearLoop: () => {
      session.clearLoop()
      pb()?.seek(0)
    },
    selectRange: (start, end) => {
      const wasPlaying = !!pb()?.playing.value
      session.selectRange(start, end)
      session.sectionLabel.value = songMap.current?.getSelectionLabel() ?? null
      pb()?.seek(session.loopStart.value)
      if (wasPlaying && !pb()?.playing.value) pb()?.play()
      hooks.scrollToTime?.(session.loopStart.value)
    },
    loadPreset: p => {
      session.loadPreset(p)
      pb()?.seek(session.loopStart.value)
      setTimeout(() => pb()?.play(), song.kind === 'youtube' ? 40 : 0)
      hooks.scrollToTime?.(session.loopStart.value)
    },
    setRate: r => { if (!pb()?.isRateLocked()) session.setRate(r) },
    stepRate: dir => { if (!pb()?.isRateLocked()) session.stepRate(dir) },
    setPitch: async n => {
      const p = pb()
      if (song.kind === 'stems') {
        if (p?.isRateLocked()) return
        session.setPitch(n)
        return
      }
      const vp = videoPitch.value
      if (!vp) { toast({ message: 'Wait for the video to load, then change the key.', tone: 'orange' }); return }
      session.setPitch(n)
      await vp.setPitch(session.pitch.value)
      if (vp.pitch.value !== session.pitch.value) session.setPitch(vp.pitch.value)
    },
    toggleInspector: () => {
      if (wide.value) inspectorOpen.value = !inspectorOpen.value
      else overlayOpen.value = !overlayOpen.value
    },
    setView: v => {
      if (!ctl.views.includes(v) || view.value === v) return
      view.value = v
      onViewChange(v)
    },
    attachYouTube: yt => {
      batch(() => {
        playback.value = yt
        videoPitch.value?.dispose()
        videoPitch.value = yt
          ? createVideoPitch({
              playback: yt,
              videoId: (song as { videoId: string }).videoId,
              getRate: () => session.rate.value,
              requestRecordingConsent: async () => (await dialogs.confirm({
                title: 'Record this video’s audio?',
                message: 'Changing key needs a one-time recording of this video’s audio. It plays the video once from the start; choose this tab and allow audio when asked. After that, any key change is instant.',
                confirmLabel: 'Record',
              })).ok,
              onError: m => toast({ message: m, tone: 'red' }),
            })
          : null
      })
    },
    dispose: () => {
      stopLoop(); stopRate(); stopPitch(); stopLabel()
      mq?.removeEventListener?.('change', onMq)
      videoPitch.value?.dispose()
    },
  }
  return ctl
}
