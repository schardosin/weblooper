import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const page = await browser.newPage()
page.on('pageerror', error => console.error(error.message))
// Test-only exposure of the real app instance; no production debug entry point.
await page.route('**/src/main.ts*', async route => {
  const response = await route.fetch()
  const source = await response.text()
  assert(source.includes('new WebLooper()'))
  await route.fulfill({ response, body: source.replace('new WebLooper()', 'window.__testApp = new WebLooper()') })
})
try {
  await page.goto(process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/')
  await page.waitForFunction(() => window.__testApp)
  await page.evaluate(async () => {
    const app = window.__testApp
    app.navigateToWorkspace()
    const buffer = new AudioBuffer({ length: 44100 * 3, sampleRate: 44100, numberOfChannels: 1 })
    await app.enterStemPracticeWithRealStems({ fileName: 'Responsive practice test — long track title', duration: 3 },
      ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'].map(name => ({ name, buffer })),
      { id: 'layout-test', fileName: 'Layout test', duration: 3, createdAt: Date.now(), model: 'test',
        presets: Array.from({ length: 12 }, (_, i) => ({ id: `loop-${i}`, name: `Section ${i + 1}`, start: i / 10, end: 2 + i / 20 })) })
  })
  const sizes = [[1728,963], [1440,900], [1024,768], [768,1024], [390,844], [360,640], [844,390]]
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await page.evaluate(async () => {
      const { LyricPanel } = await import('/src/lyrics/index.ts')
      const panel = new LyricPanel({ container: document.querySelector('#real-lyrics-panel') })
      window.__testLyrics = panel
    })
    for (const tab of ['player', 'mixer', 'tabs', 'lyrics']) {
      await page.locator(`#stem-tab-${tab}`).click()
      await page.evaluate(() => new Promise(requestAnimationFrame))
      const overflow = await page.evaluate(() => {
        const area = document.querySelector('#stem-practice-area')
        const panel = area.querySelector('[role="tabpanel"]:not([hidden])')
        const clipped = [...panel.querySelectorAll('button,input')].filter(el => {
          if (!el.getClientRects().length || el.closest('.stem-practice-loop-cards')) return false
          const r = el.getBoundingClientRect(), p = panel.getBoundingClientRect()
          return r.left < p.left - 1 || r.right > p.right + 1 || r.bottom > p.bottom + 1 || r.top < p.top - 1
        }).map(el => el.id || el.textContent.trim())
        return { width: area.clientWidth, height: area.clientHeight, scrollHeight: area.scrollHeight, scrollWidth: area.scrollWidth, clipped }
      })
      if (overflow.scrollWidth !== overflow.width || overflow.clipped.length) console.log(overflow, await page.locator('#stem-practice-area').evaluate(area => [...area.querySelectorAll('*')].filter(el => el.getClientRects().length && el.getBoundingClientRect().right > innerWidth && !el.closest('.stem-practice-loop-cards')).map(el => ({ id: el.id, cls: el.className, right: el.getBoundingClientRect().right }))))
      if (overflow.clipped.length) console.log(await page.evaluate(() => [...document.querySelectorAll('#stem-page-player, .stem-practice-loop-panel, .stem-practice-loops-panel, .stem-practice-carousel')].map(el => ({cls: el.className, top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom}))))
      const stacked = await page.evaluate(tab => {
        if (tab === 'player') {
          const controls = document.querySelector('.stem-practice-controls-row').getBoundingClientRect()
          const loops = document.querySelector('.stem-practice-loops-panel').getBoundingClientRect()
          const region = document.querySelector('.stem-practice-loop-panel').getBoundingClientRect()
          const adjustments = document.querySelector('.stem-practice-adjustments').getBoundingClientRect()
          const arrangement = innerWidth > 700
            ? adjustments.left >= region.right && Math.abs(adjustments.top - region.top) < 1
            : adjustments.top >= region.bottom
          return arrangement && loops.top >= controls.bottom - 1 && Math.abs(loops.width - controls.width) < 1
        }
        if (tab === 'mixer') {
          const rows = [...document.querySelectorAll('#stem-rows > div')].map(el => el.getBoundingClientRect())
          return rows.every((row, i) => !i || (row.top >= rows[i - 1].bottom - 1 && Math.abs(row.left - rows[0].left) < 1 && Math.abs(row.width - rows[0].width) < 1))
        }
        return true
      }, tab)
      assert(stacked, `${width}x${height} ${tab}: control grouping must match the reference layout`)
      if (tab === 'player') {
        await page.waitForFunction(() => document.querySelector('#stem-presets-list').style.getPropertyValue('--loop-card-rows'))
        await page.evaluate(() => new Promise(requestAnimationFrame))
        const cardLayout = await page.evaluate(() => {
          const list = document.querySelector('#stem-presets-list'), carousel = list.parentElement
          const cards = [...list.children].map(el => el.getBoundingClientRect())
          const styles = getComputedStyle(list), gap = parseFloat(styles.rowGap), padding = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom)
          const rows = Math.max(1, Math.floor((carousel.clientHeight - padding + gap) / (cards[0].height + gap)))
          const ordered = cards.every((card, i) => Math.abs(card.top - (cards[0].top + (i % rows) * (card.height + gap))) < 1 && Math.abs(card.left - cards[Math.floor(i / rows) * rows].left) < 1)
          const arrows = [...carousel.querySelectorAll(':scope > button')].every(el => Math.abs(el.getBoundingClientRect().height - carousel.clientHeight) < 1)
          const normalSize = innerWidth <= 700 ? 96 : 110
          const compact = list.classList.contains('stem-practice-cards-compact')
          return { shorter: compact || Math.abs(cards[0].height - normalSize) < 1, ordered, arrows, top: Math.abs(cards[0].top - list.getBoundingClientRect().top - parseFloat(styles.paddingTop)) < 1, rowsMatch: Number(list.style.getPropertyValue('--loop-card-rows')) === rows, noVerticalScroll: list.scrollHeight === list.clientHeight }
        })
        if (!cardLayout.noVerticalScroll) console.log(await page.locator('#stem-presets-list').evaluate(list => ({height:list.clientHeight, scroll:list.scrollHeight, carousel:list.parentElement.clientHeight, rows:list.style.getPropertyValue('--loop-card-rows'), card:list.firstElementChild.getBoundingClientRect().height})))
        assert.deepEqual(cardLayout, { shorter: true, ordered: true, arrows: true, top: true, rowsMatch: true, noVerticalScroll: true }, `${width}x${height}: top-aligned column-first loop cards`)
        const sizing = await page.evaluate(() => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect()
          const loops = rect('.stem-practice-loops-panel'), panel = rect('#stem-page-player')
          const region = rect('.stem-practice-loop-panel')
          const chips = [...document.querySelectorAll('#stem-speed-real-chips button')].map(el => el.getBoundingClientRect())
          const manual = rect('.stem-practice-fine-speed'), value = rect('#stem-speed-real')
          const minus = rect('#stem-speed-dec-real'), plus = rect('#stem-speed-inc-real')
          return { fills: Math.abs(loops.bottom - panel.bottom) < 2,
            fixedRegion: innerWidth <= 700 || Math.abs(region.width - 320) < 1,
            twoRows: new Set(chips.map(r => Math.round(r.top))).size === 2,
            manual: manual.top >= chips.at(-1).bottom && Math.abs(minus.left - manual.left) < 1 && Math.abs(plus.right - manual.right) < 1 && Math.abs(value.width - (manual.width - minus.width - plus.width - 12)) < 2,
            input: document.querySelector('#stem-speed-real') instanceof HTMLInputElement,
            combined: document.querySelector('.stem-practice-speed > div:first-child').textContent.trim() === 'SPEED AND KEY',
            keyRow: Math.abs(rect('#stem-pitch-inc-real').top - plus.top) < 1 && rect('#stem-pitch-dec-real').left > plus.right && getComputedStyle(document.querySelector('.stem-practice-pitch')).borderLeftWidth === '0px',
            equalFields: Math.abs(rect('.stem-practice-fine-key').width - manual.width) < 1 && Math.abs(rect('#stem-pitch-real').width - value.width) < 1 && document.querySelector('#stem-pitch-real').type === 'number' && document.querySelector('#stem-speed-real').type === 'number' }
        })
        if (!sizing.equalFields) console.log(await page.evaluate(() => ['.stem-practice-fine-speed','.stem-practice-fine-key','#stem-speed-real','#stem-pitch-real','#stem-pitch-inc-real'].map(s => {const e=document.querySelector(s),r=e.getBoundingClientRect();return {s,w:r.width,top:r.top,display:getComputedStyle(e).display}})))
        assert.deepEqual(sizing, { fills: true, fixedRegion: true, twoRows: true, manual: true, input: true, combined: true, keyRow: true, equalFields: true }, `${width}x${height}: dynamic height and speed layout`)
      }
      assert.equal(overflow.scrollHeight, overflow.height, `${width}x${height} ${tab}: vertical overflow`)
      assert.equal(overflow.scrollWidth, overflow.width, `${width}x${height} ${tab}: horizontal overflow`)
      assert.deepEqual(overflow.clipped, [], `${width}x${height} ${tab}: clipped controls`)
    }
    for (const state of ['populated', 'generating']) {
      await page.locator('#stem-tab-lyrics').click()
      await page.evaluate(state => {
        if (state === 'generating') window.__testLyrics.setGenerating(true, 'Waiting for Colab results…')
        else window.__testLyrics.setTrack({ metadata: { lyricsModel: 'test' }, segments: Array.from({ length: 30 }, (_, i) => ({ text: `Lyric line ${i}`, start: i, end: i + 1 })) })
      }, state)
      const fits = await page.locator('#real-lyrics-panel').evaluate(panel => {
        const bounds = panel.getBoundingClientRect()
        return [...panel.querySelectorAll('button')].every(button => button.getBoundingClientRect().bottom <= bounds.bottom + 1)
      })
      assert(fits, `${width}x${height}: ${state} lyrics controls fit`)
    }
    console.log(`PASS viewport ${width}x${height}: all tabs and lyric states fit`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('#stem-tab-player').click()
  await page.locator('#stem-practice-area').getByRole('button', { name: 'Next saved loops' }).click()
  await page.waitForFunction(() => document.querySelector('#stem-presets-list').scrollLeft > 50)
  await page.locator('#stem-practice-area').getByRole('button', { name: 'Previous saved loops' }).click()
  await page.waitForFunction(() => document.querySelector('#stem-presets-list').scrollLeft <= 5)
  await page.locator('#stem-presets-list [data-action="load"]').first().click()
  assert.equal((await page.locator('#stem-loop-toggle-real').textContent()).trim(), 'LOOP ON', 'Selecting a saved loop enables looping')
  assert.equal(await page.locator('#stem-end-input').inputValue(), '0:02')
  await page.locator('#stem-loop-toggle-real').click()
  const savedCount = await page.locator('#stem-presets-list .preset-item').count()
  assert.equal(await page.locator('#stem-presets-list .preset-item.active').count() > 0, true)
  await page.getByRole('button', { name: 'Clear loop', exact: true }).click()
  assert.equal(await page.locator('#stem-presets-list .preset-item.active').count(), 0, 'Clear loop removes saved-loop selection')
  assert.equal(await page.locator('#stem-start-input').inputValue(), '0:00')
  assert.equal(await page.locator('#stem-end-input').inputValue(), '0:03')
  assert.equal((await page.locator('#stem-loop-toggle-real').textContent()).trim(), 'LOOP OFF')
  assert.equal(await page.locator('#stem-presets-list .preset-item').count(), savedCount)
  await page.locator('#stem-presets-list .preset-name').first().click()
  assert.equal((await page.locator('#stem-loop-toggle-real').textContent()).trim(), 'LOOP ON', 'Selecting a card after Clear loop enables looping again')
  assert(await page.locator('#stem-presets-list .preset-item.active').count() > 0, 'Loading a saved loop selects it again')
  await page.getByRole('button', { name: 'Clear loop', exact: true }).click()
  assert.equal(await page.locator('#stem-presets-list .preset-item.active').count(), 0)
  assert.equal(await page.locator('#stem-track-start-label').textContent(), '0:00')
  const speedInput = page.getByRole('spinbutton', { name: 'Playback speed', exact: true })
  await speedInput.fill('1.10')
  await speedInput.press('Enter')
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled && document.querySelector('#stem-speed-real').value === '1.10')
  await page.locator('#stem-speed-inc-real').click()
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled && document.querySelector('#stem-speed-real').value === '1.15')
  await speedInput.fill('')
  await speedInput.press('a')
  assert.equal(await speedInput.inputValue(), '')
  await speedInput.press('Enter')
  assert.equal(await speedInput.inputValue(), '1.15')
  await page.locator('#stem-speed-real-chips button').filter({ hasText: /^1×$/ }).click()
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled && document.querySelector('#stem-speed-real').value === '1.00')
  const keyInput = page.getByRole('spinbutton', { name: 'Key in semitones' })
  await keyInput.fill('-3')
  await keyInput.press('Enter')
  assert.equal(await keyInput.inputValue(), '-3')
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled)
  await keyInput.fill('4')
  await keyInput.press('Enter')
  assert.equal(await keyInput.inputValue(), '4')
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled)
  await keyInput.fill('')
  await keyInput.press('a')
  assert.equal(await keyInput.inputValue(), '')
  await keyInput.press('Enter')
  assert.equal(await keyInput.inputValue(), '4')
  await keyInput.fill('20')
  await keyInput.press('Enter')
  assert.equal(await keyInput.inputValue(), '12')
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled)
  await keyInput.fill('0')
  await keyInput.press('Enter')
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled)
  await page.locator('#stem-tab-mixer').click()
  await page.locator('[data-action="mute"]').first().click()
  await page.locator('#stem-tab-player').click()
  await page.locator('#stem-tab-mixer').click()
  assert(await page.locator('[data-action="mute"]').first().evaluate(el => el.classList.contains('bg-rose-500/80')))
  await page.locator('#mixer-reset').click()
  assert.equal(await page.locator('[data-action="mute"]').first().evaluate(el => el.classList.contains('bg-rose-500/80')), false)
  if ((await page.locator('#stem-play-label').textContent()).trim() === 'PAUSE') {
    await page.locator('#stem-play-real').click()
  }
  await page.locator('#stem-play-real').click()
  await page.waitForFunction(() => document.querySelector('#stem-play-label').textContent === 'PAUSE')
  await page.locator('#stem-play-real').click()
  await page.locator('#stem-tab-player').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('#stem-tab-mixer').getAttribute('aria-selected'), 'true')
  await page.locator('#stem-tab-player').click()
  page.on('dialog', dialog => dialog.accept(dialog.type() === 'prompt' ? 'Saved test loop' : undefined))
  await page.locator('#stem-save-preset-btn').click()
  assert.equal(await page.locator('#stem-presets-list .preset-item').first().locator('.preset-name').textContent(), 'Saved test loop')
  assert(await page.locator('#stem-presets-list .preset-item.active').count() > 0)
  await page.getByRole('button', { name: 'Clear loop', exact: true }).click()
  assert.equal(await page.locator('#stem-presets-list .preset-item.active').count(), 0, 'Even a saved full-track preset stays unselected after Clear loop')
  while (await page.locator('#stem-presets-list [data-action="delete"]').count()) {
    await page.locator('#stem-presets-list [data-action="delete"]').first().click()
  }
  assert(await page.locator('#stem-no-presets-hint').isVisible())
  assert(await page.locator('#stem-practice-area [aria-label="Next saved loops"]').isDisabled())
  assert(await page.locator('#stem-practice-area [aria-label="Previous saved loops"]').isDisabled())
  assert.equal(await page.locator('.stem-practice-carousel').isVisible(), false)
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(requestAnimationFrame))
    const emptyFits = await page.locator('.stem-practice-loops-panel').evaluate(panel => {
      const bounds = panel.getBoundingClientRect()
      return [...panel.querySelectorAll('button, #stem-no-presets-hint')].every(el => {
        if (!el.getClientRects().length) return true
        const rect = el.getBoundingClientRect()
        return rect.top >= bounds.top && rect.bottom <= bounds.bottom + 1
      })
    })
    if (!emptyFits) console.log(await page.evaluate(() => [...document.querySelectorAll('.stem-practice-shell > *, #stem-page-player > *')].map(e => [e.className.slice(0, 26), Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().height)])))
    if (!emptyFits) console.log(await page.locator('.stem-practice-loops-panel').evaluate(panel => { const b = panel.getBoundingClientRect(); return { panel: [b.top, b.bottom], els: [...panel.querySelectorAll('button, #stem-no-presets-hint')].filter(e => e.getClientRects().length).map(e => [e.id || e.textContent.trim().slice(0, 12), e.getBoundingClientRect().top, e.getBoundingClientRect().bottom]) } }))
    assert(emptyFits, `${width}x${height}: empty saved loops fit`)
  }
  await page.locator('#exit-stem-real').click()
  assert.equal(await page.locator('#stem-practice-area').count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('stem-practice-open')), false)
  console.log('PASS carousel navigation, loop loading, retained mixer state, reset, playback, keyboard tabs, and exit cleanup')
} finally {
  await browser.close()
}
