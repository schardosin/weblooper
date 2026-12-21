import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Song Map behaviour in the Practice screen : section strip,
// one-tap section looping, range extension, bar snapping, ±bar nudges,
// section keys, Save sections, BPM/bar readouts, empty state, quick beats
// and no page overflow (with the strip lined up to the bar ruler).
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.route(/youtube\.com\/iframe_api|i\.ytimg\.com/, r => r.fulfill({ status: 404, body: '' }))
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.on('dialog', async d => { errors.push(`native ${d.type()} dialog: ${d.message()}`); await d.dismiss() })

const DURATION = 64
const SECTIONS = [['intro', 0, 8], ['verse', 8, 24], ['chorus', 24, 32], ['verse', 32, 40], ['chorus', 40, 48], ['solo', 48, 56], ['outro', 56, 64]]
const EXPECTED_LABELS = ['Intro', 'Verse 1', 'Chorus 1', 'Verse 2', 'Chorus 2', 'Solo', 'Outro']

async function enter(withStructure) {
  await page.evaluate(async ({ withStructure, DURATION, SECTIONS }) => {
    localStorage.removeItem('weblooper_snap_mode')
    localStorage.removeItem('weblooper_loops_panel')
    window.__weblooper.prefs.inspectorOpen.value = true
    for (const k of Object.keys(localStorage)) if (k.startsWith('weblooper_stem_state_') || k.startsWith('weblooper_view_')) localStorage.removeItem(k)
    const { fromAllInOne } = await import('/src/structure/model.ts')
    const beats = Array.from({ length: DURATION * 2 }, (_, i) => i * 0.5)
    const songStructure = withStructure ? fromAllInOne({
      bpm: 120,
      beats,
      downbeats: beats.filter((_, i) => i % 4 === 0),
      beat_positions: beats.map((_, i) => (i % 4) + 1),
      segments: [{ start: 0, end: 0, label: 'start' }, ...SECTIONS.map(([label, start, end]) => ({ label, start, end }))],
    }, DURATION, 'allin1') : undefined
    const buffer = new AudioBuffer({ length: 22050 * DURATION, sampleRate: 22050, numberOfChannels: 1 })
    await window.__weblooper.openStemSong({ id: `songmap-${withStructure ? 'a' : 'b'}`, fileName: `Song map test ${withStructure ? 'A' : 'B'}`, duration: DURATION, presets: [], songStructure },
      ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'].map(name => ({ name, buffer })))
  }, { withStructure, DURATION, SECTIONS })
  await page.waitForSelector('[data-role=song-map].songmap')
}

const startValue = () => page.locator('input[data-role=loop-start]').inputValue()
const endValue = () => page.locator('input[data-role=loop-end]').inputValue()
const looping = async () => (await page.locator('[data-role=loop-switch]').getAttribute('aria-checked')) === 'true'
const block = label => page.locator('.songmap-block', { hasText: new RegExp(`^${label}$`) })
const selectedIds = () => page.locator('.songmap-block-selected').evaluateAll(els => els.map(el => el.dataset.id))
const blur = () => page.evaluate(() => document.activeElement?.blur())
const nudge = label => page.locator(`button[aria-label="${label}"]`)
const view = v => page.locator(`[aria-label=View] [role=radio][data-value=${v}]`)

try {
  await page.goto(`${base}#/library`)
  await page.waitForFunction(() => window.__weblooper?.openStemSong)
  await enter(true)

  // One block per section, labelled with ordinals and colour classes.
  const labels = await page.locator('.songmap-block').allTextContents()
  assert.deepEqual(labels.map(s => s.trim()), EXPECTED_LABELS, 'one labelled block per section')
  assert(await block('Solo').evaluate(el => el.classList.contains('songmap-label-solo')))
  assert.notEqual(await block('Solo').evaluate(el => getComputedStyle(el).backgroundColor), await block('Verse 1').evaluate(el => getComputedStyle(el).backgroundColor), 'labels are colour-coded')
  console.log('PASS section strip with ordinals and colours')

  // Header: BPM, metre, snap defaults to Bar; bar ruler canvas present.
  assert.match(await page.locator('#songmap-tempo').textContent(), /♩ 120 BPM · 4\/4/)
  assert.equal(await page.locator('[data-snap="bar"]').getAttribute('aria-pressed'), 'true', 'Snap defaults to Bar with a structure')
  assert(await page.locator('[data-role=timeline] canvas.songmap-ruler').isVisible(), 'bar ruler is drawn on the timeline')
  assert.equal(await page.locator('[data-action=save-sections]').isVisible(), true)
  console.log('PASS header BPM, snap default and bar ruler')

  // Tap Solo: loop jumps to the section, loop on, block highlighted.
  await block('Solo').click()
  assert.equal(await startValue(), '0:48')
  assert.equal(await endValue(), '0:56')
  assert.equal(await looping(), true)
  assert.deepEqual(await selectedIds(), ['solo-1'])
  // Tap again: clears like Clear loop.
  await block('Solo').click()
  assert.equal(await looping(), false)
  assert.equal(await startValue(), '0:00')
  assert.equal(await endValue(), '1:04')
  assert.deepEqual(await selectedIds(), [])
  console.log('PASS tap section loops it; tap again clears')

  // The Song Map sits above every view: tapping works while Lyrics is showing.
  await view('lyrics').click()
  await block('Solo').click()
  assert.equal(await startValue(), '0:48')
  assert.equal(await endValue(), '0:56')
  assert.equal(await looping(), true)
  await block('Solo').click()
  assert.equal(await looping(), false)
  await view('mixer').click()
  console.log('PASS Song Map works from any view')

  // With Player & Loops closed, the strip names the section.
  await blur()
  await page.keyboard.press('p')
  await block('Solo').click()
  assert.equal(await page.locator('[data-role=strip-loop]').textContent(), 'Solo · 0:48–0:56')
  assert.equal(await page.locator('[data-role=inspector-strip]').getAttribute('data-looping'), 'true')
  await block('Solo').click()
  assert.equal(await page.locator('[data-role=strip-loop]').textContent(), 'Full track')
  await page.locator('[data-role=inspector-strip]').click()
  await page.locator('[data-role=inspector]').waitFor()
  console.log('PASS the closed-panel strip shows the Song Map section')

  // Shift-click extends a contiguous range, independent of click order.
  await block('Chorus 2').click()
  await block('Verse 2').click({ modifiers: ['Shift'] })
  assert.equal(await startValue(), '0:32')
  assert.equal(await endValue(), '0:48')
  assert.deepEqual(await selectedIds(), ['verse-2', 'chorus-2'])
  assert.equal(await looping(), true)
  console.log('PASS shift-click extends section range')

  // Section keys: . / , move the loop; Shift+. extends.
  await block('Verse 1').click()
  await blur()
  await page.keyboard.press('.')
  assert.deepEqual([await startValue(), await endValue()], ['0:24', '0:32'], '. loops next section')
  await page.keyboard.press(',')
  assert.deepEqual([await startValue(), await endValue()], ['0:08', '0:24'], ', loops previous section')
  await page.keyboard.press('Shift+.')
  assert.deepEqual([await startValue(), await endValue()], ['0:08', '0:32'], 'Shift+. extends')
  assert.deepEqual(await selectedIds(), ['verse-1', 'chorus-1'])
  await page.locator('#songmap-next').click()
  assert.deepEqual([await startValue(), await endValue()], ['0:32', '0:40'], 'Section › button moves to next section')
  console.log('PASS section keys and buttons')

  // Dragging the end handle snaps to the nearest bar (2 s at 120 BPM 4/4).
  await block('Intro').click()
  const box = await page.locator('[data-role=timeline]').boundingBox()
  const handle = await page.locator('[data-role=handle-end]').boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * (23.3 / DURATION), handle.y + handle.height / 2, { steps: 8 })
  await page.mouse.up()
  assert.equal(await endValue(), '0:24', 'dragged handle snaps to a bar line')
  console.log('PASS handle drag snaps to bars')

  // ±1 bar nudges (Stepper buttons, labelled for the snap unit).
  await nudge('Move end forward one bar').click()
  assert.equal(await endValue(), '0:26')
  await nudge('Move start forward one bar').click()
  assert.equal(await startValue(), '0:02')
  // Snap Off restores 0.5 s nudges; Beat nudges by beats.
  await page.locator('[data-snap="off"]').click()
  assert.equal(await nudge('Move end forward 0.5 s').count(), 1)
  await page.locator('[data-snap="beat"]').click()
  assert.equal(await nudge('Move end forward one beat').count(), 1)
  await page.locator('[data-snap="bar"]').click()
  assert.equal(await nudge('Move end forward one bar').count(), 1)
  console.log('PASS ±1 bar / beat nudges and snap modes')

  // Save sections: one saved loop per section, no duplicates on repeat.
  await page.locator('[data-action=save-sections]').click()
  const names = await page.locator('[data-role=saved-loops] .wl-preset__name').allTextContents()
  assert.equal(names.length, 7)
  assert(names.includes('Chorus 2 · bars 21–24'), `section card names: ${names.join(', ')}`)
  await page.locator('[data-action=save-sections]').click()
  assert.equal(await page.locator('[data-role=saved-loops] [role=listitem]').count(), 7, 'Save sections skips duplicates')
  await page.locator('[data-role=saved-loops] [role=listitem]', { hasText: 'Solo' }).locator('.wl-preset__main').click()
  assert.deepEqual(await selectedIds(), ['solo-1'], 'loading a section loop highlights it on the map')
  await page.locator('[data-action=play]').click()
  console.log('PASS Save sections without duplicates')

  // Effective tempo follows speed.
  await page.locator('[aria-label="Speed presets"] [data-value="0.75"]').click()
  await page.waitForFunction(() => document.querySelector('#songmap-tempo').textContent.includes('90 BPM'), null, { timeout: 30000 })
  await page.waitForFunction(() => !window.__weblooper.playback().stretching.value.active, null, { timeout: 30000 })
  await page.locator('[aria-label="Speed presets"] [data-value="1"]').click()
  await page.waitForFunction(() => !document.querySelector('#songmap-tempo').textContent.includes('at '), null, { timeout: 30000 })
  await page.waitForFunction(() => !window.__weblooper.playback().stretching.value.active, null, { timeout: 30000 })
  console.log('PASS BPM follows playback speed')

  // Bar counter in the transport while playing.
  if (!(await page.evaluate(() => window.__weblooper.playback().playing.value))) await page.locator('[data-action=play]').click()
  await page.waitForFunction(() => /^Bar \d+ · Beat \d$/.test(document.querySelector('[data-role=bar-counter]').textContent), null, { timeout: 10000 })
  await page.locator('[data-action=play]').click()
  console.log('PASS bar counter')

  // No page overflow at every viewport; strip stays full width and lines up with the bars.
  const sizes = [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const fit = await page.evaluate(() => {
      const area = document.querySelector('[data-screen=practice]')
      const strip = document.querySelector('#songmap-strip').getBoundingClientRect()
      const timeline = document.querySelector('[data-role=timeline]').getBoundingClientRect()
      const panel = document.querySelector('.wl-practice__map').getBoundingClientRect()
      const controls = [...document.querySelectorAll('[data-role=song-map] button')].filter(el => el.getClientRects().length).every(el => {
        const r = el.getBoundingClientRect()
        return r.left >= panel.left - 1 && r.right <= panel.right + 1 && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1
      })
      return {
        noScroll: area.scrollHeight === area.clientHeight && area.scrollWidth === area.clientWidth && document.documentElement.scrollHeight <= innerHeight,
        blocks: document.querySelectorAll('.songmap-block').length,
        fullWidth: strip.width > timeline.width * 0.9 && strip.height > 0,
        controls,
        aligned: [...document.querySelectorAll('.songmap-block')].every((el, i) => {
          const r = el.getBoundingClientRect()
          const starts = [0, 8, 24, 32, 40, 48, 56], ends = [8, 24, 32, 40, 48, 56, 64]
          const x = t => timeline.left + (t / 64) * timeline.width
          return Math.abs(r.left - x(starts[i])) <= 1 && Math.abs(r.right - x(ends[i])) <= 1
        }),
      }
    })
    assert.deepEqual(fit, { noScroll: true, blocks: 7, fullWidth: true, controls: true, aligned: true }, `${width}x${height}: Song Map fits and lines up with the bars`)
    if (width <= 400) {
      const compact = await page.locator('.songmap-block-compact').count()
      assert(compact > 0, `${width}x${height}: narrow blocks use compact labels`)
    }
  }
  console.log('PASS no page overflow at 7 viewports')

  // Sessions without analysis: empty state with actions; loop controls still work.
  await page.setViewportSize({ width: 1440, height: 900 })
  await enter(false)
  assert.equal(await page.locator('.songmap-block').count(), 0)
  assert.match(await page.locator('#songmap-status').textContent(), /Song map not analyzed yet/)
  const analyze = page.locator('#songmap-analyze')
  assert(await analyze.isVisible())
  assert(await analyze.isDisabled(), 'Analyze requires Drive sign-in')
  assert.equal(await analyze.getAttribute('title'), 'Sign in to Google Drive to analyze')
  assert(await page.locator('#songmap-quick-beats').isVisible())
  assert.equal(await page.locator('[data-snap="off"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('[data-action=save-sections]').count(), 0)
  assert.equal(await nudge('Move end forward 0.5 s').count(), 1)
  await nudge('Move end back 0.5 s').click()
  assert.equal(await endValue(), '1:03.5', 'time nudges still work without a song map')
  assert.equal(await page.locator('[data-role=bar-counter]').textContent(), '')
  console.log('PASS empty state for sessions without analysis')

  // Quick beats (stubbed Beat This!): error state with Retry, then beats-only map.
  await page.evaluate(() => {
    let calls = 0
    window.__weblooperTestHooks = {
      analyzeBeatsInBrowser: async buffer => {
        calls++
        await new Promise(r => setTimeout(r, 150))
        if (calls === 1) throw new Error('stub failure')
        const { fromAllInOne } = await import('/src/structure/model.ts')
        const beats = Array.from({ length: Math.floor(buffer.duration * 2) }, (_, i) => i * 0.5)
        return { ...fromAllInOne({ beats, downbeats: beats.filter((_, i) => i % 4 === 0), segments: [] }, buffer.duration, 'beat-this'), model: 'stub' }
      },
    }
  })
  await page.locator('#songmap-quick-beats').click()
  await page.waitForSelector('.songmap[data-state="analyzing"]')
  await page.waitForSelector('.songmap[data-state="error"]')
  assert.match(await page.locator('#songmap-status').textContent(), /stub failure/)
  await page.locator('#songmap-retry').click()
  await page.waitForSelector('.songmap[data-state="beats-only"]')
  assert.equal(await page.locator('.songmap-block').count(), 0, 'beats-only has no section blocks')
  assert.match(await page.locator('#songmap-status').textContent(), /Sections unavailable/)
  assert(await page.locator('#songmap-analyze').isDisabled(), 'Analyze stays disabled when signed out')
  assert.match(await page.locator('#songmap-tempo').textContent(), /♩ 120 BPM · 4\/4/)
  assert(await page.locator('[data-role=timeline] canvas.songmap-ruler').isVisible(), 'bar ruler appears after quick beats')
  await page.locator('[data-snap="bar"]').click()
  assert.equal(await nudge('Move end forward one bar').count(), 1)
  assert.equal(await page.locator('[data-action=save-sections]').count(), 0)
  const savedStructure = await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(s => s.id === 'songmap-b').songStructure?.source)
  assert.equal(savedStructure, 'beat-this', 'quick-beats structure saved to the session')
  console.log('PASS quick beats: error + Retry, then beats-only ruler and BPM')

  await page.locator('[data-action=back-library]').click()
  await page.waitForSelector('[data-screen=library]')
  assert.deepEqual(errors, [], 'no page errors and no native dialogs')
  console.log('PASS song map suite')
} finally {
  await browser.close()
}
