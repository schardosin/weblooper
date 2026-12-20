import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Tabs page: import a Guitar Pro file in stem practice, render it with alphaTab,
// auto-sync to a synthesized guitar stem, follow StemPlayer time, seek on click,
// persist across re-entry, remove, and fit 7 viewports without page scrolling.
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', error => console.error('pageerror:', error.message))
page.on('dialog', dialog => dialog.accept())
await page.route('**/src/main.ts*', async route => {
  const response = await route.fetch()
  const source = await response.text()
  assert(source.includes('new WebLooper()'))
  await route.fulfill({ response, body: source.replace('new WebLooper()', 'window.__testApp = new WebLooper()') })
})
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const FIXTURE = new URL('./fixtures/tab-fixture.gp', import.meta.url).pathname
const LEAD_IN = 2000
const SPEED = 1.05 // performance is 5 % faster than the tab's 120 BPM
const BAR_MS = 2000 / SPEED

/** Enter stem practice with a guitar stem rendered from the fixture's notes. */
async function enter({ fresh }) {
  await page.evaluate(async ({ fresh, LEAD_IN, SPEED, BAR_MS }) => {
    const app = window.__testApp
    document.querySelector('#exit-stem-real')?.click()
    app.navigateToWorkspace()
    const id = 'tab-view-test'
    if (fresh) {
      localStorage.setItem('weblooper_stem_sessions_v1', JSON.stringify([{ id, fileName: 'Tab view test', duration: 22, createdAt: Date.now(), stemNames: ['drums', 'guitar'], model: 'test' }]))
      const p = await import('/src/stems/persistence.ts')
      await p.deleteStemSessionTabFile(id)
    }
    // Same riff as scripts/make-tab-fixture.mjs: fret.string (6 = low E).
    const riff = ['0.6', '3.6', '5.6', '7.6', '0.5', '2.5', '3.5', '5.5', '0.4', '2.4', '4.4', '5.4', '0.3', '2.3', '4.3', '5.3']
    const open = { 6: 40, 5: 45, 4: 50, 3: 55 }
    const sr = 22050, D = 22
    const ctx = new OfflineAudioContext(1, sr * D, sr)
    for (let k = 0; k < 32; k++) {
      const [fret, string] = riff[k % 16].split('.').map(Number)
      const midi = open[string] + fret
      const t = (LEAD_IN + (k * 500) / SPEED) / 1000
      for (let h = 1; h <= 4; h++) {
        const o = ctx.createOscillator(), g = ctx.createGain()
        o.frequency.value = 440 * 2 ** ((midi - 69) / 12) * h
        g.gain.setValueAtTime(0, t)
        g.gain.linearRampToValueAtTime(0.2 * 0.6 ** (h - 1), t + 0.004)
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.45)
        o.connect(g).connect(ctx.destination)
        o.start(t); o.stop(t + 0.47)
      }
    }
    const guitar = await ctx.startRendering()
    const silent = new AudioBuffer({ length: sr * D, sampleRate: sr, numberOfChannels: 1 })
    const { fromAllInOne } = await import('/src/structure/model.ts')
    const beats = Array.from({ length: 44 }, (_, i) => (LEAD_IN + (i * 500) / SPEED) / 1000).filter(t => t < D)
    const songStructure = fromAllInOne({ bpm: 126, beats, downbeats: beats.filter((_, i) => i % 4 === 0), segments: [{ label: 'intro', start: 0, end: 2 + 3 * BAR_MS / 1000 }, { label: 'solo', start: 2 + 3 * BAR_MS / 1000, end: 2 + 6 * BAR_MS / 1000 }, { label: 'outro', start: 2 + 6 * BAR_MS / 1000, end: D }] }, D, 'allin1')
    const meta = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1'))[0]
    await app.enterStemPracticeWithRealStems({ fileName: 'Tab view test', duration: D }, [{ name: 'drums', buffer: silent }, { name: 'guitar', buffer: guitar }],
      { ...meta, presets: [], songStructure })
  }, { fresh, LEAD_IN, SPEED, BAR_MS })
  await page.waitForSelector('#real-tab-panel[data-state]', { state: 'attached' })
  await page.locator('#stem-tab-tabs').click()
}

const tabState = () => page.locator('#real-tab-panel').getAttribute('data-state')
const syncPoints = () => page.evaluate(() => {
  const meta = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'tab-view-test')
  return meta?.tabSheet?.syncPoints ?? null
})

