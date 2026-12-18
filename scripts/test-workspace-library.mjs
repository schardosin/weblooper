import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const page = await browser.newPage()
page.on('pageerror', error => console.error(error.message))
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
// Seed both libraries before boot so this checks the real render path.
await page.addInitScript(() => {
  if (sessionStorage.getItem('library-seeded')) return
  sessionStorage.setItem('library-seeded', '1')
  localStorage.clear()
  const videos = {}
  for (let i = 0; i < 18; i++) {
    const videoId = `video${String(i).padStart(4, '0')}`
    videos[videoId] = { videoId, title: `Practice video ${i + 1} with a longer descriptive lyric video title`, duration: 200, start: 0, end: 200,
      isLooping: false, playbackRate: 1, presets: i % 3 ? [] : [{ id: `p${i}`, name: 'Chorus', start: 1, end: 2 }], lastVisited: Date.now() - i * 1000 }
  }
  localStorage.setItem('weblooper_state_v1', JSON.stringify(videos))
  // Long titles wrap to two lines — the case that once pushed metadata under the buttons.
  localStorage.setItem('weblooper_stem_sessions_v1', JSON.stringify(Array.from({ length: 9 }, (_, i) => ({
    id: `sess_${i}`, fileName: `YouTube — Song stem session ${i + 1} with a long lyric video title`, duration: 180, createdAt: Date.now() - i * 1000,
    stemNames: ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'], model: 'test',
  }))))
})
try {
  await page.goto(`${base}#/workspace`)
  await page.waitForSelector('#library-panel-videos .library-card')
  const sizes = [[1920, 1080], [1728, 963], [1440, 900], [1180, 820], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    for (const tab of ['videos', 'stems']) {
      await page.locator(`#library-tab-${tab}`).click()
      await page.evaluate(kind => { document.querySelector(`#library-panel-${kind} .library-list`).scrollTop = 0 }, tab)
      await page.evaluate(() => new Promise(requestAnimationFrame))
      const result = await page.evaluate(kind => {
        const root = document.querySelector('#workspace-root')
        const panel = document.querySelector(`#library-panel-${kind}`)
        const list = panel.querySelector('.library-list'), carousel = list.parentElement
        const listRect = list.getBoundingClientRect()
        const cards = [...list.children].map(el => el.getBoundingClientRect())
        const styles = getComputedStyle(list), gap = parseFloat(styles.rowGap)
        const columns = new Set(cards.map(card => Math.round(card.left))).size
        // Side by side first: cards fill a row left to right, then wrap to the next row below.
        const rowFirst = cards.every((card, i) => i === 0 ||
          (i % columns === 0
            ? Math.abs(card.left - cards[0].left) < 1 && card.top >= cards[i - 1].bottom + gap - 1
            : Math.abs(card.top - cards[i - 1].top) < 1 && card.left >= cards[i - 1].right + gap - 1))
        const panelRect = panel.getBoundingClientRect()
        // Title, metadata, and action buttons must stack without covering each other.
        const noOverlap = [...list.children].every(card => {
          const [title, meta] = card.querySelector('.library-info').children
          const actions = card.querySelector('.library-actions').getBoundingClientRect()
          const t = title.getBoundingClientRect(), m = meta.getBoundingClientRect()
          return t.bottom <= m.top + 1 && m.bottom <= actions.top + 1 && actions.bottom <= card.getBoundingClientRect().bottom + 1
        })
        const rail = carousel.querySelector('.library-rail').getBoundingClientRect()
        const arrows = [...carousel.querySelectorAll('.library-arrow')].map(el => el.getBoundingClientRect())
        const hero = document.querySelector('.library-hero')
        const subtitle = hero.querySelector('p').textContent
        return {
          rootFits: root.scrollHeight === innerHeight && document.documentElement.scrollHeight === innerHeight && document.documentElement.scrollWidth === innerWidth,
          fillsHeight: Math.abs(panelRect.bottom - document.querySelector('main').getBoundingClientRect().bottom) < 24,
          rowFirst,
          // Overflow grows downward only: never sideways, and the list scrolls vertically when rows exceed the area.
          scrollsDown: list.scrollWidth <= list.clientWidth + 1 && styles.overflowY === 'auto',
          // When rows overflow, the visible rows reach the bottom of the list area: any leftover strip
          // is smaller than one row gap, so there is no unused band (the next row starts right below).
          noEmptyBottom: list.scrollHeight <= list.clientHeight + 1 ||
            Math.max(...cards.filter(card => card.top < listRect.bottom).map(card => card.bottom)) >= listRect.bottom - gap - 1,
          // Up/down buttons stack and together span the full height of the list area.
          arrowsFull: arrows[0].bottom <= arrows[1].top && Math.abs(rail.height - carousel.clientHeight) < 1 &&
            Math.abs(arrows[0].top - rail.top) < 1 && Math.abs(arrows[1].bottom - rail.bottom) < 1,
          noOverlap,
          readable: cards[0].width >= 240,
          // Tablets and laptops use the full width (phones use a slimmer edge); wide desktops are capped at 1680px.
          fullWidth: (() => {
            const edge = innerWidth <= 380 ? 8 : innerWidth <= 700 ? 10 : 16
            return Math.abs(panelRect.left - Math.max(edge, (innerWidth - 1680) / 2 + edge)) <= 1 &&
              Math.abs(panelRect.right - Math.min(innerWidth - edge, (innerWidth + 1680) / 2 - edge)) <= 1
          })(),
          // Each row stretches its cards to the right edge of the list (no empty strip).
          columnsFill: Math.abs(Math.max(...cards.map(card => card.right)) - (listRect.right - parseFloat(styles.paddingRight))) <= 2,
          // The YouTube link search belongs only to the YouTube tab, the audio-file action only to stems.
          scopedEntry: kind === 'videos'
            ? !!panel.querySelector('#url-input') && !panel.querySelector('#audio-file-input')
            : !!panel.querySelector('#audio-file-input') && !panel.querySelector('#url-input'),
          searchHidden: kind === 'stems' ? document.querySelector('#url-input').getClientRects().length === 0 : true,
          // The subtitle matches the selected tab: no "paste a link" prompt where there is no link box.
          subtitleMatches: kind === 'videos'
            ? /YouTube link/.test(subtitle)
            : !/link/i.test(subtitle) && /drums|bass|vocals/.test(subtitle),
          // The once two-line headline reads "part. Practice", not "part.Practice", on one line.
          headlineSpaced: hero.querySelector('h1').textContent.includes('part. Practice'),
          // The stems tab points to the other way to create stems: from a YouTube video.
          stemsHint: kind === 'stems'
            ? /Separate Stems/.test(panel.querySelector('.library-hint')?.textContent || '')
            : !panel.querySelector('.library-hint'),
        }
      }, tab)
      assert.deepEqual(result, { rootFits: true, fillsHeight: true, rowFirst: true, scrollsDown: true, noEmptyBottom: true, arrowsFull: true, noOverlap: true, readable: true, fullWidth: true, columnsFill: true, scopedEntry: true, searchHidden: true, subtitleMatches: true, headlineSpaced: true, stemsHint: true }, `${width}x${height} ${tab}`)
    }
    console.log(`PASS workspace library ${width}x${height}: rows wrap then scroll down, tab-specific text and entry point, no overlap`)
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('#library-tab-videos').click()
  assert(await page.locator('#url-input').isVisible(), 'YouTube search is available in the YouTube tab')
  assert.equal(await page.locator('#library-tab-videos .library-count').textContent(), '18')
  assert.equal(await page.locator('#library-tab-stems .library-count').textContent(), '9')
  const list = page.locator('#library-panel-videos .library-list')
  // Up/down buttons page the grid vertically by whole rows; it never scrolls sideways.
  await page.getByRole('button', { name: 'Next videos' }).click()
  await page.waitForFunction(() => document.querySelector('#library-panel-videos .library-list').scrollTop > 50)
  assert.equal(await list.evaluate(el => el.scrollLeft), 0)
  await page.getByRole('button', { name: 'Previous videos' }).click()
  await page.waitForFunction(() => document.querySelector('#library-panel-videos .library-list').scrollTop <= 5)
  // Finger/wheel scrolling moves the grid vertically too.
  await list.hover()
  await page.mouse.wheel(0, 400)
  await page.waitForFunction(() => document.querySelector('#library-panel-videos .library-list').scrollTop > 50)
  await list.evaluate(el => { el.scrollTop = 0 })
  await page.locator('#library-tab-videos').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('#library-tab-stems').getAttribute('aria-selected'), 'true')
  await page.reload()
  await page.waitForSelector('#library-panel-stems:not([hidden]) .library-card')
  assert.equal(await page.locator('#library-tab-stems').getAttribute('aria-selected'), 'true', 'Remembers selected library tab')
  assert.match(await page.locator('.library-hero p').textContent(), /drums/, 'Subtitle follows the remembered tab after reload')

  page.on('dialog', dialog => dialog.accept())
  await page.locator('#library-tab-videos').click()
  await list.locator('.library-card').first().locator('.del-recent').click()
  assert.equal(await page.locator('#library-tab-videos .library-count').textContent(), '17')
  assert.equal(await page.locator('#player-section').isHidden(), true, 'Delete button does not open the card')
  await list.locator('.library-card').first().locator('.library-thumb').click()
  await page.waitForFunction(() => document.querySelector('#loader-section').classList.contains('hidden'))
  assert.equal(await page.locator('#workspace-root').evaluate(el => el.classList.contains('library-mode')), false, 'Player view is not viewport-locked')
  console.log('PASS library counts, vertical paging/wheel, keyboard tabs, remembered tab and subtitle, delete, card open, and player release')
} finally {
  await browser.close()
}
