// Transport: time + bar/beat, Restart, Play, Loop, speed and key pills.
import { useState } from 'preact/hooks'
import { Button, IconButton, cx } from '../../ui/kit/controls'
import { Popover } from '../../ui/kit/overlays'
import { Icon } from '../../ui/icons'
import { formatTime } from '../../services/practice-session'
import { barAt } from '../../../structure/model'
import type { PracticeController } from './controller'
import { SpeedKeySection } from './inspector'

function Clock({ ctl }: { ctl: PracticeController }) {
  const t = ctl.playback.value?.time.value ?? 0
  const s = ctl.session.structure.value
  const pos = s ? barAt(t, s) : null
  return (
    <div class="wl-transport__clock">
      <span class="wl-transport__time mono tnum" data-role="current-time">{formatTime(t, true)}</span>
      <span class="wl-transport__bar tnum" data-role="bar-counter">{pos ? `Bar ${pos.bar} · Beat ${pos.beat}` : ''}</span>
    </div>
  )
}

export function Transport({ ctl }: { ctl: PracticeController }) {
  const p = ctl.playback.value
  const playing = !!p?.playing.value
  const ready = !!p?.ready.value
  const s = ctl.session
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const pitch = s.pitch.value
  return (
    <footer class="wl-transport material" data-role="transport">
      <div class="wl-transport__left"><Clock ctl={ctl} /></div>
      <div class="wl-transport__center">
        <IconButton icon="restart" size="lg" label={s.isLooping.value ? 'Restart loop (R)' : 'Restart (R)'} onClick={() => ctl.restart()} disabled={!ready} data-action="restart" />
        <button type="button" class={cx('wl-play', playing && 'is-playing')} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'}
          onClick={() => ctl.toggle()} disabled={!ready} data-action="play">
          <Icon name={playing ? 'pause' : 'play'} size={26} />
        </button>
        <IconButton icon={s.isLooping.value ? 'loop' : 'loop-off'} size="lg" label="Loop (L)" pressed={s.isLooping.value} onClick={() => ctl.toggleLoop()} data-action="loop" />
      </div>
      <div class="wl-transport__right" ref={setAnchor as never}>
        <Button size="sm" variant="secondary" class="wl-pill tnum" onClick={() => setOpen(o => !o)} data-role="speed-pill" aria-label={`Speed ${s.rate.value.toFixed(2)}×`}>
          {Number(s.rate.value.toFixed(2))}×
        </Button>
        <Button size="sm" variant="secondary" class="wl-pill tnum" onClick={() => setOpen(o => !o)} data-role="key-pill" aria-label={`Key ${pitch > 0 ? '+' : ''}${pitch}`}>
          {pitch === 0 ? 'Key 0' : `Key ${pitch > 0 ? '+' : ''}${pitch}`}
        </Button>
        {open && (
          <Popover anchor={anchor} onClose={() => setOpen(false)} label="Speed & key" placement="top-end" class="wl-speed-pop">
            <SpeedKeySection ctl={ctl} />
          </Popover>
        )}
      </div>
    </footer>
  )
}
