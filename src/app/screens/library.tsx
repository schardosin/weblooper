// Library: every song in one grid (YouTube videos, stem sessions, Drive).
import { signal } from '@preact/signals'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { AppToolbar } from '../shell'
import { Badge, Button, SegmentedControl, TextField, cx } from '../ui/kit/controls'
import { EmptyState, Skeleton } from '../ui/kit/layout'
import { MenuButton, toast, type MenuItem } from '../ui/kit/overlays'
import { Icon } from '../ui/icons'
import { dialogs } from '../ui/dialogs'
import { deleteSong, drive, loading, refresh, songs, syncSong, type LibrarySong } from '../services/library'
import { navigate } from '../services/routes'
import { formatTime } from '../services/practice-session'
import { isAudioFile, openAddSong, openYouTubeLink } from './add-song-sheet'
import { openSeparateSheet } from './separate-sheet'
import './library.css'

type Filter = 'all' | 'stems' | 'youtube'
const query = signal('')
const filter = signal<Filter>('all')

function hashHue(id: string) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return Math.abs(h) % 360
}

function Artwork({ song }: { song: LibrarySong }) {
  const [failed, setFailed] = useState(false)
  if (song.thumbnail && !failed) {
    return <img class="wl-card-art__img" src={song.thumbnail} alt="" loading="lazy" onError={() => setFailed(true)} />
  }
  const hue = hashHue(song.id)
  const bars = Array.from({ length: 28 }, (_, i) => 18 + Math.abs(Math.sin((i + 1) * (hue % 7 + 3) * 0.37)) * 64)
  return (
    <div class="wl-card-art__gen" style={{ background: `linear-gradient(135deg, hsl(${hue} 60% 28%), hsl(${(hue + 50) % 360} 55% 14%))` }}>
      <svg viewBox="0 0 140 80" preserveAspectRatio="none" aria-hidden="true">
        {bars.map((h, i) => <rect key={i} x={4 + i * 4.8} y={40 - h / 2.4} width="2.6" height={h / 1.2} rx="1.3" fill="rgba(255,255,255,0.55)" />)}
      </svg>
    </div>
  )
}

function subtitle(song: LibrarySong) {
  const parts: string[] = []
  if (song.duration) parts.push(formatTime(song.duration))
  parts.push(song.source === 'youtube' ? 'YouTube' : song.youtubeVideoId ? `${song.stemCount ?? ''} stems · YouTube`.trim() : `${song.stemCount ?? ''} stems`.trim())
  if (!song.localAvailable) parts.push('In Google Drive')
  return parts.join(' · ')
}

async function confirmDelete(song: LibrarySong) {
  const res = await dialogs.confirm({
    title: `Delete “${song.title}”?`,
    message: song.source === 'stems' ? 'Removes stems, tabs, loops and lyrics from this device.' : 'Removes this video and its saved loops from your library on this device.',
    confirmLabel: 'Delete',
    destructive: true,
    checkbox: song.inCloud ? { label: 'Also delete from Google Drive', default: !song.localAvailable } : undefined,
  })
  if (!res.ok) return
  const { ok } = await deleteSong(song, { cloud: res.checked || !song.localAvailable })
  toast(ok ? { message: 'Deleted', tone: 'neutral' } : { message: 'Couldn’t remove it from Google Drive. Try signing in again.', tone: 'red' })
}

export function songMenu(song: LibrarySong): MenuItem[] {
  return [
    { label: 'Open', icon: 'chevron-right', run: () => navigate({ name: 'song', id: song.id }) },
    ...(song.source === 'youtube' && song.youtubeVideoId
      ? [{ label: 'Separate stems…', icon: 'stems' as const, run: () => openSeparateSheet({ kind: 'youtube', videoId: song.youtubeVideoId!, title: song.title, duration: song.duration ?? 0 }) }]
      : []),
    song.inCloud
      ? { label: 'Synced to Google Drive', icon: 'cloud-check', disabled: true, run: () => {} }
      : { label: 'Sync to Google Drive', icon: 'upload', disabled: !drive.signedIn.value || !song.localAvailable, hint: drive.signedIn.value ? undefined : 'Sign in first', run: async () => {
          toast('Syncing to Google Drive…')
          toast((await syncSong(song)) ? { message: 'Synced to Google Drive', tone: 'accent' } : { message: 'Couldn’t sync to Google Drive', tone: 'red' })
        } },
    'separator',
    { label: 'Delete…', icon: 'trash', destructive: true, run: () => void confirmDelete(song) },
  ]
}

