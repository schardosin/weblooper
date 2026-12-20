// Real-model check (downloads the 337 MB checkpoint once, then cached):
// Mel-Band RoFormer Lead/Rhythm Guitar running in the browser (ONNX Runtime
// Web, WebGPU) must match the PyTorch reference on a real guitar chunk, and
// lead + rhythm must sum back to the guitar.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium } from 'playwright'

// The fixture is a 3 s clip of a real (copyrighted) guitar stem, so it is not
// committed. Create it with cli/weblooper-stems/tools/export_lead_rhythm_onnx.py.
const fixtureUrl = new URL('./fixtures/guitar-lead-rhythm-chunk.f32', import.meta.url)
if (!fs.existsSync(fixtureUrl)) {
  console.log('SKIP lead/rhythm model check: scripts/fixtures/guitar-lead-rhythm-chunk.f32 not present (generate it locally)')
  process.exit(0)
}
const fixture = new Float32Array(fs.readFileSync(fixtureUrl).buffer.slice(0))
const N = 132300
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE, args: ['--enable-unsafe-webgpu'] })
const page = await browser.newPage()
page.on('pageerror', e => console.error(e.message))
try {
  await page.goto(process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/')
  const r = await page.evaluate(async ({ arr, N }) => {
    const a = new Float32Array(arr)
    const m = await import('/src/stems/lead-rhythm-adapter.ts')
    const guitar = new AudioBuffer({ length: N, sampleRate: 44100, numberOfChannels: 2 })
    guitar.copyToChannel(a.slice(0, N), 0)
    guitar.copyToChannel(a.slice(N, 2 * N), 1)
    const t = performance.now()
    const out = await m.splitGuitarLeadRhythm(guitar)
    const ms = performance.now() - t
    let err = 0, ref = 0, sumErr = 0
    for (let c = 0; c < 2; c++) {
      const lead = out.lead.getChannelData(c), rhythm = out.rhythm.getChannelData(c), g = guitar.getChannelData(c)
      const want = a.subarray((2 + c) * N, (3 + c) * N)
      for (let i = 0; i < N; i++) { err += (lead[i] - want[i]) ** 2; ref += want[i] ** 2; sumErr = Math.max(sumErr, Math.abs(lead[i] + rhythm[i] - g[i])) }
    }
    return { snr: 10 * Math.log10(ref / err), sumErr, ms, webgpu: !!navigator.gpu }
  }, { arr: Array.from(fixture), N })
  console.log(`lead vs PyTorch: ${r.snr.toFixed(1)} dB SNR, lead+rhythm residual ${r.sumErr.toExponential(1)}, ${Math.round(r.ms)} ms (WebGPU ${r.webgpu})`)
  assert.ok(r.snr > 40, `browser lead matches PyTorch (> 40 dB, got ${r.snr.toFixed(1)})`)
  assert.ok(r.sumErr < 1e-5, 'lead + rhythm = guitar')
  console.log('PASS browser lead/rhythm model matches PyTorch on a real guitar chunk')
} finally {
  await browser.close()
}
