/**
 * Tabs page for stem practice: import a Guitar Pro / MusicXML file, render the
 * chosen track as tablature with alphaTab, auto-sync it to the guitar stem and
 * let the alphaTab cursor follow the StemPlayer (external-media mode — audio
 * always comes from the stems; alphaTab never plays sound itself).
 */
import './tab-view.css'
import * as alphaTab from '@coderline/alphatab'
import type { SongStructure } from '../structure/types'
import { buildTickLookup, extractPlayedBars, extractTrackNotes } from './score-extract'
import type { AlignResult, PlayedBar, ScoreNote } from './align'
import { isValidTabSheet, tabFormatFromName, type SyncConfidence, type TabAnchor, type TabFormat, type TabSheetMeta, type TabSyncPoint } from './types'
import { audioToTabMs } from './time-map'
import {
  NOTE_SPEEDS, NOTE_SPEED_LABELS, loadDisplay, loadNoteSpeed, mountHighway, saveDisplay, saveNoteSpeed,
  type HighwayHandle, type NoteSpeed, type TabDisplay,
} from './highway-view'

export const TAB_VIEW_STATES = ['empty', 'loading', 'aligning', 'ready', 'error'] as const
export type TabViewState = (typeof TAB_VIEW_STATES)[number]

export const TAB_ACCEPT = '.gp,.gp3,.gp4,.gp5,.gpx,.musicxml,.mxl,.xml'

export interface TabViewPlayer {
  play(): void
  pause(): void
  seek(sec: number): void
  getRate(): number
  isPlaying(): boolean
  getTime(): number
  /** Restart from the loop start (or the track start when not looping). */
  restart?(): void
}

export interface TabViewOptions {
  container: HTMLElement
  sessionId?: string
  title: string
  /** Song duration (s). */
  duration: number
  getGuitarStem: () => AudioBuffer | null
  getStructure: () => SongStructure | undefined
  /** Current loop as search window (s), or null when not looping. */
  getSectionWindow: () => [number, number] | null
  player: TabViewPlayer
  initial?: TabSheetMeta
  onChange: (sheet: TabSheetMeta | undefined) => void
  /** Hide the built-in 3D/2D buttons (the host app switches the display itself). */
  hideDisplayToggle?: boolean
  /** In-app confirmation before Remove. */
  confirmRemove: () => Promise<boolean>
}

export interface TabViewHandle {
  setTime(sec: number): void
  setPlaying(playing: boolean): void
  setRate(rate: number): void
  scrollToTime(sec: number): void
  getState(): TabViewState
  /** Played-bar index (0-based) the cursor is in. */
  getCursorBar(): number
  /** View actually shown: the saved choice, or 2D when this tab can't be drawn in 3D. */
  getDisplay(): TabDisplay
  setDisplay(d: TabDisplay): void
  /** Tab-score time (ms) for the current stem time, as drawn by the 3D highway. */
  getTabTimeMs(): number
  /** Frames the 3D highway has drawn (test hook). */
  getHighwayFrames(): number
  /** Track shown in the 2D / 3D views (the sync track stays the one matched to the guitar stem). */
  getViewTrack(): number
  /** True while switching instrument (3D model / 2D render in progress). */
  isSwitchingTrack(): boolean
  setViewTrack(index: number): Promise<void>
  /** Focus view: the 3D highway fills the window with only Play/Pause and Restart. */
  isFocused(): boolean
  setFocus(on: boolean): void
  readonly api: alphaTab.AlphaTabApi | null
  destroy(): void
}

interface Storage {
  saveStemSessionTabFile(id: string, bytes: Uint8Array, ext: string): Promise<void>
  loadStemSessionTabFile(id: string): Promise<{ bytes: Uint8Array; ext: string } | null>
  deleteStemSessionTabFile(id: string): Promise<void>
}

const CONFIDENCE_LABEL: Record<SyncConfidence, string> = { high: 'high', medium: 'medium', low: 'low', none: 'tab tempo' }
const CONFIDENCE_HINT: Record<SyncConfidence, string> = {
  high: 'Bars line up with the Song Map and the notes clearly match the guitar stem.',
  medium: 'Most bars line up, but some may be off. Play through and use Adjust if needed.',
  low: 'The tab and the guitar stem did not match well. Check the tab is for this recording, or use Adjust → Set bar N here.',
  none: 'Not auto-synced: the cursor follows the tab’s own tempo.',
}

/** Song name to search tab sites for: file/video title without extension, "YouTube — " prefix or video tags. */
export function tabSearchQuery(title: string): string {
  return title
    .replace(/^YouTube — /, '')
    .replace(/\.(mp3|wav|flac|m4a|aac|ogg|opus|webm|mp4|aiff?)$/i, '')
    .replace(/[([][^)\]]*(official|video|audio|lyrics?|visuali[sz]er|remaster(ed)?|hd|4k|live)[^)\]]*[)\]]/gi, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
export const gprotabSearchUrl = (q: string) => `https://gprotab.net/en/search?type=song&q=${encodeURIComponent(q)}`
/** Ultimate Guitar title search filtered to Guitar Pro files (type=500). */
export const ultimateGuitarSearchUrl = (q: string) => `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}&type=500`

