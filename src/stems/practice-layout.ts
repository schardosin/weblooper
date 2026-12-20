import './practice-layout.css'

export const STEM_PAGES = ['mixer', 'tabs', 'lyrics'] as const
export type StemPage = (typeof STEM_PAGES)[number]

const TABS: { id: StemPage; label: string }[] = [
  { id: 'mixer', label: 'Stem Mixer' },
  { id: 'tabs', label: 'Tabs' },
  { id: 'lyrics', label: 'Lyrics' },
]

/** Docked open/closed state of the Player & Loops panel (wide screens only). */
export const PANEL_KEY = 'weblooper_loops_panel'
export type PanelState = 'open' | 'closed'
/** Docked beside the page on wide screens; an overlay over the page area otherwise. */
export type PanelMode = 'docked' | 'overlay'
const DOCK_QUERY = '(min-width: 1024px)'

/** What the collapsed strip shows; built by the caller from one place. */
export interface LoopSummary {
  label: string | null
  start: number
  end: number
  looping: boolean
  fullTrack: boolean
  rate: number
}

export interface StemPracticeLayout {
  cleanup(): void
  selectPage(p: StemPage): void
  getPage(): StemPage
  setPanelOpen(open: boolean): void
  togglePanel(): void
  isPanelOpen(): boolean
  getPanelMode(): PanelMode
  /** Closes the overlay panel if open; returns whether it did. */
  closeOverlay(): boolean
  setSummary(s: LoopSummary): void
}

function readStored(): PanelState {
  try { return localStorage.getItem(PANEL_KEY) === 'closed' ? 'closed' : 'open' } catch { return 'open' }
}
function writeStored(s: PanelState) {
  try { localStorage.setItem(PANEL_KEY, s) } catch {}
}

