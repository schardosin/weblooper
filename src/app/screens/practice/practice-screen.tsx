// Practice screen: one screen for YouTube songs, YouTube songs with stems,
// and audio files with stems.
import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { effect } from '@preact/signals'
import { AppToolbar, setCommandTarget } from '../../shell'
import { Button, ProgressBar, cx } from '../../ui/kit/controls'
import { EmptyState, Skeleton } from '../../ui/kit/layout'
import { toast } from '../../ui/kit/overlays'
import { navigate, type PracticeView } from '../../services/routes'
import { lastPracticeView, setLastPracticeView } from '../../services/prefs'
import { downloadCloudSession } from '../../services/library'
import { captureYouTube, runBrowserSeparation } from '../../services/separation-jobs'
import type { Command } from '../../services/keymap'
import type { YouTubePlayback } from '../../services/playback'
import { loadSong, type LoadResult, type LoadedSong } from './load-song'
import { availableViews, createController, currentPractice, type PracticeController } from './controller'
import { TopBar } from './top-bar'
import { Timeline } from './timeline'
import { Inspector, InspectorStrip } from './inspector'
import { Transport } from './transport'
import { VideoView } from './video-view'
import { ShortcutsSheet } from './shortcuts-sheet'
import { pendingYouTubeCapture } from '../separate-sheet'
import { views as viewRegistry } from './views'
import './practice.css'

function defaultView(song: LoadedSong, requested?: PracticeView): PracticeView {
  const views = availableViews(song)
  if (requested && views.includes(requested)) return requested
  const last = lastPracticeView(song.id) as PracticeView | null
  if (last && views.includes(last)) return last
  if (song.kind === 'stems' && song.meta.tabSheet) {
    let saved: string | null = null
    try { saved = localStorage.getItem('weblooper_tab_display') } catch {}
    return saved === '2d' ? 'tabs2d' : 'tabs3d'
  }
  if (song.kind === 'stems') return 'mixer'
  return 'video'
}

function handleCommand(ctl: PracticeController, cmd: Command): boolean | void {
  const s = ctl.session
  switch (cmd.type) {
    case 'toggle-play': ctl.toggle(); return
    case 'restart': ctl.restart(); return
    case 'seek-by': ctl.seek(ctl.time() + cmd.seconds); return
    case 'set-start': ctl.setStartNow(); return
    case 'set-end': ctl.setEndNow(); return
    case 'toggle-loop': ctl.toggleLoop(); return
    case 'set-rate': ctl.setRate(cmd.rate); return
    case 'step-rate': ctl.stepRate(cmd.dir); return
    case 'section':
      if (!ctl.songMap.current || !s.structure.value?.sections.length) return false
      ctl.songMap.current.step(cmd.dir, cmd.extend)
      return
    case 'toggle-inspector': ctl.toggleInspector(); return
    case 'focus-view':
      if (!ctl.views.includes('tabs3d')) return false
      if (ctl.view.value !== 'tabs3d') ctl.setView('tabs3d')
      setTimeout(() => ctl.hooks.focusView?.(), 0)
      return
    case 'shortcuts': ctl.shortcutsOpen.value = true; return
    case 'escape':
      if (ctl.overlayOpen.value) { ctl.overlayOpen.value = false; return }
      if (ctl.hooks.escape?.()) return
      return false
  }
}

