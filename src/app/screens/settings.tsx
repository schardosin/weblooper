// Settings: account & sync, processing, practice, storage, shortcuts, about.
import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { AppToolbar } from '../shell'
import { Button, ProgressBar, SegmentedControl, Toggle, cx } from '../ui/kit/controls'
import { toast } from '../ui/kit/overlays'
import { Icon, type IconName } from '../ui/icons'
import { dialogs } from '../ui/dialogs'
import { drive, refresh, signIn, signOut } from '../services/library'
import { navigate, SETTINGS_SECTIONS, type SettingsSection } from '../services/routes'
import { KEYMAP, type ShortcutGroup } from '../services/keymap'
import { inspectorOpen, noteSpeed, processingDefault, showEngineDetails, snapDefault, tabDisplay, type NoteSpeedPref, type ProcessingMethod, type TabDisplayPref } from '../services/prefs'
import { browserSupport, type BrowserSupport } from '../services/separation-jobs'
import type { SnapMode } from '../../structure/types'
import './settings.css'

const SECTION_META: Record<SettingsSection, { title: string; icon: IconName }> = {
  account: { title: 'Account & Sync', icon: 'cloud' },
  processing: { title: 'Processing', icon: 'stems' },
  practice: { title: 'Practice', icon: 'music' },
  storage: { title: 'Storage', icon: 'download' },
  shortcuts: { title: 'Keyboard shortcuts', icon: 'keyboard' },
  about: { title: 'About', icon: 'info' },
}

function Group({ title, footer, children }: { title?: string; footer?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="wl-set-group">
      {title && <h3 class="wl-set-group__title">{title}</h3>}
      <div class="wl-set-group__box">{children}</div>
      {footer && <p class="wl-set-group__foot">{footer}</p>}
    </section>
  )
}

function Row({ label, detail, children, id }: { label: ComponentChildren; detail?: ComponentChildren; children?: ComponentChildren; id?: string }) {
  return (
    <div class="wl-set-row" data-setting={id}>
      <div class="wl-set-row__text"><div class="wl-set-row__label">{label}</div>{detail && <div class="wl-set-row__detail">{detail}</div>}</div>
      {children && <div class="wl-set-row__control">{children}</div>}
    </div>
  )
}

