// Player & Loops inspector: loop region, speed & key, saved loops.
import { useState } from 'preact/hooks'
import { Button, IconButton, SegmentedControl, Slider, Stepper, TextField, Toggle, cx } from '../../ui/kit/controls'
import { InspectorSection } from '../../ui/kit/layout'
import { MenuButton } from '../../ui/kit/overlays'
import { Icon } from '../../ui/icons'
import { dialogs } from '../../ui/dialogs'
import { formatTime, parseTime } from '../../services/practice-session'
import type { PracticeController } from './controller'

function TimeField({ value, onCommit, role, label }: { value: number; onCommit: (t: number) => void; role: string; label: string }) {
  // While editing, show the typed text; otherwise always the live value.
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? formatTime(value, true)
  const setText = (v: string) => setDraft(v)
  const setFocused = (f: boolean) => { if (f) setDraft(formatTime(value, true)) }
  const commit = () => {
    if (draft === null) return
    const t = parseTime(draft)
    setDraft(null)
    if (Number.isFinite(t)) onCommit(t)
  }
  return (
    <div class="wl-timefield" onFocusIn={() => setFocused(true)} onFocusOut={() => commit()}
      onKeyDown={e => { if (e.key === 'Enter') { commit(); (e.target as HTMLElement).blur?.() } }}>
      <TextField value={text} onInput={setText} label={label} hideLabel data-role={role} inputMode="decimal"
        class="wl-timefield__input" onCommit={commit} />
    </div>
  )
}

const SPEED_PRESETS = [0.5, 0.75, 0.9, 1, 1.25]

export function LoopSection({ ctl }: { ctl: PracticeController }) {
  const s = ctl.session
  const labels = s.nudgeLabels()
  const bars = s.barRangeText()
  return (
    <InspectorSection title="Loop" action={<Toggle label="Loop" hideLabel checked={s.isLooping.value} onChange={() => ctl.toggleLoop()} data-role="loop-switch" />}>
      {(['start', 'end'] as const).map(edge => (
        <div class="wl-loop-row" key={edge}>
          <span class="wl-loop-row__label">{edge === 'start' ? 'Start' : 'End'}</span>
          <TimeField value={edge === 'start' ? s.loopStart.value : s.loopEnd.value} role={`loop-${edge}`} label={`Loop ${edge}`}
            onCommit={t => (edge === 'start' ? s.setStart(t) : s.setEnd(t))} />
          <Stepper decLabel={labels.decTitle(edge)} incLabel={labels.incTitle(edge)} onDec={() => s.nudge(edge, -1)} onInc={() => s.nudge(edge, 1)} />
          <Button size="sm" variant="secondary" title={`Set ${edge} at current time (${edge === 'start' ? '[' : ']'})`} data-action={`set-${edge}`}
            onClick={() => (edge === 'start' ? ctl.setStartNow() : ctl.setEndNow())}>Set</Button>
        </div>
      ))}
      <div class="wl-loop-foot">
        <span class="wl-muted tnum" data-role="loop-bars">{bars ? bars.replace(/^bars/, 'Bars') : `${formatTime(s.loopEnd.value - s.loopStart.value, true)} long`}</span>
        <Button size="sm" variant="plain" icon="loop-off" onClick={() => ctl.clearLoop()} data-action="clear-loop">Clear loop</Button>
      </div>
      <p class="wl-insp-hint">Nudges move by {labels.inc.replace('+', '').replace('1 ', 'one ')}.</p>
    </InspectorSection>
  )
}

export function SpeedKeySection({ ctl }: { ctl: PracticeController }) {
  const s = ctl.session
  const p = ctl.playback.value
  const st = p?.stretching.value
  const locked = !!st?.active && !st.pending
  const vp = ctl.videoPitch.value
  const busy = vp?.busy.value
  const pct = Math.round(s.rate.value * 100)
  return (
    <InspectorSection title="Speed & key">
      <div class="wl-speed">
        <div class="wl-speed__presets">
          <SegmentedControl ariaLabel="Speed presets" size="sm" value={SPEED_PRESETS.includes(s.rate.value) ? String(s.rate.value) : ''}
            onChange={v => ctl.setRate(Number(v))} options={SPEED_PRESETS.map(r => ({ value: String(r), label: `${Math.round(r * 100)}%`, disabled: locked }))} />
        </div>
        <div class="wl-speed__fine">
          <Slider ariaLabel="Speed" min={25} max={200} step={5} value={pct} format={v => `${(v / 100).toFixed(2)}×`} disabled={locked}
            onInput={v => ctl.setRate(v / 100)} data-role="speed-slider" />
          <span class="wl-speed__value tnum" data-role="speed-value">{s.rate.value.toFixed(2)}×</span>
        </div>
        {st?.active && <p class="wl-insp-hint wl-insp-hint--busy" data-role="stretching">{st.pending ? `Speed ${s.rate.value.toFixed(2)}× applies in a moment…` : `Adjusting speed…${st.progress != null ? ` ${Math.round(st.progress * 100)}%` : ''}`}</p>}
      </div>
      <div class="wl-key">
        <span class="wl-loop-row__label">Key</span>
        <Stepper value={s.pitch.value} format={v => (Number(v) > 0 ? `+${v}` : `${v}`)} decLabel="Lower key one semitone" incLabel="Raise key one semitone"
          disabled={locked || !!busy} onDec={() => void ctl.setPitch(s.pitch.value - 1)} onInc={() => void ctl.setPitch(s.pitch.value + 1)} />
        <span class="wl-muted">semitones</span>
        {s.pitch.value !== 0 && <Button size="sm" variant="plain" onClick={() => void ctl.setPitch(0)}>Reset</Button>}
      </div>
      {busy && <p class="wl-insp-hint wl-insp-hint--busy">{busy}</p>}
    </InspectorSection>
  )
}