function useYouTubeCapture(ctl: PracticeController) {
  useEffect(() => effect(() => {
    const req = pendingYouTubeCapture.value
    const song = ctl.song
    const adapter = ctl.playback.value
    if (!req || song.kind !== 'youtube' || req.videoId !== song.videoId || !adapter || adapter.kind !== 'youtube' || !adapter.ready.value) return
    const pb = adapter as YouTubePlayback
    pendingYouTubeCapture.value = null
    if (ctl.view.value !== 'video') ctl.setView('video')
    const prevRate = ctl.session.rate.value
    const prevLoop = ctl.session.isLooping.value
    const prevVolume = pb.getVolume(), prevMuted = pb.isMuted()
    let volumeLock: ReturnType<typeof setInterval> | null = null
    const restore = () => {
      if (volumeLock) { clearInterval(volumeLock); volumeLock = null }
      pb.suspendLoop(false)
      pb.pause()
      pb.seek(0)
      pb.setMuted(prevMuted)
      pb.setVolume(prevVolume)
      pb.setRate(prevRate)
      ctl.session.setLooping(prevLoop)
    }
    const job = captureYouTube(song.videoId, song.title, pb.duration.value, {
      startPlayback: async () => {
        pb.suspendLoop(true)
        pb.setMuted(false)
        pb.setVolume(100)
        pb.seek(0)
        pb.setRate(1)
        pb.play()
        volumeLock = setInterval(() => { pb.setMuted(false); pb.setVolume(100) }, 1200)
        await new Promise(r => setTimeout(r, 450))
      },
      restore,
      onEnded: cb => pb.onEnded(cb),
    })
    void job.done.then(res => {
      const mix = res?.stems?.[0]?.buffer
      if (!mix) return
      runBrowserSeparation({ buffer: mix, fileName: `YouTube — ${song.title}`, duration: mix.duration, youtubeVideoId: song.videoId, youtubeVideoTitle: song.title }, song.title)
    })
  }), [ctl])
}

function Ready({ ctl }: { ctl: PracticeController }) {
  const [visited, setVisited] = useState<Set<PracticeView>>(() => new Set([ctl.view.value]))
  const view = ctl.view.value
  useEffect(() => { setVisited(v => (v.has(view) ? v : new Set([...v, view]))) }, [view])
  useEffect(() => {
    currentPractice.value = ctl
    setCommandTarget((cmd: Command) => handleCommand(ctl, cmd))
    return () => { setCommandTarget(null); if (currentPractice.value === ctl) currentPractice.value = null }
  }, [ctl])
  useYouTubeCapture(ctl)

  const docked = ctl.wide.value && ctl.inspectorVisible.value
  const overlay = !ctl.wide.value && ctl.overlayOpen.value
  const disabledViews = ctl.disabledViews.value
  const renderView = (v: PracticeView): ComponentChildren => {
    if (v === 'video') return <VideoView ctl={ctl} />
    const View = viewRegistry[v]
    return View ? <View ctl={ctl} /> : null
  }
  // Tabs 3D/2D share one tab view; mount it once for either.
  const shown = ctl.views.filter(v => visited.has(v) || v === view)
  const tabsKey = (v: PracticeView) => (v === 'tabs3d' || v === 'tabs2d' ? 'tabs' : v)
  const mounted = Array.from(new Set(shown.map(tabsKey)))
  return (
    <div class={cx('wl-practice', docked && 'has-inspector', overlay && 'has-overlay')} data-screen="practice" data-song-id={ctl.song.id} data-view={view}>
      <TopBar ctl={ctl} disabledViews={disabledViews} />
      <div class="wl-practice__map"><Timeline ctl={ctl} /></div>
      <div class="wl-practice__main">
        <div class="wl-practice__stage" data-role="stage">
          {mounted.map(key => {
            const active = tabsKey(view) === key
            const v = key === 'tabs' ? (view === 'tabs2d' || view === 'tabs3d' ? view : 'tabs3d') : (key as PracticeView)
            return <section key={key} class={cx('wl-view', active && 'is-active')} data-view-panel={key} hidden={!active} aria-hidden={active ? undefined : 'true'}>{renderView(v)}</section>
          })}
          {overlay && (
            <div class="wl-inspector-overlay" data-role="inspector-overlay">
              <Inspector ctl={ctl} onClose={() => { ctl.overlayOpen.value = false }} />
            </div>
          )}
        </div>
        {docked && <Inspector ctl={ctl} onClose={() => ctl.toggleInspector()} />}
      </div>
      {!ctl.inspectorVisible.value && <div class="wl-practice__strip"><InspectorStrip ctl={ctl} /></div>}
      <Transport ctl={ctl} />
      <ShortcutsSheet open={ctl.shortcutsOpen.value} onClose={() => { ctl.shortcutsOpen.value = false }} />
    </div>
  )
}

type State =
  | { phase: 'loading'; message: string; fraction?: number }
  | { phase: 'ready'; ctl: PracticeController }
  | { phase: 'missing'; result: Extract<LoadResult, { error: 'not-found' }> }
  | { phase: 'error'; message: string }