function SongCard({ song }: { song: LibrarySong }) {
  const open = () => navigate({ name: 'song', id: song.id })
  return (
    <article class="wl-song" data-role="song-card" data-song-id={song.id}>
      <a class="wl-song__link" href={`#/song/${encodeURIComponent(song.id)}`} onClick={e => { e.preventDefault(); open() }} aria-label={`${song.title}, ${subtitle(song)}`}>
        <div class="wl-card-art">
          <Artwork song={song} />
          {song.inCloud && <span class="wl-card-art__cloud" title={song.localAvailable ? 'Synced to Google Drive' : 'In Google Drive'}><Icon name={song.localAvailable ? 'cloud-check' : 'cloud'} size={14} /></span>}
        </div>
        <div class="wl-song__body">
          <h3 class="wl-song__title">{song.title}</h3>
          <p class="wl-song__sub tnum">{subtitle(song)}</p>
          <div class="wl-song__badges">
            {song.hasStems && <Badge tone="accent" icon="stems">Stems</Badge>}
            {song.hasTabs && <Badge icon="tabs-3d">Tabs</Badge>}
            {song.hasLyrics && <Badge tone="blue" icon="lyrics">Lyrics</Badge>}
            {song.hasSongMap && <Badge tone="orange">Song Map</Badge>}
            {!song.hasStems && <Badge icon="youtube">Video</Badge>}
          </div>
        </div>
      </a>
      <div class="wl-song__menu">
        <MenuButton items={() => songMenu(song)} label={`Actions for ${song.title}`} size="sm" variant="filled" />
      </div>
    </article>
  )
}

export function LibraryScreen() {
  const [dropping, setDropping] = useState(false)
  const q = query.value.trim().toLowerCase()
  const f = filter.value
  const all = songs.value
  const list = useMemo(() => all.filter(s => (f === 'all' || (f === 'stems' ? s.hasStems : s.source === 'youtube')) && (!q || s.title.toLowerCase().includes(q))), [all, q, f])

  // Coming back from a song (or another tab) may have changed the library.
  useEffect(() => { void refresh() }, [])

  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; depth++; setDropping(true) }
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDropping(false) }
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDropping(false)
      const file = Array.from(e.dataTransfer?.files ?? []).find(isAudioFile)
      if (file) openAddSong(file)
      else toast({ message: 'Drop an audio file (MP3, WAV, FLAC or M4A).', tone: 'orange' })
    }
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (document.getElementById('wl-overlays')?.querySelector('.wl-sheet')) return
      const text = e.clipboardData?.getData('text') ?? ''
      if (openYouTubeLink(text)) e.preventDefault()
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    document.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over); window.removeEventListener('drop', drop)
      document.removeEventListener('paste', paste)
    }
  }, [])

  const empty = !loading.value && all.length === 0
  return (
    <div class="wl-screen wl-library" data-screen="library">
      <AppToolbar right={<Button variant="primary" size="sm" icon="plus" onClick={() => openAddSong()} data-action="add-song">Add song</Button>} />
      <main class="wl-library__main" data-role="library-scroll">
        <header class="wl-library__head">
          <h1 class="wl-library__title">Library</h1>
          {!empty && (
            <div class="wl-library__tools">
              <TextField value={query.value} onInput={v => { query.value = v }} label="Search songs" hideLabel placeholder="Search" prefix={<Icon name="search" size={16} />} data-role="search" type="search" class="wl-library__search" />
              <SegmentedControl ariaLabel="Show" size="sm" value={f} onChange={v => { filter.value = v }} options={[
                { value: 'all', label: 'All' }, { value: 'stems', label: 'Stems' }, { value: 'youtube', label: 'YouTube' },
              ]} />
            </div>
          )}
        </header>
        {loading.value && all.length === 0 ? (
          <div class="wl-grid" aria-busy="true" aria-label="Loading songs">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} class="wl-song wl-song--skeleton"><Skeleton class="wl-card-art" height="auto" radius={12} /><div class="wl-song__body"><Skeleton width="80%" height={15} /><Skeleton width="45%" height={12} /></div></div>
            ))}
          </div>
        ) : empty ? (
          <EmptyState icon="music" title="Add your first song" text="Paste a YouTube link or choose an audio file to start practicing."
            actions={<Button variant="primary" icon="plus" onClick={() => openAddSong()}>Add song</Button>} class="wl-library__empty" />
        ) : list.length === 0 ? (
          <EmptyState icon="search" title={q ? `No songs match “${query.value.trim()}”` : 'Nothing here yet'} text={q ? 'Try a different search.' : f === 'stems' ? 'Separate a song into stems to see it here.' : 'Paste a YouTube link to add a video.'}
            actions={<Button onClick={() => { query.value = ''; filter.value = 'all' }}>Show all songs</Button>} class="wl-library__empty" />
        ) : (
          <div class="wl-grid" data-role="song-grid">
            {list.map(s => <SongCard key={s.id} song={s} />)}
          </div>
        )}
      </main>
      {dropping && (
        <div class="wl-dropzone-overlay" data-role="drop-overlay" aria-hidden="true">
          <div class="wl-dropzone-overlay__box"><Icon name="upload" size={32} /><strong>Drop to add</strong><span>Audio files are separated into stems</span></div>
        </div>
      )}
    </div>
  )
}

export const libraryState = { query, filter }
export { cx }
