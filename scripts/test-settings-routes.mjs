import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Settings at #/settings: every section renders and persists, the
// processing default preselects in the Separate sheet, routes survive reload
// and Back, sign-out uses the in-app confirm, and phones drill in.
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.route(/youtube\.com\/iframe_api|i\.ytimg\.com|accounts\.google\.com/, r => r.fulfill({ status: 404, body: '' }))
const page = await context.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('dialog', async d => { errors.push(`native ${d.type()} dialog: ${d.message()}`); await d.dismiss() })
const pass = m => console.log(`PASS ${m}`)
const ls = k => page.evaluate(key => localStorage.getItem(key), k)
const go = async hash => { await page.evaluate(h => { location.hash = h }, hash); await page.waitForTimeout(60) }
const pane = () => page.locator('[data-role=settings-pane]')

try {
  await page.goto(`${base}#/library`)
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('weblooper_')) localStorage.removeItem(k)
    localStorage.setItem('weblooper_ui', 'next')
    localStorage.setItem('weblooper_state_v1', JSON.stringify({ dQw4w9WgXcQ: { videoId: 'dQw4w9WgXcQ', title: 'Test video', lastVisited: Date.now(), duration: 212 } }))
  })
  await page.reload()
  await page.waitForSelector('[data-screen=library]')

  // ---------- Toolbar → Settings, every section ----------
  await page.locator('[data-role=settings-button]').click()
  await page.waitForFunction(() => location.hash === '#/settings')
  await pane().waitFor()
  const expected = { account: 'Account & Sync', processing: 'Processing', practice: 'Practice', storage: 'Storage', shortcuts: 'Keyboard shortcuts', about: 'About' }
  for (const [section, title] of Object.entries(expected)) {
    await page.locator(`.wl-settings__item[data-section=${section}]`).click()
    await page.waitForFunction(s => location.hash === `#/settings/${s}`, section)
    assert.equal(await pane().locator('.wl-settings__pane-title').textContent(), title)
    assert.equal(await page.locator(`.wl-settings__item[data-section=${section}]`).getAttribute('aria-current'), 'page')
  }
  assert.match(await pane().textContent(), /Your audio, stems and tabs stay on your devices and in your own Google Drive\. No accounts, no tracking\./)
  for (const credit of ['alphaTab', 'fretfall', 'BS-RoFormer', 'Mel-Band RoFormer', 'Demucs', 'Beat This!', 'All-In-One', 'Bravura', 'Lucide', 'Inter']) {
    assert.ok((await pane().textContent()).includes(credit), `credit ${credit}`)
  }
  assert.match(await pane().textContent(), /Version \d+\.\d+\.\d+/)
  pass('toolbar gear opens Settings; all six sections render with their own address; About lists version, privacy and credits')

  // ---------- Settings persist ----------
  await go('#/settings/processing')
  await pane().locator('[role=radio][data-value=colab]').click()
  assert.equal(await ls('weblooper_processing_default'), 'colab')
  await pane().locator('[data-setting=engine-details] [role=switch]').click()
  assert.equal(await ls('weblooper_show_engine_details'), '1')
  await pane().locator('text=WebGPU').first().waitFor()
  await go('#/settings/practice')
  await pane().locator('[data-setting=snap] [role=radio][data-value=beat]').click()
  assert.equal(await ls('weblooper_snap_mode'), 'beat')
  await pane().locator('[data-setting=note-speed] [role=radio][data-value=faster]').click()
  assert.equal(await ls('weblooper_tab_note_speed'), 'faster')
  await pane().locator('[data-setting=tab-display] [role=radio][data-value="2d"]').click()
  assert.equal(await ls('weblooper_tab_display'), '2d')
  const sw = pane().locator('[data-setting=inspector-open] [role=switch]')
  assert.equal(await sw.getAttribute('aria-checked'), 'true')
  await sw.click()
  assert.equal(await ls('weblooper_loops_panel'), 'closed')
  await page.reload()
  await pane().waitFor()
  assert.equal(await pane().locator('[data-setting=snap] [aria-checked=true]').getAttribute('data-value'), 'beat')
  assert.equal(await pane().locator('[data-setting=inspector-open] [role=switch]').getAttribute('aria-checked'), 'false')
  pass('processing, engine details, snap, note speed, tab view and panel default persist in the existing keys and survive reload')

  // ---------- Storage ----------
  await go('#/settings/storage')
  await pane().locator('[data-setting=usage]').waitFor()
  await page.waitForFunction(() => /used on this device|doesn’t report/.test(document.querySelector('[data-setting=usage]').textContent))
  await page.evaluate(() => localStorage.setItem('weblooper_pitch_cache_v1', JSON.stringify([{ videoId: 'x', duration: 1, generatedKeys: [1], hasRaw: true, createdAt: 0 }])))
  await go('#/settings/about'); await go('#/settings/storage')
  await pane().locator('text=1 video').waitFor()
  await pane().locator('[data-action=clear-pitch-cache]').click()
  const confirm = page.locator('[data-role=confirm-sheet]')
  await confirm.waitFor()
  await confirm.locator('[data-action=cancel]').click()
  await confirm.waitFor({ state: 'detached' })
  assert.notEqual(await ls('weblooper_pitch_cache_v1'), '[]', 'cancel keeps the cache')
  await pane().locator('[data-action=clear-pitch-cache]').click()
  await confirm.waitFor()
  await confirm.locator('[data-action=confirm]').click()
  await page.waitForFunction(() => localStorage.getItem('weblooper_pitch_cache_v1') === '[]')
  await pane().locator('text=Nothing cached').waitFor()
  pass('Storage shows space used; clearing the key-change cache asks first and then empties it')

  // ---------- Shortcuts ----------
  await go('#/settings/shortcuts')
  const keys = await pane().locator('kbd').allTextContents()
  for (const k of ['Space', 'R', '[', ']', 'L', 'P', 'F', '?']) assert.ok(keys.includes(k), `shortcut ${k}`)
  pass('Keyboard shortcuts lists every key, including P and F')

  // ---------- Account: sign out via in-app confirm (simulated signed-in) ----------
  await go('#/settings/account')
  await page.evaluate(() => { window.__weblooper.library.drive.signedIn.value = true; window.__weblooper.library.drive.status.value = 'synced' })
  await pane().locator('[data-action=sign-out]').click()
  await confirm.waitFor()
  assert.match(await confirm.textContent(), /Sign out of Google Drive\?/)
  assert.match(await confirm.textContent(), /Songs stay on this device/)
  await confirm.locator('[data-action=cancel]').click()
  await confirm.waitFor({ state: 'detached' })
  assert.equal(await pane().locator('[data-action=sign-out]').count(), 1, 'still signed in after Cancel')
  await pane().locator('[data-action=sign-out]').click()
  await confirm.waitFor()
  await confirm.locator('[data-action=confirm]').click()
  await pane().locator('[data-action=sign-in]').waitFor()
  pass('Sign out asks in an in-app sheet; confirming signs out')

  // ---------- Processing default preselects in the Separate sheet ----------
  await page.evaluate(() => { localStorage.setItem('weblooper_processing_default', 'colab'); window.__weblooper.prefs.processingDefault.value = 'colab' })
  const openSeparate = async (signedIn) => {
    await go('#/library')
    await page.waitForSelector('[data-song-id="yt-dQw4w9WgXcQ"]')
    await page.waitForTimeout(150) // let the Library's refresh settle, then simulate the Drive state
    await page.evaluate(v => { window.__weblooper.library.drive.signedIn.value = v }, signedIn)
    await page.locator('[data-song-id="yt-dQw4w9WgXcQ"]').hover()
    await page.locator('[data-song-id="yt-dQw4w9WgXcQ"] .wl-song__menu button').click()
    await page.locator('[role=menuitem]', { hasText: 'Separate stems…' }).click()
    await page.locator('[data-role=separate-sheet] [data-method=local]').waitFor()
  }
  await openSeparate(true)
  assert.equal(await page.locator('[data-role=separate-sheet] [data-method=colab]').getAttribute('aria-checked'), 'true', 'Cloud preselected from Settings')
  assert.equal(await page.locator('[data-role=separate-sheet] [data-role=advanced]').getAttribute('open'), '', 'Advanced expanded when engine details are on')
  await page.keyboard.press('Escape')
  await page.evaluate(() => { window.__weblooper.prefs.processingDefault.value = 'ask' })
  await openSeparate(true)
  assert.equal(await page.locator('[data-role=separate-sheet] [data-method=local]').getAttribute('aria-checked'), 'true', 'Ask + signed in → This computer')
  await page.keyboard.press('Escape')
  await openSeparate(false)
  assert.equal(await page.locator('[data-role=separate-sheet] [data-method=local]').getAttribute('aria-disabled'), 'true', 'signed out → This computer needs Drive')
  await page.keyboard.press('Escape')
  pass('the processing default from Settings preselects in the Separate stems sheet')

  // ---------- Routes: reload, legacy redirect, Back ----------
  await go('#/settings/practice')
  await page.reload()
  await pane().waitFor()
  assert.equal(await page.evaluate(() => location.hash), '#/settings/practice')
  assert.equal(await pane().locator('.wl-settings__pane-title').textContent(), 'Practice')
  await page.goto(`${base}#/workspace`)
  await page.waitForSelector('[data-screen=library]')
  assert.equal(await page.evaluate(() => location.hash), '#/library', 'legacy #/workspace redirects')
  await page.locator('[data-role=settings-button]').click()
  await pane().waitFor()
  await page.goBack()
  await page.waitForSelector('[data-screen=library]')
  pass('reload keeps #/settings/practice; #/workspace goes to #/library; Back from Settings returns to the Library')

  // ---------- Viewports + phone drill-in ----------
  for (const [w, h] of [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]) {
    await page.setViewportSize({ width: w, height: h })
    await go('#/settings/processing')
    await pane().waitFor()
    const m = await page.evaluate(() => ({ sx: document.documentElement.scrollWidth - document.documentElement.clientWidth, sy: document.documentElement.scrollHeight - document.documentElement.clientHeight, pane: document.querySelector('[data-role=settings-pane]').scrollWidth - document.querySelector('[data-role=settings-pane]').clientWidth }))
    assert.ok(m.sx <= 0 && m.sy <= 0 && m.pane <= 1, `fits at ${w}×${h}: ${JSON.stringify(m)}`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await go('#/settings')
  assert.equal(await pane().count(), 0, 'phone: list only')
  await page.locator('.wl-settings__item[data-section=storage]').click()
  await pane().waitFor()
  assert.equal(await page.locator('.wl-settings__nav').count(), 0, 'phone: section only')
  await page.locator('[data-action=back-settings]').click()
  await page.locator('.wl-settings__nav').waitFor()
  assert.equal(await page.evaluate(() => location.hash), '#/settings')
  pass('fits all 7 viewports; on phones the list drills into a section and Back returns')

  assert.deepEqual(errors, [], 'no page errors and no native dialogs')
  pass('no page errors and no native alert/confirm/prompt')
} finally {
  await browser.close()
}