const relTime = (t: number | null) => (t ? new Date(t).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' }) : 'Not yet')

function AccountSection() {
  const signedIn = drive.signedIn.value
  const status = drive.status.value
  return (
    <>
      <Group title="Google Drive" footer="Your songs, stems, tabs and loops are saved in a WebLooper folder in your own Google Drive, so they open on any device.">
        <Row label={signedIn ? 'Signed in' : 'Not signed in'} detail={signedIn ? drive.account.value ?? 'Google Drive sync is on' : 'Sign in to sync your library across devices.'} id="drive-status">
          {signedIn
            ? <Button variant="destructive" size="sm" data-action="sign-out" onClick={async () => {
                const r = await dialogs.confirm({ title: 'Sign out of Google Drive?', message: 'Songs stay on this device. Cloud-only songs are hidden until you sign in again.', confirmLabel: 'Sign out', destructive: true })
                if (r.ok) { await signOut(); toast('Signed out of Google Drive') }
              }}>Sign out</Button>
            : <Button variant="primary" size="sm" loading={status === 'signing-in'} data-action="sign-in" onClick={() => void signIn()}>Sign in with Google</Button>}
        </Row>
        {signedIn && (
          <Row label="Last synced" detail={status === 'syncing' ? 'Syncing now…' : relTime(drive.lastSync.value)}>
            <Button size="sm" icon="restart" onClick={() => void refresh()}>Sync now</Button>
          </Row>
        )}
      </Group>
    </>
  )
}

function ProcessingSection() {
  const [support, setSupport] = useState<BrowserSupport | null>(null)
  useEffect(() => { void browserSupport().then(setSupport) }, [])
  return (
    <>
      <Group title="Separate stems" footer="This computer and Cloud work with YouTube songs and need Google Drive. Audio files are separated in the browser.">
        <Row label="Default method" detail="Preselected in the Separate stems sheet." id="processing-default">
          <SegmentedControl ariaLabel="Default method" size="sm" value={processingDefault.value} onChange={v => { processingDefault.value = v as ProcessingMethod }} options={[
            { value: 'ask', label: 'Ask' }, { value: 'local', label: 'This computer' }, { value: 'browser', label: 'Browser' }, { value: 'colab', label: 'Cloud' },
          ]} />
        </Row>
        <Row label="Show engine details" detail="Open the Advanced section with model names and sizes." id="engine-details">
          <Toggle label="Show engine details" hideLabel checked={showEngineDetails.value} onChange={v => { showEngineDetails.value = v }} />
        </Row>
      </Group>
      <Group title="This browser">
        <Row label="WebGPU" detail={support ? (support.webgpu ? 'Available — the browser can separate stems.' : 'Not available — use This computer or Cloud.') : 'Checking…'}>
          {support && <Icon name={support.ok ? 'check' : 'warning'} class={support.ok ? 'wl-accent' : 'wl-warn'} />}
        </Row>
        <Row label="Memory" detail={support?.memoryGb ? `${support.memoryGb} GB reported by the browser` : 'Not reported by this browser'} />
      </Group>
    </>
  )
}

function PracticeSection() {
  return (
    <Group title="Practice defaults">
      <Row label="Snap loop edges" detail="Used when a song has bars and beats." id="snap">
        <SegmentedControl ariaLabel="Snap" size="sm" value={(snapDefault.value ?? 'bar') as SnapMode} onChange={v => { snapDefault.value = v as SnapMode }} options={[
          { value: 'bar', label: 'Bar' }, { value: 'beat', label: 'Beat' }, { value: 'off', label: 'Off' },
        ]} />
      </Row>
      <Row label="3D note speed" id="note-speed">
        <SegmentedControl ariaLabel="3D note speed" size="sm" value={noteSpeed.value} onChange={v => { noteSpeed.value = v as NoteSpeedPref }} options={[
          { value: 'slower', label: 'Slower' }, { value: 'normal', label: 'Normal' }, { value: 'faster', label: 'Faster' },
        ]} />
      </Row>
      <Row label="Default tab view" id="tab-display">
        <SegmentedControl ariaLabel="Default tab view" size="sm" value={tabDisplay.value} onChange={v => { tabDisplay.value = v as TabDisplayPref }} options={[
          { value: '3d', label: '3D' }, { value: '2d', label: '2D' },
        ]} />
      </Row>
      <Row label="Open Player & Loops panel by default" detail="On wide screens. Press P to show or hide it." id="inspector-open">
        <Toggle label="Open Player & Loops panel by default" hideLabel checked={inspectorOpen.value} onChange={v => { inspectorOpen.value = v }} />
      </Row>
    </Group>
  )
}

const fmtBytes = (n: number) => {
  if (n < 1e6) return `${Math.round(n / 1e3)} KB`
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`
  return `${(n / 1e9).toFixed(1)} GB`
}

function StorageSection() {
  const [est, setEst] = useState<{ usage: number; quota: number } | null | 'na'>(null)
  const [pitchCount, setPitchCount] = useState<number | null>(null)
  const [clearing, setClearing] = useState(false)
  const load = async () => {
    try {
      const e = await navigator.storage?.estimate?.()
      setEst(e && typeof e.usage === 'number' ? { usage: e.usage, quota: e.quota ?? 0 } : 'na')
    } catch { setEst('na') }
    try { setPitchCount((await import('../../audio/pitch-cache')).pitchCacheCount()) } catch { setPitchCount(0) }
  }
  useEffect(() => { void load() }, [])
  return (
    <>
      <Group title="On this device" footer="Stems and tabs are stored by the browser for this site. Clearing site data in the browser removes them; songs synced to Google Drive can be downloaded again.">
        <div class="wl-set-row wl-set-row--stack" data-setting="usage">
          <div class="wl-set-row__label">{est === null ? 'Checking…' : est === 'na' ? 'This browser doesn’t report storage use.' : `${fmtBytes(est.usage)} of ${fmtBytes(est.quota)} used on this device`}</div>
          {est && est !== 'na' && <ProgressBar value={est.quota ? est.usage / est.quota : 0} label="Storage used" />}
        </div>
      </Group>
      <Group title="Key-change cache" footer="Recorded and pitch-shifted audio for YouTube key changes. It’s recreated (or downloaded from Drive) when needed.">
        <Row label="Cached key-change audio" detail={pitchCount == null ? '…' : pitchCount === 0 ? 'Nothing cached' : `${pitchCount} video${pitchCount === 1 ? '' : 's'}`} id="pitch-cache">
          <Button size="sm" variant="destructive" disabled={!pitchCount} loading={clearing} data-action="clear-pitch-cache" onClick={async () => {
            const r = await dialogs.confirm({ title: 'Clear cached key-change audio?', message: 'Removes recorded and pitch-shifted audio from this device. Copies in Google Drive are kept.', confirmLabel: 'Clear', destructive: true })
            if (!r.ok) return
            setClearing(true)
            try { await (await import('../../audio/pitch-cache')).clearPitchCache(); toast('Key-change cache cleared') } finally { setClearing(false); void load() }
          }}>Clear…</Button>
        </Row>
      </Group>
    </>
  )
}

export function ShortcutsList() {
  const groups: ShortcutGroup[] = ['Playback', 'Loop', 'Speed', 'Song Map', 'View']
  return (
    <div class="wl-shortcuts" data-role="shortcuts">
      {groups.map(g => (
        <Group key={g} title={g}>
          {KEYMAP.filter(k => k.group === g).map(k => (
            <div class="wl-set-row" key={k.label}>
              <div class="wl-set-row__label">{k.label}</div>
              <div class="wl-keys">{k.keys.map(key => <kbd key={key}>{key}</kbd>)}</div>
            </div>
          ))}
        </Group>
      ))}
    </div>
  )
}

const CREDITS: Array<{ name: string; detail: string; url: string }> = [
  { name: 'alphaTab', detail: 'Guitar Pro / MusicXML rendering and playback — MPL-2.0', url: 'https://www.alphatab.net' },
  { name: 'fretfall', detail: '3D tab highway — MIT', url: 'https://github.com/fretfall' },
  { name: 'BS-RoFormer (SW)', detail: 'Stem separation model', url: 'https://github.com/lucidrains/BS-RoFormer' },
  { name: 'Mel-Band RoFormer', detail: 'Lead / rhythm guitar split', url: 'https://github.com/ZFTurbo/Music-Source-Separation-Training' },
  { name: 'Demucs (htdemucs_6s)', detail: 'Fallback stem separation — MIT', url: 'https://github.com/facebookresearch/demucs' },
  { name: 'Beat This!', detail: 'Beat and bar tracking — MIT', url: 'https://github.com/CPJKU/beat_this' },
  { name: 'All-In-One', detail: 'Song structure analysis — MIT', url: 'https://github.com/mir-aidj/all-in-one' },
  { name: 'Bravura', detail: 'Music font — SIL OFL', url: 'https://github.com/steinbergmedia/bravura' },
  { name: 'Lucide', detail: 'Icons — ISC', url: 'https://lucide.dev' },
  { name: 'Inter', detail: 'Typeface — SIL OFL', url: 'https://rsms.me/inter/' },
]

function AboutSection() {
  return (
    <>
      <Group>
        <div class="wl-about">
          <span class="wl-mark__tile wl-about__tile" aria-hidden="true"><Icon name="loop" size={26} /></span>
          <div>
            <h3 class="wl-about__name">WebLooper</h3>
            <p class="wl-muted">Version {__APP_VERSION__}</p>
          </div>
        </div>
        <p class="wl-about__privacy" data-role="privacy">Your audio, stems and tabs stay on your devices and in your own Google Drive. No accounts, no tracking.</p>
      </Group>
      <Group title="Credits">
        {CREDITS.map(c => (
          <a key={c.name} class="wl-set-row wl-set-row--link" href={c.url} target="_blank" rel="noopener noreferrer">
            <div class="wl-set-row__text"><div class="wl-set-row__label">{c.name}</div><div class="wl-set-row__detail">{c.detail}</div></div>
            <Icon name="external" size={16} />
          </a>
        ))}
      </Group>
    </>
  )
}

const SECTIONS: Record<SettingsSection, () => preact.JSX.Element> = {
  account: AccountSection, processing: ProcessingSection, practice: PracticeSection,
  storage: StorageSection, shortcuts: () => <ShortcutsList />, about: AboutSection,
}

function useNarrow() {
  const q = '(max-width: 699px)'
  const [narrow, setNarrow] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const on = () => setNarrow(m.matches)
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [])
  return narrow
}

export function SettingsScreen({ section }: { section?: SettingsSection }) {
  const narrow = useNarrow()
  const active: SettingsSection = section ?? 'account'
  const showList = !narrow || !section
  const showPane = !narrow || !!section
  const Body = SECTIONS[active]
  return (
    <div class="wl-screen wl-settings" data-screen="settings">
      <AppToolbar />
      <div class="wl-settings__layout">
        {showList && (
          <nav class="wl-settings__nav" aria-label="Settings">
            <div class="wl-settings__nav-head">
              <button type="button" class="wl-back" onClick={() => navigate({ name: 'library' })} data-action="back-library"><Icon name="chevron-left" size={18} />Library</button>
              <h1 class="wl-settings__title">Settings</h1>
            </div>
            <ul>
              {SETTINGS_SECTIONS.map(s => (
                <li key={s}>
                  <a href={`#/settings/${s}`} class={cx('wl-settings__item', !narrow && s === active && 'is-active')} aria-current={!narrow && s === active ? 'page' : undefined} data-section={s}>
                    <span class={`wl-settings__icon wl-settings__icon--${s}`}><Icon name={SECTION_META[s].icon} size={16} /></span>
                    <span class="wl-settings__label">{SECTION_META[s].title}</span>
                    {narrow && <Icon name="chevron-right" size={16} class="wl-settings__chev" />}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {showPane && (
          <main class="wl-settings__pane" data-role="settings-pane" data-section={active}>
            {narrow && <button type="button" class="wl-back" onClick={() => navigate({ name: 'settings' })} data-action="back-settings"><Icon name="chevron-left" size={18} />Settings</button>}
            <h2 class="wl-settings__pane-title">{SECTION_META[active].title}</h2>
            <Body />
          </main>
        )}
      </div>
    </div>
  )
}
