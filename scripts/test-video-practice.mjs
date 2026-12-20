import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// YouTube practice view fills the viewport like stem practice: header, video,
// loop + speed panels, full-width timeline, saved-loop carousel, transport —
// with no page scrolling and no clipped controls at 7 viewport sizes.
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', error => console.error(error.message))
page.on('dialog', dialog => dialog.accept(dialog.type() === 'prompt' ? 'Verse riff' : undefined))
// Test-only exposure of the app instance (same approach as the stem practice test).
await page.route('**/src/main.ts*', async route => {
  const response = await route.fetch()
  const source = await response.text()
  await route.fulfill({ response, body: source.replace('new WebLooper()', 'window.__testApp = new WebLooper()') })
})
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
try {
  await page.goto(`${base}#/workspace`)
  await page.waitForSelector('#url-input')
  await page.fill('#url-input', 'https://www.youtube.com/watch?v=3cBaRYN7tFA')
  await page.click('#load-btn')
  await page.waitForSelector('#player-section:not(.hidden) .vp-shell')
  await page.waitForFunction(() => document.querySelector('#end-input').value !== '0:00', null, { timeout: 15000 }).catch(() => {})
  // Headless Chrome often cannot start YouTube playback; stand in a duration so loop controls are testable.
  if (await page.locator('#end-input').inputValue() === '0:00') {
    await page.evaluate(() => {
      const app = window.__testApp
      app.playerReady = true
      app.duration = 445
      app.player = { seekTo() {}, playVideo() {}, pauseVideo() {}, stopVideo() {}, setPlaybackRate() {}, getCurrentTime: () => 0, getDuration: () => 445, getPlayerState: () => 2, mute() {}, unMute() {}, destroy() {} }
      app.finishPlayerSetup()
    })
  }

  // The workspace library is gone from view; only the practice view is visible.
  assert(await page.locator('#loader-section').isHidden(), 'library hidden while practicing')
  assert(await page.evaluate(() => document.documentElement.classList.contains('video-practice-open')))

  const sizes = [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const fit = await page.evaluate(() => {
      const view = document.querySelector('#player-section')
      const rect = view.getBoundingClientRect()
      const clipped = [...view.querySelectorAll('button, input, iframe')]
        .filter(el => el.getClientRects().length && !el.closest('.vp-loop-cards'))
        .filter(el => { const r = el.getBoundingClientRect(); return r.bottom > innerHeight + 1 || r.right > innerWidth + 1 || r.left < -1 || r.top < -1 })
        .map(el => el.id || el.textContent.trim().slice(0, 16))
      const pw = document.querySelector('#player-wrap').getBoundingClientRect()
      const tl = document.querySelector('#timeline').getBoundingClientRect()
      const shell = view.querySelector('.vp-shell').getBoundingClientRect()
      return {
        fillsViewport: Math.abs(rect.width - innerWidth) < 1 && Math.abs(rect.height - innerHeight) < 1,
        noPageScroll: document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth,
        clipped,
        video16x9: pw.width > 150 && Math.abs(pw.width / pw.height - 16 / 9) < 0.03,
        fullWidthTimeline: tl.width > shell.width * 0.9,
      }
    })
    assert.deepEqual(fit, { fillsViewport: true, noPageScroll: true, clipped: [], video16x9: true, fullWidthTimeline: true }, `${width}x${height}: YouTube practice view fits`)
    console.log(`PASS ${width}x${height}: full-viewport YouTube view, 16:9 video, full-width timeline, nothing clipped`)
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  // Set start/end live next to the nudges; Clear loop sits by Save current.
  const sameRow = await page.evaluate(() => ['start', 'end'].every(k => {
    const set = document.querySelector(`#btn-set-${k}`).getBoundingClientRect()
    const nudge = document.querySelector(`#nudge-${k}-plus`).getBoundingClientRect()
    return Math.abs(set.top - nudge.top) < 1 && Math.abs(set.height - nudge.height) < 1
  }))
  assert(sameRow, 'Set buttons align with the nudge buttons')
  if (await page.locator('#end-input').inputValue() !== '0:00') {
    await page.locator('#btn-loop-toggle').click()
    assert.equal((await page.locator('#btn-loop-toggle').textContent()).trim(), 'LOOP ON')
    await page.locator('#save-preset-btn').click()
    await page.waitForSelector('.vp-loop-cards .preset-item')
    assert.equal(await page.locator('.vp-carousel').isVisible(), true, 'saved loops show as carousel cards')
    await page.locator('#btn-full-video').click()
    assert.equal((await page.locator('#btn-loop-toggle').textContent()).trim(), 'LOOP OFF', 'Clear loop turns looping off')
    console.log('PASS loop toggle, save to carousel, clear loop')
  } else {
    console.log('SKIP loop/save checks: YouTube player did not report a duration (network)')
  }

  // Back returns to the full-screen library and releases the scroll lock.
  await page.locator('#change-video-btn').click()
  assert(await page.locator('#loader-section').isVisible())
  assert(await page.locator('#player-section').isHidden())
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('video-practice-open')), false)
  assert(await page.evaluate(() => document.querySelector('#workspace-root').classList.contains('library-mode')))
  console.log('PASS Back returns to the library and releases the viewport lock')
} finally {
  await browser.close()
}
