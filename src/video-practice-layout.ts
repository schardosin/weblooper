import './video-practice-layout.css'

/**
 * Viewport-filling YouTube practice view, modelled on the stem practice view:
 * header, video + loop/speed panels, full-width timeline, saved-loop carousel
 * and a transport bar — no page scrolling. Existing element IDs and their
 * listeners are reused; only the arrangement changes.
 */
export function mountVideoPracticeLayout(section: HTMLElement): void {
  const get = (id: string) => section.querySelector<HTMLElement>(`#${id}`)!
  const header = section.firstElementChild as HTMLElement
  const playerWrap = get('player-wrap')
  const timeline = get('timeline')
  const timelineGroup = timeline.parentElement!
  const setRow = get('btn-set-start').parentElement!.parentElement!
  const loopCard = get('btn-loop-toggle').parentElement!.parentElement!
  const presetsCard = get('save-preset-btn').parentElement!.parentElement!
  const startEndGrid = get('start-input').parentElement!.parentElement!.parentElement!
  const currentTimeBlock = get('current-time').parentElement!
  const playGrid = get('btn-play-pause').parentElement!
  const fullVideo = get('btn-full-video')
  const speed = get('speed-chips').parentElement!
  const pitch = get('pitch-value').parentElement!.parentElement!.parentElement!

  // Header: title on the left, actions (Separate Stems, Back) on the right.
  header.className = 'vp-header'
  const back = get('change-video-btn')
  const stems = get('separate-stems-from-yt')
  const actions = document.createElement('div')
  actions.className = 'vp-header-actions'
  actions.append(stems, back)
  header.append(actions)

  // Set start / Set end sit next to the ±0.5 nudges, like the stem view.
  const placeSet = (btn: HTMLElement, inputId: string, label: string, key: string) => {
    btn.className = 'nudge-btn vp-set-btn'
    btn.textContent = 'Set'
    btn.setAttribute('aria-label', label)
    btn.title = `${label} at the current time (${key})`
    get(inputId).parentElement!.append(btn)
  }
  placeSet(get('btn-set-start'), 'start-input', 'Set start', '[')
  placeSet(get('btn-set-end'), 'end-input', 'Set end', ']')
  setRow.remove()

  // Loop Region panel: title row + start/end rows.
  const loopPanel = document.createElement('div')
  loopPanel.className = 'vp-panel vp-loop-panel'
  loopPanel.append(loopCard.firstElementChild!, startEndGrid)
  startEndGrid.className = 'vp-loop-rows'

  // Speed and Key panel.
  const adjust = document.createElement('div')
  adjust.className = 'vp-panel vp-adjust-panel'
  speed.className = 'vp-speed'
  pitch.className = 'vp-pitch'
  adjust.append(speed, pitch)

  // Saved loops: Clear loop next to Save current, cards in a horizontal carousel.
  presetsCard.className = 'vp-panel vp-loops-panel'
  const loopsHead = presetsCard.firstElementChild as HTMLElement
  loopsHead.className = 'vp-loops-head'
  fullVideo.className = 'vp-clear-loop'
  fullVideo.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg><span>Clear loop</span>'
  fullVideo.title = 'Use the full video and turn looping off'
  const loopActions = document.createElement('div')
  loopActions.className = 'vp-loop-actions'
  const save = get('save-preset-btn')
  save.before(loopActions)
  loopActions.append(fullVideo, save)
  const list = get('presets-list')
  list.className = 'vp-loop-cards'
  list.setAttribute('aria-label', 'Saved loops')
  const carousel = document.createElement('div')
  carousel.className = 'vp-carousel'
  const prev = document.createElement('button')
  const next = document.createElement('button')
  prev.type = next.type = 'button'
  prev.setAttribute('aria-label', 'Previous saved loops')
  next.setAttribute('aria-label', 'Next saved loops')
  prev.textContent = '‹'
  next.textContent = '›'
  list.before(carousel)
  carousel.append(prev, list, next)
  const hint = get('no-presets-hint')
  hint.innerHTML = 'No saved loops yet. Set a region and press <b>Save current</b>.'

  // Transport bar: current time + play / restart.
  const transport = document.createElement('footer')
  transport.className = 'vp-transport'
  transport.setAttribute('aria-label', 'Playback controls')
  currentTimeBlock.className = 'vp-time'
  playGrid.className = 'vp-play'
  transport.append(currentTimeBlock, playGrid)

  // Video stage keeps the player at 16:9, as large as the cell allows.
  const stage = document.createElement('div')
  stage.className = 'vp-stage'
  stage.append(playerWrap)
  timelineGroup.className = 'vp-timeline'
  const side = document.createElement('div')
  side.className = 'vp-side'
  side.append(loopPanel, adjust)

  const shell = document.createElement('div')
  shell.className = 'vp-shell'
  shell.append(header, stage, side, timelineGroup, presetsCard, transport)
  section.replaceChildren(shell)
  section.classList.add('vp-viewport')
  section.classList.remove('max-w-[1100px]', 'mx-auto', 'mt-8')

  const fitVideo = () => {
    const w = stage.clientWidth
    const h = stage.clientHeight
    if (!w || !h) return
    const width = Math.min(w, (h * 16) / 9)
    playerWrap.style.width = `${Math.floor(width)}px`
    playerWrap.style.height = `${Math.floor((width * 9) / 16)}px`
  }
  const updateArrows = () => {
    presetsCard.classList.toggle('vp-loops-empty', list.children.length === 0)
    prev.disabled = list.scrollLeft <= 5
    next.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1
  }
  const move = (dir: number) => list.scrollBy({
    left: dir * list.clientWidth,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  })
  prev.onclick = () => move(-1)
  next.onclick = () => move(1)
  list.addEventListener('scroll', updateArrows, { passive: true })
  new MutationObserver(updateArrows).observe(list, { childList: true })
  const resize = new ResizeObserver(() => { fitVideo(); updateArrows() })
  resize.observe(stage)
  resize.observe(list)

  // Lock page scrolling only while the video view is visible.
  const syncOpen = () => {
    const open = !section.classList.contains('hidden')
    document.documentElement.classList.toggle('video-practice-open', open)
    if (open) requestAnimationFrame(() => { fitVideo(); updateArrows() })
  }
  new MutationObserver(syncOpen).observe(section, { attributes: true, attributeFilter: ['class'] })
  syncOpen()
}
