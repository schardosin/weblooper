// Mixer: one channel strip per stem — instrument icon and colour, a dB fader,
// a live level meter, Solo and Mute — plus Reset and the guitar's
// "Split into lead & rhythm". Meters are updated by one rAF loop that writes
// transforms directly, and only runs while the Mixer and the page are visible.
import { useEffect, useRef, useState } from 'preact/hooks'
import { effect } from '@preact/signals'
import { Button, cx } from '../../ui/kit/controls'
import { MenuButton, toast } from '../../ui/kit/overlays'
import { EmptyState } from '../../ui/kit/layout'
import { Icon, STEM_ICON } from '../../ui/icons'
import { getJob, runSplitGuitar } from '../../services/separation-jobs'
import type { PracticeController } from './controller'
import type { StemSong } from './load-song'
import './mixer.css'

export const MIN_DB = -60
export const MAX_DB = 6

const STEM_NAMES: Record<string, string> = {
  drums: 'Drums', bass: 'Bass', guitar: 'Guitar', guitar_lead: 'Lead guitar', guitar_rhythm: 'Rhythm guitar',
  piano: 'Piano', vocals: 'Vocals', other: 'Other',
}
export const stemLabel = (name: string) => STEM_NAMES[name] ?? name.replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase())

/** Stored gain (0–2, linear) → fader dB. 0 is −∞ (the bottom of the fader). */
export function gainToDb(gain: number): number {
  if (!(gain > 0)) return MIN_DB
  return Math.max(MIN_DB, Math.min(MAX_DB, Math.round(20 * Math.log10(gain) * 2) / 2))
}
/** Fader dB → stored gain. The bottom of the fader is silence; the top is capped at 2 (as before). */
export function dbToGain(db: number): number {
  if (db <= MIN_DB) return 0
  return Math.min(2, Math.pow(10, db / 20))
}
const formatDb = (db: number) => (db <= MIN_DB ? '−∞' : `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1)}`)

function useMedia(query: string) {
  const [m, setM] = useState(() => (typeof matchMedia === 'function' ? matchMedia(query).matches : false))
  useEffect(() => {
    const q = matchMedia(query)
    const on = () => setM(q.matches)
    q.addEventListener?.('change', on)
    return () => q.removeEventListener?.('change', on)
  }, [query])
  return m
}

/** Vertical (or horizontal) dB fader: role=slider, pointer drag, keys, double-click / Alt+click resets to 0 dB. */
function Fader({ db, onChange, label, horizontal }: { db: number; onChange: (db: number) => void; label: string; horizontal: boolean }) {
  const track = useRef<HTMLDivElement>(null)
  const frac = (db - MIN_DB) / (MAX_DB - MIN_DB)
  const fromPointer = (e: PointerEvent) => {
    const r = track.current!.getBoundingClientRect()
    const f = horizontal ? (e.clientX - r.left) / r.width : 1 - (e.clientY - r.top) / r.height
    const v = MIN_DB + Math.max(0, Math.min(1, f)) * (MAX_DB - MIN_DB)
    onChange(Math.round(v * 2) / 2)
  }
  const onDown = (e: PointerEvent) => {
    if (e.altKey) { onChange(0); return }
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture?.(e.pointerId)
    el.focus()
    fromPointer(e)
  }
  const onMove = (e: PointerEvent) => { if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) fromPointer(e) }
  const onKey = (e: KeyboardEvent) => {
    const step: Record<string, number> = { ArrowUp: 0.5, ArrowRight: 0.5, ArrowDown: -0.5, ArrowLeft: -0.5, PageUp: 6, PageDown: -6 }
    if (e.key in step) { e.preventDefault(); e.stopPropagation(); onChange(Math.max(MIN_DB, Math.min(MAX_DB, db + step[e.key]))) }
    else if (e.key === 'Home') { e.preventDefault(); onChange(MIN_DB) }
    else if (e.key === 'End') { e.preventDefault(); onChange(MAX_DB) }
    else if (e.key === '0') { e.preventDefault(); onChange(0) }
  }
  const zero = (0 - MIN_DB) / (MAX_DB - MIN_DB)
  return (
    <div class={cx('wl-fader', horizontal && 'wl-fader--h')} ref={track} role="slider" tabIndex={0}
      aria-label={label} aria-orientation={horizontal ? 'horizontal' : 'vertical'} aria-valuemin={MIN_DB} aria-valuemax={MAX_DB}
      aria-valuenow={db} aria-valuetext={db <= MIN_DB ? 'Off' : `${formatDb(db)} dB`} data-role="fader" data-db={String(db)}
      title="Drag to change the volume. Double-click to reset to 0 dB."
      onPointerDown={onDown as never} onPointerMove={onMove as never} onDblClick={() => onChange(0)} onKeyDown={onKey as never}
      style={{ '--f': String(frac), '--z': String(zero) } as never}>
      <span class="wl-fader__groove" aria-hidden="true"><span class="wl-fader__fill" /></span>
      <span class="wl-fader__zero" aria-hidden="true" />
      <span class="wl-fader__knob" aria-hidden="true" />
    </div>
  )
}

