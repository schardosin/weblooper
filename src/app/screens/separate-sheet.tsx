// "Separate stems" — one sheet for every source (audio file or YouTube song)
// and every method (this computer, browser, cloud).
import { signal } from '@preact/signals'
import { useEffect, useState } from 'preact/hooks'
import { Sheet, toast } from '../ui/kit/overlays'
import { Badge, Button, cx } from '../ui/kit/controls'
import { Icon, type IconName } from '../ui/icons'
import { processingDefault, showEngineDetails, type ProcessingMethod } from '../services/prefs'
import { drive, signIn } from '../services/library'
import { browserSupport, estimateMinutes, runBrowserSeparation, runColab, runLocalCli, type BrowserSupport } from '../services/separation-jobs'
import { formatTime } from '../services/practice-session'
import { navigate, route } from '../services/routes'
import './separate-sheet.css'

export type SeparateSource =
  | { kind: 'file'; buffer: AudioBuffer; fileName: string; duration: number }
  | { kind: 'youtube'; videoId: string; title: string; duration: number }

type Method = Exclude<ProcessingMethod, 'ask'>

/** Requests from the sheet that the Practice screen fulfils (YouTube capture needs its player). */
export const pendingYouTubeCapture = signal<{ videoId: string; title: string } | null>(null)

const source = signal<SeparateSource | null>(null)
export function openSeparateSheet(s: SeparateSource) { source.value = s }
export function closeSeparateSheet() { source.value = null }

export function defaultMethod(signedIn: boolean, support: BrowserSupport | null, src: SeparateSource): Method {
  const pref = processingDefault.value
  const needsYouTube = src.kind !== 'youtube'
  if (pref !== 'ask') {
    if ((pref === 'local' || pref === 'colab') && needsYouTube) return 'browser'
    return pref
  }
  if (signedIn && !needsYouTube) return 'local'
  if (support && !support.ok && signedIn && !needsYouTube) return 'colab'
  return 'browser'
}

interface Choice { method: Method; icon: IconName; title: string; text: string; disabledReason: string | null; badge?: string }

function MethodCard({ choice, selected, onSelect }: { choice: Choice; selected: boolean; onSelect: () => void }) {
  const disabled = !!choice.disabledReason
  return (
    <button type="button" role="radio" aria-checked={selected ? 'true' : 'false'} aria-disabled={disabled ? 'true' : undefined}
      class={cx('wl-method', selected && 'is-selected', disabled && 'is-disabled')} data-method={choice.method}
      onClick={() => { if (!disabled) onSelect() }}
      onKeyDown={e => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        const all = Array.from((e.currentTarget as HTMLElement).parentElement!.querySelectorAll<HTMLElement>('[role=radio]:not([aria-disabled=true])'))
        const i = all.indexOf(e.currentTarget as HTMLElement)
        const next = all[(i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length]
        next?.click(); next?.focus()
      }}
      tabIndex={selected ? 0 : -1}>
      <span class="wl-method__icon"><Icon name={choice.icon} size={22} /></span>
      <span class="wl-method__text">
        <span class="wl-method__title">{choice.title}{choice.badge && <Badge tone="accent">{choice.badge}</Badge>}</span>
        <span class="wl-method__desc">{choice.text}</span>
        {choice.disabledReason && <span class="wl-method__reason" data-role="method-reason">{choice.disabledReason}</span>}
      </span>
      <span class="wl-method__check" aria-hidden="true">{selected && <Icon name="check" size={16} />}</span>
    </button>
  )
}

