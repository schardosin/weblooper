/**
 * Song Map: colour-coded section strip, bar ruler and tempo header for stem
 * practice. Selection is always derived from the current loop (getLoop), so
 * the loop state in main.ts stays the single source of truth.
 */
import './song-map.css'
import { SNAP_MODES, type SnapMode, type SongSection, type SongStructure } from './types'
import { barAt, sectionAt, sectionDisplayName, sectionRange } from './model'

export const SONG_MAP_STATES = ['ready', 'beats-only', 'empty', 'analyzing', 'error'] as const
export type SongMapState = typeof SONG_MAP_STATES[number]

export const SNAP_STORAGE_KEY = 'weblooper_snap_mode'
const LONG_PRESS_MS = 450
const COMPACT_BLOCK_PX = 64
const MIN_LABEL_GAP_PX = 36
const MIN_BEAT_PX = 6
const MATCH_EPS = 0.05

export interface SongMapLoop { start: number; end: number; isLooping: boolean }

export interface SongMapOptions {
  container: HTMLElement
  /** Timeline element that receives the bar-ruler canvas. */
  ruler?: HTMLElement
  duration: number
  getStructure: () => SongStructure | undefined
  getLoop: () => SongMapLoop
  onSelectRange: (start: number, end: number, ids: string[]) => void
  onClear: () => void
  onSnapChange?: (mode: SnapMode) => void
  onAnalyze?: () => void
  onQuickBeats?: () => void
  /** Retry from the error state (defaults to Quick beats / Analyze). */
  onRetry?: () => void
  /** Whether Analyze (Colab) is currently possible (Drive sign-in). */
  canAnalyze?: () => boolean
}

export interface SongMapHandle {
  update(): void
  setTime(t: number): void
  setLoop(): void
  setRate(rate: number): void
  setState(state: SongMapState, message?: string): void
  getState(): SongMapState
  getSnap(): SnapMode
  getSelection(): string[]
  /** Display label of the selected section(s), e.g. "Solo" or "Verse 1–Chorus 1". */
  getSelectionLabel(): string | null
  step(dir: 1 | -1, extend: boolean): void
  destroy(): void
}

