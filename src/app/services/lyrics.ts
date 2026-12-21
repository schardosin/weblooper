// Lyrics for a stem session: load from Drive (Colab results), transcribe in
// Colab as a job, and correct the text of a timed track. Lifted from the
// original app without its DOM; the timing rules are unchanged.
import { signal, type Signal } from '@preact/signals'
import type { LyricSegment, LyricTrack } from '../../lyrics/types'
import type { StemSessionMeta } from '../../stems/persistence'
import { patch } from './session-meta'
import { startJob } from './separation-jobs'

const tracks = new Map<string, Signal<LyricTrack | null>>()

/** Reactive lyric track for a session (null when none yet). */
export function lyricTrack(id: string, initial?: LyricTrack | null): Signal<LyricTrack | null> {
  let s = tracks.get(id)
  if (!s) { s = signal<LyricTrack | null>(initial ?? null); tracks.set(id, s) }
  else if (initial && !s.value) s.value = initial
  return s
}

/** Save a track locally (and to Drive when the session is in the cloud) and show it. */
export async function setLyricTrack(id: string, track: LyricTrack): Promise<void> {
  lyricTrack(id).value = track
  await patch(id, { lyricTrack: track })
}

/** Load Colab results (lyricTrack.json) from the session's Drive folder. */
export async function loadFromDrive(id: string): Promise<LyricTrack | null> {
  const { loadLyricTrackFromCloud } = await import('../../drive/sync')
  const track = await loadLyricTrackFromCloud(id)
  if (track) await setLyricTrack(id, track)
  return track
}

/** On open: show saved lyrics, or quietly pick up Colab results from Drive. */
export function autoLoad(meta: StemSessionMeta): Signal<LyricTrack | null> {
  const s = lyricTrack(meta.id, meta.lyricTrack ?? null)
  if (!s.value) {
    void import('../../drive').then(async ({ isSignedIn, isSessionInCloud }) => {
      if (!isSignedIn() || !isSessionInCloud(meta.id)) return
      try {
        const { loadLyricTrackFromCloud } = await import('../../drive/sync')
        const track = await loadLyricTrackFromCloud(meta.id)
        if (track && !s.value) {
          const { updateStemSessionLyricTrack } = await import('../../stems/persistence')
          updateStemSessionLyricTrack(meta.id, track)
          s.value = track
        }
      } catch (e) { console.warn('[lyrics] auto-load from Drive failed (non-fatal)', e) }
    }).catch(() => {})
  }
  return s
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim()
function similarity(a: string, b: string): number {
  const na = normalize(a), nb = normalize(b)
  if (na === nb) return 1
  if (!na || !nb) return 0
  const trigrams = (s: string) => { const t = new Set<string>(); for (let i = 0; i <= s.length - 3; i++) t.add(s.slice(i, i + 3)); return t }
  const ta = trigrams(na), tb = trigrams(nb)
  if (!ta.size || !tb.size) return 0
  let inter = 0
  for (const t of ta) if (tb.has(t)) inter++
  return (2 * inter) / (ta.size + tb.size)
}

/**
 * Replace the text of a timed track, keeping its timing. Same rules as before:
 * equal line counts map 1:1; otherwise each segment takes the most similar
 * line (repeated choruses), when similarity is above 0.3.
 */
export function applyOwnLyrics(track: LyricTrack, text: string): LyricTrack {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  const segments: LyricSegment[] = [...track.segments]
  if (lines.length === segments.length) {
    for (let i = 0; i < segments.length; i++) segments[i] = { ...segments[i], text: lines[i], source: 'user' }
  } else {
    for (let i = 0; i < segments.length; i++) {
      let best = 0, bestLine = segments[i].text
      for (const l of lines) { const sc = similarity(segments[i].text, l); if (sc > best) { best = sc; bestLine = l } }
      if (best > 0.3) segments[i] = { ...segments[i], text: bestLine, source: 'user' }
    }
  }
  return { ...track, segments, lastEditedAt: Date.now() }
}

/** Correct the lyrics text of a session's timed track. Throws when there is no timing yet. */
export async function saveOwnLyrics(id: string, text: string): Promise<LyricTrack> {
  const current = lyricTrack(id).value
  if (!current?.segments.length) throw new Error('Transcribe the song first: your lyrics are matched to its timing.')
  if (!text.trim()) return current
  const next = applyOwnLyrics(current, text)
  await setLyricTrack(id, next)
  return next
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' })) }, { once: true })
  })
}

/** Transcribe in Google Colab: upload if needed, create the notebook, open it, poll every 15 s (up to 10 min). */
export function runColab(meta: StemSessionMeta, stems: Array<{ name: string; buffer: AudioBuffer }>, title: string) {
  return startJob('lyrics', `Lyrics · ${title}`, async ctx => {
    if (!stems.some(s => s.name.toLowerCase().includes('vocal'))) throw new Error('This song has no vocals stem.')
    const drive = await import('../../drive')
    if (!drive.isSignedIn()) throw new Error('Sign in to Google Drive first.')
    const sync = await import('../../drive/sync')
    ctx.update({ step: 'Finding this song in your Google Drive…', progress: null })
    let folderId = (await sync.fetchCloudSessions()).find(s => s.id === meta.id)?.driveFolderId ?? ''
    if (!folderId) {
      ctx.update({ step: 'Uploading the song to Google Drive…' })
      await drive.uploadStemSession({ ...meta, stemNames: stems.map(s => s.name) }, stems)
      folderId = (await sync.fetchCloudSessions()).find(s => s.id === meta.id)?.driveFolderId ?? ''
    }
    if (!folderId) throw new Error('Couldn’t upload this song to Google Drive. Try Sync to Google Drive, then try again.')
    ctx.update({ step: 'Preparing a Colab notebook in your Google Drive…' })
    const notebookId = await sync.createColabNotebookForSession(meta.id, folderId)
    const url = `https://colab.research.google.com/drive/${notebookId}`
    try { window.open(url, '_blank') } catch {}
    const startedAt = new Date().toISOString()
    ctx.update({ status: 'waiting', step: 'In Colab choose Runtime › Change runtime type › T4 GPU, then Run all. Lyrics load here when it finishes.', detail: { link: { label: 'Open Colab', url } } })
    const deadline = Date.now() + 10 * 60_000
    while (Date.now() < deadline) {
      await sleep(15_000, ctx.signal)
      try {
        const track = await sync.loadLyricTrackFromCloud(meta.id)
        const processedAt = track?.metadata?.processedAt
        if (!track || !processedAt || new Date(processedAt) < new Date(startedAt)) continue
        await setLyricTrack(meta.id, track)
        return { sessionId: meta.id }
      } catch (e: any) {
        if (e?.name === 'AbortError') throw e
        console.debug('[lyrics poll]', e)
      }
    }
    throw new Error('Colab didn’t finish within 10 minutes. Finish the notebook, then use Load results from Google Drive.')
  })
}
