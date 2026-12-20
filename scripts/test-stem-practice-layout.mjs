import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Stem practice layout: Song Map + timeline always visible, Stem Mixer · Tabs ·
// Lyrics pages, Player & Loops side panel (docked ≥1024 px, overlay below),
// the collapsed summary strip, persistence, keys, and no page scrolling.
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

const PRESETS = Array.from({ length: 12 }, (_, i) => ({ id: `loop-${i}`, name: `Section ${i + 1}`, start: i / 10, end: 2 + i / 20 }))
async function enter({ resetPanel = false } = {}) {
  await page.evaluate(async ({ PRESETS, resetPanel }) => {
    if (resetPanel) localStorage.removeItem('weblooper_loops_panel')
    for (const k of Object.keys(localStorage)) if (k.startsWith('weblooper_stem_state_')) localStorage.removeItem(k)
    document.querySelector('#exit-stem-real')?.click()
    const app = window.__testApp
    app.navigateToWorkspace()
    const buffer = new AudioBuffer({ length: 44100 * 3, sampleRate: 44100, numberOfChannels: 1 })
    await app.enterStemPracticeWithRealStems({ fileName: 'Responsive practice test — long track title', duration: 3 },
      ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'].map(name => ({ name, buffer })),
      { id: 'layout-test', fileName: 'Layout test', duration: 3, createdAt: Date.now(), model: 'test', presets: PRESETS })
  }, { PRESETS, resetPanel })
  await page.waitForSelector('#stem-loops-strip', { state: 'attached' })
}
const raf = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
const panelOpen = () => page.evaluate(() => !document.querySelector('#stem-loops-panel').hidden)
async function setPanel(open) {
  if ((await panelOpen()) === open) return
  await page.locator(open ? '#stem-loops-strip' : '#stem-loops-close').click()
  await raf()
  assert.equal(await panelOpen(), open)
}
const stripText = () => page.locator('#stem-strip-loop').textContent()
const stripRate = () => page.locator('#stem-strip-rate').textContent()