function Channel({ song, name, onChange, horizontal, onSplit, splitting }: {
  song: StemSong; name: string; onChange: () => void; horizontal: boolean
  onSplit?: () => void; splitting?: { progress: number | null; step: string } | null
}) {
  const player = song.playback.player
  const st = player.getStemStates().find(s => s.name === name)
  if (!st) return null
  const label = stemLabel(name)
  const db = gainToDb(st.gain)
  const anySolo = player.getStemStates().some(s => s.soloed)
  const audible = !st.muted && (!anySolo || st.soloed) && st.gain > 0
  return (
    <div class={cx('wl-ch', !audible && 'is-quiet')} data-role="channel" data-stem={name} style={{ '--ch': `var(--stem-${name}, var(--stem-other))` } as never}>
      <div class="wl-ch__head">
        <span class="wl-ch__icon" aria-hidden="true"><Icon name={STEM_ICON[name] ?? 'waveform'} size={18} /></span>
        <span class="wl-ch__name" title={label} data-role="channel-name">{label}</span>
        {onSplit && (
          <MenuButton size="sm" label={`More for ${label}`} class="wl-ch__more"
            items={[{ label: 'Split into lead & rhythm', icon: 'split', disabled: !!splitting, run: onSplit }]} />
        )}
      </div>
      <div class="wl-ch__body">
        <div class={cx('wl-meter', horizontal && 'wl-meter--h')} data-role="meter" data-stem={name} aria-hidden="true">
          <span class="wl-meter__bar" /><span class="wl-meter__peak" />
        </div>
        <Fader db={db} horizontal={horizontal} label={`${label} volume`} onChange={v => { player.setStemGain(name, dbToGain(v)); onChange() }} />
      </div>
      <div class="wl-ch__value tnum" data-role="db-value">{splitting ? (splitting.progress != null ? `${Math.round(splitting.progress * 100)}%` : 'Splitting…') : `${formatDb(db)} dB`}</div>
      <div class="wl-ch__buttons">
        <button type="button" class={cx('wl-sm', 'wl-sm--solo', st.soloed && 'is-on')} aria-pressed={st.soloed ? 'true' : 'false'} aria-label={`Solo ${label}`} title={`Solo ${label}`}
          onClick={() => { player.setStemSoloed(name, !st.soloed); onChange() }}>S</button>
        <button type="button" class={cx('wl-sm', 'wl-sm--mute', st.muted && 'is-on')} aria-pressed={st.muted ? 'true' : 'false'} aria-label={`Mute ${label}`} title={`Mute ${label}`}
          onClick={() => { player.setStemMuted(name, !st.muted); onChange() }}>M</button>
      </div>
    </div>
  )
}

function useMeters(ctl: PracticeController, root: { current: HTMLElement | null }, song: StemSong) {
  useEffect(() => {
    let raf = 0
    const peaks = new Map<string, { db: number; at: number }>()
    const toFrac = (db: number) => Math.max(0, Math.min(1, (db - MIN_DB) / (0 - MIN_DB)))
    const colour = (db: number) => (db > -1 ? 'var(--red)' : db > -6 ? 'var(--orange)' : 'var(--accent)')
    const reset = () => {
      root.current?.querySelectorAll<HTMLElement>('[data-role=meter]').forEach(m => {
        m.dataset.db = '-100'
        const bar = m.firstElementChild as HTMLElement, peak = m.lastElementChild as HTMLElement
        bar.style.transform = 'scale3d(1,0,1)'
        peak.style.opacity = '0'
      })
      peaks.clear()
    }
    const frame = () => {
      raf = requestAnimationFrame(frame)
      const levels = song.playback.player.getStemLevels()
      const now = performance.now()
      root.current?.querySelectorAll<HTMLElement>('[data-role=meter]').forEach(m => {
        const name = m.dataset.stem!
        const db = levels[name] ?? -100
        m.dataset.db = db.toFixed(1)
        const bar = m.firstElementChild as HTMLElement, peak = m.lastElementChild as HTMLElement
        const f = toFrac(db)
        const horiz = m.classList.contains('wl-meter--h')
        bar.style.transform = horiz ? `scale3d(${f},1,1)` : `scale3d(1,${f},1)`
        bar.style.background = colour(db)
        let p = peaks.get(name)
        if (!p || db >= p.db || now - p.at > 1000) { p = { db, at: now }; peaks.set(name, p) }
        const pf = toFrac(p.db)
        peak.style.opacity = pf > 0 ? '1' : '0'
        peak.style.background = colour(p.db)
        peak.style.transform = horiz ? `translate3d(${pf * (m.clientWidth - 2)}px,0,0)` : `translate3d(0,${-pf * (m.clientHeight - 2)}px,0)`
      })
    }
    const sync = () => {
      const run = ctl.view.value === 'mixer' && document.visibilityState === 'visible'
      if (run && !raf) raf = requestAnimationFrame(frame)
      else if (!run && raf) { cancelAnimationFrame(raf); raf = 0; reset() }
    }
    const stop = effect(sync)
    document.addEventListener('visibilitychange', sync)
    return () => { stop(); document.removeEventListener('visibilitychange', sync); if (raf) cancelAnimationFrame(raf) }
  }, [ctl, song])
}

