import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Landing page (#/): hero and both buttons, Open WebLooper → #/library,
// the menu sheet below 700 px, every FAQ item opens, no overflow at the
// 7 viewports, no 404s, no console errors and no native dialogs.
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.route(/youtube\.com|accounts\.google\.com|apis\.google\.com/, r => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }))
const page = await context.newPage()
const errors = []
const failed = []
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
page.on('dialog', async d => { errors.push(`native ${d.type()} dialog`); await d.dismiss() })
page.on('response', r => { if (r.status() >= 400 && r.url().startsWith(new URL(base).origin)) failed.push(`${r.status()} ${r.url()}`) })
const pass = m => console.log(`PASS ${m}`)
const raf = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))

try {
  await page.goto(base)
  await page.waitForSelector('[data-screen=landing]')
  assert.equal(await page.locator('h1').textContent(), 'Pro practice tools for musicians.')
  assert.match(await page.locator('.wl-hero__sub').textContent(), /processed on your own computer, available anywhere/)
  assert.match(await page.locator('.wl-hero').textContent(), /Free · Private · Runs on your computer/)
  assert.equal(await page.locator('.wl-feature').count(), 6, 'six feature cards')
  for (const t of ['3D tab highway', 'Stem separation', 'Mixer', 'Song Map & looping', 'Speed & key', 'Lyrics & chords']) assert.equal(await page.locator('.wl-feature h3', { hasText: t }).count(), 1, t)
  assert.match(await page.locator('#how').textContent(), /Your computer does the work\.[\s\S]*No uploads to us\. Ever\.[\s\S]*This computer[\s\S]*Browser[\s\S]*Cloud[\s\S]*Available anywhere/)
  assert.equal(await page.locator('.wl-hero img').count(), 0, 'hero visual is CSS/SVG only')
  pass('hero headline, pitch and badge; six features; “Your computer does the work” and “Available anywhere”')

  // How it works scrolls inside the landing (not the page).
  await page.locator('[data-action=how-it-works]').click()
  await page.waitForFunction(() => document.querySelector('.wl-landing').scrollTop > 200)
  assert.equal(await page.evaluate(() => document.documentElement.scrollTop), 0)
  pass('How it works scrolls to the section')

  // FAQ: every item opens.
  const items = page.locator('.wl-faq__item')
  assert.equal(await items.count(), 5)
  for (let i = 0; i < 5; i++) {
    await items.nth(i).locator('summary').click()
    assert.equal(await items.nth(i).evaluate(el => el.open), true, `FAQ ${i + 1} opens`)
  }
  assert.match(await page.locator('.wl-faq').textContent(), /Ultimate Guitar[\s\S]*GProTab/)
  assert.match(await page.locator('.wl-faq').textContent(), /WebGPU/)
  pass('every FAQ item opens (tabs sources and browser support included)')

  // Open WebLooper → Library.
  await page.locator('[data-action=open-app]').click()
  await page.waitForSelector('[data-screen=library]')
  assert.equal(await page.evaluate(() => location.hash), '#/library')
  await page.goBack()
  await page.waitForSelector('[data-screen=landing]')
  pass('Open WebLooper goes to #/library; Back returns to the landing page')

  // Phone: links move into a menu sheet.
  await page.setViewportSize({ width: 390, height: 844 })
  await raf()
  assert.equal(await page.locator('.wl-lnav__links').isVisible(), false)
  await page.locator('[data-action=menu]').click()
  const sheet = page.locator('[data-role=landing-menu]')
  await sheet.waitFor()
  assert.deepEqual((await sheet.locator('.wl-lmenu__link').allTextContents()).map(t => t.trim()), ['Features', 'How it works', 'FAQ'])
  await sheet.locator('.wl-lmenu__link', { hasText: 'FAQ' }).click()
  await sheet.waitFor({ state: 'detached' })
  await page.waitForFunction(() => { const f = document.getElementById('faq').getBoundingClientRect(); return f.top < innerHeight && f.top > -10 })
  await page.locator('[data-action=menu]').click()
  await sheet.waitFor()
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  pass('below 700 px the section links live in a menu sheet; it jumps to a section and closes with Escape')

  // No overflow at the 7 viewports.
  for (const [w, h] of [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]) {
    await page.setViewportSize({ width: w, height: h })
    await raf()
    const m = await page.evaluate(() => {
      const l = document.querySelector('.wl-landing'), d = document.documentElement
      const wide = [...document.querySelectorAll('.wl-landing *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1 && !el.closest('.wl-hv')).map(el => el.className)
      return { page: d.scrollHeight <= innerHeight && d.scrollWidth <= innerWidth, inner: l.scrollWidth <= l.clientWidth, wide: wide.slice(0, 3), cta: document.querySelector('[data-action=open-app]').getBoundingClientRect().width > 0 }
    })
    assert.deepEqual(m, { page: true, inner: true, wide: [], cta: true }, `${w}×${h}`)
  }
  pass('no page scroll and no horizontal overflow at all 7 viewports')

  assert.deepEqual(failed, [], 'no 404s')
  assert.deepEqual(errors, [], 'no console errors or native dialogs')
  pass('no 404s, console errors or native dialogs')
} finally {
  await browser.close()
}
