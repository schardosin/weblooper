import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import * as alphaTab from '@coderline/alphatab'

// Tabs page: import a Guitar Pro file in stem practice, render it with alphaTab,
// auto-sync to a synthesized guitar stem, follow StemPlayer time, seek on click,
// persist across re-entry, remove, and fit 7 viewports without page scrolling.
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', error => console.error('pageerror:', error.stack))
const nativeDialogs = []
page.on('dialog', dialog => { nativeDialogs.push(dialog.message()); dialog.dismiss() })
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const FIXTURE = new URL('./fixtures/tab-fixture.gp', import.meta.url).pathname
/** Same lead riff as the fixture, plus a bass and a drum track (Guitar Pro 7 bytes). */
function multiTrackGp() {
  const riff = ['0.6', '3.6', '5.6', '7.6', '0.5', '2.5', '3.5', '5.5', '0.4', '2.4', '4.4', '5.4', '0.3', '2.3', '4.3', '5.3']
  const lead = [], bass = [], drums = []
  for (let b = 0; b < 8; b++) {
    lead.push([0, 1, 2, 3].map(q => riff[(b * 4 + q) % riff.length] + '.4').join(' '))
    bass.push(`${b % 2 ? 3 : 0}.4.2 ${b % 2 ? 5 : 2}.4.2`)
    drums.push('KickHit.4 SnareHit.4 KickHit.4 SnareHit.4')
  }
  const tex = `\\title "Multi" \\tempo 120 . \\track "Lead Guitar" \\ts 4 4 ${lead.join(' | ')} \\track "Bass" \\tuning (G2 D2 A1 E1) \\ts 4 4 ${bass.join(' | ')} \\track "Drums" \\instrument percussion \\articulation defaults \\ts 4 4 ${drums.join(' | ')}`
  const settings = new alphaTab.Settings()
  const log = console.log, warn = console.warn
  console.log = console.warn = () => {}
  try {
    const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings)
    return Buffer.from(new alphaTab.exporter.Gp7Exporter().export(score, settings))
  } finally { console.log = log; console.warn = warn }
}
const LEAD_IN = 2000
const SPEED = 1.05 // performance is 5 % faster than the tab's 120 BPM
const BAR_MS = 2000 / SPEED

/** Enter stem practice with a guitar stem rendered from the fixture's notes. */
async function enter({ fresh }) {
  await page.evaluate(async ({ fresh, LEAD_IN, SPEED, BAR_MS }) => {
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
    window.__weblooper.practice()?.pause()
    await window.__weblooper.openStemSong({ ...meta, presets: [], songStructure }, [{ name: 'drums', buffer: silent }, { name: 'guitar', buffer: guitar }])
  }, { fresh, LEAD_IN, SPEED, BAR_MS })
  // Open the Tabs view (the switcher keeps the last 3D/2D choice).
  const view = await page.evaluate(() => window.__weblooper.practice().view.value)
  if (view !== 'tabs3d' && view !== 'tabs2d') {
    const want = await page.evaluate(() => (localStorage.getItem('weblooper_tab_display') === '2d' ? 'tabs2d' : 'tabs3d'))
    await radio(want).click()
  }
  await page.waitForSelector('[data-role=tab-panel][data-state]', { state: 'attached' })
}
const radio = v => page.locator(`[aria-label=View] [role=radio][data-value=${v}]`)
const switcherView = () => page.locator('[aria-label=View] [aria-checked=true]').getAttribute('data-value')
const waitStretch = () => page.waitForFunction(() => !window.__weblooper.playback().stretching.value.active, null, { timeout: 30000 })

const tabState = () => page.locator('[data-role=tab-panel]').getAttribute('data-state')
const syncPoints = () => page.evaluate(() => {
  const meta = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'tab-view-test')
  return meta?.tabSheet?.syncPoints ?? null
})

