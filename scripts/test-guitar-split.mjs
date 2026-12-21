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
page.on('dialog', async d => { errors.push(`native ${d.type()} dialog: ${d.message()}`); await d.dismiss() })
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const channelNames = () => page.locator('[data-role=channel]').evaluateAll(els => els.map(el => el.querySelector('[data-role=channel-name]').textContent.trim()))
const channelStems = () => page.locator('[data-role=channel]').evaluateAll(els => els.map(el => el.dataset.stem))
const toMixer = async () => {
  await page.locator('[aria-label=View] [role=radio][data-value=mixer]').click()
  await page.locator('[data-role=channel]').first().waitFor()
}
try {
  await page.goto(`${base}#/library`)
  await page.waitForFunction(() => window.__weblooper?.openStemSong)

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

  // Open a split session in Practice (Mixer).
  await page.evaluate(async () => {
    const tone = (hz) => {
      const b = new AudioBuffer({ length: 44100 * 3, sampleRate: 44100, numberOfChannels: 2 })
      for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = 0.1 * Math.sin(2 * Math.PI * hz * i / 44100) }
      return b
    }
    const names = ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other']
    await window.__weblooper.openStemSong({ id: 'guitar-split-test', fileName: 'Guitar split test', duration: 3, model: 'local-bs_roformer_sw', stemNames: names },
      names.map((name, i) => ({ name, buffer: tone(220 + i * 55) })), { view: 'mixer' })
  })
  await toMixer()
  assert.deepEqual(await channelNames(), ['Drums', 'Bass', 'Lead guitar', 'Rhythm guitar', 'Piano', 'Vocals', 'Other'])
  assert.deepEqual(await channelStems(), ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other'])
  assert.equal(await page.getByRole('button', { name: 'More for Lead guitar' }).count(), 0, 'no split menu once the guitar is split')
  console.log('PASS mixer shows "Lead guitar" and "Rhythm guitar" channels (no duplicate full guitar)')

  const lead = page.locator('[data-role=channel][data-stem=guitar_lead]')
  await lead.getByRole('button', { name: 'Solo Lead guitar' }).click()
  let states = await page.evaluate(() => window.__weblooper.playback().player.getStemStates())
  assert.deepEqual(states.filter(s => s.soloed).map(s => s.name), ['guitar_lead'])
  await lead.getByRole('button', { name: 'Solo Lead guitar' }).click()
  const rhythmMute = page.locator('[data-role=channel][data-stem=guitar_rhythm]').getByRole('button', { name: 'Mute Rhythm guitar' })
  await rhythmMute.click()
  assert.equal(await rhythmMute.getAttribute('aria-pressed'), 'true')
  states = await page.evaluate(() => window.__weblooper.playback().player.getStemStates())
  assert.deepEqual(states.filter(s => s.muted).map(s => s.name), ['guitar_rhythm'])
  assert.deepEqual(states.filter(s => s.soloed).map(s => s.name), [])
  console.log('PASS lead can be soloed and rhythm muted independently')

  // No page overflow on a phone with 7 channels.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const fit = await page.evaluate(() => {
    const d = document.documentElement
    const chans = document.querySelector('[data-role=channels]')
    return { noScroll: d.scrollHeight <= innerHeight && d.scrollWidth <= innerWidth, rows: document.querySelector('[data-role=mixer]').classList.contains('wl-mixer--rows'), inside: chans.scrollWidth <= chans.clientWidth }
  })
  assert.deepEqual(fit, { noScroll: true, rows: true, inside: true }, '7-channel mixer fits a phone without page scrolling')
  console.log('PASS 7-channel mixer fits a 390×844 phone (rows) without page scrolling')

  // ---------- Split in the browser: 6-stem session → guitar ⋯ › Split into lead & rhythm ----------
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(async () => {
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
    const names = ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other']
    const stems = names.map((name, i) => ({ name, buffer: tone(220 + i * 55) }))
    window.__splitTestGuitar = stems.find(s => s.name === 'guitar').buffer
    await window.__weblooper.openStemSong({ id: 'split-browser-test', fileName: 'Split in browser test', duration: 3, stemNames: names, model: 'bs_roformer_sw (browser)' }, stems, { persist: true, view: 'mixer' })
  })
  await toMixer()
  assert.deepEqual(await channelNames(), ['Drums', 'Bass', 'Guitar', 'Piano', 'Vocals', 'Other'])
  const more = page.getByRole('button', { name: 'More for Guitar' })
  assert.equal(await more.count(), 1, 'the guitar channel offers a ⋯ menu')
  assert.equal(await page.locator('.wl-ch__more').count(), 1, 'only the guitar channel has it')
  await more.click()
  await page.locator('[role=menuitem]', { hasText: 'Split into lead & rhythm' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('[data-role=channel]')].some(el => el.dataset.stem === 'guitar_lead'), null, { timeout: 15000 })
  assert.deepEqual(await channelNames(), ['Drums', 'Bass', 'Lead guitar', 'Rhythm guitar', 'Piano', 'Vocals', 'Other'])
  assert.equal(await page.locator('.wl-ch__more').count(), 0, 'the menu disappears once split')
  console.log('PASS Split into lead & rhythm replaces the guitar channel with Lead guitar + Rhythm guitar in place')

  // Persisted: stemNames switched, lead/rhythm .pcm written, full guitar kept.
  await page.waitForFunction(async () => {
    const meta = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'split-browser-test')
    return meta?.stemNames?.includes('guitar_lead')
  }, null, { timeout: 10000 })
  await page.waitForFunction(async () => {
    const root = await navigator.storage.getDirectory()
    const dir = await (await root.getDirectoryHandle('weblooper-stems')).getDirectoryHandle('split-browser-test')
    for await (const name of dir.keys()) if (name === 'guitar_rhythm.pcm') return true
    return false
  }, null, { timeout: 10000 })
  const saved = await page.evaluate(async () => {
    const meta = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(m => m.id === 'split-browser-test')
    const root = await navigator.storage.getDirectory()
    const dir = await (await root.getDirectoryHandle('weblooper-stems')).getDirectoryHandle('split-browser-test')
    const files = []
    for await (const name of dir.keys()) files.push(name)
    return { stemNames: meta.stemNames, files: files.sort(), fullKept: (() => { const f = window.__weblooper.practice().song.fullGuitar; return !!f && Math.abs(f.getChannelData(0)[1000] - window.__splitTestGuitar.getChannelData(0)[1000]) < 1e-6 })() }
  })
  assert.deepEqual(saved.stemNames, ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other'])
  for (const f of ['guitar.pcm', 'guitar_lead.pcm', 'guitar_rhythm.pcm']) assert.ok(saved.files.includes(f), f)
  assert.equal(saved.fullKept, true, 'the full guitar is kept for tab sync')
  console.log('PASS split saved: session plays lead + rhythm, full guitar.pcm kept for tab sync')

  // Re-open the session from storage: lead/rhythm load, tab sync gets the full guitar.
  await page.evaluate(() => window.__weblooper.navigate({ name: 'library' }))
  await page.waitForSelector('[data-screen=library]')
  await page.evaluate(() => window.__weblooper.navigate({ name: 'song', id: 'split-browser-test', view: 'mixer' }))
  await page.waitForFunction(() => window.__weblooper.practice()?.song.id === 'split-browser-test', null, { timeout: 20000 })
  await page.waitForFunction(() => !!window.__weblooper.practice().song.fullGuitar, null, { timeout: 10000 })
  const reopened = await page.evaluate(async () => {
    const song = window.__weblooper.practice().song
    const g = window.__splitTestGuitar.getChannelData(0)
    const lead = song.stems.find(s => s.name === 'guitar_lead').buffer.getChannelData(0)
    return { names: song.stems.map(s => s.name), fullOk: Math.abs(song.fullGuitar.getChannelData(0)[1000] - g[1000]) < 1e-6, leadOk: Math.abs(lead[1000] - 0.3 * g[1000]) < 1e-6 }
  })
  assert.deepEqual(reopened, { names: ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other'], fullOk: true, leadOk: true })
  await toMixer()
  assert.deepEqual(await channelNames(), ['Drums', 'Bass', 'Lead guitar', 'Rhythm guitar', 'Piano', 'Vocals', 'Other'])
  console.log('PASS re-opened session keeps Lead guitar + Rhythm guitar stems (and the full guitar for tabs)')

  // ---------- After browser separation: guitar is split automatically ----------
  const auto = await page.evaluate(async () => {
    window.__weblooperTestHooks = { ...window.__weblooperTestHooks, roformerSupported: true }
    const g = new AudioBuffer({ length: 4410, sampleRate: 44100, numberOfChannels: 2 })
    g.getChannelData(0).fill(0.5)
    const names = ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other']
    const stems = names.map(name => ({ name, buffer: name === 'guitar' ? g : new AudioBuffer({ length: 4410, sampleRate: 44100, numberOfChannels: 2 }) }))
    const status = { textContent: '' }
    const split = window.__weblooper.splitGuitarAfterSeparation
    const r = await split(stems, status)
    window.__weblooperTestHooks = { ...window.__weblooperTestHooks, leadRhythmSplit: async () => { throw new Error('model download failed') } }
    const failed = await split(stems, status)
    window.__weblooperTestHooks = { ...window.__weblooperTestHooks, roformerSupported: false }
    const unsupported = await split(stems, status)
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
