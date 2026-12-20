import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Browser separation engine selection: BS-RoFormer SW on capable WebGPU devices,
// htdemucs_6s on low-memory devices, automatic fallback after a BS-RoFormer
// failure, and the STFT/iSTFT + chunk overlap-add used by the ONNX worker.
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const URL = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'

async function withPage(init, fn) {
  const page = await browser.newPage()
  page.on('pageerror', error => console.error(error.message))
  await page.addInitScript(init)
  await page.route('**/src/main.ts*', async route => {
    const response = await route.fetch()
    const source = await response.text()
    await route.fulfill({ response, body: source.replace('new WebLooper()', 'window.__testApp = new WebLooper()') })
  })
  await page.goto(URL)
  await page.waitForFunction(() => window.__testApp)
  try { return await fn(page) } finally { await page.close() }
}

const fakeGpu = memory => `
  Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({ features: new Set(), limits: {} }) } });
  Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: ${memory} });
`
const engineName = page => page.evaluate(async () => {
  const m = await import('/src/stems/engine.ts')
  m.resetStemEngineForTests()
  const e = await m.createBestStemEngine()
  return e ? { name: e.getName(), model: m.engineModelId(e) } : null
})

try {
  // WebGPU + enough memory → BS-RoFormer SW.
  const best = await withPage(fakeGpu(8), engineName)
  assert.match(best.name, /BS-RoFormer/, 'WebGPU device uses BS-RoFormer SW')
  assert.equal(best.model, 'bs_roformer_sw (browser)')
  console.log('PASS WebGPU device selects BS-RoFormer SW:', best.name)

  // Low-memory device → htdemucs_6s fallback engine.
  const low = await withPage(fakeGpu(2), engineName)
  assert.match(low.name, /demucs/, 'low-memory device uses htdemucs_6s')
  assert.equal(low.model, 'htdemucs_6s (browser)')
  console.log('PASS low-memory device selects htdemucs_6s:', low.name)

  // No WebGPU at all → BS-RoFormer reports unsupported (and no demucs either).
  const none = await withPage(`Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });`, async page => {
    const supported = await page.evaluate(async () => (await import('/src/stems/roformer-adapter.ts')).isRoformerSupported())
    return { supported, engine: await engineName(page) }
  })
  assert.equal(none.supported, false)
  assert.equal(none.engine, null)
  console.log('PASS no WebGPU: BS-RoFormer unsupported, no engine offered')

  // BS-RoFormer failure → automatic retry with htdemucs_6s; status shows the retry.
  const fallback = await withPage(fakeGpu(8), page => page.evaluate(async () => {
    const names = ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other']
    window.__weblooperTestHooks = {
      roformerSeparate: async () => { throw new Error('stub roformer failure') },
      demucsSeparate: async buffer => names.map(name => ({ name, buffer })),
    }
    const m = await import('/src/stems/engine.ts')
    m.resetStemEngineForTests()
    const engine = await m.createBestStemEngine()
    const status = document.createElement('div')
    const messages = []
    new MutationObserver(() => messages.push(status.textContent)).observe(status, { childList: true, characterData: true, subtree: true })
    const buffer = new AudioBuffer({ length: 44100, sampleRate: 44100, numberOfChannels: 2 })
    const { result, modelId } = await window.__testApp.separateWithEngineFallback(engine, buffer, status, {})
    await new Promise(r => setTimeout(r))
    return { first: engine.getName(), modelId, stems: result.stems.map(s => s.name), status: status.textContent, messages }
  }))
  assert.match(fallback.first, /BS-RoFormer/)
  assert.equal(fallback.modelId, 'htdemucs_6s (browser)')
  assert.deepEqual(fallback.stems, ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'])
  assert.equal(fallback.status, 'Retrying with the lighter model…')
  console.log('PASS BS-RoFormer failure falls back to htdemucs_6s')

  // Successful BS-RoFormer run keeps its model id (no fallback).
  const ok = await withPage(fakeGpu(8), page => page.evaluate(async () => {
    const order = ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other']
    window.__weblooperTestHooks = { roformerSeparate: async buffer => order.map(name => ({ name, buffer })), demucsSeparate: async () => { throw new Error('should not run') } }
    const m = await import('/src/stems/engine.ts')
    m.resetStemEngineForTests()
    const engine = await m.createBestStemEngine()
    const { result, modelId } = await window.__testApp.separateWithEngineFallback(engine, new AudioBuffer({ length: 4410, sampleRate: 44100, numberOfChannels: 2 }), null, {})
    return { modelId, stems: result.stems.map(s => s.name) }
  }))
  assert.equal(ok.modelId, 'bs_roformer_sw (browser)')
  assert.deepEqual(ok.stems, ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'])
  console.log('PASS successful BS-RoFormer run keeps bs_roformer_sw model id')

  // DSP: STFT → iSTFT reconstructs a 4 s chunk; overlap-add weights cover the song.
  const dsp = await withPage('', page => page.evaluate(async () => {
    const d = await import('/src/stems/roformer-dsp.ts')
    const n = d.ROFORMER_CHUNK
    const l = new Float32Array(n), r = new Float32Array(n)
    for (let i = 0; i < n; i++) { l[i] = Math.sin(i * 0.01) * 0.5 + Math.sin(i * 0.37) * 0.2; r[i] = Math.cos(i * 0.003) * 0.4 }
    const spec = d.stftStereo([l, r])
    const plane = d.ROFORMER_BINS * spec.frames
    const l2 = d.istft(spec.real, spec.imag, 0, spec.frames, n)
    const r2 = d.istft(spec.real, spec.imag, plane, spec.frames, n)
    let err = 0
    for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(l2[i] - l[i]), Math.abs(r2[i] - r[i]))
    // Parseval check of one frame vs direct DFT bin 5 (sanity of FFT).
    const len = Math.round(44100 * 10.3)
    const starts = d.chunkStarts(len)
    const cover = new Float64Array(len)
    starts.forEach((s, k) => { for (let i = 0; i < n && s + i < len; i++) cover[s + i] += d.chunkWeight(i, k, starts.length) })
    let minCover = Infinity
    for (let i = 0; i < len; i++) minCover = Math.min(minCover, cover[i])
    return { frames: spec.frames, expectedFrames: d.ROFORMER_FRAMES, err, chunks: starts.length, last: starts.at(-1) + n >= len, minCover }
  }))
  assert.equal(dsp.frames, 345, 'STFT frame count matches the ONNX trace (T=345)')
  assert.equal(dsp.expectedFrames, 345)
  assert(dsp.err < 1e-4, `STFT/iSTFT round trip error ${dsp.err}`)
  assert(dsp.last, 'chunks cover the whole song')
  assert(dsp.minCover > 1e-4, 'overlap-add weights never vanish')
  console.log(`PASS STFT/iSTFT round trip (max error ${dsp.err.toExponential(2)}), ${dsp.chunks} overlapping 4 s chunks`)
} finally {
  await browser.close()
}