export function SavedLoopsSection({ ctl }: { ctl: PracticeController }) {
  const s = ctl.session
  const presets = s.presets.value
  const active = s.activePreset.value
  const save = async () => {
    const name = await dialogs.prompt({ title: 'Save loop', label: 'Name', initial: s.defaultPresetName(), confirmLabel: 'Save' })
    if (name) s.savePreset(name)
  }
  return (
    <InspectorSection title="Saved loops" action={<>
      {!!s.structure.value?.sections.length && <Button size="sm" variant="plain" onClick={() => s.saveSectionPresets()} data-action="save-sections">Save sections</Button>}
      <Button size="sm" variant="secondary" icon="plus" onClick={() => void save()} data-action="save-loop">Save loop</Button>
    </>}>
      {presets.length === 0 ? (
        <p class="wl-insp-empty">No saved loops yet. Set a region and tap Save loop.</p>
      ) : (
        <ul class="wl-presets" data-role="saved-loops" role="list">
          {presets.map(p => {
            const bars = s.barRangeText(p.start, p.end)
            return (
              <li key={p.id} role="listitem" class={cx('wl-preset', active?.id === p.id && 'is-active')} data-preset-id={p.id}>
                <button type="button" class="wl-preset__main" onClick={() => ctl.loadPreset(p)} aria-current={active?.id === p.id ? 'true' : undefined}>
                  <span class="wl-preset__check">{active?.id === p.id && <Icon name="check" size={14} />}</span>
                  <span class="wl-preset__text">
                    <span class="wl-preset__name">{p.name}</span>
                    <span class="wl-preset__range tnum">{formatTime(p.start)}–{formatTime(p.end)}{bars ? ` · ${bars}` : ''}</span>
                  </span>
                </button>
                <MenuButton size="sm" label={`Actions for ${p.name}`} items={[
                  { label: 'Rename…', icon: 'edit', run: async () => {
                    const name = await dialogs.prompt({ title: 'Rename loop', label: 'Name', initial: p.name, confirmLabel: 'Rename' })
                    if (name) s.renamePreset(p.id, name)
                  } },
                  { label: 'Delete', icon: 'trash', destructive: true, run: () => s.deletePreset(p.id) },
                ]} />
              </li>
            )
          })}
        </ul>
      )}
    </InspectorSection>
  )
}

export function Inspector({ ctl, onClose }: { ctl: PracticeController; onClose?: () => void }) {
  return (
    <aside class="wl-inspector" data-role="inspector" aria-label="Player & Loops">
      <header class="wl-inspector__head">
        <h2>Player &amp; Loops</h2>
        {onClose && <IconButton icon="close" label="Close Player & Loops" size="sm" onClick={onClose} data-action="close-inspector" />}
      </header>
      <div class="wl-inspector__body">
        <LoopSection ctl={ctl} />
        <SpeedKeySection ctl={ctl} />
        <SavedLoopsSection ctl={ctl} />
      </div>
    </aside>
  )
}

/** Compact summary of the loop (inspector closed / narrow screens). */
export function InspectorStrip({ ctl }: { ctl: PracticeController }) {
  const sum = ctl.session.loopSummary.value
  const text = !sum.looping && sum.fullTrack ? 'Full track' : `${sum.label ? sum.label + ' · ' : ''}${formatTime(sum.start)}–${formatTime(sum.end)}`
  const rate = `${Number(sum.rate.toFixed(2))}×`
  return (
    <button type="button" class="wl-strip" data-role="inspector-strip" data-looping={String(sum.looping)} onClick={() => ctl.toggleInspector()}
      aria-label={`Open Player & Loops — ${text}, loop ${sum.looping ? 'on' : 'off'}, speed ${rate}`} title={`${text} · ${rate}`}>
      <span class={cx('wl-strip__dot', sum.looping && 'is-on')} aria-hidden="true" />
      <span class="wl-strip__loop" data-role="strip-loop">{text}</span>
      <span class="wl-strip__rate tnum" data-role="strip-rate">{rate}</span>
      <Icon name="sidebar" size={16} />
    </button>
  )
}
