import './workspace-library.css'

type LibraryKind = 'videos' | 'stems'

const TAB_STORAGE_KEY = 'weblooper_workspace_library_tab'
const YOUTUBE_ID = /^[\w-]{6,20}$/

/**
 * Turns an existing list row into a large library card without changing its
 * load, delete, or sync handlers. The whole card opens the item.
 */
export function decorateLibraryCard(
  row: HTMLElement,
  { kind, videoId, loadSelector }: { kind: LibraryKind; videoId?: string; loadSelector: string },
) {
  row.className = `library-card library-card-${kind}`
  // Name the existing info/actions blocks so layout does not depend on child order.
  const [info, actions] = Array.from(row.children) as HTMLElement[]
  info?.classList.add('library-info')
  actions?.classList.add('library-actions')
  const thumb = document.createElement('div')
  thumb.className = 'library-thumb'
  thumb.setAttribute('aria-hidden', 'true')
  thumb.innerHTML = `
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
      ${kind === 'stems'
        ? '<path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/>'
        : '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'}
    </svg>
    <span>${kind === 'stems' ? 'Stems' : 'YouTube'}</span>
  `
  if (videoId && YOUTUBE_ID.test(videoId)) {
    const img = document.createElement('img')
    img.alt = ''
    img.loading = 'lazy'
    img.decoding = 'async'
    img.src = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
    img.onerror = () => img.remove()
    thumb.append(img)
  }
  row.prepend(thumb)
  row.addEventListener('click', event => {
    if ((event.target as HTMLElement).closest('button, a, input')) return
    row.querySelector<HTMLButtonElement>(loadSelector)?.click()
  })
}

/**
 * Viewport-sized workspace start screen: YouTube and stem libraries share
 * tabs and a card grid. Cards sit side by side across the full width, wrap to
 * the next row when a row is full, and the grid scrolls top-down when rows
 * exceed the available height. Each tab carries its own entry point
 * (YouTube link vs. local audio file) and its own subtitle.
 */