try {
  await page.goto(base)
  await page.waitForFunction(() => window.__testApp)
  await enter({ fresh: true })

  // Empty state.
  assert.equal(await tabState(), 'empty')
  assert(await page.getByRole('button', { name: 'Import Guitar Pro / MusicXML' }).isVisible())
  assert.match(await page.locator('#real-tab-panel').textContent(), /stay on this device and in your own Google Drive/)
  assert.match(await page.locator('#real-tab-panel a').getAttribute('href'), /^https:\/\/www\.songsterr\.com\/\?pattern=Tab%20view%20test$/)
  console.log('PASS empty state with import button, privacy note and Songsterr search link')

  // Unsupported file → error with "Choose another file".
  await page.setInputFiles('#real-tab-panel input[type=file]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
  await page.waitForFunction(() => document.querySelector('#real-tab-panel').dataset.state === 'error')
  assert.match(await page.locator('#real-tab-panel .tab-status').textContent(), /isn't a supported Guitar Pro/)
  assert(await page.getByRole('button', { name: 'Choose another file' }).isVisible())
  console.log('PASS unsupported file shows an error and "Choose another file"')

  // Import the fixture → render → auto-sync.
  await page.setInputFiles('#real-tab-panel input[type=file]', FIXTURE)
  await page.waitForFunction(() => document.querySelector('#real-tab-panel').dataset.state === 'ready', null, { timeout: 30000 })
  await page.waitForFunction(() => document.querySelectorAll('#real-tab-panel .tab-surface svg').length > 0, null, { timeout: 15000 })
  const conf = await page.locator('#real-tab-panel [data-role="badge"]').getAttribute('data-confidence')
  assert(['high', 'medium'].includes(conf), `confidence badge high/medium (got ${conf})`)
  const points = await syncPoints()
  assert.equal(points.length, 8, 'one sync point per bar')
  const errs = points.map((p, i) => Math.abs(p.millisecondOffset - (LEAD_IN + i * BAR_MS)))
  assert(errs[0] <= 60, `bar 1 within 60 ms of 2000 ms (got ${points[0].millisecondOffset})`)
  assert(Math.max(...errs) <= 60, `all bars within 60 ms (max ${Math.max(...errs).toFixed(0)} ms)`)
  const applied = await page.evaluate(() => window.__weblooperTabView && document.querySelector('#real-tab-panel .tab-surface') && true)
  assert(applied)
  console.log(`PASS fixture imported, rendered and synced (${conf}; max bar error ${Math.max(...errs).toFixed(0)} ms)`)

  // Cursor follows StemPlayer time (seek updates the 'time' event → alphaTab cursor).
  const cursorLeft = () => page.evaluate(() => {
    const el = document.querySelector('#real-tab-panel .at-cursor-beat') || document.querySelector('#real-tab-panel .at-cursor-bar')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width }
  })
  // The timeline lives on the Player & Loops page: seek there, then come back to Tabs.
  const seekTo = async sec => {
    await page.locator('#stem-tab-player').click()
    await page.evaluate(sec => {
      const tl = document.querySelector('#stem-timeline-real')
      const r = tl.getBoundingClientRect()
      tl.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + (sec / 22) * r.width, clientY: r.top + 5 }))
    }, sec)
    await page.locator('#stem-tab-tabs').click()
  }
  await seekTo(LEAD_IN / 1000 + 0.1)
  await page.waitForTimeout(300)
  const c1 = await cursorLeft()
  await seekTo((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(300)
  const c2 = await cursorLeft()
  assert(c1 && c2, 'alphaTab cursor exists')
  assert(c2.left !== c1.left || c2.top !== c1.top, 'cursor moves when the stems seek')
  // Playing advances the cursor too.
  await page.locator('#stem-play-real').click()
  await page.waitForTimeout(900)
  const c3 = await cursorLeft()
  await page.locator('#stem-play-real').click()
  assert(c3.left !== c2.left || c3.top !== c2.top, 'cursor follows playback')
  console.log('PASS alphaTab cursor follows StemPlayer seeks and playback')

  // Speed change keeps media time mapping (no rate scaling of the position).
  await page.locator('#stem-tab-player').click()
  await page.locator('#stem-speed-real-chips button').filter({ hasText: /^0\.75×$/ }).click()
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled, null, { timeout: 30000 })
  await seekTo((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(300)
  const c4 = await cursorLeft()
  assert(Math.abs(c4.left - c2.left) < 6 && Math.abs(c4.top - c2.top) < 6, `cursor at the same place for the same time at 0.75× (${c2.left}→${c4.left})`)
  await page.locator('#stem-tab-player').click()
  await page.locator('#stem-speed-real-chips button').filter({ hasText: /^1×$/ }).click()
  await page.waitForFunction(() => !document.querySelector('#stem-speed-real').disabled, null, { timeout: 30000 })
  await page.locator('#stem-tab-tabs').click()
  console.log('PASS speed changes keep the cursor on the same bar for the same media time')

  // Clicking a beat in the tab seeks the stems.
  const before = await page.evaluate(() => window.__currentStemTime)
  // Click on the second staff line (the tab staff of the first system).
  const surface = await page.locator('#real-tab-panel .tab-surface').boundingBox()
  await page.mouse.click(surface.x + surface.width * 0.5, surface.y + 150)
  await page.waitForTimeout(300)
  const after = await page.evaluate(() => window.__currentStemTime)
  assert(Math.abs(after - before) > 0.2, `clicking the tab seeks the stems (${before} → ${after})`)
  console.log(`PASS clicking a beat seeks the stems (${before.toFixed(2)} s → ${after.toFixed(2)} s)`)


  // ---------- Adjust: offset nudges, bar anchors, Alt+arrows, Song Map link ----------
  const base0 = (await syncPoints()).map(p => p.millisecondOffset)
  await page.getByRole('button', { name: 'Adjust' }).click()
  assert(await page.locator('#real-tab-panel .tab-adjust').isVisible(), 'Adjust strip opens')
  await page.getByRole('button', { name: 'Later 100 ms' }).click()
  await page.getByRole('button', { name: 'Later 100 ms' }).click()
  await page.waitForTimeout(600) // persisted after 400 ms debounce
  let pts = await syncPoints()
  assert(pts.every((p, i) => p.millisecondOffset === base0[i] + 200), '+100 ms twice shifts every bar by 200 ms')
  assert.match(await page.locator('#real-tab-panel [data-role="offset"]').textContent(), /\+200 ms/)
  console.log('PASS +100 ms ×2 shifts every sync point by 200 ms')

  // Alt+→ nudges +10 ms when nothing is focused.
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('Alt+ArrowRight')
  await page.waitForTimeout(600)
  pts = await syncPoints()
  assert(pts.every((p, i) => p.millisecondOffset === base0[i] + 210), 'Alt+→ nudges +10 ms')
  console.log('PASS Alt+→ nudges the sync by +10 ms')

  // Overflow with the Adjust strip open.
  for (const [width, height] of [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const fit = await page.evaluate(() => {
      const area = document.querySelector('#stem-practice-area')
      const panel = document.querySelector('#stem-page-tabs').getBoundingClientRect()
      const clipped = [...document.querySelectorAll('#real-tab-panel button')].filter(el => el.getClientRects().length).filter(el => {
        const r = el.getBoundingClientRect()
        return r.left < panel.left - 1 || r.right > panel.right + 1 || r.top < panel.top - 1 || r.bottom > panel.bottom + 1
      }).map(el => el.textContent.trim())
      return { noScroll: area.scrollHeight === area.clientHeight && area.scrollWidth === area.clientWidth, clipped, tabArea: document.querySelector('#real-tab-panel .tab-scroll').getBoundingClientRect().height > 30 }
    })
    assert.deepEqual(fit, { noScroll: true, clipped: [], tabArea: true }, `${width}x${height}: Tabs page with Adjust strip fits`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('PASS Adjust strip fits 7 viewports without page scrolling')

  // Points deliberately off by +500 ms; pin bar 4 at its true time → bar 4 exact, neighbours corrected.
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Later 100 ms' }).click()
  await page.getByRole('button', { name: 'Earlier 10 ms' }).click()
  await page.waitForTimeout(600)
  pts = await syncPoints()
  assert(pts.every((p, i) => p.millisecondOffset === base0[i] + 500), 'points now 500 ms late')
  const trueBar4 = LEAD_IN + 3 * BAR_MS
  await seekTo(trueBar4 / 1000)
  await page.waitForTimeout(200)
  // Choose bar 4 explicitly with ‹ › and pin it.
  for (let guard = 0; guard < 10; guard++) {
    const label = await page.locator('#real-tab-panel [data-role="set-bar"]').textContent()
    const n = Number(/Set bar (\d+) here/.exec(label)[1])
    if (n === 4) break
    await page.getByRole('button', { name: n < 4 ? 'Next bar' : 'Previous bar' }).click()
  }
  await page.getByRole('button', { name: 'Set bar 4 here' }).click()
  await page.waitForFunction(() => document.querySelector('#real-tab-panel').dataset.state === 'ready', null, { timeout: 30000 })
  pts = await syncPoints()
  const err4 = Math.abs(pts[3].millisecondOffset - trueBar4)
  const errAll = Math.max(...pts.map((p, i) => Math.abs(p.millisecondOffset - (LEAD_IN + i * BAR_MS))))
  assert(err4 <= 30, `bar 4 within 30 ms after anchoring (got ${err4.toFixed(0)})`)
  assert(errAll <= 60, `neighbouring bars corrected too (max ${errAll.toFixed(0)} ms)`)
  const meta = await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'tab-view-test').tabSheet)
  assert.equal(meta.anchors.length, 1)
  assert.equal(meta.anchors[0].barIndex, 3)
  assert.equal(meta.offsetMs, 0, 'anchoring resets the global offset')
  console.log(`PASS "Set bar 4 here" re-aligns around the anchor (bar 4 error ${err4.toFixed(0)} ms, max ${errAll.toFixed(0)} ms)`)
  await page.getByRole('button', { name: 'Done' }).click()

  // Song Map → tab: tapping Solo scrolls the tab cursor to the first solo bar.
  await page.locator('#stem-tab-player').click()
  await page.locator('.songmap-block', { hasText: /^Solo$/ }).click()
  await page.locator('#stem-tab-tabs').click()
  await page.waitForTimeout(200)
  const cursorBar = await page.evaluate(() => window.__weblooperTabView.getCursorBar())
  assert.equal(cursorBar, 3, `cursor on the first bar of the Solo section (bar 4), got bar ${cursorBar + 1}`)
  console.log('PASS tapping Solo on the Song Map moves the tab cursor to the solo bars')

  // No page overflow at 7 viewports.
  for (const [width, height] of [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const fit = await page.evaluate(() => {
      const area = document.querySelector('#stem-practice-area')
      const panel = document.querySelector('#stem-page-tabs').getBoundingClientRect()
      const clipped = [...document.querySelectorAll('#real-tab-panel button')].filter(el => el.getClientRects().length).filter(el => {
        const r = el.getBoundingClientRect()
        return r.left < panel.left - 1 || r.right > panel.right + 1 || r.top < panel.top - 1 || r.bottom > panel.bottom + 1
      }).map(el => el.textContent.trim())
      const scroller = document.querySelector('#real-tab-panel .tab-scroll').getBoundingClientRect()
      return { noScroll: area.scrollHeight === area.clientHeight && area.scrollWidth === area.clientWidth, clipped, tabArea: scroller.height > 40 }
    })
    assert.deepEqual(fit, { noScroll: true, clipped: [], tabArea: true }, `${width}x${height}: Tabs page fits`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('PASS Tabs page fits 7 viewports without page scrolling')

  // Re-enter the session: restored from OPFS without a new alignment, same points.
  const savedPoints = await syncPoints()
  await enter({ fresh: false })
  await page.waitForFunction(() => document.querySelector('#real-tab-panel').dataset.state === 'ready', null, { timeout: 20000 })
  await page.waitForFunction(() => document.querySelectorAll('#real-tab-panel .tab-surface svg').length > 0, null, { timeout: 15000 })
  assert.deepEqual(await syncPoints(), savedPoints, 'restored sync points are identical (including manual adjustments)')
  const restoredMeta = await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'tab-view-test').tabSheet)
  assert.equal(restoredMeta.anchors.length, 1, 'anchors persist across re-entry')
  assert.equal(await page.locator('#real-tab-panel .tab-status').isVisible(), false, 'no alignment progress on restore')
  console.log('PASS tab and sync restored after leaving and re-opening the session')

  // Remove → empty, file and meta gone.
  await page.getByRole('button', { name: 'Remove' }).click()
  await page.waitForFunction(() => document.querySelector('#real-tab-panel').dataset.state === 'empty')
  assert.equal(await syncPoints(), null, 'tabSheet removed from the session')
  const file = await page.evaluate(async () => (await import('/src/stems/persistence.ts')).loadStemSessionTabFile('tab-view-test'))
  assert.equal(file, null, 'tab file deleted from OPFS')
  console.log('PASS Remove clears the tab, its file and its sync data')

  await page.locator('#exit-stem-real').click()
  console.log('PASS tab view suite')
} finally {
  await browser.close()
}
