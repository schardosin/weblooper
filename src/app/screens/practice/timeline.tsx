// Song Map + timeline. Hosted as one imperative widget: the Song Map paints
// its bar ruler into the timeline, and the playhead moves every frame, so
// Preact never re-renders any of it.
import { effect } from '@preact/signals'
import { Widget } from '../../ui/mount-widget'
import { formatTime } from '../../services/practice-session'
import { drive } from '../../services/library'
import { runAnalysis, runQuickBeats } from '../../services/separation-jobs'
import { patch } from '../../services/session-meta'
import type { SongStructure } from '../../../structure/types'
import { alignSectionsToBars } from '../../../structure/model'
import type { PracticeController } from './controller'

function mountTimeline(host: HTMLElement, ctl: PracticeController) {
  const { session } = ctl
  host.classList.add('wl-timeline')
  host.innerHTML = `
    <div class="wl-timeline__map" data-role="song-map"></div>
    <div class="wl-timeline__bar timeline" data-role="timeline" role="slider" aria-label="Song position" tabindex="-1">
      <div class="timeline-track"></div>
      <div class="timeline-loop" data-role="loop-region"></div>
      <div class="timeline-playhead" data-role="playhead"></div>
      <div class="timeline-handle start" data-role="handle-start" title="Drag to set loop start"></div>
      <div class="timeline-handle end" data-role="handle-end" title="Drag to set loop end"></div>
    </div>
    <div class="wl-timeline__labels tnum"><span data-role="tl-start"></span><span data-role="tl-now" class="wl-timeline__now"></span><span data-role="tl-end"></span></div>`
  const q = <T extends HTMLElement>(r: string) => host.querySelector<T>(`[data-role=${r}]`)!
  const mapEl = q('song-map'), bar = q('timeline'), region = q('loop-region'), playhead = q('playhead')
  const hStart = q('handle-start'), hEnd = q('handle-end'), lStart = q('tl-start'), lNow = q('tl-now'), lEnd = q('tl-end')
  const disposers: Array<() => void> = []
  let destroyed = false

  const pct = (t: number) => Math.max(0, Math.min(100, (t / Math.max(0.001, session.duration.value)) * 100))
  disposers.push(effect(() => {
    const s = session.loopStart.value, e = session.loopEnd.value
    const left = pct(s)
    region.style.left = `${left}%`
    region.style.width = `${Math.max(pct(e) - left, 0.6)}%`
    hStart.style.left = `${left}%`
    hEnd.style.left = `${pct(e)}%`
    region.classList.toggle('is-off', !session.isLooping.value)
    lStart.textContent = formatTime(s)
    lEnd.textContent = formatTime(session.duration.value > 35999 ? 0 : session.duration.value)
  }))
  disposers.push(effect(() => {
    const p = ctl.playback.value
    const t = p ? p.time.value : 0
    playhead.style.left = `${pct(t)}%`
    lNow.textContent = formatTime(t, true)
    bar.setAttribute('aria-valuenow', String(Math.round(t)))
    ctl.songMap.current?.setTime(t)
  }))

  // Click to seek; drag handles (snapped).
  const timeAt = (clientX: number) => {
    const r = bar.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * session.duration.value
  }
  let dragging: 'start' | 'end' | null = null
  bar.addEventListener('click', e => {
    if ((e.target as HTMLElement).classList.contains('timeline-handle')) return
    ctl.seekFromTimeline(timeAt(e.clientX))
  })
  const onMove = (e: PointerEvent) => {
    if (!dragging) return
    const t = session.snapT(timeAt(e.clientX))
    if (dragging === 'start') {
      const next = Math.max(0, Math.min(t, session.loopEnd.value - 0.2))
      if (Math.abs(next - session.loopStart.value) > 0.02) session.setRegion(next, session.loopEnd.value)
    } else {
      const next = Math.min(session.duration.value, Math.max(t, session.loopStart.value + 0.2))
      if (Math.abs(next - session.loopEnd.value) > 0.02) session.setRegion(session.loopStart.value, next)
    }
  }
  const onUp = () => {
    dragging = null
    document.removeEventListener('pointermove', onMove)
    document.body.style.cursor = ''
  }
  for (const [el, which] of [[hStart, 'start'], [hEnd, 'end']] as const) {
    el.addEventListener('pointerdown', e => {
      dragging = which
      document.body.style.cursor = 'ew-resize'
      document.addEventListener('pointermove', onMove)
      document.addEventListener('pointerup', onUp, { once: true })
      e.preventDefault()
    })
  }

  // Song Map (stem songs: full analysis; YouTube songs: no structure).
  const song = ctl.song
  void import('../../../structure/song-map').then(({ mountSongMap }) => {
    if (destroyed) return
    const applyStructure = async (next: SongStructure, opts: { upload: boolean }) => {
      const current = session.structure.value
      if (next.source === 'beat-this' && current && current.source !== 'beat-this') return
      session.setStructure(alignSectionsToBars(next))
      if (song.kind === 'stems') {
        song.meta.songStructure = next
        await patch(song.id, { songStructure: next }, { cloud: opts.upload })
      }
      handle.setState(next.sections.length ? 'ready' : 'beats-only')
      handle.update()
    }
    const target = () => song.kind === 'stems'
      ? { meta: song.meta, stems: song.stems, apply: applyStructure, hasFullStructure: () => !!session.structure.value?.sections.length }
      : null
    let lastFailed: 'analyze' | 'quickBeats' = 'quickBeats'
    const run = async (kind: 'analyze' | 'quickBeats') => {
      const t = target()
      if (!t) return
      handle.setState('analyzing', kind === 'quickBeats' ? 'Finding beats and bars…' : 'Preparing the analysis…')
      const job = kind === 'quickBeats' ? runQuickBeats(t, m => handle.setState('analyzing', m)) : runAnalysis(t, m => handle.setState('analyzing', m))
      const res = await job.done
      if (!res) {
        lastFailed = kind
        const err = (await import('../../services/separation-jobs')).getJob(job.id)?.error
        handle.setState('error', kind === 'quickBeats' ? `Beat detection failed: ${err ?? 'cancelled'}` : `Could not finish the analysis: ${err ?? 'cancelled'}`)
      }
    }
    const handle = mountSongMap({
      container: mapEl,
      ruler: bar,
      duration: session.duration.value,
      getStructure: () => session.structure.value,
      getLoop: () => ({ start: session.loopStart.value, end: session.loopEnd.value, isLooping: session.isLooping.value }),
      onSelectRange: (start, end) => ctl.selectRange(start, end),
      onClear: () => ctl.clearLoop(),
      onSnapChange: m => session.setSnap(m),
      canAnalyze: () => drive.signedIn.value,
      onAnalyze: song.kind === 'stems' ? () => void run('analyze') : undefined,
      onQuickBeats: song.kind === 'stems' ? () => void run('quickBeats') : undefined,
      onRetry: () => void run(lastFailed),
    })
    ctl.songMap.current = handle
    handle.setRate(session.rate.value)
    session.sectionLabel.value = handle.getSelectionLabel()
    disposers.push(effect(() => { drive.signedIn.value; handle.update() }))
    disposers.push(effect(() => { session.snapChoice.value; handle.update() }))
    // Pick up a finished Colab/CLI analysis from Drive automatically.
    if (song.kind === 'stems' && !session.structure.value) {
      void import('../../../drive').then(async d => {
        if (!d.isSignedIn() || !d.isSessionInCloud(song.id)) return
        const { loadSongStructureFromCloud } = await import('../../../drive/sync')
        const cloud = await loadSongStructureFromCloud(song.id).catch(() => null)
        if (cloud && !destroyed && (!session.structure.value || session.structure.value.source === 'beat-this')) await applyStructure(cloud, { upload: false })
      }).catch(() => {})
    }
  })

  return {
    destroy() {
      destroyed = true
      disposers.forEach(d => d())
      ctl.songMap.current?.destroy()
      ctl.songMap.current = null
      document.removeEventListener('pointermove', onMove)
    },
  }
}

export function Timeline({ ctl }: { ctl: PracticeController }) {
  return <Widget mount={mountTimeline} props={ctl} class="wl-timeline-host" />
}
