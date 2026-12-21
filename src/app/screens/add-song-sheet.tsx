// "Add song": paste a YouTube link, choose/drop an audio file, or pick a song
// saved in Google Drive.
import { signal } from '@preact/signals'
import { useRef, useState } from 'preact/hooks'
import { Sheet } from '../ui/kit/overlays'
import { Button, TextField, Spinner } from '../ui/kit/controls'
import { Icon } from '../ui/icons'
import { drive, parseYouTubeId, setVideoState, signIn, songs, getVideoState } from '../services/library'
import { navigate } from '../services/routes'
import { openSeparateSheet } from './separate-sheet'
import { formatTime } from '../services/practice-session'
import './add-song-sheet.css'

const open = signal(false)
const droppedFile = signal<File | null>(null)
export function openAddSong(file?: File) { droppedFile.value = file ?? null; open.value = true }
export function closeAddSong() { open.value = false; droppedFile.value = null }

const AUDIO_EXT = /\.(mp3|wav|wave|flac|m4a|aac|ogg|oga|opus|webm|aiff?|caf)$/i
export const isAudioFile = (f: File) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name)

/** Open a YouTube link as a song: saves a recent-video entry and goes to Practice. */
export function openYouTubeLink(raw: string): boolean {
  const id = parseYouTubeId(raw)
  if (!id) return false
  const existing = getVideoState(id)
  setVideoState(id, { title: existing?.title }, { sync: false })
  const merged = songs.value.find(s => s.youtubeVideoId === id && s.source === 'stems')
  navigate(merged ? { name: 'song', id: merged.id, view: 'video' } : { name: 'song', id: `yt-${id}`, view: 'video' })
  return true
}

/**
 * Decode an audio file once (the legacy decoder's callback retry left an
 * unhandled rejection on bad files).
 */
export async function decodeForSeparation(file: File): Promise<{ buffer: AudioBuffer; fileName: string; duration: number }> {
  const bytes = await file.arrayBuffer()
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  const ctx = new Ctx()
  try {
    // Promise form is supported by every target browser (Chrome 95, Safari 15, Firefox 91).
    const buffer = await ctx.decodeAudioData(bytes.slice(0))
    return { buffer, fileName: file.name, duration: buffer.duration }
  } finally {
    try { await ctx.close() } catch {}
  }
}

function AddSongSheet() {
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [decoding, setDecoding] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const startedWithFile = useRef(false)

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return
    setFileError(null)
    if (!isAudioFile(file)) { setFileError('That isn’t an audio file. Try MP3, WAV, FLAC or M4A.'); return }
    setDecoding(file.name)
    try {
      const decoded = await decodeForSeparation(file)
      closeAddSong()
      openSeparateSheet({ kind: 'file', ...decoded })
    } catch (err) {
      console.error('[weblooper] Audio decode failed', err)
      setFileError('Couldn’t read this file. Try MP3, WAV, FLAC or M4A.')
    } finally {
      setDecoding(null)
    }
  }

  if (droppedFile.value && !startedWithFile.current) {
    startedWithFile.current = true
    const f = droppedFile.value
    queueMicrotask(() => void handleFile(f))
  }

  const submitLink = (e?: Event) => {
    e?.preventDefault()
    if (!link.trim()) { setLinkError('Paste a YouTube link.'); return }
    if (!openYouTubeLink(link)) { setLinkError('That isn’t a YouTube link.'); return }
    closeAddSong()
  }

  const cloudOnly = songs.value.filter(s => s.source === 'stems' && !s.localAvailable)

  return (
    <Sheet open onClose={closeAddSong} title="Add song" size="md" data-role="add-song-sheet" initialFocus="input">
      <div class="wl-add">
        <section class="wl-add__sec">
          <h3 class="wl-add__h"><Icon name="youtube" size={18} /> YouTube link</h3>
          <form class="wl-add__row" onSubmit={submitLink as never}>
            <TextField value={link} onInput={v => { setLink(v); setLinkError(null) }} label="YouTube link" hideLabel
              placeholder="https://www.youtube.com/watch?v=…" error={linkError} data-role="youtube-input" inputMode="url" />
            <Button type="submit" variant="primary" data-action="open-link">Open</Button>
          </form>
        </section>

        <section class="wl-add__sec">
          <h3 class="wl-add__h"><Icon name="file-audio" size={18} /> Audio file</h3>
          <div class={`wl-drop${dragOver ? ' is-over' : ''}`} data-role="drop-zone"
            onDragOver={e => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={e => { e.preventDefault(); e.stopPropagation(); setDragOver(false); void handleFile(e.dataTransfer?.files?.[0]) }}>
            {decoding ? (
              <div class="wl-drop__busy"><Spinner size={18} /><span>Reading “{decoding}”…</span></div>
            ) : (
              <>
                <Icon name="upload" size={22} />
                <div><strong>Drop an audio file</strong> or <button type="button" class="wl-link" onClick={() => fileInput.current?.click()} data-action="choose-file">choose a file…</button></div>
                <div class="wl-muted">MP3, WAV, FLAC, M4A. It stays on your device; next you choose where to separate the stems.</div>
              </>
            )}
            <input ref={fileInput} type="file" accept="audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.webm,.aif,.aiff" class="sr-only" tabIndex={-1}
              data-role="file-input" onChange={e => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; (e.currentTarget as HTMLInputElement).value = ''; void handleFile(f) }} />
          </div>
          {fileError && <p class="wl-field__error" role="alert" data-role="file-error">{fileError}</p>}
        </section>

        <section class="wl-add__sec">
          <h3 class="wl-add__h"><Icon name="cloud" size={18} /> From Google Drive</h3>
          {!drive.signedIn.value ? (
            <div class="wl-add__drive-out">
              <span class="wl-muted">Sign in to see songs saved in your Google Drive.</span>
              <Button size="sm" loading={drive.status.value === 'signing-in'} onClick={() => void signIn()}>Sign in</Button>
            </div>
          ) : cloudOnly.length === 0 ? (
            <p class="wl-muted">Every song in your Google Drive is already on this device.</p>
          ) : (
            <ul class="wl-add__cloud" data-role="cloud-songs">
              {cloudOnly.map(s => (
                <li key={s.id}>
                  <button type="button" class="wl-add__cloud-item" onClick={() => { closeAddSong(); navigate({ name: 'song', id: s.id }) }}>
                    <Icon name="download" size={16} />
                    <span class="wl-add__cloud-title">{s.title}</span>
                    {s.duration ? <span class="wl-muted tnum">{formatTime(s.duration)}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Sheet>
  )
}

export function AddSongHost() {
  return open.value ? <AddSongSheet /> : null
}
