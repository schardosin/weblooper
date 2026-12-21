// Tabs (3D highway and 2D tablature): one tab view hosted as an imperative
// widget and driven by the main view switcher. The tab view keeps doing what
// it always did (import, sync, Adjust, instruments, focus view); this file
// only feeds it the player, time, rate and loop, and mirrors its display.
import { effect } from '@preact/signals'
import { Button } from '../../ui/kit/controls'
import { EmptyState } from '../../ui/kit/layout'
import { Widget } from '../../ui/mount-widget'
import { dialogs } from '../../ui/dialogs'
import { patch } from '../../services/session-meta'
import { navigate } from '../../services/routes'
import { openSeparateSheet } from '../separate-sheet'
import { guitarStemForTabs } from '../../../stems/guitar-split'
import type { TabViewHandle } from '../../../tabs/tab-view'
import type { PracticeController } from './controller'
import type { StemSong } from './load-song'

declare global {
  interface Window { __weblooperTabView?: TabViewHandle | null }
}

const NO_3D = 'This part can’t be shown in 3D'

function mountTabs(host: HTMLElement, { ctl, song }: { ctl: PracticeController; song: StemSong }) {
  const s = ctl.session
  let tv: TabViewHandle | null = null
  let destroyed = false
  const disposers: Array<() => void> = []
  /** View switched to 2D because this part can't be drawn in 3D (not the user's choice). */
  let autoFallback = false

  /** The tab view disables its (hidden) 3D button when this part can't be drawn in 3D. */
  const no3d = () => !!host.querySelector('[data-action="display"][data-display="3d"]')?.hasAttribute('disabled')
  const syncDisplay = () => {
    if (!tv) return
    const fb = no3d()
    const cur = ctl.disabledViews.peek()
    if (fb !== !!cur.tabs3d) {
      const next = { ...cur }
      if (fb) next.tabs3d = NO_3D
      else delete next.tabs3d
      ctl.disabledViews.value = next
    }
    if (fb && ctl.view.peek() === 'tabs3d') { autoFallback = true; ctl.setView('tabs2d') }
    else if (!fb && autoFallback && ctl.view.peek() === 'tabs2d') { autoFallback = false; ctl.setView('tabs3d') }
    else if (!fb && !autoFallback) {
      // Display changed from inside the tab view (or its API): keep the switcher in step.
      const v = ctl.view.peek()
      const shown = tv.getDisplay() === '2d' ? 'tabs2d' : 'tabs3d'
      if ((v === 'tabs3d' || v === 'tabs2d') && v !== shown) ctl.setView(shown)
    }
  }

  void import('../../../tabs/tab-view').then(({ mountTabView }) => {
    if (destroyed) return
    tv = mountTabView({
      container: host,
      sessionId: song.id,
      title: song.meta.fileName || song.title,
      duration: s.duration.value,
      getGuitarStem: () => song.fullGuitar ?? guitarStemForTabs(song.stems),
      getStructure: () => s.structure.value,
      getSectionWindow: () => (s.isLooping.value ? [s.loopStart.value, s.loopEnd.value] : null),
      player: {
        play: () => ctl.play(),
        pause: () => ctl.pause(),
        seek: (sec: number) => ctl.seek(sec),
        getRate: () => s.rate.value,
        isPlaying: () => !!ctl.playback.value?.playing.value,
        getTime: () => ctl.time(),
        restart: () => ctl.restart(),
      },
      initial: song.meta.tabSheet,
      onChange: sheet => {
        song.meta.tabSheet = sheet
        void patch(song.id, { tabSheet: sheet ?? null })
      },
      hideDisplayToggle: true,
      confirmRemove: async () => (await dialogs.confirm({
        title: 'Remove this tab?',
        message: 'Removes the tab file and its sync from this song, on this device and in Google Drive.',
        confirmLabel: 'Remove', destructive: true,
      })).ok,
    })
    window.__weblooperTabView = tv
    tv.setRate(s.rate.value)
    tv.setTime(ctl.time())

    // Switcher → display (user choice). Fallbacks never overwrite the saved choice.
    disposers.push(effect(() => {
      const v = ctl.view.value
      if (!tv || (v !== 'tabs3d' && v !== 'tabs2d')) return
      if (v === 'tabs3d') { autoFallback = false; if (tv.getDisplay() !== '3d') tv.setDisplay('3d') }
      else if (!autoFallback && tv.getDisplay() !== '2d') tv.setDisplay('2d')
      queueMicrotask(syncDisplay)
    }))
    disposers.push(effect(() => { const t = ctl.playback.value?.time.value ?? 0; tv?.setTime(t) }))
    disposers.push(effect(() => { const p = !!ctl.playback.value?.playing.value; tv?.setPlaying(p) }))
    disposers.push(effect(() => { const r = s.rate.value; tv?.setRate(r) }))

    // The tab view re-renders its toolbar whenever its state or display changes.
    const mo = new MutationObserver(() => syncDisplay())
    mo.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state', 'hidden'] })
    disposers.push(() => mo.disconnect())

    ctl.hooks.scrollToTime = t => tv?.scrollToTime(t)
    ctl.hooks.focusView = () => {
      if (!tv || tv.getDisplay() !== '3d') return false
      tv.setFocus(true)
      return tv.isFocused()
    }
    ctl.hooks.escape = () => {
      if (tv?.isFocused()) { tv.setFocus(false); return true }
      return false
    }
  })

  return {
    destroy() {
      destroyed = true
      disposers.forEach(d => d())
      if (ctl.hooks.scrollToTime) ctl.hooks.scrollToTime = undefined
      ctl.hooks.focusView = undefined
      ctl.hooks.escape = undefined
      if (window.__weblooperTabView === tv) window.__weblooperTabView = null
      tv?.destroy()
      tv = null
    },
  }
}

export function TabsView({ ctl }: { ctl: PracticeController }) {
  const song = ctl.song
  if (song.kind !== 'stems') {
    return (
      <EmptyState icon="tabs-3d" title="Tabs sync to the guitar stem"
        text="Separate stems to import a Guitar Pro file and play along in 3D."
        actions={<>
          <Button variant="primary" icon="stems" onClick={() => openSeparateSheet({ kind: 'youtube', videoId: song.videoId, title: song.title, duration: ctl.session.duration.value < 35999 ? ctl.session.duration.value : 0 })}>Separate stems…</Button>
          <Button onClick={() => navigate({ name: 'library' })}>Back to Library</Button>
        </>} />
    )
  }
  return <Widget class="wl-tabs" data-role="tab-panel" mount={mountTabs} props={{ ctl, song }} />
}
