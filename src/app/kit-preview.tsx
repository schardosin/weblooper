// Living style guide: every kit component in every state (#/__kit).
import { useState } from 'preact/hooks'
import { ICON_NAMES, Icon } from './ui/icons'
import { Badge, Button, IconButton, ProgressBar, ProgressRing, SegmentedControl, Slider, Stepper, TextField, Toggle } from './ui/kit/controls'
import { MenuButton, Popover, Sheet } from './ui/kit/overlays'
import { Card, EmptyState, InspectorSection, Skeleton, Toolbar } from './ui/kit/layout'
import { dialogs } from './ui/dialogs'
import './kit-preview.css'

declare global { interface Window { __kitResult?: Record<string, unknown> } }
const record = (key: string, value: unknown) => { window.__kitResult = { ...(window.__kitResult ?? {}), [key]: value } }

export function KitPreview() {
  const [view, setView] = useState<'tabs3d' | 'tabs2d' | 'mixer' | 'lyrics'>('mixer')
  const [slider, setSlider] = useState(75)
  const [toggle, setToggle] = useState(false)
  const [text, setText] = useState('')
  const [step, setStep] = useState(0)
  const [sheet, setSheet] = useState(false)
  const [popAnchor, setPopAnchor] = useState<HTMLElement | null>(null)
  const [popOpen, setPopOpen] = useState(false)

  return (
    <div class="wl-kit">
      <Toolbar
        left={<><span class="wl-kit__mark"><Icon name="loop" size={16} /></span><strong>Design system</strong></>}
        center={<SegmentedControl ariaLabel="Toolbar view" size="sm" value={view} onChange={setView} options={[
          { value: 'tabs3d', label: '3D', icon: 'tabs-3d' }, { value: 'tabs2d', label: '2D', icon: 'tabs-2d' },
          { value: 'mixer', label: 'Mixer', icon: 'mixer' }, { value: 'lyrics', label: 'Lyrics', icon: 'lyrics' },
        ]} />}
        right={<><IconButton icon="cloud" label="Google Drive" /><IconButton icon="gear" label="Settings" /></>}
      />
      <main class="wl-kit__main">
        <h1 class="wl-kit__title">WebLooper components</h1>

        <section class="wl-kit__section" data-kit="buttons">
          <h2>Buttons</h2>
          <div class="wl-kit__row">
            <Button variant="primary">Primary</Button>
            <Button>Secondary</Button>
            <Button variant="plain">Plain</Button>
            <Button variant="destructive" icon="trash">Delete</Button>
            <Button variant="primary" disabled>Disabled</Button>
            <Button variant="primary" loading>Loading</Button>
          </div>
          <div class="wl-kit__row">
            <Button size="sm" icon="plus">Small</Button>
            <Button size="md" icon="plus">Medium</Button>
            <Button size="lg" variant="primary" icon="plus">Large</Button>
            <IconButton icon="restart" label="Restart" />
            <IconButton icon="loop" label="Loop" pressed />
            <IconButton icon="more" label="More" variant="filled" />
            <IconButton icon="trash" label="Disabled" disabled />
          </div>
        </section>

        <section class="wl-kit__section" data-kit="controls">
          <h2>Controls</h2>
          <div class="wl-kit__grid">
            <div data-kit="seg"><SegmentedControl ariaLabel="View" value={view} onChange={v => { setView(v); record('seg', v) }} options={[
              { value: 'tabs3d', label: '3D Tabs' }, { value: 'tabs2d', label: '2D Tabs' },
              { value: 'mixer', label: 'Mixer' }, { value: 'lyrics', label: 'Lyrics' },
            ]} /></div>
            <div class="wl-kit__stack" data-kit="slider">
              <Slider ariaLabel="Speed" min={25} max={200} step={5} value={slider} format={v => `${(v / 100).toFixed(2)}×`}
                onInput={v => { setSlider(v); record('slider', v) }} />
              <span class="tnum wl-kit__muted">{(slider / 100).toFixed(2)}×</span>
            </div>
            <Slider ariaLabel="Disabled slider" min={0} max={100} value={40} disabled />
            <Toggle label="Loop" checked={toggle} onChange={v => { setToggle(v); record('toggle', v) }} data-kit="toggle" />
            <Toggle label="Disabled" checked disabled onChange={() => {}} />
            <TextField label="Start" value={text} placeholder="0:00.0" onInput={setText} data-kit="field" />
            <TextField label="With error" value="not a link" error="That isn't a YouTube link." onInput={() => {}} prefix={<Icon name="youtube" size={16} />} />
            <div class="wl-kit__row">
              <Stepper value={step} format={v => (Number(v) > 0 ? `+${v}` : `${v}`)} decLabel="Lower key" incLabel="Raise key" onDec={() => setStep(s => s - 1)} onInc={() => setStep(s => s + 1)} />
              <Stepper decLabel="−1 bar" incLabel="+1 bar" onDec={() => {}} onInc={() => {}} />
            </div>
          </div>
        </section>

        <section class="wl-kit__section" data-kit="status">
          <h2>Badges &amp; progress</h2>
          <div class="wl-kit__row">
            <Badge tone="accent" icon="stems">Stems</Badge>
            <Badge icon="tabs-3d">Tabs</Badge>
            <Badge tone="blue" icon="lyrics">Lyrics</Badge>
            <Badge tone="orange">Song Map</Badge>
            <Badge tone="red">Error</Badge>
          </div>
          <div class="wl-kit__grid">
            <ProgressBar value={0.4} label="Determinate" />
            <ProgressBar label="Indeterminate" />
            <div class="wl-kit__row"><ProgressRing value={0.66} label="Ring" /><ProgressRing label="Ring busy" /><Skeleton width={120} /><Skeleton width={60} height={60} radius={14} /></div>
          </div>
        </section>

        <section class="wl-kit__section" data-kit="overlays">
          <h2>Sheets, dialogs, toasts</h2>
          <div class="wl-kit__row">
            <Button data-kit="open-sheet" onClick={() => setSheet(true)}>Open sheet</Button>
            <Button data-kit="open-confirm" onClick={async () => record('confirm', await dialogs.confirm({ title: 'Delete “Song”?', message: 'Removes stems, tabs, loops and lyrics from this device.', confirmLabel: 'Delete', destructive: true, checkbox: { label: 'Also delete from Google Drive' } }))}>Confirm</Button>
            <Button data-kit="open-prompt" onClick={async () => record('prompt', await dialogs.prompt({ title: 'Save loop', label: 'Name', initial: 'Loop 0:48–0:56' }))}>Prompt</Button>
            <Button data-kit="open-alert" onClick={async () => { await dialogs.alert({ title: 'Couldn’t read this file', message: 'Try MP3, WAV, FLAC or M4A.' }); record('alert', true) }}>Alert</Button>
            <Button data-kit="toast" onClick={() => dialogs.notify('“Song” is ready', 'accent', { label: 'Open', run: () => record('toastAction', true) })}>Toast</Button>
            <Button onClick={() => dialogs.notify('Couldn’t split the guitar: out of memory', 'red')}>Error toast</Button>
            <Button ref={setPopAnchor as never} onClick={() => setPopOpen(o => !o)}>Popover</Button>
          </div>
          {popOpen && (
            <Popover anchor={popAnchor} onClose={() => setPopOpen(false)} label="Google Drive">
              <p class="wl-kit__muted">Sync your library across devices.</p>
              <div style={{ marginTop: 12 }}><Button variant="primary" size="sm">Sign in with Google</Button></div>
            </Popover>
          )}
        </section>

        <section class="wl-kit__section">
          <h2>Layout</h2>
          <div class="wl-kit__grid">
            <Card class="wl-kit__card">
              <InspectorSection title="Loop" action={<Button size="sm" variant="plain">Clear</Button>}>
                <Toggle label="Loop" checked={toggle} onChange={setToggle} />
              </InspectorSection>
              <InspectorSection title="Speed & key">
                <Slider ariaLabel="Speed (inspector)" min={25} max={200} value={slider} onInput={setSlider} />
              </InspectorSection>
            </Card>
            <Card interactive class="wl-kit__card">
              <EmptyState icon="music" title="Add your first song" text="Paste a YouTube link or choose an audio file to start practicing." actions={<Button variant="primary" icon="plus">Add song</Button>} />
            </Card>
          </div>
        </section>

        <section class="wl-kit__section">
          <h2>Icons</h2>
          <div class="wl-kit__icons">
            {ICON_NAMES.map(name => <div key={name} class="wl-kit__icon" title={name}><Icon name={name} size={22} /><span>{name}</span></div>)}
          </div>
        </section>
        <div style={{ height: 80 }} />
      </main>

      <div class="wl-kit__corner" data-kit="menu-corner">
        <MenuButton label="Song actions" variant="filled" items={[
          { label: 'Open', icon: 'chevron-right', run: () => record('menu', 'open') },
          { label: 'Separate stems…', icon: 'stems', run: () => record('menu', 'separate') },
          { label: 'Synced', icon: 'cloud-check', disabled: true, run: () => {} },
          'separator',
          { label: 'Delete…', icon: 'trash', destructive: true, run: () => record('menu', 'delete') },
        ]} />
      </div>

      <Sheet open={sheet} onClose={() => setSheet(false)} title="Add song" subtitle="Paste a YouTube link or choose an audio file." data-kit="sheet"
        footer={<><Button onClick={() => setSheet(false)}>Cancel</Button><Button variant="primary" onClick={() => setSheet(false)}>Open</Button></>}>
        <div class="wl-kit__stack">
          <TextField label="YouTube link" value="" placeholder="https://youtube.com/watch?v=…" onInput={() => {}} autoFocus />
          <Toggle label="Remember choice" checked={false} onChange={() => {}} />
          <Button icon="file-audio">Choose file…</Button>
        </div>
      </Sheet>
    </div>
  )
}
