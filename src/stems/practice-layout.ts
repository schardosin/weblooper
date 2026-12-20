import './practice-layout.css'

const TABS = [
  { id: 'player', label: 'Player & Loops' },
  { id: 'mixer', label: 'Stem Mixer' },
  { id: 'tabs', label: 'Tabs' },
  { id: 'lyrics', label: 'Lyrics' },
] as const

/** Reuse the existing controls and their listeners; changing tabs never reloads audio. */
export function mountStemPracticeLayout(area: HTMLElement): () => void {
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
  // Mixer and lyrics have their own tabs, not stacked above the timeline.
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
  // Keep fine tempo controls available without crowding the preset row in the mockup.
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
    <nav class="stem-practice-tabs" role="tablist" aria-label="Stem practice views">
      ${TABS.map(tab => `<button type="button" role="tab" id="stem-tab-${tab.id}"
        aria-controls="stem-page-${tab.id}" aria-selected="${tab.id === 'player'}"
        tabindex="${tab.id === 'player' ? 0 : -1}">${tab.label}</button>`).join('')}
    </nav>
    <div class="stem-practice-pages">
      ${TABS.map(tab => `<section role="tabpanel" id="stem-page-${tab.id}"
        aria-labelledby="stem-tab-${tab.id}" ${tab.id === 'player' ? '' : 'hidden'}></section>`).join('')}
    </div>
    <footer class="stem-practice-transport" aria-label="Playback controls"></footer>
  `
  shell.prepend(header)
  shell.querySelector('#stem-page-player')!.append(songMap, timelineGroup, controlsRow, loopsPanel)
  shell.querySelector('#stem-page-mixer')!.append(mixer)
  shell.querySelector('#stem-page-lyrics')!.append(lyrics)
  if (tabPanel) shell.querySelector('#stem-page-tabs')!.append(tabPanel)
  const barCounter = document.createElement('div')
  barCounter.id = 'stem-bar-counter'
  time.append(barCounter)
  shell.querySelector('footer')!.append(time, play)
  area.replaceChildren(shell)
  area.className = 'stem-practice-viewport'

  const tabs = Array.from(shell.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const selectTab = (index: number, focus = false) => {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index))
      tab.tabIndex = i === index ? 0 : -1
      get(tab.getAttribute('aria-controls')!).hidden = i !== index
    })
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

  const list = get('stem-presets-list')
  list.className = 'stem-practice-loop-cards'
  list.setAttribute('aria-label', 'Saved loops')
  const carousel = document.createElement('div')
  carousel.className = 'stem-practice-carousel'
  const previous = document.createElement('button')
  const next = document.createElement('button')
  previous.type = next.type = 'button'
  previous.setAttribute('aria-label', 'Previous saved loops')
  next.setAttribute('aria-label', 'Next saved loops')
  previous.textContent = '‹'
  next.textContent = '›'
  list.before(carousel)
  carousel.append(previous, list, next)
  const updateCardRows = () => {
    const card = list.firstElementChild as HTMLElement | null
    if (!card || !carousel.clientHeight) return
    list.classList.toggle('stem-practice-cards-compact', carousel.clientHeight < (matchMedia('(max-width: 700px)').matches ? 104 : 118))
    const styles = getComputedStyle(list)
    const gap = parseFloat(styles.rowGap) || 0
    const padding = (parseFloat(styles.paddingTop) || 0) + (parseFloat(styles.paddingBottom) || 0)
    const rows = Math.max(1, Math.floor((carousel.clientHeight - padding + gap) / (card.getBoundingClientRect().height + gap)))
    list.style.setProperty('--loop-card-rows', String(rows))
  }
  const updateArrows = () => {
    loopsPanel.classList.toggle('stem-practice-loops-empty', list.children.length === 0)
    updateCardRows()
    previous.disabled = list.scrollLeft <= 5
    next.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1
  }
  const move = (direction: number) => list.scrollBy({
    left: direction * list.clientWidth,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  })
  previous.onclick = () => move(-1)
  next.onclick = () => move(1)
  list.addEventListener('scroll', updateArrows, { passive: true })
  const resize = new ResizeObserver(updateArrows)
  resize.observe(list)
  resize.observe(carousel)
  const cards = new MutationObserver(updateArrows)
  cards.observe(list, { childList: true })

  document.documentElement.classList.add('stem-practice-open')
  // Also release the viewport lock if routing removes the workspace instead of using Back.
  const removed = new MutationObserver(() => { if (!area.isConnected) cleanup() })
  removed.observe(document.body, { childList: true, subtree: true })
  function cleanup() {
    resize.disconnect()
    cards.disconnect()
    removed.disconnect()
    document.documentElement.classList.remove('stem-practice-open')
  }
  updateArrows()
  return cleanup
}