try {
  await page.goto(process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/')
  await page.waitForFunction(() => window.__testApp)
  await page.setViewportSize({ width: 1440, height: 900 })
  await enter({ resetPanel: true })

  // ---------- Tabs ----------
  assert.equal(await page.locator('#stem-tab-player').count(), 0, 'no Player & Loops tab')
  assert.equal(await page.locator('#stem-page-player').count(), 0, 'no Player & Loops page')
  assert.deepEqual((await page.locator('.stem-practice-tabs [role="tab"]').allTextContents()).map(s => s.trim()), ['Stem Mixer', 'Tabs', 'Lyrics'])
  assert.equal(await page.locator('#stem-tab-mixer').getAttribute('aria-selected'), 'true', 'Mixer opens first without a tab')
  assert.equal(await page.locator('.stem-practice-carousel').count(), 0, 'no carousel leftovers')
  assert.equal(await panelOpen(), true, 'docked panel opens by default on wide screens')
  console.log('PASS tabs are Stem Mixer · Tabs · Lyrics; panel docked open by default')

  // ---------- Viewports × panel state × page ----------
  const sizes = [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await raf()
    await page.evaluate(async () => {
      const { LyricPanel } = await import('/src/lyrics/index.ts')
      window.__testLyrics = new LyricPanel({ container: document.querySelector('#real-lyrics-panel') })
    })
    const mode = await page.evaluate(() => document.querySelector('.stem-practice-workspace').dataset.mode)
    assert.equal(mode, width >= 1024 ? 'docked' : 'overlay', `${width}x${height}: panel mode`)
    for (const open of [true, false]) {
      await setPanel(open)
      for (const tab of ['mixer', 'tabs', 'lyrics']) {
        // In overlay mode the open panel covers the page; switch with the panel closed, then reopen.
        if (mode === 'overlay' && open) await setPanel(false)
        await page.locator(`#stem-tab-${tab}`).click()
        if (mode === 'overlay' && open) await setPanel(true)
        await raf()
        const r = await page.evaluate(({ open, mode }) => {
          const area = document.querySelector('#stem-practice-area')
          const rect = el => el.getBoundingClientRect()
          const shell = rect(document.querySelector('.stem-practice-shell'))
          const map = document.querySelector('.stem-practice-mapbar')
          const ws = rect(document.querySelector('.stem-practice-workspace'))
          const pageEl = area.querySelector('[role="tabpanel"]:not([hidden])')
          const pg = rect(pageEl)
          const visible = el => el && el.getClientRects().length > 0 && rect(el).width > 0 && rect(el).height > 0
          const out = {
            noScroll: area.scrollHeight === area.clientHeight && area.scrollWidth === area.clientWidth,
            mapbar: visible(map) && rect(map).width >= shell.width * 0.9,
            timeline: visible(document.querySelector('#stem-timeline-real')) && visible(document.querySelector('.songmap')),
            clipped: [...pageEl.querySelectorAll('button,input')].filter(el => {
              if (!el.getClientRects().length) return false
              const b = rect(el)
              return b.left < pg.left - 1 || b.right > pg.right + 1 || b.bottom > pg.bottom + 1 || b.top < pg.top - 1
            }).map(el => el.id || el.textContent.trim()),
          }
          if (open) {
            const side = document.querySelector('#stem-loops-panel'), s = rect(side)
            const body = side.querySelector('.stem-practice-side-body')
            out.panelControls = [...side.querySelectorAll('button,input')].filter(el => el.getClientRects().length).every(el => { const b = rect(el); return b.left >= s.left - 1 && b.right <= s.right + 1 })
            out.noBodyOverflowX = body.scrollWidth <= body.clientWidth + 1
            if (mode === 'docked') {
              const want = Math.min(460, Math.max(340, 0.3 * ws.width))
              out.dockWidth = Math.abs(s.width - want) <= 2
              out.pageBeside = pg.right <= s.left + 1
            } else {
              out.inside = s.left >= ws.left - 1 && s.right <= ws.right + 1 && s.top >= ws.top - 1 && s.bottom <= ws.bottom + 1
            }
          } else {
            const st = rect(document.querySelector('#stem-loops-strip'))
            out.strip = st.width > 0 && st.height > 0 && st.left >= ws.left - 1 && st.right <= ws.right + 1 && st.top >= ws.top - 1 && st.bottom <= ws.bottom + 1
            if (mode === 'docked') out.pageWide = pg.width >= ws.width - 60
          }
          if (pageEl.id === 'stem-page-mixer') {
            const rows = [...document.querySelectorAll('#stem-rows > div')].map(rect)
            out.mixerStacked = rows.every((row, i) => !i || (row.top >= rows[i - 1].bottom - 1 && Math.abs(row.left - rows[0].left) < 1 && Math.abs(row.width - rows[0].width) < 1))
          }
          return out
        }, { open, mode })
        const expected = { noScroll: true, mapbar: true, timeline: true, clipped: [] }
        if (open) Object.assign(expected, { panelControls: true, noBodyOverflowX: true }, mode === 'docked' ? { dockWidth: true, pageBeside: true } : { inside: true })
        else Object.assign(expected, { strip: true }, mode === 'docked' ? { pageWide: true } : {})
        if (tab === 'mixer') expected.mixerStacked = true
        assert.deepEqual(r, expected, `${width}x${height} ${tab} panel ${open ? 'open' : 'closed'}`)
      }
    }
    await setPanel(false)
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
    await page.locator('#stem-tab-mixer').click()
    if (mode === 'docked') await setPanel(true)
    console.log(`PASS viewport ${width}x${height} (${mode}): panel open and closed, all pages and lyric states fit`)
  }

  // ---------- Persistence, P and the header toggle (docked) ----------
  await page.setViewportSize({ width: 1440, height: 900 })
  await raf()
  await setPanel(true)
  await page.locator('#stem-loops-close').click()
  assert.equal(await page.evaluate(() => localStorage.getItem('weblooper_loops_panel')), 'closed')
  await enter()
  assert.equal(await panelOpen(), false, 'closed panel is remembered')
  assert(await page.locator('#stem-loops-strip').isVisible())
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('p')
  assert.equal(await panelOpen(), true, 'P opens the panel')
  assert.equal(await page.evaluate(() => localStorage.getItem('weblooper_loops_panel')), 'open')
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('p')
  assert.equal(await panelOpen(), false, 'P closes the panel')
  await page.locator('#stem-loops-toggle').click()
  assert.equal(await panelOpen(), true, 'header Loops button opens the panel')
  assert.equal(await page.locator('#stem-loops-toggle').getAttribute('aria-expanded'), 'true')
  await page.locator('#stem-loops-toggle').click()
  assert.equal(await panelOpen(), false)
  assert.equal(await page.locator('#stem-loops-toggle').getAttribute('aria-expanded'), 'false')
  console.log('PASS docked state persists; P, the strip and the header button toggle the panel')

  // ---------- Strip summary (docked, closed) ----------
  assert.equal(await stripText(), 'Full track')
  assert.equal(await page.locator('#stem-loops-strip').getAttribute('data-looping'), 'false')
  assert.equal(await stripRate(), '1×')
  await setPanel(true)
  await page.locator('#stem-presets-list .preset-name').filter({ hasText: /^Section 3$/ }).click()
  await setPanel(false)
  assert.equal(await stripText(), 'Section 3 · 0:00–0:02')
  assert.equal(await page.locator('#stem-loops-strip').getAttribute('data-looping'), 'true')
  await setPanel(true)
  await page.locator('#stem-speed-real-chips button').filter({ hasText: /^0\.75×$/ }).click()
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled && document.querySelector('#stem-strip-rate').textContent === '0.75×', null, { timeout: 30000 })
  await page.locator('#stem-speed-real-chips button').filter({ hasText: /^1×$/ }).click()
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled && document.querySelector('#stem-strip-rate').textContent === '1×', null, { timeout: 30000 })
  await page.getByRole('button', { name: 'Clear loop', exact: true }).click()
  assert.equal(await stripText(), 'Full track')
  assert.equal(await page.locator('#stem-loops-strip').getAttribute('data-looping'), 'false')
  console.log('PASS the strip shows the loop name and range, loop on/off and speed')

  // ---------- Overlay on a phone ----------
  const dockedBefore = await page.evaluate(() => localStorage.getItem('weblooper_loops_panel'))
  await page.setViewportSize({ width: 390, height: 844 })
  await raf()
  assert.equal(await panelOpen(), false, 'overlay starts closed')
  const bar = await page.evaluate(() => {
    const s = document.querySelector('#stem-loops-strip').getBoundingClientRect()
    const f = document.querySelector('.stem-practice-transport').getBoundingClientRect()
    return { above: s.bottom <= f.top + 1, horizontal: s.width > s.height }
  })
  assert.deepEqual(bar, { above: true, horizontal: true }, 'phone strip is a bar above the transport')
  await page.locator('#stem-loops-strip').click()
  assert.equal(await panelOpen(), true)
  const usable = await page.evaluate(() => ['#stem-play-real', '#stem-timeline-real'].every(sel => {
    const el = document.querySelector(sel), r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return hit && (hit === el || el.contains(hit))
  }))
  assert(usable, 'play and timeline stay usable with the overlay open')
  await page.keyboard.press('Escape')
  assert.equal(await panelOpen(), false, 'Escape closes the overlay')
  assert.equal(await page.evaluate(() => localStorage.getItem('weblooper_loops_panel')), dockedBefore, 'overlay does not change the docked state')
  console.log('PASS phone overlay: bar above the transport, play/timeline usable, Escape closes')

  // ---------- Existing flows (overlay open on a phone) ----------
  await page.locator('#stem-loops-strip').click()
  const grid = await page.evaluate(() => {
    const list = document.querySelector('#stem-presets-list')
    const c = [...list.children].map(el => el.getBoundingClientRect())
    return { count: c.length, noOverflow: list.scrollWidth <= list.clientWidth + 1, grid: Math.abs(c[1].top - c[0].top) < 1 || c[1].top >= c[0].bottom - 1 }
  })
  assert.deepEqual(grid, { count: 12, noOverflow: true, grid: true }, 'saved loops form a grid without horizontal overflow')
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
  await page.locator('#stem-loops-close').click()
  await page.locator('#stem-tab-mixer').click()
  await page.locator('[data-action="mute"]').first().click()
  await page.locator('#stem-tab-lyrics').click()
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
  await page.locator('#stem-tab-mixer').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('#stem-tab-tabs').getAttribute('aria-selected'), 'true')
  await page.locator('#stem-loops-strip').click()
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
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await raf()
    await setPanel(true)
    const emptyFits = await page.evaluate(() => {
      const area = document.querySelector('#stem-practice-area')
      const bounds = document.querySelector('#stem-loops-panel').getBoundingClientRect()
      const inside = [...document.querySelectorAll('.stem-practice-loops-panel button, #stem-no-presets-hint')].every(el => {
        if (!el.getClientRects().length) return true
        const r = el.getBoundingClientRect()
        return r.left >= bounds.left - 1 && r.right <= bounds.right + 1
      })
      return inside && area.scrollHeight === area.clientHeight && area.scrollWidth === area.clientWidth
    })
    assert(emptyFits, `${width}x${height}: empty saved loops fit inside the panel`)
  }
  await page.locator('#exit-stem-real').click()
  assert.equal(await page.locator('#stem-practice-area').count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('stem-practice-open')), false)
  console.log('PASS loop/speed/key/mixer/saved-loop flows in the panel, keyboard tabs, empty state and exit cleanup')
} finally {
  await browser.close()
}