try {
  await page.goto(`${base}#/library`)
  await page.waitForFunction(() => window.__weblooper?.openStemSong)
  await page.evaluate(() => { localStorage.removeItem('weblooper_tab_display'); localStorage.removeItem('weblooper_tab_note_speed'); localStorage.removeItem('weblooper_loops_panel') })
  await enter({ fresh: true })

  // Empty state.
  assert.equal(await tabState(), 'empty')
  assert(await page.getByRole('button', { name: 'Import Guitar Pro / MusicXML' }).isVisible())
  assert.match(await page.locator('[data-role=tab-panel]').textContent(), /stay on this device and in your own Google Drive/)
  // Find a tab online: Ultimate Guitar (Guitar Pro only) + GProTab links, pre-filled with the song and following the search field.
  const findQ = page.getByRole('searchbox', { name: 'Song to search for' })
  assert.equal(await findQ.inputValue(), 'Tab view test')
  const ugLink = page.locator('[data-role=tab-panel] [data-role="ultimate-guitar"]')
  const gpLink = page.locator('[data-role=tab-panel] [data-role="gprotab"]')
  assert.equal(await ugLink.getAttribute('href'), 'https://www.ultimate-guitar.com/search.php?search_type=title&value=Tab%20view%20test&type=500')
  assert.equal(await ugLink.textContent(), 'Search Ultimate Guitar ↗')
  for (const link of [ugLink, gpLink]) {
    assert.equal(await link.getAttribute('target'), '_blank')
    assert.match(await link.getAttribute('rel'), /noopener/)
  }
  assert.equal(await gpLink.getAttribute('href'), 'https://gprotab.net/en/search?type=song&q=Tab%20view%20test')
  assert.equal(await page.locator('[data-role=tab-panel] [data-role="songsterr"]').count(), 0, 'no Songsterr link')
  await findQ.fill('Metallica Fade to Black')
  assert.equal(await ugLink.getAttribute('href'), 'https://www.ultimate-guitar.com/search.php?search_type=title&value=Metallica%20Fade%20to%20Black&type=500')
  assert.equal(await gpLink.getAttribute('href'), 'https://gprotab.net/en/search?type=song&q=Metallica%20Fade%20to%20Black')
  // Enter opens Ultimate Guitar in a new tab (stubbed: no network).
  await page.context().route('https://www.ultimate-guitar.com/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>stub</title>' }))
  const [popup] = await Promise.all([page.waitForEvent('popup'), findQ.press('Enter')])
  assert.equal(popup.url(), 'https://www.ultimate-guitar.com/search.php?search_type=title&value=Metallica%20Fade%20to%20Black&type=500')
  await popup.close()
  assert.equal(await tabState(), 'empty', 'searching does not change the tab view')
  const titles = await page.evaluate(async () => {
    const { tabSearchQuery } = await import('/src/tabs/tab-view.ts')
    return ['YouTube — Metallica - Fade To Black (Official Music Video)', 'Pink_Floyd - Time [Remastered 2011].mp3', 'Song.flac'].map(tabSearchQuery)
  })
  assert.deepEqual(titles, ['Metallica - Fade To Black', 'Pink Floyd - Time', 'Song'])
  console.log('PASS empty state: import button, privacy note, and Ultimate Guitar / GProTab search from the song title')

  // Unsupported file → error with "Choose another file".
  await page.setInputFiles('[data-role=tab-panel] input[type=file]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'error')
  assert.match(await page.locator('[data-role=tab-panel] .tab-status').textContent(), /isn't a supported Guitar Pro/)
  assert(await page.getByRole('button', { name: 'Choose another file' }).isVisible())
  console.log('PASS unsupported file shows an error and "Choose another file"')

  // Import the fixture → render → auto-sync.
  await page.setInputFiles('[data-role=tab-panel] input[type=file]', FIXTURE)
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'ready', null, { timeout: 30000 })
  const conf = await page.locator('[data-role=tab-panel] [data-role="badge"]').getAttribute('data-confidence')
  assert(['high', 'medium'].includes(conf), `confidence badge high/medium (got ${conf})`)
  const points = await syncPoints()
  assert.equal(points.length, 8, 'one sync point per bar')
  const errs = points.map((p, i) => Math.abs(p.millisecondOffset - (LEAD_IN + i * BAR_MS)))
  assert(errs[0] <= 60, `bar 1 within 60 ms of 2000 ms (got ${points[0].millisecondOffset})`)
  assert(Math.max(...errs) <= 60, `all bars within 60 ms (max ${Math.max(...errs).toFixed(0)} ms)`)
  const applied = await page.evaluate(() => window.__weblooperTabView && document.querySelector('[data-role=tab-panel] .tab-surface') && true)
  assert(applied)
  console.log(`PASS fixture imported and synced (${conf}; max bar error ${Math.max(...errs).toFixed(0)} ms)`)

  // ---------- 3D highway: default view ----------
  const tv = (fn, ...args) => page.evaluate(([fn, args]) => window.__weblooperTabView[fn](...args), [fn, args])
  assert.equal(await tv('getDisplay'), '3d', '3D is the default view')
  const canvas = page.locator('[data-role=tab-panel] .tab-highway canvas')
  assert(await canvas.isVisible(), 'highway canvas visible')
  const box = await canvas.boundingBox()
  assert(box.width > 100 && box.height > 100, `canvas has a size (${box.width}x${box.height})`)
  assert(await page.locator('[data-role=tab-panel] .tab-scroll').isHidden(), '2D tablature hidden in 3D')
  await page.waitForFunction(() => window.__weblooperTabView.getHighwayFrames() > 0, null, { timeout: 4000 })
  assert.equal(await switcherView(), 'tabs3d', 'the switcher shows 3D')
  assert(await page.locator('[data-role=tab-panel] .tab-seg').isHidden(), 'the tab view’s own 3D/2D buttons are hidden (the switcher drives it)')
  console.log('PASS 3D highway is the default view and draws')

  // Closing the docked Player & Loops panel widens the highway, which redraws.
  const w1 = (await canvas.boundingBox()).width
  const fr1 = await tv('getHighwayFrames')
  await page.locator('[data-action=close-inspector]').click()
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.waitForTimeout(300)
  const w2 = (await canvas.boundingBox()).width
  assert(w2 > w1 + 200, `canvas widens when the panel closes (${w1} → ${w2})`)
  assert((await tv('getHighwayFrames')) > fr1, 'highway redraws after the resize')
  await page.locator('[data-role=inspector-strip]').click()
  console.log('PASS the 3D highway resizes with the Player & Loops panel')

  // Focus view: the highway fills the window with only Play/Pause, Restart and exit.
  assert(await page.locator('[data-role=tab-panel] .tab-focus-open').isVisible(), 'focus button on the 3D view')
  const ffr = await tv('getHighwayFrames')
  await page.locator('[data-role=tab-panel] .tab-focus-open').click()
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.waitForTimeout(300)
  const focusFit = await page.evaluate(() => {
    const hw = document.querySelector('[data-role=tab-panel] .tab-highway').getBoundingClientRect()
    const cv = document.querySelector('[data-role=tab-panel] .tab-highway canvas').getBoundingClientRect()
    const top = el => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && (hit === el || el.contains(hit)) }
    const bar = [...document.querySelectorAll('[data-role=tab-panel] .tab-focus-bar button')].filter(b => b.getClientRects().length)
    return {
      fills: Math.abs(hw.width - innerWidth) < 1 && Math.abs(hw.height - innerHeight) < 1 && Math.abs(cv.width - innerWidth) < 1,
      buttons: bar.map(b => b.getAttribute('aria-label') || b.textContent.trim()),
      onTop: bar.every(top),
      noScroll: document.documentElement.scrollHeight <= innerHeight,
    }
  })
  assert.deepEqual(focusFit, { fills: true, buttons: ['↺ Restart', 'Play', 'Exit focus view'], onTop: true, noScroll: true }, 'focus view fills the window with only Play/Pause and Restart')
  assert.equal(await tv('isFocused'), true)
  assert((await tv('getHighwayFrames')) > ffr, 'highway redraws at the full size')
  const tBefore = await page.evaluate(() => window.__currentStemTime ?? 0)
  await page.locator('[data-role=tab-panel] [data-role="focus-play"]').click()
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel] [data-role="focus-play"]').getAttribute('aria-label') === 'Pause')
  await page.waitForTimeout(600)
  assert((await page.evaluate(() => window.__currentStemTime)) > tBefore + 0.2, 'Play in focus view plays the stems')
  await page.locator('[data-role=tab-panel] [data-role="focus-play"]').click()
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel] [data-role="focus-play"]').getAttribute('aria-label') === 'Play')
  await page.locator('[data-role=tab-panel] [data-role="focus-restart"]').click()
  await page.waitForTimeout(200)
  assert((await page.evaluate(() => window.__currentStemTime)) < 0.6, 'Restart goes back to the start')
  // Restart also plays (like the main Restart button); the button shows Pause.
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel] [data-role="focus-play"]').getAttribute('aria-label') === 'Pause')
  await page.locator('[data-role=tab-panel] [data-role="focus-play"]').click()
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel] [data-role="focus-play"]').getAttribute('aria-label') === 'Play')
  for (const [w, h] of [[1728, 963], [390, 844], [844, 390]]) {
    await page.setViewportSize({ width: w, height: h })
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const ok = await page.evaluate(() => {
      const hw = document.querySelector('[data-role=tab-panel] .tab-highway').getBoundingClientRect()
      const inside = [...document.querySelectorAll('[data-role=tab-panel] .tab-focus-bar button')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight })
      return Math.abs(hw.width - innerWidth) < 1 && Math.abs(hw.height - innerHeight) < 1 && inside
    })
    assert(ok, `${w}x${h}: focus view fills the window and its buttons fit`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.waitForTimeout(300)
  const panelBefore = await page.locator('[data-role=inspector]').isVisible()
  await page.keyboard.press('Escape')
  assert.equal(await tv('isFocused'), false, 'Escape leaves focus view')
  assert.equal(await page.locator('[data-role=inspector]').isVisible(), panelBefore, 'Escape only leaves focus view')
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('f')
  assert.equal(await tv('isFocused'), true, 'F enters focus view')
  await page.locator('[data-role=tab-panel] .tab-focus-exit').click()
  assert.equal(await tv('isFocused'), false, '✕ leaves focus view')
  assert(Math.abs((await canvas.boundingBox()).width - w1) < 2, 'highway returns to its page size')
  console.log('PASS focus view: 3D highway fills the window with Play/Pause and Restart; Esc / F / ✕')

  // The timeline is always visible above the pages, so seeking never leaves Tabs.
  const seekTo = async sec => {
    await page.evaluate(sec => {
      const tl = document.querySelector('[data-role=timeline]')
      const r = tl.getBoundingClientRect()
      tl.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + (sec / 22) * r.width, clientY: r.top + 5 }))
    }, sec)
  }
  const setStemTime = sec => page.evaluate(sec => { window.__weblooperTabView.setTime(sec) }, sec)
  const hash = () => page.evaluate(() => {
    const d = document.querySelector('[data-role=tab-panel] .tab-highway canvas').toDataURL()
    let h = 0
    for (let i = 0; i < d.length; i += 7) h = (h * 31 + d.charCodeAt(i)) | 0
    return h
  })
  await seekTo(LEAD_IN / 1000 + 0.1)
  await page.waitForTimeout(900)
  const hB = await hash()
  await seekTo((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(900)
  const hC = await hash()
  assert.notEqual(hB, hC, 'the highway changes when the stems move')
  console.log('PASS the highway redraws as the stem time changes')

  // Bar N's synced stem time → the highway draws bar N's start (tab time (N-1)·2000 ms).
  for (const n of [1, 3, 6]) {
    await setStemTime(points[n - 1].millisecondOffset / 1000)
    const tab = await tv('getTabTimeMs')
    assert(Math.abs(tab - (n - 1) * 2000) <= 25, `bar ${n}: tab time ${tab.toFixed(0)} ≈ ${(n - 1) * 2000}`)
  }
  console.log('PASS at bar N’s stem time the highway shows bar N (bars 1, 3, 6)')

  // Note speed: stored, and the picture changes for the same moment.
  await setStemTime((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(900)
  const hNormal = await hash()
  await page.locator('[data-role=tab-panel] [data-role="note-speed"]').selectOption('faster')
  await page.waitForTimeout(900)
  assert.equal(await page.evaluate(() => localStorage.getItem('weblooper_tab_note_speed')), 'faster')
  assert.notEqual(await hash(), hNormal, 'faster notes draw differently')
  await page.locator('[data-role=tab-panel] [data-role="note-speed"]').selectOption('normal')
  console.log('PASS note speed is applied and remembered')

  // Switch to 2D: alphaTab tablature with its cursor; the 3D loop stops.
  await radio('tabs2d').click()
  assert.equal(await tv('getDisplay'), '2d')
  assert.equal(await page.evaluate(() => location.hash), '#/song/tab-view-test/tabs2d', 'the address follows the switcher')
  assert(await page.locator('[data-role=tab-panel] .tab-highway').isHidden())
  await page.waitForFunction(() => document.querySelectorAll('[data-role=tab-panel] .tab-surface svg').length > 0, null, { timeout: 15000 })
  assert(await page.locator('[data-role=tab-panel] .tab-scroll').isVisible())
  const f0 = await tv('getHighwayFrames')
  await page.waitForTimeout(1000)
  assert.equal(await tv('getHighwayFrames'), f0, 'no 3D frames while 2D is shown')
  assert.equal(await page.evaluate(() => localStorage.getItem('weblooper_tab_display')), '2d')
  console.log('PASS 2D switch shows the alphaTab tablature and stops the 3D loop')

  // Cursor follows StemPlayer time (seek updates the 'time' event → alphaTab cursor).
  const cursorLeft = () => page.evaluate(() => {
    const el = document.querySelector('[data-role=tab-panel] .at-cursor-beat') || document.querySelector('[data-role=tab-panel] .at-cursor-bar')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width }
  })
  // (2D) Seek on the always-visible timeline while the Tabs page stays open.
  await seekTo(LEAD_IN / 1000 + 0.1)
  await page.waitForTimeout(300)
  const c1 = await cursorLeft()
  await seekTo((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(300)
  const c2 = await cursorLeft()
  assert(c1 && c2, 'alphaTab cursor exists')
  assert(c2.left !== c1.left || c2.top !== c1.top, 'cursor moves when the stems seek')
  // Playing advances the cursor too.
  await page.locator('[data-action=play]').click()
  await page.waitForTimeout(900)
  const c3 = await cursorLeft()
  await page.locator('[data-action=play]').click()
  assert(c3.left !== c2.left || c3.top !== c2.top, 'cursor follows playback')
  console.log('PASS alphaTab cursor follows StemPlayer seeks and playback')

  // Speed change keeps media time mapping (no rate scaling of the position).
  // Speed presets live in the docked Player & Loops inspector beside the tab.
  await page.locator('[aria-label="Speed presets"] [role=radio][data-value="0.75"]').click()
  await waitStretch()
  await seekTo((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(300)
  const c4 = await cursorLeft()
  assert(Math.abs(c4.left - c2.left) < 6 && Math.abs(c4.top - c2.top) < 6, `cursor at the same place for the same time at 0.75× (${c2.left}→${c4.left})`)
  await page.locator('[aria-label="Speed presets"] [role=radio][data-value="1"]').click()
  await waitStretch()
  console.log('PASS speed changes keep the cursor on the same bar for the same media time')

  // Clicking a beat in the tab seeks the stems.
  const before = await page.evaluate(() => window.__currentStemTime)
  // Click on the second staff line (the tab staff of the first system).
  const surface = await page.locator('[data-role=tab-panel] .tab-surface').boundingBox()
  // Left part of the first system: far from the current time (bar ~4), whatever the layout width.
  await page.mouse.click(surface.x + surface.width * 0.15, surface.y + 150)
  await page.waitForTimeout(300)
  const after = await page.evaluate(() => window.__currentStemTime)
  assert(Math.abs(after - before) > 0.2, `clicking the tab seeks the stems (${before} → ${after})`)
  console.log(`PASS clicking a beat seeks the stems (${before.toFixed(2)} s → ${after.toFixed(2)} s)`)


  // ---------- Adjust: offset nudges, bar anchors, Alt+arrows, Song Map link ----------
  const base0 = (await syncPoints()).map(p => p.millisecondOffset)
  // Adjust and the Song Map are exercised in 3D.
  await radio('tabs3d').click()
  assert.equal(await tv('getDisplay'), '3d')
  const fixedStem = (LEAD_IN + 2.5 * BAR_MS) / 1000
  await setStemTime(fixedStem)
  const tabBefore = await tv('getTabTimeMs')
  await page.getByRole('button', { name: 'Adjust' }).click()
  assert(await page.locator('[data-role=tab-panel] .tab-adjust').isVisible(), 'Adjust strip opens')
  await page.getByRole('button', { name: 'Later 100 ms' }).click()
  await page.getByRole('button', { name: 'Later 100 ms' }).click()
  await page.waitForTimeout(600) // persisted after 400 ms debounce
  let pts = await syncPoints()
  assert(pts.every((p, i) => p.millisecondOffset === base0[i] + 200), '+100 ms twice shifts every bar by 200 ms')
  assert.match(await page.locator('[data-role=tab-panel] [data-role="offset"]').textContent(), /\+200 ms/)
  await setStemTime(fixedStem)
  const tabAfter = await tv('getTabTimeMs')
  const expectShift = -200 * (2000 / BAR_MS)
  assert(Math.abs(tabAfter - tabBefore - expectShift) <= 4, `3D highway moves back by the nudge (${(tabAfter - tabBefore).toFixed(1)} ms, expected ${expectShift.toFixed(1)})`)
  console.log('PASS +100 ms ×2 shifts every sync point by 200 ms, and the 3D highway with it')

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
      const area = document.documentElement
      const panel = document.querySelector('[data-view-panel=tabs]').getBoundingClientRect()
      const clipped = [...document.querySelectorAll('[data-role=tab-panel] button')].filter(el => el.getClientRects().length).filter(el => {
        const r = el.getBoundingClientRect()
        return r.left < panel.left - 1 || r.right > panel.right + 1 || r.top < panel.top - 1 || r.bottom > panel.bottom + 1
      }).map(el => el.textContent.trim())
      return { noScroll: area.scrollHeight <= innerHeight && area.scrollWidth <= innerWidth, clipped, tabArea: Math.max(document.querySelector('[data-role=tab-panel] .tab-scroll').getBoundingClientRect().height, document.querySelector('[data-role=tab-panel] .tab-highway').getBoundingClientRect().height) > 30 }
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
    const label = await page.locator('[data-role=tab-panel] [data-role="set-bar"]').textContent()
    const n = Number(/Set bar (\d+) here/.exec(label)[1])
    if (n === 4) break
    await page.getByRole('button', { name: n < 4 ? 'Next bar' : 'Previous bar' }).click()
  }
  await page.getByRole('button', { name: 'Set bar 4 here' }).click()
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'ready', null, { timeout: 30000 })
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
  // Tapped straight from the Tabs page: the Song Map is always visible.
  await page.locator('.songmap-block', { hasText: /^Solo$/ }).click()
  await page.waitForTimeout(200)
  const cursorBar = await page.evaluate(() => window.__weblooperTabView.getCursorBar())
  assert.equal(cursorBar, 3, `cursor on the first bar of the Solo section (bar 4), got bar ${cursorBar + 1}`)
  assert.equal(await tv('getDisplay'), '3d')
  const soloTab = await tv('getTabTimeMs')
  assert(Math.abs(soloTab - 3 * 2000) <= 25, `3D highway at the Solo's first bar (tab ${soloTab.toFixed(0)} ms)`)
  console.log('PASS tapping Solo on the Song Map moves the tab cursor to the solo bars')

  // No page overflow at 7 viewports, in both views.
  for (const display of ['3d', '2d']) {
  await tv('setDisplay', display)
  for (const [width, height] of [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const fit = await page.evaluate(() => {
      const area = document.documentElement
      const panel = document.querySelector('[data-view-panel=tabs]').getBoundingClientRect()
      const clipped = [...document.querySelectorAll('[data-role=tab-panel] button')].filter(el => el.getClientRects().length).filter(el => {
        const r = el.getBoundingClientRect()
        return r.left < panel.left - 1 || r.right > panel.right + 1 || r.top < panel.top - 1 || r.bottom > panel.bottom + 1
      }).map(el => el.textContent.trim())
      const view = window.__weblooperTabView.getDisplay()
      const area2 = document.querySelector(view === '3d' ? '[data-role=tab-panel] .tab-highway' : '[data-role=tab-panel] .tab-scroll').getBoundingClientRect()
      return { noScroll: area.scrollHeight <= innerHeight && area.scrollWidth <= innerWidth, clipped, tabArea: area2.height > 40 }
    })
    assert.deepEqual(fit, { noScroll: true, clipped: [], tabArea: true }, `${width}x${height} (${display}): Tabs page fits`)
  }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('PASS Tabs page fits 7 viewports without page scrolling, in 3D and in 2D')

  // Re-enter the session: restored from OPFS without a new alignment, same points.
  const savedPoints = await syncPoints()
  await enter({ fresh: false })
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'ready', null, { timeout: 20000 })
  await page.waitForFunction(() => document.querySelectorAll('[data-role=tab-panel] .tab-surface svg').length > 0, null, { timeout: 15000 })
  assert.deepEqual(await syncPoints(), savedPoints, 'restored sync points are identical (including manual adjustments)')
  const restoredMeta = await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'tab-view-test').tabSheet)
  assert.equal(restoredMeta.anchors.length, 1, 'anchors persist across re-entry')
  assert.equal(await page.locator('[data-role=tab-panel] .tab-status').isVisible(), false, 'no alignment progress on restore')
  assert.equal(await tv('getDisplay'), '2d', '2D choice remembered across re-entry')
  await radio('tabs3d').click()
  await enter({ fresh: false })
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'ready', null, { timeout: 20000 })
  assert.equal(await tv('getDisplay'), '3d', '3D choice remembered across re-entry')
  await page.waitForFunction(() => window.__weblooperTabView.getHighwayFrames() > 0, null, { timeout: 4000 })
  console.log('PASS tab, sync and the 3D/2D choice restored after leaving and re-opening the session')

  // Remove → in-app confirmation → empty, file and meta gone.
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  const confirmSheet = page.locator('[data-role=confirm-sheet]')
  await confirmSheet.waitFor()
  assert.match(await confirmSheet.textContent(), /Remove this tab\?/)
  await confirmSheet.locator('[data-action=cancel]').click()
  await confirmSheet.waitFor({ state: 'detached' })
  assert.equal(await tabState(), 'ready', 'Cancel keeps the tab')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await confirmSheet.waitFor()
  await confirmSheet.locator('[data-action=confirm]').click()
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'empty')
  assert.equal(await syncPoints(), null, 'tabSheet removed from the session')
  const file = await page.evaluate(async () => (await import('/src/stems/persistence.ts')).loadStemSessionTabFile('tab-view-test'))
  assert.equal(file, null, 'tab file deleted from OPFS')
  assert(await page.locator('[data-role=tab-panel] .tab-highway').isHidden(), 'highway hidden after Remove')
  const fr = await tv('getHighwayFrames')
  await page.waitForTimeout(600)
  assert.equal(await tv('getHighwayFrames'), fr, 'no 3D frames after Remove')
  console.log('PASS Remove clears the tab, its file and its sync data')

  // ---------- All instruments: no picker on import; choose the instrument in the toolbar ----------
  await page.setInputFiles('[data-role=tab-panel] input[type=file]', { name: 'multi.gp', mimeType: 'application/octet-stream', buffer: multiTrackGp() })
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'ready', null, { timeout: 30000 })
  assert.equal(await page.getByText('Which part do you want to follow?').count(), 0, 'no track question on import')
  const trackSel = page.getByRole('combobox', { name: 'Instrument' })
  assert.deepEqual((await trackSel.locator('option').allTextContents()).map(t => t.trim()), ['Lead Guitar · 6 strings', 'Bass · 4 strings', 'Drums · drums'])
  assert.equal(await trackSel.inputValue(), '0', 'opens on the guitar track')
  assert.equal(await tv('getViewTrack'), 0)
  assert.equal(await tv('getDisplay'), '3d')
  const multiPts = await syncPoints()
  assert.equal(multiPts.length, 8, 'synced to the guitar track')
  const sheetNow = () => page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'tab-view-test').tabSheet)

  // Bass: 3D highway with 4 strings, same sync points, still drawing while playing.
  await setStemTime((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(800)
  const hGuitar = await hash()
  await trackSel.selectOption('1')
  await page.waitForFunction(n => window.__weblooperTabView.getViewTrack() === n && !window.__weblooperTabView.isSwitchingTrack(), 1)
  assert.equal(await tv('getDisplay'), '3d', 'bass stays in 3D')
  await setStemTime((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(800)
  assert.notEqual(await hash(), hGuitar, 'the highway now draws the bass part')
  assert.deepEqual(await syncPoints(), multiPts, 'switching instrument keeps the sync points')
  const barsAt = await tv('getTabTimeMs')
  await setStemTime(multiPts[2].millisecondOffset / 1000)
  assert(Math.abs((await tv('getTabTimeMs')) - 2 * 2000) <= 25, 'bass highway on bar 3 at bar 3\'s time')
  const fp = await tv('getHighwayFrames')
  await page.locator('[data-action=play]').click()
  await page.waitForTimeout(500)
  assert((await tv('getHighwayFrames')) > fp + 5, 'bass highway animates while playing')
  await page.locator('[data-action=play]').click()
  let sh = await sheetNow()
  assert.equal(sh.trackIndex, 0, 'sync track stays the guitar')
  assert.equal(sh.viewTrackIndex, 1, 'viewed instrument saved')
  void barsAt

  // Drums: the same 3D highway, onto a drum kit; same sync points; focus view; back to guitar restores the fretboard.
  await trackSel.selectOption('2')
  await page.waitForFunction(n => window.__weblooperTabView.getViewTrack() === n && !window.__weblooperTabView.isSwitchingTrack(), 2)
  assert.equal(await tv('getDisplay'), '3d', 'drums stay in 3D')
  assert.equal(await radio('tabs3d').isDisabled(), false, '3D enabled in the switcher for drums')
  assert.equal(await switcherView(), 'tabs3d', 'the switcher shows 3D for drums')
  const drumStatus = page.locator('[data-role=tab-panel] .tab-status')
  assert(!(await drumStatus.isVisible()) || !/can't be shown in 3D/.test(await drumStatus.textContent()), 'no 2D fallback note for drums')
  assert(await page.locator('[data-role=tab-panel] .tab-highway canvas').isVisible(), 'drum highway visible')
  await setStemTime((LEAD_IN + 2.5 * BAR_MS) / 1000)
  await page.waitForTimeout(800)
  assert.notEqual(await hash(), hGuitar, 'the highway now draws the drum part')
  assert.deepEqual(await syncPoints(), multiPts, 'drums keep the sync points')
  await setStemTime(multiPts[2].millisecondOffset / 1000)
  assert(Math.abs((await tv('getTabTimeMs')) - 2 * 2000) <= 25, 'drum highway on bar 3 at bar 3\'s time')
  const fd = await tv('getHighwayFrames')
  await page.locator('[data-action=play]').click()
  await page.waitForTimeout(500)
  assert((await tv('getHighwayFrames')) > fd + 5, 'drum highway animates while playing')
  await page.locator('[data-action=play]').click()
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('f')
  assert.equal(await tv('isFocused'), true, 'F enters focus view on drums')
  await page.keyboard.press('Escape')
  assert.equal(await tv('isFocused'), false, 'Escape leaves focus view on drums')
  sh = await sheetNow()
  assert.equal(sh.trackIndex, 0, 'sync track stays the guitar with drums viewed')
  assert.equal(sh.viewTrackIndex, 2, 'drums saved as the viewed instrument')
  await page.getByRole('combobox', { name: 'Instrument' }).selectOption('0')
  await page.waitForFunction(n => window.__weblooperTabView.getViewTrack() === n && !window.__weblooperTabView.isSwitchingTrack(), 0)
  assert.equal(await tv('getDisplay'), '3d', 'guitar restores 3D')
  assert.equal(await radio('tabs3d').isDisabled(), false)
  assert.equal(await switcherView(), 'tabs3d', 'the switcher returns to 3D')
  sh = await sheetNow()
  assert.equal(sh.viewTrackIndex, undefined, 'viewing the sync track stores no override')

  // The chosen instrument is remembered when the session is reopened; Re-align still matches the guitar.
  await page.getByRole('combobox', { name: 'Instrument' }).selectOption('1')
  await page.waitForFunction(n => window.__weblooperTabView.getViewTrack() === n && !window.__weblooperTabView.isSwitchingTrack(), 1)
  await enter({ fresh: false })
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'ready', null, { timeout: 20000 })
  assert.equal(await tv('getViewTrack'), 1, 'bass restored')
  assert.equal(await page.getByRole('combobox', { name: 'Instrument' }).inputValue(), '1')
  assert.deepEqual(await syncPoints(), multiPts, 'restored without re-syncing')
  // Re-align searches the current loop; clear the Solo loop left from the Song Map step first.
  await page.locator('[data-action=clear-loop]').click()
  await page.getByRole('button', { name: 'Re-align' }).click()
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'ready', null, { timeout: 30000 })
  sh = await sheetNow()
  assert.equal(sh.trackIndex, 0, 'Re-align uses the guitar track')
  assert.equal(sh.viewTrackIndex, 1, 'and keeps showing the bass')
  const realigned = sh.syncPoints.map((p, i) => Math.abs(p.millisecondOffset - (LEAD_IN + i * BAR_MS)))
  assert(Math.max(...realigned) <= 60, `Re-align still lines up with the guitar stem (max ${Math.max(...realigned).toFixed(0)} ms)`)
  console.log('PASS all instruments load; the toolbar menu switches guitar, bass and drums on the 3D highway without re-syncing, and is remembered')

  // Regression: importing while the saved tab is still being restored (slow storage / Drive on
  // session open) must not be undone by that restore — it used to flip back to "No tab yet"
  // or to the old tab, so the file had to be imported again.
  for (const savedTab of [false, true]) {
    if (!savedTab) await enter({ fresh: true })
    await page.evaluate(() => { window.__weblooperTestHooks = { beforeTabRestore: () => new Promise(r => setTimeout(r, 2500)) } })
    await enter({ fresh: false })
    await page.setInputFiles('[data-role=tab-panel] input[type=file]', { name: 'new.gp', mimeType: 'application/octet-stream', buffer: multiTrackGp() })
    await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'ready', null, { timeout: 30000 })
    await page.waitForTimeout(3200) // the delayed restore has finished by now
    assert.equal(await tabState(), 'ready', `imported tab stays after the delayed restore (${savedTab ? 'saved tab' : 'no saved tab'})`)
    assert.equal((await sheetNow()).fileName, 'new.gp', 'the new file is the one kept')
    assert.equal(await page.getByRole('combobox', { name: 'Instrument' }).locator('option').count(), 3, 'the new file is the one shown')
    await page.evaluate(() => { delete window.__weblooperTestHooks })
  }
  console.log('PASS a tab imported while the session is still restoring is kept (no need to import twice)')

  await page.locator('[data-action=back-library]').click()
  await page.waitForSelector('[data-screen=library]')
  assert.deepEqual(nativeDialogs, [], 'no native browser dialogs')
  console.log('PASS tab view suite')
} finally {
  await browser.close()
}