export function PracticeScreen({ id, view }: { id: string; view?: PracticeView }) {
  const [state, setState] = useState<State>({ phase: 'loading', message: 'Loading…' })
  const [attempt, setAttempt] = useState(0)
  const [downloading, setDownloading] = useState<{ message: string; fraction?: number } | null>(null)
  const ctlRef = useRef<PracticeController | null>(null)
  const viewRef = useRef(view)
  viewRef.current = view

  useEffect(() => {
    let cancelled = false
    let loaded: LoadedSong | null = null
    setState({ phase: 'loading', message: 'Loading…' })
    void loadSong(id, (message, fraction) => { if (!cancelled) setState({ phase: 'loading', message, fraction }) }).then(res => {
      if (cancelled) { if ('kind' in res) res.dispose(); return }
      if ('error' in res) {
        setState(res.error === 'not-found' ? { phase: 'missing', result: res } : { phase: 'error', message: res.message })
        return
      }
      loaded = res
      const initial = defaultView(res, viewRef.current)
      const ctl = createController(res, initial, v => {
        setLastPracticeView(res.id, v)
        navigate({ name: 'song', id: res.id, view: v }, { replace: true })
      })
      ctlRef.current = ctl
      if (viewRef.current !== initial) navigate({ name: 'song', id: res.id, view: initial }, { replace: true })
      setState({ phase: 'ready', ctl })
    })
    return () => {
      cancelled = true
      ctlRef.current?.dispose()
      ctlRef.current = null
      loaded?.dispose()
    }
  }, [id, attempt])

  // Route view changes (Back/Forward within the song) update the switcher.
  useEffect(() => {
    const ctl = ctlRef.current
    if (ctl && view && ctl.views.includes(view) && ctl.view.value !== view) ctl.view.value = view
  }, [view])

  if (state.phase === 'ready') return <Ready ctl={state.ctl} />

  return (
    <div class="wl-screen wl-practice-state" data-screen="practice" data-song-id={id} data-state={state.phase}>
      <AppToolbar />
      {state.phase === 'loading' && (
        <div class="wl-practice-loading" aria-busy="true">
          <div class="wl-practice-loading__skel"><Skeleton height={44} radius={10} /><Skeleton height={36} radius={10} /><Skeleton class="wl-practice-loading__stage" radius={14} /></div>
          <div class="wl-practice-loading__msg"><span data-role="loading-message">{state.message}{state.fraction != null ? ` ${Math.round(state.fraction * 100)}%` : ''}</span><ProgressBar value={state.fraction ?? null} label="Loading" /></div>
        </div>
      )}
      {state.phase === 'missing' && (
        state.result.cloud ? (
          <EmptyState icon="cloud" title="This song isn’t on this device" text={downloading ? downloading.message : 'It’s saved in your Google Drive. Download it to practice here.'}
            actions={downloading
              ? <div class="wl-practice-dl"><ProgressBar value={downloading.fraction ?? null} label="Downloading" /></div>
              : <>
                  <Button variant="primary" icon="download" data-action="download" onClick={async () => {
                    setDownloading({ message: 'Connecting to Google Drive…' })
                    try {
                      const res = await downloadCloudSession(state.result.cloud!, (message, fraction) => setDownloading({ message, fraction }))
                      if (!res) throw new Error('No stems were downloaded.')
                      setDownloading(null)
                      setAttempt(a => a + 1)
                    } catch (err: any) {
                      setDownloading(null)
                      toast({ message: `Couldn’t download this song: ${err?.message || err}`, tone: 'red' })
                    }
                  }}>Download from Google Drive</Button>
                  <Button onClick={() => navigate({ name: 'library' })}>Back to Library</Button>
                </>} />
        ) : (
          <EmptyState icon="music" title="This song isn’t on this device" text="It may have been deleted, or it’s saved in a Google Drive you’re not signed in to."
            actions={<Button variant="primary" onClick={() => navigate({ name: 'library' })}>Back to Library</Button>} />
        )
      )}
      {state.phase === 'error' && (
        <EmptyState icon="warning" title="Couldn’t open this song" text={state.message}
          actions={<><Button variant="primary" onClick={() => setAttempt(a => a + 1)}>Try again</Button><Button onClick={() => navigate({ name: 'library' })}>Back to Library</Button></>} />
      )}
    </div>
  )
}
