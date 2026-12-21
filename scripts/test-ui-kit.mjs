import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// UI kit (design system) behaviour at #/__kit: tokens, keyboard
// models, focus trap, dialog service, toasts, menus, and no overflow.
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('dialog', async d => { errors.push(`native ${d.type()} dialog: ${d.message()}`); await d.dismiss() })
const result = key => page.evaluate(k => window.__kitResult?.[k], key)
const pass = msg => console.log(`PASS ${msg}`)

try {
  await page.goto(`${base}#/__kit`)
  await page.waitForSelector('.wl-kit')

  // Tokens + typography
  const tokens = await page.evaluate(() => ({
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    font: getComputedStyle(document.body).fontFamily,
    bg: getComputedStyle(document.body).backgroundColor,
  }))
  assert.equal(tokens.accent.toUpperCase(), '#30D158')
  assert.match(tokens.font, /^-apple-system/)
  assert.equal(tokens.bg, 'rgb(13, 13, 15)')
  pass('tokens: accent #30D158, -apple-system font, dark body')

  // Segmented control keyboard model
  const seg = page.locator('[data-kit=seg] [role=radiogroup]')
  const checked = () => seg.locator('[aria-checked=true]').getAttribute('data-value')
  assert.equal(await checked(), 'mixer')
  await seg.locator('[aria-checked=true]').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await checked(), 'lyrics')
  await page.keyboard.press('ArrowRight')
  assert.equal(await checked(), 'tabs3d', 'wraps around')
  await page.keyboard.press('End')
  assert.equal(await checked(), 'lyrics')
  await page.keyboard.press('Home')
  assert.equal(await checked(), 'tabs3d')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await checked(), 'lyrics')
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-checked')), 'true', 'focus follows selection')
  assert.equal(await seg.locator('[role=radio][tabindex="0"]').count(), 1, 'roving tabindex')
  pass('segmented control: arrows/Home/End move aria-checked with roving focus')

  // Slider keyboard
  const slider = page.locator('[data-kit=slider] input[type=range]')
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await result('slider'), 80)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await result('slider'), 70)
  pass('slider: arrow keys fire onInput in step increments')

  // Toggle
  const toggle = page.locator('[data-kit=toggle]')
  assert.equal(await toggle.getAttribute('role'), 'switch')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  assert.equal(await result('toggle'), true)
  await toggle.focus()
  await page.keyboard.press('Space')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  pass('toggle: role=switch flips by click and Space')

  // Sheet: focus trap, Escape, focus return
  const opener = page.locator('[data-kit=open-sheet]')
  await opener.click()
  const sheet = page.locator('[data-kit=sheet]')
  await sheet.waitFor()
  await page.waitForFunction(() => document.querySelector('[data-kit=sheet]')?.contains(document.activeElement))
  assert.equal(await page.evaluate(() => document.querySelector('[data-kit=sheet]').getAttribute('aria-modal')), 'true')
  assert.equal(await page.evaluate(() => document.getElementById('app').getAttribute('aria-hidden')), 'true', 'background hidden from AT')
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab')
    assert(await page.evaluate(() => document.querySelector('[data-kit=sheet]').contains(document.activeElement)), `focus stays in sheet after Tab ${i + 1}`)
  }
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Shift+Tab')
    assert(await page.evaluate(() => document.querySelector('[data-kit=sheet]').contains(document.activeElement)), 'focus stays in sheet after Shift+Tab')
  }
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-kit')), 'open-sheet', 'focus returns to opener')
  assert.equal(await page.evaluate(() => document.getElementById('app').getAttribute('aria-hidden')), null)
  pass('sheet: traps focus over 5 Tabs, Escape closes, focus returns, aria-hidden restored')

  // Backdrop click closes
  await opener.click()
  await sheet.waitFor()
  await page.mouse.click(10, 10)
  await sheet.waitFor({ state: 'detached' })
  pass('sheet: backdrop click closes')

  // Confirm dialog service
  const confirmSheet = page.locator('[data-role=confirm-sheet]')
  await page.locator('[data-kit=open-confirm]').click()
  await confirmSheet.waitFor()
  assert.match(await confirmSheet.textContent(), /Delete “Song”\?/)
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.action), 'cancel', 'destructive confirm focuses Cancel')
  await confirmSheet.locator('[role=switch]').click()
  await confirmSheet.locator('[data-action=confirm]').click()
  await confirmSheet.waitFor({ state: 'detached' })
  assert.deepEqual(await result('confirm'), { ok: true, checked: true })
  await page.locator('[data-kit=open-confirm]').click()
  await confirmSheet.waitFor()
  await page.keyboard.press('Escape')
  await confirmSheet.waitFor({ state: 'detached' })
  assert.deepEqual(await result('confirm'), { ok: false, checked: false })
  pass('confirm: resolves {ok:true, checked:true} and {ok:false} on Escape')

  // Prompt dialog service
  const promptSheet = page.locator('[data-role=prompt-sheet]')
  await page.locator('[data-kit=open-prompt]').click()
  await promptSheet.waitFor()
  await page.waitForFunction(() => document.activeElement?.tagName === 'INPUT' && document.activeElement.value === 'Loop 0:48–0:56')
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('Riff')
  await page.keyboard.press('Enter')
  await promptSheet.waitFor({ state: 'detached' })
  assert.equal(await result('prompt'), 'Riff')
  await page.locator('[data-kit=open-prompt]').click()
  await promptSheet.waitFor()
  await promptSheet.locator('[data-action=cancel]').click()
  await promptSheet.waitFor({ state: 'detached' })
  assert.equal(await result('prompt'), null)
  await page.locator('[data-kit=open-prompt]').click()
  await promptSheet.waitFor()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('Backspace')
  await promptSheet.locator('[data-action=confirm]').click()
  assert.equal(await promptSheet.locator('[role=alert]').count(), 1, 'empty value shows inline error')
  await page.keyboard.press('Escape')
  await promptSheet.waitFor({ state: 'detached' })
  pass('prompt: returns typed text, null on cancel, validates empty input')

  // Alert
  await page.locator('[data-kit=open-alert]').click()
  await page.locator('[data-role=alert-sheet]').waitFor()
  await page.keyboard.press('Enter')
  await page.locator('[data-role=alert-sheet]').waitFor({ state: 'detached' })
  assert.equal(await result('alert'), true)
  pass('alert: in-app sheet, Enter dismisses')

  // Toast
  await page.locator('[data-kit=toast]').click()
  const toastEl = page.locator('.wl-toast[role=status]')
  await toastEl.waitFor()
  assert.match(await toastEl.textContent(), /“Song” is ready/)
  await toastEl.locator('button', { hasText: 'Open' }).click()
  assert.equal(await result('toastAction'), true)
  await toastEl.waitFor({ state: 'detached' })
  await page.locator('[data-kit=toast]').click()
  await toastEl.waitFor()
  await toastEl.waitFor({ state: 'detached', timeout: 9000 })
  pass('toast: role=status, action runs, auto-dismisses')

  // Menu at the bottom-right edge
  const menuBtn = page.locator('[data-kit=menu-corner] button')
  await menuBtn.click()
  const menu = page.locator('[role=menu]')
  await menu.waitFor()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[role=menu]')).opacity === '1')
  const box = await menu.boundingBox()
  assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1440 && box.y + box.height <= 900, `menu inside viewport: ${JSON.stringify(box)}`)
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Open', 'first item focused')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Delete…', 'disabled item skipped')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await menu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.__kitResult?.menu === 'separate')
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Song actions', 'focus returns to menu button')
  await menuBtn.click()
  await menu.waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await menuBtn.click()
  await menu.waitFor()
  await page.mouse.click(400, 300)
  await menu.waitFor({ state: 'detached' })
  pass('menu: stays in viewport at bottom-right, arrows skip disabled, Enter runs, Escape/outside close')

  // No horizontal overflow
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h })
    await page.waitForTimeout(100)
    const overflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: (() => { const m = document.querySelector('.wl-kit__main'); return m.scrollWidth - m.clientWidth })(),
      pageScroll: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    }))
    assert(overflow.doc <= 0 && overflow.main <= 0, `no horizontal overflow at ${w}×${h}: ${JSON.stringify(overflow)}`)
    assert(overflow.pageScroll <= 0, `page itself does not scroll at ${w}×${h}`)
    // Bottom sheet on phones, centred on desktop.
    await opener.click()
    await sheet.waitFor()
    await page.waitForTimeout(260)
    const sb = await sheet.boundingBox()
    if (w < 700) assert(Math.abs(sb.y + sb.height - h) < 2 && Math.abs(sb.width - w) < 2, `bottom sheet at ${w}: ${JSON.stringify(sb)}`)
    else assert(Math.abs(sb.x + sb.width / 2 - w / 2) < 2 && sb.y > 0 && sb.y + sb.height < h, 'centred sheet')
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'detached' })
  }
  pass('no horizontal overflow or page scroll at 390×844 and 1440×900; bottom sheet on phone')

  assert.deepEqual(errors, [], 'no page errors and no native dialogs')
  pass('no page errors and no native alert/confirm/prompt')
} finally {
  await browser.close()
}
