// Live check: a stem session whose guitar was split into lead + rhythm
// (Mel-Band RoFormer Lead/Rhythm, CLI/Colab) opens with "Lead guitar" and
// "Rhythm guitar" mixer rows that can be soloed/muted on their own, and the
// tab aligner gets lead + rhythm summed as "the guitar".
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const browser = await chromium.launch({ channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE || undefined })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
await page.route('**/src/main.ts*', async route => {
  const response = await route.fetch()
  const source = await response.text()
  await route.fulfill({ response, body: source.replace('new WebLooper()', 'window.__testApp = new WebLooper()') })
})
try {
  await page.goto(process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/')
  await page.waitForFunction(() => window.__testApp)

  // Pure helpers.
  const helpers = await page.evaluate(async () => {
    const m = await import('/src/stems/guitar-split.ts')
    const t = await import('/src/stems/types.ts')
    const mk = (v, n = 4) => { const b = new AudioBuffer({ length: n, sampleRate: 44100, numberOfChannels: 2 }); b.getChannelData(0).fill(v); b.getChannelData(1).fill(v); return b }
    const sum = m.sumAudioBuffers([mk(0.25), mk(0.5)])
    const full = mk(0.9)
    return {
      split: m.hasGuitarSplit(['drums', 'guitar_lead', 'guitar_rhythm']),
      notSplit: m.hasGuitarSplit(['drums', 'guitar', 'guitar_lead']),
      sum: [...sum.getChannelData(0)],
      prefersFull: m.guitarStemForTabs([{ name: 'guitar', buffer: full }, { name: 'guitar_lead', buffer: mk(0.1) }]).getChannelData(0)[0],
      fromSplit: m.guitarStemForTabs([{ name: 'guitar_lead', buffer: mk(0.25) }, { name: 'guitar_rhythm', buffer: mk(0.5) }]).getChannelData(1)[0],
      labels: ['guitar_lead', 'guitar_rhythm', 'drums'].map(t.stemDisplayName),
    }
  })
  assert.equal(helpers.split, true)
  assert.equal(helpers.notSplit, false)
  assert.deepEqual(helpers.sum, [0.75, 0.75, 0.75, 0.75])
  assert.ok(Math.abs(helpers.prefersFull - 0.9) < 1e-6, 'tab sync uses the full guitar stem when present')
  assert.ok(Math.abs(helpers.fromSplit - 0.75) < 1e-6, 'tab sync uses lead + rhythm summed for split sessions')
  assert.deepEqual(helpers.labels, ['Lead guitar', 'Rhythm guitar', 'drums'])
  console.log('PASS guitar split helpers (detect, sum, tab-sync source, labels)')

  // Open a split session in stem practice.
  await page.evaluate(async () => {
    const app = window.__testApp
    app.navigateToWorkspace()
    const tone = (hz) => {
      const b = new AudioBuffer({ length: 44100 * 3, sampleRate: 44100, numberOfChannels: 2 })
      for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = 0.1 * Math.sin(2 * Math.PI * hz * i / 44100) }
      return b
    }
    const names = ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other']
    await app.enterStemPracticeWithRealStems({ fileName: 'Guitar split test', duration: 3 },
      names.map((name, i) => ({ name, buffer: tone(220 + i * 55) })),
      { id: 'guitar-split-test', fileName: 'Guitar split test', duration: 3, createdAt: Date.now(), model: 'local-bs_roformer_sw', stemNames: names })
  })
  await page.locator('#stem-tab-mixer').click()
  const rows = await page.locator('#stem-rows > div').evaluateAll(els => els.map(el => el.querySelector('div').textContent.trim()))
  assert.deepEqual(rows, ['drums', 'bass', 'Lead guitar', 'Rhythm guitar', 'piano', 'vocals', 'other'])
  console.log('PASS mixer shows "Lead guitar" and "Rhythm guitar" rows (no duplicate full guitar)')

  const leadRow = page.locator('#stem-rows > div', { hasText: 'Lead guitar' })
  await leadRow.locator('[data-action="solo"]').click()
  let states = await page.evaluate(() => window.__weblooperStemPlayer?.getStemStates?.() ?? null)
  if (!states) {
    // Fall back to reading button state from the DOM.
    states = await page.locator('#stem-rows > div').evaluateAll(els => els.map(el => ({ name: el.querySelector('div').textContent.trim(), soloed: el.querySelector('[data-action="solo"]').classList.contains('bg-emerald-500') })))
    assert.deepEqual(states.filter(s => s.soloed).map(s => s.name), ['Lead guitar'])
  } else {
    assert.deepEqual(states.filter(s => s.soloed).map(s => s.name), ['guitar_lead'])
  }
  await leadRow.locator('[data-action="solo"]').click()
  const rhythmRow = page.locator('#stem-rows > div', { hasText: 'Rhythm guitar' })
  await rhythmRow.locator('[data-action="mute"]').click()
  assert.ok(await rhythmRow.locator('[data-action="mute"]').evaluate(el => el.classList.contains('bg-rose-500/80')))
  console.log('PASS lead can be soloed and rhythm muted independently')

  // No page overflow on a phone with 7 mixer rows.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const noScroll = await page.evaluate(() => { const a = document.querySelector('#stem-practice-area'); return a.scrollHeight === a.clientHeight && a.scrollWidth === a.clientWidth })
  assert.equal(noScroll, true, '7-stem mixer fits a phone without page scrolling')
  console.log('PASS 7-stem mixer fits a 390×844 phone without page scrolling')

  // ---------- Split in the browser: 6-stem session → SPLIT on the guitar row ----------
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(async () => {
    document.getElementById('exit-stem-real')?.click()
    const app = window.__testApp
    const tone = (hz, amp = 0.1) => {
      const b = new AudioBuffer({ length: 44100 * 3, sampleRate: 44100, numberOfChannels: 2 })
      for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = amp * Math.sin(2 * Math.PI * hz * i / 44100) }
      return b
    }
    // Stub the model: lead = 30 % of the guitar, rhythm = the rest.
    window.__weblooperTestHooks = {
      leadRhythmSplit: async (g) => {
        const mk = (k) => { const b = new AudioBuffer({ length: g.length, sampleRate: g.sampleRate, numberOfChannels: 2 }); for (let c = 0; c < 2; c++) { const s = g.getChannelData(Math.min(c, g.numberOfChannels - 1)), d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = s[i] * k } return b }
        await new Promise(r => setTimeout(r, 100))
        return { lead: mk(0.3), rhythm: mk(0.7) }
      },
    }
    const { saveStemSession } = await import('/src/stems/persistence.ts')
    const names = ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other']
    const stems = names.map((name, i) => ({ name, buffer: tone(220 + i * 55) }))
    const id = await saveStemSession({ fileName: 'Split in browser test', duration: 3, stemNames: names, model: 'bs_roformer_sw (browser)' }, stems, 'split-browser-test')
    const meta = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === id)
    window.__splitTestGuitar = stems.find(s => s.name === 'guitar').buffer
    await app.enterStemPracticeWithRealStems({ fileName: 'Split in browser test', duration: 3 }, stems, meta)
  })
  await page.locator('#stem-tab-mixer').click()
  const before = await page.locator('#stem-rows > div').evaluateAll(els => els.map(el => el.querySelector('div').textContent.trim()))
  assert.deepEqual(before, ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'])
  const splitBtn = page.locator('#stem-rows > div', { hasText: /^\s*guitar/ }).locator('[data-action="split-guitar"]')
  assert.equal(await splitBtn.count(), 1, 'guitar row offers SPLIT')
  assert.equal(await page.locator('[data-action="split-guitar"]').count(), 1, 'only the guitar row has SPLIT')
  await splitBtn.click()
  await page.waitForFunction(() => [...document.querySelectorAll('#stem-rows > div > div:first-child')].some(el => el.textContent.trim() === 'Lead guitar'), null, { timeout: 15000 })
  const after = await page.locator('#stem-rows > div').evaluateAll(els => els.map(el => el.querySelector('div').textContent.trim()))
  assert.deepEqual(after, ['drums', 'bass', 'Lead guitar', 'Rhythm guitar', 'piano', 'vocals', 'other'])
  assert.equal(await page.locator('[data-action="split-guitar"]').count(), 0, 'SPLIT disappears once split')
  console.log('PASS SPLIT on the guitar row replaces it with Lead guitar + Rhythm guitar in place')

  // Persisted: stemNames switched, lead/rhythm .pcm written, full guitar kept.
  await page.waitForFunction(async () => {
    const meta = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'split-browser-test')
    return meta?.stemNames?.includes('guitar_lead')
  }, null, { timeout: 10000 })
  const saved = await page.evaluate(async () => {
    const meta = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'split-browser-test')
    const root = await navigator.storage.getDirectory()
    const dir = await (await root.getDirectoryHandle('weblooper-stems')).getDirectoryHandle('split-browser-test')
    const files = []
    for await (const name of dir.keys()) files.push(name)
    return { stemNames: meta.stemNames, files: files.sort() }
  })
  assert.deepEqual(saved.stemNames, ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other'])
  for (const f of ['guitar.pcm', 'guitar_lead.pcm', 'guitar_rhythm.pcm']) assert.ok(saved.files.includes(f), f)
  console.log('PASS split saved: session plays lead + rhythm, full guitar.pcm kept for tab sync')

  // Re-open the session from storage: lead/rhythm load, tab sync gets the full guitar.
  const reopened = await page.evaluate(async () => {
    document.getElementById('exit-stem-real')?.click()
    const { loadStemSession, loadSessionStemPcm } = await import('/src/stems/persistence.ts')
    const loaded = await loadStemSession('split-browser-test')
    const full = await loadSessionStemPcm('split-browser-test', 'guitar')
    const lead = loaded.stems.find(s => s.name === 'guitar_lead').buffer.getChannelData(0)
    const g = window.__splitTestGuitar.getChannelData(0)
    await window.__testApp.enterStemPracticeWithRealStems({ fileName: 'Split in browser test', duration: 3 }, loaded.stems, loaded.meta)
    return { names: loaded.stems.map(s => s.name), fullOk: !!full && Math.abs(full.getChannelData(0)[1000] - g[1000]) < 1e-6, leadOk: Math.abs(lead[1000] - 0.3 * g[1000]) < 1e-6 }
  })
  assert.deepEqual(reopened, { names: ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other'], fullOk: true, leadOk: true })
  await page.locator('#stem-tab-mixer').click()
  const rowsAgain = await page.locator('#stem-rows > div').evaluateAll(els => els.map(el => el.querySelector('div').textContent.trim()))
  assert.deepEqual(rowsAgain, ['drums', 'bass', 'Lead guitar', 'Rhythm guitar', 'piano', 'vocals', 'other'])
  console.log('PASS re-opened session keeps Lead guitar + Rhythm guitar stems')

  // ---------- After browser separation: guitar is split automatically ----------
  const auto = await page.evaluate(async () => {
    document.getElementById('exit-stem-real')?.click()
    window.__weblooperTestHooks = {
      ...window.__weblooperTestHooks,
      roformerSupported: true,
    }
    const g = new AudioBuffer({ length: 4410, sampleRate: 44100, numberOfChannels: 2 })
    g.getChannelData(0).fill(0.5)
    const names = ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other']
    const stems = names.map(name => ({ name, buffer: name === 'guitar' ? g : new AudioBuffer({ length: 4410, sampleRate: 44100, numberOfChannels: 2 }) }))
    const status = document.createElement('div')
    const r = await window.__testApp.splitGuitarAfterSeparation(stems, status)
    window.__weblooperTestHooks = { ...window.__weblooperTestHooks, leadRhythmSplit: async () => { throw new Error('model download failed') } }
    const failed = await window.__testApp.splitGuitarAfterSeparation(stems, status)
    window.__weblooperTestHooks = { ...window.__weblooperTestHooks, roformerSupported: false }
    const unsupported = await window.__testApp.splitGuitarAfterSeparation(stems, status)
    return {
      play: r.play.map(s => s.name), extra: r.extra.map(s => s.name), lead0: r.play.find(s => s.name === 'guitar_lead').buffer.getChannelData(0)[0],
      failedPlay: failed.play.map(s => s.name), failedExtra: failed.extra.length,
      unsupportedPlay: unsupported.play.map(s => s.name),
    }
  })
  assert.deepEqual(auto.play, ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other'])
  assert.deepEqual(auto.extra, ['guitar'])
  assert.ok(Math.abs(auto.lead0 - 0.15) < 1e-6)
  assert.deepEqual(auto.failedPlay, ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'], 'split failure keeps the six stems')
  assert.equal(auto.failedExtra, 0)
  assert.deepEqual(auto.unsupportedPlay, ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'], 'no WebGPU: no automatic split')
  console.log('PASS browser separation splits the guitar automatically (falls back to six stems on failure / without WebGPU)')

  assert.deepEqual(errors, [])
  console.log('ALL PASS')
} finally {
  await browser.close()
}
