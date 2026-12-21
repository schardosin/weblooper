// Lyrics: timed lines with chord chips. Tap a line to jump there; the active
// line is highlighted and kept centred unless you scrolled in the last 4 s.
// Get lyrics (Colab / Drive / your own text) and Edit live in menus and sheets.
import { useEffect, useRef, useState } from 'preact/hooks'
import { effect } from '@preact/signals'
import { Button, ProgressBar, TextField, cx } from '../../ui/kit/controls'
import { MenuButton, Sheet, toast, type MenuItem } from '../../ui/kit/overlays'
import { EmptyState } from '../../ui/kit/layout'
import { drive } from '../../services/library'
import { jobs } from '../../services/separation-jobs'
import { autoLoad, loadFromDrive, runColab, saveOwnLyrics } from '../../services/lyrics'
import { formatTime } from '../../services/practice-session'
import type { LyricTrack } from '../../../lyrics/types'
import type { PracticeController } from './controller'
import type { StemSong } from './load-song'
import './lyrics.css'

function EditSheet({ open, track, onClose, onSave }: { open: boolean; track: LyricTrack | null; onClose: () => void; onSave: (text: string) => Promise<void> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (open) { setText(track?.segments.map(s => s.text).join('\n') ?? ''); setError(null) } }, [open])
  const n = track?.segments.length ?? 0
  return (
    <Sheet open={open} onClose={onClose} size="lg" title="Edit lyrics" data-role="lyrics-editor"
      subtitle={`One line per timed line (${n}). Timing is kept — only the words change. If you don’t repeat the chorus, matching lines are reused.`}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} data-action="save-lyrics" onClick={async () => {
          setBusy(true)
          try { await onSave(text); onClose() } catch (e: any) { setError(e?.message || String(e)) } finally { setBusy(false) }
        }}>Save</Button>
      </>}>
      <TextField multiline rows={14} value={text} onInput={setText} label="Lyrics" hideLabel class="wl-lyrics-edit" error={error} autoFocus data-role="lyrics-text" />
    </Sheet>
  )
}