export function SeparateSheet({ src, onClose }: { src: SeparateSource; onClose: () => void }) {
  const signedIn = drive.signedIn.value
  const [support, setSupport] = useState<BrowserSupport | null>(null)
  const [method, setMethod] = useState<Method | null>(null)
  const [advanced, setAdvanced] = useState(showEngineDetails.value)
  const [starting, setStarting] = useState(false)

  useEffect(() => { void browserSupport().then(setSupport) }, [])
  useEffect(() => {
    if (method === null && support) setMethod(defaultMethod(signedIn, support, src))
  }, [support])
  useEffect(() => { if (method && choiceFor(method).disabledReason) setMethod(null) }, [signedIn])

  const isYouTube = src.kind === 'youtube'
  const title = src.kind === 'file' ? src.fileName : src.title
  const minutes = estimateMinutes(src.duration)

  const choices: Choice[] = [
    {
      method: 'local', icon: 'gear', title: 'This computer', badge: 'Fastest',
      text: 'Uses your computer’s GPU with the free WebLooper helper. You run one command in a terminal.',
      disabledReason: !isYouTube ? 'Works with YouTube songs. For audio files, use Browser.' : !signedIn ? 'Sign in to Google Drive first — results come back through your Drive.' : null,
    },
    {
      method: 'browser', icon: 'waveform', title: 'Browser',
      text: `Runs right here. Works offline. Slower — about ${minutes} minute${minutes === 1 ? '' : 's'} for this song.`,
      disabledReason: support && !support.ok ? support.reason : null,
    },
    {
      method: 'colab', icon: 'cloud', title: 'Cloud (Google Colab)',
      text: 'Free cloud GPU. Opens a ready-made Colab notebook.',
      disabledReason: !isYouTube ? 'Works with YouTube songs. For audio files, use Browser.' : !signedIn ? 'Sign in to Google Drive first.' : null,
    },
  ]
  function choiceFor(m: Method) { return choices.find(c => c.method === m)! }

  const selected = method && !choiceFor(method).disabledReason ? method : null
  const needsSignIn = !signedIn && isYouTube

  const start = async () => {
    if (!selected) return
    setStarting(true)
    try {
      if (selected === 'browser') {
        if (src.kind === 'file') {
          runBrowserSeparation({ buffer: src.buffer, fileName: src.fileName, duration: src.duration })
        } else {
          // Recording needs the video's player: run it on the song's Video view.
          pendingYouTubeCapture.value = { videoId: src.videoId, title: src.title }
          const r = route.value
          if (!(r.name === 'song' && r.id === `yt-${src.videoId}`)) navigate({ name: 'song', id: `yt-${src.videoId}`, view: 'video' })
        }
      } else if (src.kind === 'youtube') {
        if (selected === 'local') runLocalCli(src.videoId, src.title, src.duration)
        else runColab(src.videoId, src.title, src.duration)
      }
      onClose()
      toast({ message: src.kind === 'youtube' && selected === 'browser' ? `Recording “${title}” for separation…` : `Separating “${title}”… — see Activity`, tone: 'neutral' })
    } finally {
      setStarting(false)
    }
  }

  return (
    <Sheet open onClose={onClose} size="md" title="Separate stems" data-role="separate-sheet"
      subtitle="Splits the song into drums, bass, guitar (lead + rhythm), piano, vocals and other."
      footer={<>
        <Button onClick={onClose} data-action="cancel">Cancel</Button>
        <Button variant="primary" icon="stems" disabled={!selected} loading={starting} onClick={() => void start()} data-action="separate">Separate</Button>
      </>}>
      <div class="wl-sep">
        <div class="wl-sep__source">
          <Icon name={isYouTube ? 'youtube' : 'file-audio'} size={18} />
          <span class="wl-sep__name">{title}</span>
          <span class="wl-muted tnum">{formatTime(src.duration)}</span>
        </div>
        <div class="wl-sep__choices" role="radiogroup" aria-label="Where to separate">
          {!support ? <div class="wl-muted wl-sep__checking">Checking what this browser supports…</div> : choices.map(c => (
            <MethodCard key={c.method} choice={c} selected={selected === c.method} onSelect={() => setMethod(c.method)} />
          ))}
        </div>
        {needsSignIn && (
          <div class="wl-sep__signin">
            <span>Sign in to Google Drive to use This computer or Cloud.</span>
            <Button size="sm" variant="secondary" loading={drive.status.value === 'signing-in'} onClick={() => void signIn()}>Sign in</Button>
          </div>
        )}
        {selected === 'local' && <p class="wl-sep__hint"><Icon name="info" size={14} /> After you press Separate, Activity shows a one-line command to copy into your terminal. Leave this tab open; the song opens when it finishes.</p>}
        {selected === 'colab' && <p class="wl-sep__hint"><Icon name="info" size={14} /> A Colab tab opens. Choose a T4 GPU runtime and Run all; the song opens here when it finishes.</p>}
        {selected === 'browser' && isYouTube && <p class="wl-sep__hint"><Icon name="info" size={14} /> The video plays once while its audio is recorded (choose this tab and allow audio when asked).</p>}
        <details class="wl-sep__adv" open={advanced} onToggle={e => setAdvanced((e.currentTarget as HTMLDetailsElement).open)} data-role="advanced">
          <summary>Advanced</summary>
          <dl>
            <dt>This computer</dt><dd>BS-RoFormer SW (6 stems) via the <code>weblooper-stems</code> helper (uvx). Uses Apple MPS or CUDA when available.</dd>
            <dt>Browser</dt><dd>BS-RoFormer SW on WebGPU (~336 MB, cached), with htdemucs_6s as the automatic fallback (~84 MB). Guitar is then split into lead and rhythm with Mel-Band RoFormer.</dd>
            <dt>Cloud</dt><dd>BS-RoFormer SW on a free Colab T4 GPU, plus a Song Map (All-In-One).</dd>
            <dt>This browser</dt><dd>WebGPU {support?.webgpu ? 'available' : 'not available'}{support?.memoryGb ? ` · ${support.memoryGb} GB memory reported` : ''}</dd>
          </dl>
        </details>
      </div>
    </Sheet>
  )
}

/** Mounted once by the app; shows the sheet when `openSeparateSheet` is called. */
export function SeparateSheetHost() {
  const src = source.value
  if (!src) return null
  return <SeparateSheet src={src} onClose={closeSeparateSheet} />
}