function StemMixer({ ctl, song }: { ctl: PracticeController; song: StemSong }) {
  const [, setTick] = useState(0)
  const rerender = () => setTick(t => t + 1)
  const root = useRef<HTMLDivElement>(null)
  const rows = useMedia('(max-width: 699px), (orientation: portrait) and (max-width: 899px)')
  const [split, setSplit] = useState<{ id: string; progress: number | null; step: string } | null>(null)
  song.stemsVersion.value // re-render after a guitar split
  useMeters(ctl, root, song)

  const changed = () => { rerender(); song.saveMix() }
  const names = song.playback.player.getStemNames()

  const splitGuitar = async () => {
    const guitar = song.stems.find(s => s.name === 'guitar')
    if (!guitar || split) return
    const job = runSplitGuitar(song.title, guitar.buffer)
    setSplit({ id: job.id, progress: null, step: 'Starting…' })
    const stop = effect(() => {
      const j = getJob(job.id)
      if (j) setSplit(s => (s ? { ...s, progress: j.progress, step: j.step } : s))
    })
    const res = await job.done
    stop()
    if (!res?.stems?.length) {
      setSplit(null)
      const err = getJob(job.id)?.error
      if (err) toast({ message: `Couldn’t split the guitar: ${err}`, tone: 'red' })
      return
    }
    const added = res.stems
    const player = song.playback.player
    const prev = player.getStemMix().guitar
    song.fullGuitar = guitar.buffer
    await player.replaceStems(['guitar'], added)
    // Lead + rhythm inherit the guitar's fader and mute (not solo).
    if (prev) for (const n of ['guitar_lead', 'guitar_rhythm']) { player.setStemGain(n, prev.gain); player.setStemMuted(n, prev.muted) }
    song.stems.splice(song.stems.indexOf(guitar), 1, ...added)
    const stemNames = player.getStemNames()
    song.meta.stemNames = stemNames
    song.stemsVersion.value++
    setSplit(null)
    song.saveMix()
    const id = song.id
    import('../../../stems/persistence').then(({ addStemsToSession }) => addStemsToSession(id, added, stemNames)).catch(err => console.warn('[stems] could not save lead/rhythm stems', err))
    import('../../../drive').then(({ isSignedIn, isSessionInCloud, uploadExtraStemsToCloud }) => {
      if (isSignedIn() && isSessionInCloud(id)) uploadExtraStemsToCloud(id, added, stemNames).catch(() => {})
    }).catch(() => {})
    toast({ message: 'Guitar split into lead and rhythm', tone: 'accent' })
  }

  return (
    <div class={cx('wl-mixer', rows ? 'wl-mixer--rows' : 'wl-mixer--strips')} data-role="mixer" ref={root}>
      <header class="wl-mixer__head">
        <h2 class="wl-mixer__title">Mixer</h2>
        <span class="wl-mixer__hint">Solo an instrument to hear it alone. Mute it to practice your part with the band.</span>
        <Button size="sm" variant="secondary" icon="restart" data-action="reset-mix" onClick={() => { song.playback.player.resetMix(); changed() }}>Reset</Button>
      </header>
      <div class="wl-mixer__channels" data-role="channels">
        {names.map(name => (
          <Channel key={name} song={song} name={name} horizontal={rows} onChange={changed}
            onSplit={name === 'guitar' ? () => void splitGuitar() : undefined} splitting={name === 'guitar' ? split : null} />
        ))}
      </div>
    </div>
  )
}

export function MixerView({ ctl }: { ctl: PracticeController }) {
  if (ctl.song.kind !== 'stems') return <EmptyState icon="mixer" title="No stems yet" text="Separate stems to mix each instrument." />
  return <StemMixer ctl={ctl} song={ctl.song} />
}