function StemLyrics({ ctl, song }: { ctl: PracticeController; song: StemSong }) {
  const trackSig = useRef(autoLoad(song.meta)).current
  const track = trackSig.value
  const [editing, setEditing] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  const lastScroll = useRef(0)
  const programmatic = useRef(false)
  const job = jobs.value.filter(j => j.kind === 'lyrics' && j.title === `Lyrics · ${song.title}`).pop()
  const generating = job && (job.status === 'running' || job.status === 'waiting' || job.status === 'queued')
  const signedIn = drive.signedIn.value
  const hasVocals = song.stems.some(s => s.name.toLowerCase().includes('vocal'))

  // Active line: class toggles + auto-centre, without re-rendering the list.
  useEffect(() => {
    let active = -1
    return effect(() => {
      const t = ctl.playback.value?.time.value ?? 0
      const segs = trackSig.value?.segments ?? []
      let idx = -1
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i]
        if (t >= s.start && (s.end == null ? (segs[i + 1]?.start ?? Infinity) > t : t < s.end)) { idx = i; break }
      }
      if (idx === active) return
      const el = list.current
      if (!el) return
      el.children[active]?.classList.remove('is-active')
      el.children[active]?.removeAttribute('aria-current')
      active = idx
      const li = el.children[idx] as HTMLElement | undefined
      if (!li) return
      li.classList.add('is-active')
      li.setAttribute('aria-current', 'true')
      if (Date.now() - lastScroll.current > 4000 && ctl.view.peek() === 'lyrics') {
        programmatic.current = true
        const top = li.offsetTop - el.clientHeight / 2 + li.clientHeight / 2
        el.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
        setTimeout(() => { programmatic.current = false }, 600)
      }
    })
  }, [ctl, track])

  const colab = () => {
    if (!signedIn) { toast({ message: 'Sign in to Google Drive first.', tone: 'orange' }); return }
    runColab(song.meta, song.stems, song.title)
    toast('Transcribing in Google Colab — see Activity')
  }
  const fromDrive = async () => {
    try {
      const t = await loadFromDrive(song.id)
      toast(t ? { message: 'Lyrics loaded from Google Drive', tone: 'accent' } : { message: 'No results in Google Drive yet. Finish the Colab notebook and try again.', tone: 'orange' })
    } catch { toast({ message: 'Couldn’t load lyrics from Google Drive.', tone: 'red' }) }
  }
  const getMenu = (): MenuItem[] => [
    { label: 'Transcribe in Google Colab (free GPU)', icon: 'cloud', disabled: !signedIn || !hasVocals || !!generating, hint: !signedIn ? 'Sign in to Google Drive first' : !hasVocals ? 'Needs a vocals stem' : undefined, run: colab },
    { label: 'Load results from Google Drive', icon: 'download', disabled: !signedIn, hint: signedIn ? undefined : 'Sign in to Google Drive first', run: () => void fromDrive() },
    { label: 'Paste my own lyrics…', icon: 'edit', disabled: !track, hint: track ? undefined : 'Transcribe first — your words are matched to its timing', run: () => setEditing(true) },
  ]
  const save = async (text: string) => { await saveOwnLyrics(song.id, text); toast({ message: 'Lyrics saved', tone: 'accent' }) }

  if (!track?.segments.length) {
    return (
      <div class="wl-lyrics wl-lyrics--empty" data-role="lyrics">
        <EmptyState icon="lyrics" title={generating ? 'Transcribing lyrics…' : 'No lyrics yet'}
          text={generating ? job!.step : 'Transcribe the vocals in Google Colab (free GPU), then follow along line by line and fix any words.'}
          actions={generating
            ? <div class="wl-lyrics__job"><ProgressBar value={job!.progress} label="Transcribing" /></div>
            : <MenuButton items={getMenu} label="Get lyrics" placement="bottom">Get lyrics</MenuButton>} />
        <EditSheet open={editing} track={track} onClose={() => setEditing(false)} onSave={save} />
      </div>
    )
  }
  return (
    <div class="wl-lyrics" data-role="lyrics">
      <header class="wl-lyrics__head">
        <h2 class="wl-lyrics__title">Lyrics</h2>
        <span class="wl-lyrics__meta">{generating ? job!.step : `${track.segments.length} lines${track.metadata.lyricsModel ? ` · ${track.metadata.lyricsModel}` : ''}`}</span>
        <MenuButton label="Lyrics options" items={() => [
          { label: 'Edit lyrics…', icon: 'edit', run: () => setEditing(true) },
          { label: 'Re-transcribe in Google Colab', icon: 'cloud', disabled: !signedIn || !!generating, hint: signedIn ? undefined : 'Sign in to Google Drive first', run: colab },
          { label: 'Load latest from Google Drive', icon: 'download', disabled: !signedIn, run: () => void fromDrive() },
        ]} />
      </header>
      <ol class="wl-lyrics__lines" ref={list} data-role="lyric-lines"
        onScroll={() => { if (!programmatic.current) lastScroll.current = Date.now() }}>
        {track.segments.map((seg, i) => (
          <li key={seg.id || i} class="wl-lyric" data-index={i}>
            <button type="button" class="wl-lyric__btn" data-start={String(seg.start)} onClick={() => { lastScroll.current = 0; ctl.seek(seg.start) }}
              aria-label={`${seg.text} — jump to ${formatTime(seg.start)}`}>
              {!!seg.chords?.length && <span class="wl-lyric__chords">{seg.chords.map((c, k) => <span key={k} class="wl-chord">{c.chord}</span>)}</span>}
              <span class={cx('wl-lyric__text', !seg.text.trim() && 'is-blank')}>{seg.text || '♪'}</span>
              <span class="wl-lyric__time tnum">{formatTime(seg.start)}</span>
            </button>
          </li>
        ))}
      </ol>
      <EditSheet open={editing} track={track} onClose={() => setEditing(false)} onSave={save} />
    </div>
  )
}

export function LyricsView({ ctl }: { ctl: PracticeController }) {
  if (ctl.song.kind !== 'stems') return <EmptyState icon="lyrics" title="No lyrics yet" text="Separate stems to transcribe the vocals." />
  return <StemLyrics ctl={ctl} song={ctl.song} />
}
