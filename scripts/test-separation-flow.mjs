import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Manual audio import → Separate stems sheet → Browser separation (stubbed
// models) → progress in Activity → Open goes to the song's Mixer view.
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const errors = []
const pass = m => console.log(`PASS ${m}`)

// 3 s 16-bit mono WAV, 440 Hz.
function wav(seconds = 3, rate = 8000) {
  const n = seconds * rate
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF'); buf.writeUInt32LE(buf.length - 8, 4); buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2)
  return buf
}

async function newPage(init) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.route(/youtube\.com\/iframe_api|i\.ytimg\.com/, r => r.fulfill({ status: 404, body: '' }))
  await context.addInitScript(init)
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('dialog', async d => { errors.push(`native ${d.type()} dialog: ${d.message()}`); await d.dismiss() })
  await page.goto(`${base}#/library`)
  await page.evaluate(() => { localStorage.removeItem('weblooper_stem_sessions_v1'); localStorage.removeItem('weblooper_processing_default') })
  await page.reload()
  await page.waitForSelector('[data-screen=library]')
  return page
}

async function chooseFile(page, name = 'My riff.wav') {
  await page.locator('[data-action=add-song]').first().click()
  await page.locator('[data-role=add-song-sheet]').waitFor()
  await page.locator('input[data-role=file-input]').setInputFiles({ name, mimeType: 'audio/wav', buffer: wav() })
  await page.locator('[data-role=separate-sheet]').waitFor()
  await page.waitForSelector('[data-role=separate-sheet] [data-method=browser]')
}

try {
  // ---------- Capable browser (stubbed models) ----------
  const page = await newPage(`
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({ features: new Set(), limits: {} }) } });
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 8 });
    window.__weblooperTestHooks = {
      roformerSupported: true,
      roformerSeparate: async buffer => {
        await new Promise(r => setTimeout(r, 400));
        return ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'].map(name => ({ name, buffer }));
      },
      leadRhythmSplit: async guitar => ({ lead: guitar, rhythm: guitar }),
    };
  `)
  await chooseFile(page)
  const sheet = page.locator('[data-role=separate-sheet]')
  assert.match(await sheet.textContent(), /My riff\.wav/)
  assert.match(await sheet.textContent(), /Splits the song into drums, bass, guitar \(lead \+ rhythm\), piano, vocals and other\./)
  const local = sheet.locator('[data-method=local]')
  assert.equal(await local.getAttribute('aria-disabled'), 'true', 'This computer unavailable (file source, signed out)')
  assert.equal(await sheet.locator('[data-method=colab]').getAttribute('aria-disabled'), 'true')
  assert.equal(await sheet.locator('[data-method=browser]').getAttribute('aria-checked'), 'true', 'Browser preselected')
  assert.match(await sheet.locator('[data-method=browser]').textContent(), /about 1 minute/)
  await local.click({ force: true })
  assert.equal(await sheet.locator('[data-method=browser]').getAttribute('aria-checked'), 'true', 'disabled choice cannot be selected')
  await sheet.locator('[data-role=advanced] summary').click()
  const adv = await sheet.locator('[data-role=advanced]').textContent()
  assert.ok(adv.includes('BS-RoFormer SW') && adv.includes('htdemucs_6s') && adv.includes('Mel-Band RoFormer'), adv)
  pass('Add song → audio file opens Separate stems: Browser preselected, This computer/Cloud explain why they are unavailable, Advanced shows engines')

  await sheet.locator('[data-action=separate]').click()
  await sheet.waitFor({ state: 'detached' })
  const activity = page.locator('[data-role=activity-button]')
  await activity.waitFor()
  await page.waitForSelector('.wl-toast:has-text("Separating “My riff.wav”")')
  await activity.click()
  const job = page.locator('[data-role=job][data-kind=separate-browser]')
  await job.waitFor()
  await page.waitForFunction(() => document.querySelector('[data-role=job][data-kind=separate-browser]')?.dataset.status === 'done', null, { timeout: 30000 })
  await page.waitForSelector('.wl-toast:has-text("“My riff.wav” is ready")')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1') || '[]').find(s => s.fileName === 'My riff.wav'))
  assert.ok(saved, 'session saved')
  assert.deepEqual(saved.stemNames, ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other'], 'guitar split into lead + rhythm')
  assert.equal(saved.model, 'bs_roformer_sw (browser)')
  await job.locator('[data-action=open]').click()
  await page.waitForFunction(id => location.hash === `#/song/${id}/mixer`, saved.id)
  pass('Separate runs as a job in Activity (progress → done), toasts “is ready”, saves lead/rhythm stems; Open goes to #/song/<id>/mixer')

  // The new song appears in the Library with Stems.
  await page.evaluate(() => { location.hash = '#/library' })
  await page.waitForSelector(`[data-song-id="${saved.id}"]`)
  assert.ok((await page.locator(`[data-song-id="${saved.id}"] .wl-badge`).allTextContents()).includes('Stems'))
  pass('separated song shows in the Library with the Stems badge')

  // Processing default from Settings preselects in the sheet (Browser stays the only option for files).
  await page.evaluate(() => localStorage.setItem('weblooper_processing_default', 'colab'))
  await page.reload()
  await page.waitForSelector('[data-screen=library]')
  await chooseFile(page, 'Another.wav')
  assert.equal(await page.locator('[data-role=separate-sheet] [data-method=browser]').getAttribute('aria-checked'), 'true', 'files fall back to Browser even when Cloud is the default')
  await page.locator('[data-role=separate-sheet] [data-action=cancel]').click()
  await page.context().close()

  // ---------- Unreadable file ----------
  const bad = await newPage('')
  await bad.locator('[data-action=add-song]').first().click()
  await bad.locator('input[data-role=file-input]').setInputFiles({ name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not audio at all') })
  await bad.locator('[data-role=file-error]').waitFor()
  assert.match(await bad.locator('[data-role=file-error]').textContent(), /Couldn’t read this file\. Try MP3, WAV, FLAC or M4A\./)
  pass('an unreadable file shows an inline error in the Add song sheet')
  await bad.context().close()

  // ---------- No WebGPU ----------
  const nogpu = await newPage(`
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
    window.__weblooperTestHooks = { roformerSupported: false };
  `)
  await chooseFile(nogpu)
  const b = nogpu.locator('[data-role=separate-sheet] [data-method=browser]')
  assert.equal(await b.getAttribute('aria-disabled'), 'true', 'Browser disabled without WebGPU')
  assert.match(await b.locator('[data-role=method-reason]').textContent(), /WebGPU/)
  assert.equal(await nogpu.locator('[data-role=separate-sheet] [data-action=separate]').isDisabled(), true, 'nothing to start')
  pass('without WebGPU, Browser is disabled and says why')
  await nogpu.context().close()

  assert.deepEqual(errors, [], 'no page errors and no native dialogs')
  pass('no page errors and no native alert/confirm/prompt')
} finally {
  await browser.close()
}