export function mountWorkspaceLibrary(root: HTMLElement) {
  const loader = root.querySelector<HTMLElement>('#loader-section')!
  const hero = loader.firstElementChild as HTMLElement
  const inputRow = hero.nextElementSibling as HTMLElement
  const examples = inputRow.nextElementSibling as HTMLElement
  const fileSection = examples.nextElementSibling as HTMLElement
  const lists: Record<LibraryKind, HTMLElement> = {
    videos: root.querySelector<HTMLElement>('#initial-recent-videos-list')!,
    stems: root.querySelector<HTMLElement>('#initial-previous-stems-list')!,
  }
  const sourceSections = [
    root.querySelector<HTMLElement>('#initial-recent-videos')!,
    root.querySelector<HTMLElement>('#initial-previous-stems')!,
  ]

  loader.classList.add('library-layout')
  hero.classList.add('library-hero')
  inputRow.classList.add('library-input')
  examples.classList.add('library-examples')
  fileSection.classList.add('library-file')
  // The headline is shared; the subtitle describes what the selected tab is for.
  // The two-line headline is shown on one line here, so keep a space where the line break was.
  hero.querySelectorAll('h1 br').forEach(br => br.replaceWith(' '))
  const subtitle = hero.querySelector<HTMLElement>('p')
  const subtitles: Record<LibraryKind, string> = {
    videos: 'Paste a YouTube link, set your start & end points, and loop it.',
    stems: 'Split a song into drums, bass, vocals and more — then mute or solo any part while you loop.',
  }

  const browser = document.createElement('section')
  browser.className = 'library-browser'
  browser.setAttribute('aria-label', 'Practice library')
  browser.innerHTML = `
    <nav class="library-tabs" role="tablist" aria-label="Practice library">
      <button type="button" role="tab" id="library-tab-videos" aria-controls="library-panel-videos">
        <span>YouTube videos</span><span class="library-count" data-count="videos">0</span>
      </button>
      <button type="button" role="tab" id="library-tab-stems" aria-controls="library-panel-stems">
        <span>Stem separations</span><span class="library-count" data-count="stems">0</span>
      </button>
    </nav>
    ${(['videos', 'stems'] as const).map(kind => `
      <div class="library-panel" role="tabpanel" id="library-panel-${kind}" aria-labelledby="library-tab-${kind}">
        <div class="library-toolbar library-toolbar-${kind}"></div>
        <div class="library-carousel">
          <div class="library-slot"></div>
          <div class="library-rail">
            <button type="button" class="library-arrow" data-direction="-1" aria-label="Previous ${kind === 'videos' ? 'videos' : 'stem separations'}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>
            </button>
            <button type="button" class="library-arrow" data-direction="1" aria-label="Next ${kind === 'videos' ? 'videos' : 'stem separations'}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
            </button>
          </div>
        </div>
        <div class="library-empty">
          ${kind === 'videos'
            ? 'No recent YouTube videos yet.<br>Paste a link above to start practicing.'
            : 'No stem separations yet.<br>Load an audio file above, or open a YouTube video and choose Separate Stems.'}
        </div>
      </div>`).join('')}
  `
  hero.after(browser)
  // YouTube links only load videos, so search lives in the YouTube tab; audio files belong to stems.
  browser.querySelector('.library-toolbar-videos')!.append(inputRow, examples)
  browser.querySelector('.library-toolbar-stems')!.append(fileSection)
  // Stems can also come from YouTube; point to that path next to the file picker.
  const stemsHint = document.createElement('div')
  stemsHint.className = 'library-hint'
  stemsHint.textContent = 'Or open a YouTube video and choose Separate Stems.'
  fileSection.after(stemsHint)
  sourceSections.forEach(section => { section.hidden = true })

  const tabs = Array.from(browser.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const kinds: LibraryKind[] = ['videos', 'stems']
  const panels = kinds.map(kind => browser.querySelector<HTMLElement>(`#library-panel-${kind}`)!)
  panels.forEach((panel, index) => {
    const list = lists[kinds[index]]
    list.className = 'library-list'
    list.setAttribute('aria-label', kinds[index] === 'videos' ? 'Recent YouTube videos' : 'Previous stem separations')
    panel.querySelector('.library-slot')!.replaceWith(list)
    panel.querySelectorAll<HTMLButtonElement>('.library-arrow').forEach(button => {
      // Page by whole rows so the next set starts flush with the top edge.
      button.onclick = () => {
        const row = list.firstElementChild?.getBoundingClientRect().height || list.clientHeight
        const step = row + (parseFloat(getComputedStyle(list).rowGap) || 0)
        list.scrollBy({
          top: Number(button.dataset.direction) * Math.max(step, Math.floor((list.clientHeight + 1) / step) * step),
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        })
      }
    })
  })

  let selected: LibraryKind = localStorage.getItem(TAB_STORAGE_KEY) === 'stems' ? 'stems' : 'videos'
  let userChoseTab = localStorage.getItem(TAB_STORAGE_KEY) !== null
  const select = (kind: LibraryKind, focus = false, remember = true) => {
    selected = kind
    if (remember) {
      userChoseTab = true
      localStorage.setItem(TAB_STORAGE_KEY, kind)
    }
    tabs.forEach((tab, index) => {
      const active = kinds[index] === kind
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = active ? 0 : -1
      panels[index].hidden = !active
    })
    if (subtitle) subtitle.textContent = subtitles[kind]
    if (focus) tabs[kinds.indexOf(kind)].focus()
    update()
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => select(kinds[index])
    tab.onkeydown = event => {
      let next = index
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') next = 1 - index
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = 1
      else return
      event.preventDefault()
      event.stopPropagation()
      select(kinds[next], true)
    }
  })

  // Column count and widths come from CSS (auto-fill grid); only switch to compact
  // cards when even one full card is taller than the visible area.
  function updateGrid(list: HTMLElement) {
    list.classList.remove('library-list-compact')
    const card = list.firstElementChild as HTMLElement | null
    if (!card || !list.clientHeight) return
    const styles = getComputedStyle(list)
    const padding = (parseFloat(styles.paddingTop) || 0) + (parseFloat(styles.paddingBottom) || 0)
    if (card.offsetHeight + padding > list.clientHeight) list.classList.add('library-list-compact')
  }

  function update() {
    kinds.forEach((kind, index) => {
      const list = lists[kind]
      const count = list.children.length
      browser.querySelector(`[data-count="${kind}"]`)!.textContent = String(count)
      panels[index].classList.toggle('library-panel-empty', count === 0)
      if (!panels[index].hidden) updateGrid(list)
      const [previous, next] = panels[index].querySelectorAll<HTMLButtonElement>('.library-arrow')
      previous.disabled = list.scrollTop <= 5
      next.disabled = list.scrollTop + list.clientHeight >= list.scrollHeight - 1
    })
  }

  // Lists render asynchronously; until the user picks a tab, prefer YouTube and fall back to stems.
  const contentChanged = () => {
    if (!userChoseTab) {
      const preferred: LibraryKind = lists.videos.children.length > 0 || lists.stems.children.length === 0 ? 'videos' : 'stems'
      if (preferred !== selected) return select(preferred, false, false)
    }
    update()
  }
  const listObserver = new MutationObserver(contentChanged)
  kinds.forEach(kind => {
    listObserver.observe(lists[kind], { childList: true })
    lists[kind].addEventListener('scroll', update, { passive: true })
  })
  const resize = new ResizeObserver(update)
  panels.forEach(panel => resize.observe(panel))

  // Only the start screen is locked to the viewport; player views keep their normal flow.
  const syncMode = () => {
    root.classList.toggle('library-mode', !loader.classList.contains('hidden'))
    update()
  }
  new MutationObserver(syncMode).observe(loader, { attributes: true, attributeFilter: ['class'] })
  select(selected, false, false)
  syncMode()
}