/** Reuse the existing controls and their listeners; changing tabs never reloads audio. */
export function mountStemPracticeLayout(area: HTMLElement, opts: { initialPage: StemPage; formatTime: (t: number) => string }): StemPracticeLayout {
  const get = (id: string) => area.querySelector<HTMLElement>(`#${id}`)!
  const header = area.firstElementChild as HTMLElement
  const mixer = get('real-mixer-container')
  const lyrics = get('real-lyrics-panel')
  const tabPanel = area.querySelector<HTMLElement>('#real-tab-panel')
  const timeline = get('stem-timeline-real')
  const timelineGroup = timeline.parentElement!
  const loopPanel = get('stem-loop-toggle-real').parentElement!.parentElement!
  const loopsPanel = get('stem-save-preset-btn').parentElement!.parentElement!
  const time = get('stem-current-time').parentElement!
  const play = get('stem-play-real').parentElement!
  const speed = get('stem-speed-real-chips').parentElement!
  const pitch = get('stem-pitch-real').parentElement!.parentElement!.parentElement!
  const fullTrack = get('stem-full-track-real')

  header.classList.add('stem-practice-header')
  timelineGroup.className = 'stem-practice-timeline'
  // Set start / Set end move into the Loop Region labels so the timeline row
  // (and the Song Map above it) can use the full width.
  const setStart = get('stem-set-start-real')
  const setEnd = get('stem-set-end-real')
  const setRow = setStart.parentElement!.parentElement!
  const placeSetButton = (btn: HTMLElement, inputId: string, label: string) => {
    // Same row and size as the −1 / +1 bar buttons, after them.
    const row = get(inputId).parentElement!
    btn.className = 'nudge-btn stem-practice-set-btn'
    btn.textContent = 'Set'
    btn.setAttribute('aria-label', label)
    btn.title = `${label} at the current time (${inputId === 'stem-start-input' ? '[' : ']'})`
    row.append(btn)
  }
  placeSetButton(setStart, 'stem-start-input', 'Set start')
  placeSetButton(setEnd, 'stem-end-input', 'Set end')
  setRow.remove()
  loopPanel.className = 'stem-practice-loop-panel'
  loopsPanel.className = 'stem-practice-loops-panel'
  speed.classList.add('stem-practice-speed')
  pitch.classList.add('stem-practice-pitch')
  fullTrack.classList.add('stem-practice-full-track')
  // Mixer, tabs and lyrics get their own pages.
  mixer.remove()
  lyrics.remove()
  tabPanel?.remove()
  const adjustments = document.createElement('div')
  adjustments.className = 'stem-practice-adjustments'
  adjustments.append(speed, pitch)
  const controlsRow = document.createElement('div')
  controlsRow.className = 'stem-practice-controls-row'
  controlsRow.append(loopPanel, adjustments)
  // Clear the current region using the existing full-track action, not saved-loop deletion.
  fullTrack.className = 'stem-practice-clear-loop'
  fullTrack.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg><span>Clear loop</span>'
  fullTrack.title = 'Use the full track and turn looping off'
  const loopActions = document.createElement('div')
  loopActions.className = 'stem-practice-loop-actions'
  const save = get('stem-save-preset-btn')
  save.before(loopActions)
  loopActions.append(fullTrack, save)
  const saveSections = area.querySelector<HTMLElement>('#stem-save-sections-btn')
  if (saveSections) loopActions.append(saveSections)
  // Song Map (sections, bars, tempo) sits above the timeline at full width.
  const songMap = document.createElement('div')
  songMap.id = 'stem-songmap'
  songMap.className = 'stem-practice-songmap'
  const fineSpeed = speed.querySelector<HTMLElement>('#stem-speed-real')!.parentElement!
  fineSpeed.classList.add('stem-practice-fine-speed')
  const oldSpeedValue = speed.querySelector<HTMLElement>('#stem-speed-real')!
  const speedInput = document.createElement('input')
  speedInput.id = oldSpeedValue.id
  speedInput.type = 'number'
  speedInput.min = '0.25'
  speedInput.max = '2'
  speedInput.step = '0.01'
  speedInput.inputMode = 'decimal'
  speedInput.setAttribute('aria-label', 'Playback speed')
  speedInput.value = oldSpeedValue.textContent!.replace('×', '')
  oldSpeedValue.replaceWith(speedInput)
  const oldPitchValue = pitch.querySelector<HTMLElement>('#stem-pitch-real')!
  const pitchInput = document.createElement('input')
  pitchInput.id = oldPitchValue.id
  pitchInput.type = 'number'
  pitchInput.min = '-12'
  pitchInput.max = '12'
  pitchInput.step = '1'
  pitchInput.setAttribute('aria-label', 'Key in semitones')
  pitchInput.value = oldPitchValue.textContent || '0'
  oldPitchValue.replaceWith(pitchInput)
  const pitchControls = pitchInput.parentElement!
  pitchControls.className = 'stem-practice-fine-key'
  pitchControls.setAttribute('aria-label', 'Key controls')
  pitch.replaceChildren(pitchControls)
  const manualRow = document.createElement('div')
  manualRow.className = 'stem-practice-manual-row'
  manualRow.append(fineSpeed, pitch)
  speed.append(manualRow)
  speed.firstElementChild!.firstElementChild!.textContent = 'SPEED AND KEY'
  const timelineStart = get('stem-timeline-start-label')
  timelineStart.textContent = '0:00'
  timelineStart.id = 'stem-track-start-label'
  const loopStartLabel = document.createElement('span')
  loopStartLabel.id = 'stem-timeline-start-label'
  loopStartLabel.hidden = true
  loopPanel.append(loopStartLabel)

  const shell = document.createElement('div')
  shell.className = 'stem-practice-shell'
  shell.innerHTML = `
    <section class="stem-practice-mapbar" aria-label="Song map and timeline"></section>
    <nav class="stem-practice-tabs" role="tablist" aria-label="Stem practice views">
      ${TABS.map(tab => `<button type="button" role="tab" id="stem-tab-${tab.id}"
        aria-controls="stem-page-${tab.id}" aria-selected="false" tabindex="-1">${tab.label}</button>`).join('')}
    </nav>
    <div class="stem-practice-workspace">
      <div class="stem-practice-pages">
        ${TABS.map(tab => `<section role="tabpanel" id="stem-page-${tab.id}"
          aria-labelledby="stem-tab-${tab.id}" hidden></section>`).join('')}
      </div>
      <aside id="stem-loops-panel" class="stem-practice-side" aria-label="Player &amp; Loops">
        <div class="stem-practice-side-head"><span>PLAYER &amp; LOOPS</span><button type="button" id="stem-loops-close" class="nudge-btn" aria-label="Close Player &amp; Loops" title="Close (P)">✕</button></div>
        <div class="stem-practice-side-body"></div>
      </aside>
      <button type="button" id="stem-loops-strip" class="stem-practice-strip" aria-controls="stem-loops-panel">
        <span id="stem-strip-dot" class="stem-strip-dot" aria-hidden="true"></span>
        <span id="stem-strip-loop" class="stem-strip-loop">Full track</span>
        <span id="stem-strip-rate" class="stem-strip-rate">1×</span>
      </button>
    </div>
    <footer class="stem-practice-transport" aria-label="Playback controls"></footer>
  `
  shell.prepend(header)
  shell.querySelector('.stem-practice-mapbar')!.append(songMap, timelineGroup)
  shell.querySelector('.stem-practice-side-body')!.append(controlsRow, loopsPanel)
  shell.querySelector('#stem-page-mixer')!.append(mixer)
  shell.querySelector('#stem-page-lyrics')!.append(lyrics)
  if (tabPanel) shell.querySelector('#stem-page-tabs')!.append(tabPanel)
  const barCounter = document.createElement('div')
  barCounter.id = 'stem-bar-counter'
  time.append(barCounter)
  shell.querySelector('footer')!.append(time, play)

  // Header toggle for the side panel.
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.id = 'stem-loops-toggle'
  toggle.className = 'text-sm flex items-center gap-1.5 px-3 py-2 rounded-2xl bg-zinc-900 hover:bg-zinc-800 border border-white/10'
  toggle.setAttribute('aria-controls', 'stem-loops-panel')
  toggle.title = 'Player & Loops (P)'
  toggle.innerHTML = '<span>Loops</span>'
  ;(header.lastElementChild as HTMLElement).prepend(toggle)

  area.replaceChildren(shell)
  area.className = 'stem-practice-viewport'

  // ---------- Pages ----------
  const tabs = Array.from(shell.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  let page: StemPage = opts.initialPage
  const selectTab = (index: number, focus = false) => {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index))
      tab.tabIndex = i === index ? 0 : -1
      get(tab.getAttribute('aria-controls')!).hidden = i !== index
    })
    page = TABS[index].id
    if (focus) tabs[index].focus()
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => selectTab(index)
    tab.onkeydown = event => {
      let next = index
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
      else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = tabs.length - 1
      else return
      event.preventDefault()
      event.stopPropagation()
      selectTab(next, true)
    }
  })
  const selectPage = (p: StemPage) => selectTab(Math.max(0, TABS.findIndex(t => t.id === p)))
  selectPage(opts.initialPage)

  // ---------- Saved loops ----------
  const list = get('stem-presets-list')
  list.className = 'stem-practice-loop-cards'
  list.setAttribute('aria-label', 'Saved loops')
  const updateEmpty = () => loopsPanel.classList.toggle('stem-practice-loops-empty', list.children.length === 0)
  const cards = new MutationObserver(updateEmpty)
  cards.observe(list, { childList: true })
  updateEmpty()

  // ---------- Player & Loops panel ----------
  const workspace = shell.querySelector<HTMLElement>('.stem-practice-workspace')!
  const panel = shell.querySelector<HTMLElement>('#stem-loops-panel')!
  const strip = shell.querySelector<HTMLButtonElement>('#stem-loops-strip')!
  const closeBtn = shell.querySelector<HTMLButtonElement>('#stem-loops-close')!
  const stripLoop = shell.querySelector<HTMLElement>('#stem-strip-loop')!
  const stripRate = shell.querySelector<HTMLElement>('#stem-strip-rate')!
  const dock = matchMedia(DOCK_QUERY)
  let mode: PanelMode = dock.matches ? 'docked' : 'overlay'
  let open = mode === 'docked' ? readStored() === 'open' : false

  function apply() {
    workspace.dataset.mode = mode
    workspace.dataset.panel = open ? 'open' : 'closed'
    panel.hidden = !open
    panel.inert = !open
    strip.hidden = open
    strip.setAttribute('aria-expanded', String(open))
    toggle.setAttribute('aria-expanded', String(open))
    toggle.classList.toggle('stem-loops-toggle-on', open)
  }
  function setPanelOpen(v: boolean) {
    const focusInside = panel.contains(document.activeElement)
    // The media 'change' event can lag a resize; read the query directly.
    mode = dock.matches ? 'docked' : 'overlay'
    open = v
    if (mode === 'docked') writeStored(open ? 'open' : 'closed')
    apply()
    if (mode === 'overlay') {
      if (open) closeBtn.focus()
      else if (focusInside) strip.focus()
    }
  }
  const onDockChange = () => {
    mode = dock.matches ? 'docked' : 'overlay'
    open = mode === 'docked' ? readStored() === 'open' : false
    apply()
  }
  dock.addEventListener('change', onDockChange)
  strip.addEventListener('click', () => setPanelOpen(true))
  closeBtn.addEventListener('click', () => setPanelOpen(false))
  toggle.addEventListener('click', () => setPanelOpen(!open))
  apply()

  function setSummary(s: LoopSummary) {
    const fmt = opts.formatTime
    const text = !s.looping && s.fullTrack ? 'Full track' : `${s.label ? s.label + ' · ' : ''}${fmt(s.start)}–${fmt(s.end)}`
    const rate = `${Number(s.rate.toFixed(2))}×`
    stripLoop.textContent = text
    stripRate.textContent = rate
    strip.dataset.looping = String(s.looping)
    strip.setAttribute('aria-label', `Open Player & Loops — ${text}, loop ${s.looping ? 'on' : 'off'}, speed ${rate}`)
    strip.title = `${text} · ${rate}`
    toggle.title = `Player & Loops (P) — ${text} · ${rate}`
  }

  document.documentElement.classList.add('stem-practice-open')
  // Also release the viewport lock if routing removes the workspace instead of using Back.
  const removed = new MutationObserver(() => { if (!area.isConnected) cleanup() })
  removed.observe(document.body, { childList: true, subtree: true })
  function cleanup() {
    cards.disconnect()
    removed.disconnect()
    dock.removeEventListener('change', onDockChange)
    document.documentElement.classList.remove('stem-practice-open')
  }
  return {
    cleanup,
    selectPage,
    getPage: () => page,
    setPanelOpen,
    togglePanel: () => setPanelOpen(!open),
    isPanelOpen: () => open,
    getPanelMode: () => mode,
    closeOverlay() {
      if (mode !== 'overlay' || !open) return false
      setPanelOpen(false)
      return true
    },
    setSummary,
  }
}