function esc(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

/** Menu label for a track: name plus strings, or what it is when it has no tablature. */
export function trackLabel(score: alphaTab.model.Score, i: number): string {
  const t = score.tracks[i]
  const name = t.name?.trim() || `Track ${i + 1}`
  if (t.staves.some(s => s.isPercussion)) return `${name} · drums`
  const st = t.staves.find(s => s.isStringed && !s.isPercussion)
  return st ? `${name} · ${st.tuning.length} strings` : `${name} · notation`
}

/** Guitar-like, non-percussion tracks first; default = first of those. */
export function rankTracks(score: alphaTab.model.Score): number[] {
  const tracks = score.tracks.map((t, i) => {
    const percussion = t.staves.every(s => s.isPercussion)
    const strings = t.staves[0]?.tuning?.length ?? 0
    const guitarName = /guit|gtr|lead|solo|rhythm/i.test(t.name)
    const score = (percussion ? -100 : 0) + (guitarName ? 10 : 0) + (strings === 6 || strings === 7 ? 5 : strings > 0 ? 1 : 0)
    return { i, score }
  })
  return tracks.filter(t => t.score > -50).sort((a, b) => b.score - a.score || a.i - b.i).map(t => t.i)
}

export function mountTabView(opts: TabViewOptions): TabViewHandle {
  const { container } = opts
  let state: TabViewState = 'empty'
  let sheet: TabSheetMeta | undefined
  let fileBytes: Uint8Array | null = null
  let fileExt = 'gp'
  let score: alphaTab.model.Score | null = null
  /** Track the sync is computed from (sheet.trackIndex). */
  let trackIndex = 0
  /** Track shown in 2D / 3D (sheet.viewTrackIndex ?? trackIndex). */
  let viewTrack = 0
  let tickLookup: ReturnType<typeof buildTickLookup> | null = null
  let playedBars: PlayedBar[] = []
  let notes: ScoreNote[] = []
  let api: alphaTab.AlphaTabApi | null = null
  let output: alphaTab.synth.IExternalMediaSynthOutput | null = null
  let worker: Worker | null = null
  let progress = 0
  let message = ''
  let lastTimeMs = 0
  let destroyed = false
  let adjustOpen = false
  /** Bar chosen with ‹ › in the Adjust strip; null = follow the cursor. */
  let targetBar: number | null = null
  let persistTimer: ReturnType<typeof setTimeout> | null = null
  let visibility: ResizeObserver | null = null
  let storage: Storage | null = null
  let display: TabDisplay = loadDisplay()
  let noteSpeed: NoteSpeed = loadNoteSpeed()
  let highway: HighwayHandle | null = null
  let arrangement: any | null = null
  /** This tab can't be drawn in 3D (no stringed or drum staff, model failed, no canvas). */
  let fallback2d = false
  let hwMsg = ''
  const NO_3D = "This part can't be shown in 3D — showing it in 2D."
  const getStorage = async () => (storage ??= (await import('../stems')) as unknown as Storage)

  container.classList.add('tab-view')
  container.innerHTML = `
    <div class="tab-toolbar" data-role="toolbar"></div>
    <div class="tab-adjust" data-role="adjust" hidden></div>
    <div class="tab-status" data-role="status" role="status"></div>
    <div class="tab-body" data-role="body">
      <div class="tab-empty" data-role="empty">
        <div class="tab-empty-title">No tab yet</div>
        <div class="tab-empty-text">Import a Guitar Pro (.gp, .gp3–.gp7, .gpx) or MusicXML file. It is synced automatically to the guitar stem.</div>
        <div class="tab-empty-actions">
          <button type="button" class="tab-btn tab-btn-primary" data-action="import">Import Guitar Pro / MusicXML</button>
        </div>
        <form class="tab-find" data-role="find" role="search" aria-label="Find a tab online">
          <div class="tab-find-label">Find a Guitar Pro file online</div>
          <div class="tab-find-row">
            <input type="search" class="tab-find-input" data-role="find-q" aria-label="Song to search for" placeholder="Artist or song" autocomplete="off" enterkeyhint="search">
            <a class="tab-btn tab-find-go" data-role="ultimate-guitar" target="_blank" rel="noopener noreferrer" title="Community Guitar Pro tabs with ratings (free account needed to download)">Search Ultimate Guitar ↗</a>
            <a class="tab-link" data-role="gprotab" target="_blank" rel="noopener noreferrer" title="Free Guitar Pro files, no account needed">GProTab ↗</a>
          </div>
          <div class="tab-find-hint">Opens in a new tab. Download the Guitar Pro file there (Ultimate Guitar needs a free account), then drop it here or use Import. For personal practice only.</div>
        </form>
        <div class="tab-empty-note">Tab files stay on this device and in your own Google Drive.</div>
      </div>
      <div class="tab-highway" data-role="highway" hidden>
        <button type="button" class="tab-focus-open" data-action="focus" aria-label="Focus view" title="Focus view: 3D highway only (F)">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>
        </button>
        <div class="tab-focus-bar" data-role="focus-bar" role="toolbar" aria-label="Focus view controls">
          <button type="button" class="tab-focus-btn" data-action="focus-restart" data-role="focus-restart">↺ <span>Restart</span></button>
          <button type="button" class="tab-focus-btn tab-focus-play" data-action="focus-play" data-role="focus-play">▶ <span>Play</span></button>
          <button type="button" class="tab-focus-btn tab-focus-exit" data-action="focus-exit" aria-label="Exit focus view" title="Exit focus view (Esc)">✕</button>
        </div>
      </div>
      <div class="tab-scroll" data-role="scroll" hidden><div class="tab-surface" data-role="surface"></div></div>
    </div>
    <input type="file" accept="${TAB_ACCEPT}" data-role="file" hidden>
  `
  const q = <T extends HTMLElement>(role: string) => container.querySelector<T>(`[data-role="${role}"]`)!
  const toolbar = q('toolbar'), status = q('status'), empty = q('empty'), adjustEl = q('adjust')
  const scroll = q('scroll'), surface = q('surface'), fileInput = q<HTMLInputElement>('file')
  const highwayEl = q('highway')
  const focusPlay = q('focus-play'), focusRestart = q('focus-restart')
  let focused = false
  function updateFocusControls() {
    const playing = opts.player.isPlaying()
    focusPlay.innerHTML = playing ? '❚❚ <span>Pause</span>' : '▶ <span>Play</span>'
    focusPlay.setAttribute('aria-label', playing ? 'Pause' : 'Play')
    focusRestart.innerHTML = `↺ <span>${opts.getSectionWindow() ? 'Restart loop' : 'Restart'}</span>`
  }
  function setFocus(on: boolean) {
    on = on && !highwayEl.hidden
    if (on === focused) return
    focused = on
    container.classList.toggle('tab-focused', on)
    document.documentElement.classList.toggle('tab-focus-open', on)
    updateFocusControls()
    if (on) focusPlay.focus()
    else highwayEl.querySelector<HTMLElement>('.tab-focus-open')?.focus()
  }
  const effectiveDisplay = (): TabDisplay => (fallback2d ? '2d' : display)
  const findQ = q<HTMLInputElement>('find-q'), ugLink = q<HTMLAnchorElement>('ultimate-guitar'), gprotabLink = q<HTMLAnchorElement>('gprotab')
  const updateFindLinks = () => {
    const query = findQ.value.trim() || tabSearchQuery(opts.title)
    ugLink.href = ultimateGuitarSearchUrl(query)
    gprotabLink.href = gprotabSearchUrl(query)
  }
  findQ.value = tabSearchQuery(opts.title)
  updateFindLinks()
  findQ.addEventListener('input', updateFindLinks)
  // Enter in the search field opens Ultimate Guitar (a real link click, so popup blockers allow it).
  q('find').addEventListener('submit', ev => { ev.preventDefault(); updateFindLinks(); ugLink.click() })

  function setState(next: TabViewState, msg = '') {
    state = next
    message = msg
    container.dataset.state = next
    render()
  }

  function render() {
    empty.hidden = state !== 'empty' && !(state === 'error' && !score)
    const scoreVisible = !!score && state !== 'loading'
    const eff = effectiveDisplay()
    scroll.hidden = !scoreVisible || eff !== '2d'
    highwayEl.hidden = !scoreVisible || eff !== '3d'
    highway?.setActive(scoreVisible && eff === '3d')
    if (highwayEl.hidden && focused) setFocus(false)
    const showToolbar = scoreVisible
    toolbar.hidden = !showToolbar
    if (showToolbar) {
      const conf: SyncConfidence = sheet?.confidence ?? 'none'
      const badge = state === 'aligning'
        ? '<span class="tab-badge tab-badge-pending">Syncing…</span>'
        : `<span class="tab-badge tab-badge-${conf}" data-role="badge" data-confidence="${conf}" title="${esc(CONFIDENCE_HINT[conf])}">${conf === 'none' ? 'Tab tempo' : `Synced · ${CONFIDENCE_LABEL[conf]}`}</span>`
      toolbar.innerHTML = `
        <div class="tab-title"><span class="tab-file" title="${esc(sheet?.fileName ?? '')}">${esc(sheet?.fileName ?? 'Tab')}</span>${score!.tracks.length > 1
          ? `<select class="tab-track-select" data-role="track" aria-label="Instrument" title="Instrument shown in the 2D and 3D views">${score!.tracks.map((_, i) => `<option value="${i}" ${i === viewTrack ? 'selected' : ''}>${esc(trackLabel(score!, i))}</option>`).join('')}</select>`
          : `<span class="tab-track">${esc(trackLabel(score!, 0))}</span>`}${badge}</div>
        <div class="tab-actions">
          <div class="tab-seg" role="group" aria-label="Tab view"${opts.hideDisplayToggle ? ' hidden' : ''}>
            <button type="button" class="tab-btn" data-action="display" data-display="3d" aria-pressed="${eff === '3d'}" ${fallback2d ? 'disabled title="This part can&#39;t be shown in 3D"' : 'title="3D note highway"'}>3D</button>
            <button type="button" class="tab-btn" data-action="display" data-display="2d" aria-pressed="${eff === '2d'}" title="2D tablature">2D</button>
          </div>
          ${eff === '3d' ? `<select class="tab-speed" data-role="note-speed" aria-label="Note speed" title="How fast notes travel on the 3D highway">${(Object.keys(NOTE_SPEEDS) as NoteSpeed[]).map(k => `<option value="${k}" ${k === noteSpeed ? 'selected' : ''}>${NOTE_SPEED_LABELS[k]}</option>`).join('')}</select>` : ''}
          <button type="button" class="tab-btn" data-action="adjust" aria-pressed="${adjustOpen}">Adjust</button>
          <button type="button" class="tab-btn" data-action="realign" title="Re-run auto-sync. Uses the current loop as the search window">Re-align</button>
          <button type="button" class="tab-btn" data-action="replace">Replace</button>
          <button type="button" class="tab-btn tab-btn-danger" data-action="remove">Remove</button>
        </div>`
    }
    let statusHtml = ''
    if (state === 'loading') statusHtml = '<span class="tab-spinner"></span><span>Reading tab file…</span>'
    else if (state === 'aligning') statusHtml = `<span class="tab-spinner"></span><span>${alignLabel} ${Math.round(progress * 100)}%</span>`
    else if (state === 'ready' && hwMsg) statusHtml = `<span class="tab-note">${esc(hwMsg)}</span>`
    else if (state === 'error') statusHtml = `<span class="tab-error">${esc(message)}</span>${score ? '' : '<button type="button" class="tab-btn" data-action="import">Choose another file</button>'}`
    status.innerHTML = statusHtml
    status.hidden = !statusHtml
    renderAdjust()
  }

  function fmtOffset(ms: number) { return `${ms >= 0 ? '+' : '−'}${Math.abs(Math.round(ms))} ms` }

  function renderAdjust() {
    const show = adjustOpen && showToolbarNow()
    adjustEl.hidden = !show
    if (!show) return
    const bar = targetBarIndex()
    const anchors = sheet?.anchors?.length ?? 0
    adjustEl.innerHTML = `
      <div class="tab-adjust-group" role="group" aria-label="Sync offset">
        <button type="button" class="tab-btn" data-action="nudge" data-delta="-100" aria-label="Earlier 100 ms">−100</button>
        <button type="button" class="tab-btn" data-action="nudge" data-delta="-10" aria-label="Earlier 10 ms">−10</button>
        <span class="tab-offset" data-role="offset">Offset ${fmtOffset(sheet?.offsetMs ?? 0)}</span>
        <button type="button" class="tab-btn" data-action="nudge" data-delta="10" aria-label="Later 10 ms">+10</button>
        <button type="button" class="tab-btn" data-action="nudge" data-delta="100" aria-label="Later 100 ms">+100</button>
      </div>
      <div class="tab-adjust-group">
        <button type="button" class="tab-btn" data-action="bar-prev" aria-label="Previous bar">‹</button>
        <button type="button" class="tab-btn tab-btn-primary" data-action="set-bar" data-role="set-bar" title="Pin this bar to the current playback time and re-sync around it">Set bar ${bar + 1} here</button>
        <button type="button" class="tab-btn" data-action="bar-next" aria-label="Next bar">›</button>
        <button type="button" class="tab-btn" data-action="clear-anchors" ${anchors ? '' : 'disabled'}>Clear anchors${anchors ? ` (${anchors})` : ''}</button>
        <button type="button" class="tab-btn" data-action="adjust-done">Done</button>
      </div>`
  }

  function showToolbarNow() { return !!score && state !== 'loading' }

  /** Played-bar index whose synced start is nearest the current playback time. */
  function cursorBar(): number {
    const pts = sheet?.syncPoints ?? []
    if (!pts.length) return 0
    let best = 0, bestD = Infinity
    pts.forEach((p, i) => { const d = Math.abs(p.millisecondOffset - lastTimeMs); if (d < bestD) { bestD = d; best = i } })
    return best
  }

  function targetBarIndex(): number {
    const n = Math.max(1, playedBars.length)
    return Math.max(0, Math.min(n - 1, targetBar ?? cursorBar()))
  }

  function updateSetBarLabel() {
    const btn = adjustEl.querySelector('[data-role="set-bar"]')
    const label = `Set bar ${targetBarIndex() + 1} here`
    if (btn && btn.textContent !== label) btn.textContent = label
  }

  /** Played-bar index the cursor is currently inside (for Song Map → tab checks). */
  function barAtTime(ms: number): number {
    const pts = sheet?.syncPoints ?? []
    let idx = 0
    pts.forEach((p, i) => { if (p.millisecondOffset <= ms + 1) idx = i })
    return idx
  }

  function nudge(delta: number) {
    if (!sheet || !sheet.syncPoints.length) return
    sheet = { ...sheet, offsetMs: sheet.offsetMs + delta, syncPoints: sheet.syncPoints.map(p => ({ ...p, millisecondOffset: p.millisecondOffset + delta })) }
    applySyncPoints(sheet.syncPoints)
    const off = adjustEl.querySelector('[data-role="offset"]')
    if (off) off.textContent = `Offset ${fmtOffset(sheet.offsetMs)}`
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => { persistTimer = null; if (sheet) opts.onChange(sheet) }, 400)
  }

  async function setBarHere() {
    if (!sheet || !playedBars.length) return
    const i = targetBarIndex()
    targetBar = null
    const b = playedBars[i]
    const anchor: TabAnchor = { barIndex: b.barIndex, barOccurence: b.barOccurence, ms: Math.round(lastTimeMs) }
    const anchors = (sheet.anchors ?? []).filter(a => !(a.barIndex === b.barIndex && a.barOccurence === b.barOccurence))
    anchors.push(anchor)
    // Anchors are absolute media times: drop the global offset so it is not applied twice.
    sheet = { ...sheet, anchors, offsetMs: 0 }
    await runAlignment(null, 'Re-aligning…')
  }

  // ---------- file import ----------
  /**
   * Bumped whenever the user imports, replaces or removes a tab. Every async load step
   * captures it and stops if it changed, so a slower earlier load (e.g. the restore of the
   * saved tab from storage / Drive on session open) can never overwrite a newer import.
   */
  let loadGen = 0
  const stale = (g: number) => destroyed || g !== loadGen

  async function importFile(file: File) {
    const g = ++loadGen
    const format = tabFormatFromName(file.name)
    if (!format) { setState('error', "This file isn't a supported Guitar Pro / MusicXML tab."); return }
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (stale(g)) return
    await openBytes(bytes, format, file.name, undefined, g)
  }

  function parse(bytes: Uint8Array): alphaTab.model.Score | null {
    try { return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings()) } catch { return null }
  }

  /** Open a tab file with all its tracks. With `saved`, apply its sync points; otherwise sync to the best guitar track. */
  async function openBytes(bytes: Uint8Array, format: TabFormat, fileName: string, saved: TabSheetMeta | undefined, g: number) {
    if (stale(g)) return
    setState('loading')
    const parsed = parse(bytes)
    if (!parsed || !parsed.tracks.length) {
      score = null
      setState('error', "This file isn't a supported Guitar Pro / MusicXML tab.")
      return
    }
    score = parsed
    fileBytes = bytes
    fileExt = format
    const ranked = rankTracks(parsed)
    if (saved) {
      sheet = saved
      const last = parsed.tracks.length - 1
      await showTrack(Math.min(saved.trackIndex, last), Math.min(saved.viewTrackIndex ?? saved.trackIndex, last), false, g)
      return
    }
    const best = ranked[0] ?? 0
    sheet = { version: 1, fileName, format, trackIndex: best, syncPoints: [], confidence: 'none', offsetMs: 0, anchors: [] }
    await showTrack(best, best, true, g)
  }

  // ---------- rendering + sync ----------
  function ensureApi() {
    if (api) return api
    const base = (import.meta as any).env?.BASE_URL ?? '/'
    api = new alphaTab.AlphaTabApi(surface, {
      core: { fontDirectory: `${base}font/`, engine: 'svg' },
      display: { layoutMode: alphaTab.LayoutMode.Page, scale: 0.95 },
      player: {
        playerMode: alphaTab.PlayerMode.EnabledExternalMedia,
        enableCursor: true,
        enableAnimatedBeatCursor: true,
        scrollMode: alphaTab.ScrollMode.Continuous,
        scrollElement: scroll,
        enableSeekToClick: true,
      },
    } as any)
    const handler: alphaTab.synth.IExternalMediaHandler = {
      get backingTrackDuration() { return opts.duration * 1000 },
      get playbackRate() { return opts.player.getRate() },
      set playbackRate(_v: number) { /* speed is owned by the stem player */ },
      get masterVolume() { return 1 },
      set masterVolume(_v: number) { /* volume is owned by the stem mixer */ },
      seekTo(ms: number) { opts.player.seek(Math.max(0, ms / 1000)) },
      play() { if (!opts.player.isPlaying()) opts.player.play() },
      pause() { if (opts.player.isPlaying()) opts.player.pause() },
    }
    const attach = () => {
      const out = api?.player?.output as unknown as alphaTab.synth.IExternalMediaSynthOutput | undefined
      if (out && 'updatePosition' in out) { out.handler = handler; output = out }
    }
    attach()
    // alphaTab skips rendering while the Tabs page is hidden (width 0); render when it becomes visible.
    let lastWidth = scroll.clientWidth
    visibility = new ResizeObserver(() => {
      const w = scroll.clientWidth
      if (w > 0 && lastWidth === 0 && api?.score) { try { api.render() } catch {} }
      lastWidth = w
    })
    visibility.observe(scroll)
    api.playerReady.on(() => { attach(); pushTime(lastTimeMs) })
    api.midiLoaded.on(() => { attach(); pushTime(lastTimeMs) })
    return api
  }

  function applySyncPoints(points: TabSyncPoint[]) {
    if (!api?.score || !points.length) return
    api.score.applyFlatSyncPoints(points.map(p => ({ ...p })) as any)
    api.updateSyncPoints()
    pushTime(lastTimeMs)
  }

  /** Stringed parts as tablature only; drums, piano and vocals keep their notation. */
  function setStaffDisplay(s: alphaTab.model.Score) {
    for (const t of s.tracks) for (const st of t.staves) {
      if (st.isStringed && !st.isPercussion) { (st as any).showTablature = true; (st as any).showStandardNotation = false }
    }
  }

  /** Load the file with every track: sync from `syncIndex`, show `showIndex`. */
  async function showTrack(syncIndex: number, showIndex: number, align: boolean, g: number) {
    if (!score || stale(g)) return
    trackIndex = syncIndex
    viewTrack = showIndex
    if (sheet) sheet = { ...sheet, trackIndex: syncIndex, ...(showIndex !== syncIndex ? { viewTrackIndex: showIndex } : { viewTrackIndex: undefined }) }
    const lookup = buildTickLookup(score)
    tickLookup = lookup
    playedBars = extractPlayedBars(lookup)
    notes = extractTrackNotes(score, syncIndex, lookup, playedBars)
    await ensureHighwayModel(showIndex, lookup)
    if (stale(g) || !score) return
    pushHighwayTime()
    const a = ensureApi()
    const loaded = await new Promise<boolean>(resolve => {
      a.scoreLoaded.on(function once(s: alphaTab.model.Score) {
        a.scoreLoaded.off(once)
        setStaffDisplay(s)
        resolve(true)
      })
      if (!a.load(fileBytes!, [showIndex])) resolve(false)
    })
    if (stale(g)) return
    if (!loaded) { setState('error', "This file isn't a supported Guitar Pro / MusicXML tab."); return }
    a.renderTracks([a.score!.tracks[showIndex]])
    if (!align && sheet?.syncPoints.length) {
      applySyncPoints(sheet.syncPoints)
      setState('ready')
      return
    }
    applySyncPoints(provisionalPoints())
    await runAlignment()
  }

  /** fretfall's highway model for this track; falls back to 2D when it can't be built. */
  async function ensureHighwayModel(index: number, lookup: ReturnType<typeof buildTickLookup>) {
    let built: { arrangement: any } | null = null
    try {
      const { buildArrangement } = await import('./fretfall/song-from-score')
      built = buildArrangement(score!, lookup, index)
    } catch (e) { console.warn('[tabs] could not load the 3D highway', e) }
    if (!built) {
      arrangement = null
      highway?.setModel(null)
      fallback2d = true
      hwMsg = NO_3D
      return
    }
    highway ??= mountHighway(highwayEl, noteSpeed)
    if (!highway) { arrangement = null; fallback2d = true; hwMsg = NO_3D; return }
    arrangement = built.arrangement
    fallback2d = false
    hwMsg = ''
    highway.setModel(arrangement)
  }

  /** Show another instrument from the file in 2D and 3D. Sync points are per bar, so they apply unchanged. */
  let switching = 0
  async function setViewTrack(index: number) {
    if (!score || !sheet || index === viewTrack || index < 0 || index >= score.tracks.length) return
    switching++
    try { await switchViewTrack(index) } finally { switching-- }
  }
  async function switchViewTrack(index: number) {
    if (!score || !sheet) return
    viewTrack = index
    sheet = { ...sheet, viewTrackIndex: index === trackIndex ? undefined : index }
    opts.onChange(sheet)
    await ensureHighwayModel(index, tickLookup ?? buildTickLookup(score))
    if (destroyed || !score) return
    const t = api?.score?.tracks[index]
    if (t) {
      try { api!.renderTracks([t]) } catch (e) { console.warn('[tabs] could not render track', e) }
      if (sheet.syncPoints.length) applySyncPoints(sheet.syncPoints)
    }
    render()
    pushTime(lastTimeMs)
  }

  function currentPoints(): TabSyncPoint[] {
    return sheet?.syncPoints.length ? sheet.syncPoints : playedBars.length ? provisionalPoints() : []
  }
  function tabTimeMs(): number {
    return audioToTabMs(currentPoints(), playedBars, lastTimeMs)
  }
  function pushHighwayTime() {
    if (!highway || !arrangement) return
    highway.setTabTime(tabTimeMs() / 1000, opts.player.isPlaying())
  }

  function setDisplay(next: TabDisplay) {
    if (next === '3d' && fallback2d) return
    const wasHidden = scroll.clientWidth === 0
    display = next
    saveDisplay(next)
    render()
    if (next === '2d' && wasHidden && api?.score) { try { api.render() } catch {} }
    pushTime(lastTimeMs)
  }

  /** Before alignment finishes: the tab's own tempo, bar 0 at the first downbeat. */
  function provisionalPoints(): TabSyncPoint[] {
    const first = opts.getStructure()?.bars[0]?.start ?? 0
    return playedBars.map(b => ({ barIndex: b.barIndex, barOccurence: b.barOccurence, barPosition: 0, millisecondOffset: Math.round(first * 1000 + b.startMs) }))
  }

  function stemSamples(): { samples: Float32Array; sr: number } | null {
    const buf = opts.getGuitarStem()
    if (!buf) return null
    const ch0 = buf.getChannelData(0)
    const out = new Float32Array(ch0.length)
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c)
      for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels
    }
    return { samples: out, sr: buf.sampleRate }
  }

  function startWorker(): Worker {
    // NOTE: single expression so Vite bundles the worker.
    return new Worker(new URL('./workers/align-worker.ts', import.meta.url), { type: 'module' })
  }

  let alignLabel = 'Aligning tab to the guitar stem…'
  async function runAlignment(windowSec?: [number, number] | null, label = 'Aligning tab to the guitar stem…') {
    alignLabel = label
    if (!sheet) return
    const g = loadGen
    const audio = stemSamples()
    if (!audio || !playedBars.length || !notes.length) {
      sheet = { ...sheet, syncPoints: provisionalPoints(), confidence: 'none', alignedAt: new Date().toISOString() }
      await persist(true)
      setState('error', "Couldn't auto-sync — following the tab's tempo.")
      return
    }
    progress = 0
    setState('aligning')
    worker?.terminate()
    const w = (worker = startWorker())
    const structure = opts.getStructure()
    const anchors: TabAnchor[] = sheet.anchors ?? []
    try {
      const result = await new Promise<AlignResult>((resolve, reject) => {
        w.onmessage = (ev: MessageEvent) => {
          const m = ev.data
          if (m.type === 'progress') { progress = m.fraction; if (state === 'aligning') render() }
          else if (m.type === 'result') resolve(m as AlignResult)
          else if (m.type === 'error') reject(new Error(m.message))
        }
        w.onerror = e => reject(new Error(e.message || 'Alignment worker failed'))
        w.postMessage({
          type: 'align',
          samples: audio.samples,
          sr: audio.sr,
          notes,
          bars: playedBars,
          downbeats: structure?.bars.map(b => b.start) ?? [],
          sectionWindowMs: windowSec ? [windowSec[0] * 1000, windowSec[1] * 1000] : null,
          anchors,
          offsetMs: sheet!.offsetMs,
        }, [audio.samples.buffer])
      })
      if (stale(g) || !sheet) return
      sheet = { ...sheet, syncPoints: result.syncPoints, confidence: result.confidence, alignedAt: new Date().toISOString() }
      applySyncPoints(sheet.syncPoints)
      await persist(true)
      setState('ready')
    } catch (e) {
      console.warn('[tabs] alignment failed', e)
      if (stale(g) || !sheet) return
      sheet = { ...sheet, syncPoints: provisionalPoints(), confidence: 'none', alignedAt: new Date().toISOString() }
      applySyncPoints(sheet.syncPoints)
      await persist(true)
      setState('error', "Couldn't auto-sync — following the tab's tempo.")
    } finally {
      if (worker === w) { w.terminate(); worker = null }
    }
  }

  async function persist(withFile: boolean) {
    if (!sheet) return
    opts.onChange(sheet)
    if (!opts.sessionId || !withFile || !fileBytes) return
    try {
      const st = await getStorage()
      await st.saveStemSessionTabFile(opts.sessionId, fileBytes, fileExt)
    } catch (e) { console.warn('[tabs] could not store tab file locally', e) }
    try {
      const { isSignedIn, isSessionInCloud, uploadTabFileToCloud } = await import('../drive')
      if (isSignedIn() && isSessionInCloud(opts.sessionId)) await uploadTabFileToCloud(opts.sessionId, fileBytes, fileExt)
    } catch { /* best effort */ }
  }

  async function removeTab() {
    if (!(await opts.confirmRemove())) return
    loadGen++
    worker?.terminate(); worker = null
    if (opts.sessionId) {
      const id = opts.sessionId
      try { await (await getStorage()).deleteStemSessionTabFile(id) } catch {}
      // Also remove the file from the session's Drive folder (in the background).
      import('../drive').then(({ isSignedIn, isSessionInCloud, deleteTabFileFromCloud }) => {
        if (isSignedIn() && isSessionInCloud(id)) void deleteTabFileFromCloud(id)
      }).catch(() => {})
    }
    sheet = undefined
    score = null
    fileBytes = null
    playedBars = []
    notes = []
    api?.destroy()
    api = null
    output = null
    highway?.setModel(null)
    arrangement = null
    fallback2d = false
    hwMsg = ''
    visibility?.disconnect()
    visibility = null
    surface.innerHTML = ''
    opts.onChange(undefined)
    setState('empty')
  }

  function pushTime(ms: number) {
    lastTimeMs = ms
    output?.updatePosition(ms)
    pushHighwayTime()
  }

  // ---------- events ----------
  container.addEventListener('click', ev => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]')
    if (!btn || !container.contains(btn)) return
    const action = btn.dataset.action
    if (action === 'import' || action === 'replace') { fileInput.value = ''; fileInput.click() }
    else if (action === 'remove') void removeTab()
    else if (action === 'realign') void runAlignment(opts.getSectionWindow())
    else if (action === 'focus') setFocus(true)
    else if (action === 'focus-exit') setFocus(false)
    else if (action === 'focus-play') { if (opts.player.isPlaying()) opts.player.pause(); else opts.player.play(); updateFocusControls() }
    else if (action === 'focus-restart') { if (opts.player.restart) opts.player.restart(); else opts.player.seek(opts.getSectionWindow()?.[0] ?? 0); updateFocusControls() }
    else if (action === 'display') setDisplay(btn.dataset.display === '2d' ? '2d' : '3d')
    else if (action === 'adjust') { adjustOpen = !adjustOpen; render() }
    else if (action === 'adjust-done') { adjustOpen = false; render() }
    else if (action === 'nudge') nudge(Number(btn.dataset.delta) || 0)
    else if (action === 'set-bar') void setBarHere()
    else if (action === 'bar-prev' || action === 'bar-next') { targetBar = targetBarIndex() + (action === 'bar-next' ? 1 : -1); updateSetBarLabel() }
    else if (action === 'clear-anchors') { if (sheet) { sheet = { ...sheet, anchors: [] }; opts.onChange(sheet); void runAlignment(null) } }
  })
  container.addEventListener('change', ev => {
    const trackSel = (ev.target as HTMLElement).closest<HTMLSelectElement>('[data-role="track"]')
    if (trackSel) { void setViewTrack(Number(trackSel.value)); return }
    const sel = (ev.target as HTMLElement).closest<HTMLSelectElement>('[data-role="note-speed"]')
    if (!sel || !(sel.value in NOTE_SPEEDS)) return
    noteSpeed = sel.value as NoteSpeed
    saveNoteSpeed(noteSpeed)
    highway?.setNoteSpeed(noteSpeed)
  })
  fileInput.addEventListener('change', () => { const f = fileInput.files?.[0]; if (f) void importFile(f) })
  container.addEventListener('dragover', ev => { ev.preventDefault(); container.classList.add('tab-drop') })
  container.addEventListener('dragleave', () => container.classList.remove('tab-drop'))
  container.addEventListener('drop', ev => {
    ev.preventDefault()
    container.classList.remove('tab-drop')
    const f = ev.dataTransfer?.files?.[0]
    if (f) void importFile(f)
  })

  // Alt+←/→ nudge the sync by ±10 ms while the Tabs page is visible.
  const keyHandler = (ev: KeyboardEvent) => {
    const tgt = ev.target as HTMLElement | null
    const typing = !!tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable)
    // Escape leaves focus view; F toggles it while the 3D highway is showing.
    if (focused && ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); setFocus(false); return }
    if (!typing && !ev.altKey && !ev.metaKey && !ev.ctrlKey && (ev.key === 'f' || ev.key === 'F') && (focused || (container.getClientRects().length && !highwayEl.hidden))) {
      ev.preventDefault(); setFocus(!focused); return
    }
    if (!ev.altKey || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return
    if (!container.getClientRects().length || !sheet?.syncPoints.length) return
    const t = ev.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
    ev.preventDefault()
    nudge(ev.key === 'ArrowRight' ? 10 : -10)
  }
  // Capture phase so Escape exits focus view before other Escape handlers run.
  document.addEventListener('keydown', keyHandler, true)

  // ---------- restore ----------
  async function restore() {
    // Test hook: slow storage / Drive lookups (simulates a slow network on session open).
    const slow = (globalThis as { __weblooperTestHooks?: { beforeTabRestore?: () => Promise<void> } }).__weblooperTestHooks?.beforeTabRestore
    const g = loadGen
    if (slow) await slow()
    if (stale(g)) return
    let saved = opts.initial && isValidTabSheet(opts.initial) ? opts.initial : undefined
    let file: { bytes: Uint8Array; ext: string } | null = null
    if (opts.sessionId) {
      try { file = await (await getStorage()).loadStemSessionTabFile(opts.sessionId) } catch {}
      if (!saved || !file) {
        try {
          const { isSignedIn, isSessionInCloud, loadTabSheetFromCloud, downloadTabFileFromCloud } = await import('../drive')
          if (isSignedIn() && isSessionInCloud(opts.sessionId)) {
            if (!saved) saved = (await loadTabSheetFromCloud(opts.sessionId)) ?? undefined
            if (saved && !file) {
              file = await downloadTabFileFromCloud(opts.sessionId)
              if (stale(g)) return
              if (file) await (await getStorage()).saveStemSessionTabFile(opts.sessionId, file.bytes, file.ext).catch(() => {})
              if (saved) opts.onChange(saved)
            }
          }
        } catch { /* offline / signed out */ }
      }
    }
    // The user imported or removed a tab while this was loading: theirs wins.
    if (stale(g)) return
    if (saved && file) await openBytes(file.bytes, (tabFormatFromName(`x.${file.ext}`) ?? saved.format), saved.fileName, saved, g)
    else setState('empty')
  }

  setState('empty')
  void restore()

  return {
    setTime(sec: number) {
      pushTime(sec * 1000)
      if (adjustOpen && targetBar === null) updateSetBarLabel()
    },
    setPlaying(playing: boolean) {
      pushHighwayTime()
      if (focused) updateFocusControls()
      if (!api || !output) return
      try { if (playing) api.play(); else api.pause() } catch {}
    },
    setRate(rate: number) { if (api) api.playbackSpeed = rate },
    scrollToTime(sec: number) {
      pushTime(sec * 1000)
      try { api?.scrollToCursor() } catch {}
    },
    getState: () => state,
    getCursorBar: () => barAtTime(lastTimeMs),
    getDisplay: () => effectiveDisplay(),
    setDisplay,
    getTabTimeMs: () => tabTimeMs(),
    getHighwayFrames: () => highway?.getFrames() ?? 0,
    getViewTrack: () => viewTrack,
    isSwitchingTrack: () => switching > 0,
    setViewTrack,
    isFocused: () => focused,
    setFocus,
    /** Debug/test hook: underlying alphaTab API. */
    get api() { return api },
    destroy() {
      destroyed = true
      document.removeEventListener('keydown', keyHandler, true)
      if (focused) document.documentElement.classList.remove('tab-focus-open')
      if (persistTimer) { clearTimeout(persistTimer); if (sheet) opts.onChange(sheet) }
      visibility?.disconnect()
      worker?.terminate()
      worker = null
      try { api?.destroy() } catch {}
      api = null
      highway?.destroy()
      highway = null
      container.innerHTML = ''
    },
  }
}