function readSnap(hasStructure: boolean): SnapMode {
  try {
    const v = localStorage.getItem(SNAP_STORAGE_KEY)
    if (v && (SNAP_MODES as readonly string[]).includes(v)) return v as SnapMode
  } catch {}
  return hasStructure ? 'bar' : 'off'
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

export function mountSongMap(opts: SongMapOptions): SongMapHandle {
  const { container, duration } = opts
  let state: SongMapState = 'empty'
  let message = ''
  let time = 0
  let rate = 1
  let anchorId: string | null = null
  let snap: SnapMode = readSnap(!!opts.getStructure()?.bars.length)

  container.classList.add('songmap')
  container.innerHTML = `
    <div class="songmap-header">
      <div class="songmap-info"><span class="songmap-tempo" id="songmap-tempo"></span><span class="songmap-pos" id="songmap-pos"></span></div>
      <div class="songmap-snap" role="group" aria-label="Snap loop edges">
        <span class="songmap-snap-label">Snap</span>
        ${SNAP_MODES.map(m => `<button type="button" data-snap="${m}" aria-pressed="false">${m[0].toUpperCase()}${m.slice(1)}</button>`).join('')}
      </div>
      <div class="songmap-nav">
        <button type="button" id="songmap-prev" aria-label="Previous section" title="Previous section ( , )">‹ Section</button>
        <button type="button" id="songmap-next" aria-label="Next section" title="Next section ( . )">Section ›</button>
      </div>
    </div>
    <div class="songmap-body">
      <div class="songmap-strip" id="songmap-strip" role="listbox" aria-label="Song sections" aria-multiselectable="true"></div>
      <div class="songmap-status" id="songmap-status" role="status"></div>
    </div>
  `
  const strip = container.querySelector<HTMLElement>('#songmap-strip')!
  const status = container.querySelector<HTMLElement>('#songmap-status')!
  const tempoEl = container.querySelector<HTMLElement>('#songmap-tempo')!
  const posEl = container.querySelector<HTMLElement>('#songmap-pos')!
  const snapButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-snap]'))
  const prevBtn = container.querySelector<HTMLButtonElement>('#songmap-prev')!
  const nextBtn = container.querySelector<HTMLButtonElement>('#songmap-next')!

  const canvas = document.createElement('canvas')
  canvas.className = 'songmap-ruler'
  canvas.setAttribute('aria-hidden', 'true')
  // After the track so the loop region, playhead and handles paint above it.
  const track = opts.ruler?.querySelector('.timeline-track')
  if (track) track.after(canvas)
  else opts.ruler?.prepend(canvas)

  // ---------- Selection (derived from loop) ----------
  function getSelection(): string[] {
    const s = opts.getStructure()
    const loop = opts.getLoop()
    if (!s?.sections.length || !loop.isLooping) return []
    const a = s.sections.findIndex(x => Math.abs(x.start - loop.start) < MATCH_EPS)
    const b = s.sections.findIndex(x => Math.abs(x.end - loop.end) < MATCH_EPS)
    if (a < 0 || b < 0 || b < a) return []
    return s.sections.slice(a, b + 1).map(x => x.id)
  }

  function select(sec: SongSection, extend: boolean) {
    const s = opts.getStructure()
    if (!s) return
    const sel = getSelection()
    if (extend && sel.length) {
      const anchor = anchorId && sel.includes(anchorId) ? anchorId : sel[0]
      const range = sectionRange(s, anchor, sec.id)
      if (range) { anchorId = anchor; opts.onSelectRange(range.start, range.end, range.ids) }
      return
    }
    if (sel.length === 1 && sel[0] === sec.id) {
      anchorId = null
      opts.onClear()
      return
    }
    anchorId = sec.id
    opts.onSelectRange(sec.start, sec.end, [sec.id])
  }

  function step(dir: 1 | -1, extend: boolean) {
    const s = opts.getStructure()
    if (!s?.sections.length) return
    const secs = s.sections
    const sel = getSelection()
    const idx = (id: string) => secs.findIndex(x => x.id === id)
    if (!sel.length) {
      const cur = sectionAt(time, s) ?? (dir > 0 ? secs[0] : secs[secs.length - 1])
      anchorId = cur.id
      opts.onSelectRange(cur.start, cur.end, [cur.id])
      return
    }
    const first = idx(sel[0])
    const last = idx(sel[sel.length - 1])
    if (extend) {
      const anchor = anchorId && sel.includes(anchorId) ? idx(anchorId) : first
      // Grow/shrink the far end relative to the anchor.
      const far = anchor === first ? last : first
      const target = Math.max(0, Math.min(secs.length - 1, far + dir))
      const range = sectionRange(s, secs[anchor].id, secs[target].id)
      if (range) { anchorId = secs[anchor].id; opts.onSelectRange(range.start, range.end, range.ids) }
      return
    }
    const target = Math.max(0, Math.min(secs.length - 1, (dir > 0 ? last : first) + dir))
    const t = secs[target]
    anchorId = t.id
    opts.onSelectRange(t.start, t.end, [t.id])
  }

  // ---------- Rendering ----------
  function renderHeader() {
    const s = opts.getStructure()
    const hasGrid = !!s?.bars.length
    if (s && s.bpm > 0) {
      const eff = Math.round(s.bpm * rate)
      const bpm = Math.round(s.bpm)
      tempoEl.textContent = `♩ ${bpm} BPM · ${s.beatsPerBar}/4${Math.abs(rate - 1) > 0.001 ? ` · ${eff} BPM at ${rate.toFixed(2)}×` : ''}`
    } else {
      tempoEl.textContent = '♩ — BPM'
    }
    const pos = s ? barAt(time, s) : null
    posEl.textContent = pos ? `Bar ${pos.bar}.${pos.beat}` : ''
    snapButtons.forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.snap === snap))
      b.disabled = !hasGrid && b.dataset.snap !== 'off'
    })
    const hasSections = !!s?.sections.length
    prevBtn.disabled = nextBtn.disabled = !hasSections
  }

  function blockLabels() {
    const s = opts.getStructure()
    const width = strip.clientWidth
    strip.querySelectorAll<HTMLButtonElement>('.songmap-block').forEach(btn => {
      const sec = s?.sections.find(x => x.id === btn.dataset.id)
      if (!sec) return
      const px = ((sec.end - sec.start) / duration) * width
      const compact = px < COMPACT_BLOCK_PX
      const label = btn.querySelector<HTMLElement>('.songmap-block-label')!
      label.textContent = compact ? btn.dataset.compact! : btn.dataset.full!
      btn.classList.toggle('songmap-block-compact', compact)
    })
  }

  function renderSelection() {
    const sel = new Set(getSelection())
    strip.classList.toggle('songmap-has-selection', sel.size > 0)
    strip.querySelectorAll<HTMLButtonElement>('.songmap-block').forEach(btn => {
      const on = sel.has(btn.dataset.id!)
      btn.classList.toggle('songmap-block-selected', on)
      btn.setAttribute('aria-selected', String(on))
    })
  }

  function renderStrip() {
    const s = opts.getStructure()
    strip.innerHTML = ''
    if (!s?.sections.length) return
    for (const sec of s.sections) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `songmap-block songmap-label-${sec.label}`
      btn.dataset.id = sec.id
      btn.dataset.full = sectionDisplayName(sec, false, s.sections)
      btn.dataset.compact = sectionDisplayName(sec, true, s.sections)
      btn.setAttribute('role', 'option')
      btn.title = `${btn.dataset.full} · bars ${sec.startBar}–${sec.endBar}`
      btn.style.left = `${(sec.start / duration) * 100}%`
      btn.style.width = `${((sec.end - sec.start) / duration) * 100}%`
      btn.innerHTML = `<span class="songmap-block-label">${escapeHtml(btn.dataset.full)}</span>`
      let pressTimer: ReturnType<typeof setTimeout> | null = null
      let longPressed = false
      btn.addEventListener('pointerdown', ev => {
        if (ev.button !== 0) return
        longPressed = false
        pressTimer = setTimeout(() => { longPressed = true; select(sec, true) }, LONG_PRESS_MS)
      })
      const cancel = () => { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null } }
      btn.addEventListener('pointerup', cancel)
      btn.addEventListener('pointerleave', cancel)
      btn.addEventListener('pointercancel', cancel)
      btn.addEventListener('click', ev => {
        cancel()
        if (longPressed) { longPressed = false; return }
        select(sec, ev.shiftKey)
      })
      btn.addEventListener('keydown', ev => {
        const blocks = Array.from(strip.querySelectorAll<HTMLButtonElement>('.songmap-block'))
        const i = blocks.indexOf(btn)
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          ev.preventDefault()
          ev.stopPropagation()
          blocks[Math.max(0, Math.min(blocks.length - 1, i + (ev.key === 'ArrowRight' ? 1 : -1)))]?.focus()
        } else if (ev.key === 'Enter') {
          ev.preventDefault()
          ev.stopPropagation()
          select(sec, ev.shiftKey)
        }
      })
      strip.appendChild(btn)
    }
    blockLabels()
    renderSelection()
  }

  function renderStatus() {
    const signedIn = opts.canAnalyze ? opts.canAnalyze() : false
    const analyze = (label: string) => opts.onAnalyze
      ? `<button type="button" id="songmap-analyze" ${signedIn ? '' : 'disabled title="Sign in to Google Drive to analyze"'}>${signedIn ? label : 'Sign in to analyze'}</button>`
      : ''
    let html = ''
    if (state === 'empty') {
      html = `<span class="songmap-msg">${escapeHtml(message || 'Song map not analyzed yet')}</span>
        ${analyze('Analyze song (Colab)')}
        ${opts.onQuickBeats ? '<button type="button" id="songmap-quick-beats">Quick beats</button>' : ''}`
    } else if (state === 'beats-only') {
      html = `<span class="songmap-msg">${escapeHtml(message || 'Sections unavailable')}</span>${analyze('Analyze song')}`
    } else if (state === 'analyzing') {
      html = `<span class="songmap-spinner" aria-hidden="true"></span><span class="songmap-msg">${escapeHtml(message || 'Analyzing song…')}</span>`
    } else if (state === 'error') {
      html = `<span class="songmap-msg songmap-error">${escapeHtml(message || 'Analysis failed')}</span>
        <button type="button" id="songmap-retry">Retry</button>`
    }
    status.innerHTML = html
    status.hidden = state === 'ready'
    strip.hidden = state !== 'ready'
    container.dataset.state = state
    status.querySelector('#songmap-analyze')?.addEventListener('click', () => opts.onAnalyze?.())
    status.querySelector('#songmap-quick-beats')?.addEventListener('click', () => opts.onQuickBeats?.())
    status.querySelector('#songmap-retry')?.addEventListener('click', () => {
      if (opts.onRetry) { opts.onRetry(); return }
      const s = opts.getStructure()
      if (s?.bars.length && !s.sections.length) opts.onQuickBeats?.()
      else (opts.onQuickBeats ?? opts.onAnalyze)?.()
    })
  }

  function drawRuler() {
    const s = opts.getStructure()
    // Unhide before measuring: a hidden canvas reports zero size.
    canvas.hidden = !s?.bars.length
    if (!s?.bars.length) return
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const dpr = window.devicePixelRatio || 1
    if (!w || !h) return
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const x = (t: number) => (t / duration) * w
    const avgBar = (s.bars[s.bars.length - 1].end - s.bars[0].start) / s.bars.length
    const pxPerBar = (avgBar / duration) * w
    let every = 1
    for (const n of [1, 2, 4, 8, 16, 32, 64]) { every = n; if (pxPerBar * n >= MIN_LABEL_GAP_PX) break }
    if (pxPerBar / s.beatsPerBar >= MIN_BEAT_PX) {
      ctx.fillStyle = 'rgba(161,161,170,0.35)'
      for (const b of s.beats) {
        if (b.posInBar === 1) continue
        ctx.fillRect(Math.round(x(b.t)), h - 4, 1, 4)
      }
    }
    ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace'
    ctx.textBaseline = 'top'
    for (const bar of s.bars) {
      const labelled = (bar.index - 1) % every === 0
      const bx = Math.round(x(bar.start))
      ctx.fillStyle = labelled ? 'rgba(228,228,231,0.45)' : 'rgba(161,161,170,0.18)'
      ctx.fillRect(bx, labelled ? 0 : h * 0.55, 1, labelled ? h : h * 0.45)
      if (labelled) {
        ctx.fillStyle = 'rgba(228,228,231,0.75)'
        ctx.fillText(String(bar.index), bx + 3, 1)
      }
    }
  }

  function update() {
    const s = opts.getStructure()
    if (s?.sections.length) state = state === 'analyzing' ? state : 'ready'
    else if (s?.bars.length) state = state === 'analyzing' || state === 'error' ? state : 'beats-only'
    else if (state === 'ready' || state === 'beats-only') state = 'empty'
    if (!s?.bars.length && snap !== 'off') snap = 'off'
    renderHeader()
    alignToRuler()
    renderStrip()
    renderStatus()
    drawRuler()
  }

  // ---------- Wiring ----------
  snapButtons.forEach(b => b.addEventListener('click', () => {
    snap = b.dataset.snap as SnapMode
    try { localStorage.setItem(SNAP_STORAGE_KEY, snap) } catch {}
    renderHeader()
    opts.onSnapChange?.(snap)
  }))
  prevBtn.addEventListener('click', () => step(-1, false))
  nextBtn.addEventListener('click', () => step(1, false))

  const body = container.querySelector<HTMLElement>('.songmap-body')!
  /**
   * Make the section strip span exactly the timeline's horizontal extent, so
   * section edges line up with the bar ruler, loop region and handles below.
   */
  function alignToRuler() {
    if (!opts.ruler) return
    // Compact landscape puts the strip beside the header; it can't line up there.
    if (getComputedStyle(container).flexDirection === 'row') {
      body.style.marginLeft = body.style.width = body.style.flex = ''
      return
    }
    const r = opts.ruler.getBoundingClientRect()
    const c = container.getBoundingClientRect()
    if (!r.width || !c.width) return
    // Offset from the container's content box (its padding already shifts the body).
    const padLeft = parseFloat(getComputedStyle(container).paddingLeft) || 0
    body.style.marginLeft = `${Math.round((r.left - c.left - padLeft) * 100) / 100}px`
    body.style.width = `${Math.round(r.width * 100) / 100}px`
    body.style.flex = '0 0 auto'
  }

  const resize = new ResizeObserver(() => { alignToRuler(); blockLabels(); drawRuler() })
  resize.observe(container)
  if (opts.ruler) resize.observe(opts.ruler)
  alignToRuler()

  update()

  return {
    update,
    setTime(t: number) {
      time = t
      const s = opts.getStructure()
      const pos = s ? barAt(t, s) : null
      const text = pos ? `Bar ${pos.bar}.${pos.beat}` : ''
      if (posEl.textContent !== text) posEl.textContent = text
    },
    setLoop: renderSelection,
    setRate(r: number) { rate = r; renderHeader() },
    setState(next: SongMapState, msg?: string) {
      state = next
      message = msg ?? ''
      renderStatus()
    },
    getState: () => state,
    getSnap: () => snap,
    getSelection,
    getSelectionLabel() {
      const s = opts.getStructure()
      const sel = getSelection()
      if (!s || !sel.length) return null
      const name = (id: string) => {
        const sec = s.sections.find(x => x.id === id)
        return sec ? sectionDisplayName(sec, false, s.sections) : id
      }
      return sel.length === 1 ? name(sel[0]) : `${name(sel[0])}–${name(sel[sel.length - 1])}`
    },
    step,
    destroy() {
      resize.disconnect()
      canvas.remove()
      container.innerHTML = ''
    },
  }
}
