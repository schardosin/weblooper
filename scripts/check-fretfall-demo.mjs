// Dev check (not part of npm test): the fretfall fork's demo build plays its Drums part on the 3D highway.
// Build the fork first: cd ../fretfall-player && DEMO=1 npm run build. FRETFALL_DIST overrides where its dist/ is.
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright'

const DIST = process.env.FRETFALL_DIST || '/Users/I851355/Projects/fretfall-player/dist'
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.atex': 'text/plain', '.json': 'application/json' }
const server = http.createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html'
  try {
    const body = await readFile(join(DIST, path))
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream' }).end(body)
  } catch { res.writeHead(404).end() }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE, args: ['--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()) })
const pass = m => console.log(`PASS ${m}`)
try {
  await page.goto(url)
  await page.locator('#welcomeDemo').click() // the demo's front door: play its song
  await page.waitForFunction(() => window.fretfall?.parts?.length >= 3, null, { timeout: 60000 })
  // alphaTab builds the song again once it has drawn the score (a new tick cache), which starts it over on its default
  // part: wait until that has settled before choosing one
  await page.evaluate(() => new Promise((done) => {
    let quiet = setTimeout(done, 2500)
    addEventListener('fretfall:song', () => { clearTimeout(quiet); quiet = setTimeout(done, 2500) })
  }))
  const parts = await page.evaluate(() => window.fretfall.parts)
  const drums = parts.indexOf('Drums'), guitar = parts.indexOf('Guitar')
  assert.ok(drums >= 0 && guitar >= 0, `the demo has Guitar and Drums parts: ${parts}`)
  assert.equal(await page.evaluate(() => window.fretfall.part), guitar, 'it starts on the guitar, not the drums')
  pass(`the demo's parts: ${parts.join(', ')}; it opens on the guitar`)

  const views = () => page.evaluate(() => [...document.querySelectorAll('#view button')].map(b => [b.value, b.disabled]))
  const canvasHash = () => page.evaluate(() => {
    const d = document.querySelector('canvas').toDataURL()
    let h = 0
    for (let i = 0; i < d.length; i += 7) h = (h * 31 + d.charCodeAt(i)) | 0
    return h
  })
  const guitarFrame = await canvasHash()
  await page.evaluate(i => { window.fretfall.part = i }, drums)
  await page.waitForFunction(() => document.documentElement.classList.contains('drums'))
  assert.deepEqual(await views(), [['highway', false], ['tablature', true], ['notation', true], ['piano', true]], 'only the highway for a drum part')
  assert.equal(await page.evaluate(() => window.fretfall.view), 'highway')
  pass('a drum part locks the view to the highway: tablature, notation and piano are disabled')

  await page.evaluate(() => { window.fretfall.muted = true; window.fretfall.playing = true })
  await page.waitForFunction(() => window.fretfall.playing, null, { timeout: 15000 })
  await page.waitForTimeout(1500)
  const a = await canvasHash()
  await page.waitForTimeout(600)
  const b = await canvasHash()
  assert.notEqual(a, b, 'the drum highway animates while playing')
  assert.notEqual(a, guitarFrame, 'the drum highway is not the guitar\'s')
  await page.screenshot({ path: '/tmp/fretfall-drums-demo.png' })
  await page.evaluate(() => { window.fretfall.playing = false })
  await page.waitForTimeout(400)
  const still = await canvasHash()
  await page.waitForTimeout(600)
  assert.equal(await canvasHash(), still, 'paused, the kit holds still')
  pass('the drum part plays on the highway (the frame changes as the notes fall) and holds still when paused; screenshot in /tmp/fretfall-drums-demo.png')

  await page.evaluate(i => { window.fretfall.part = i }, guitar)
  await page.waitForFunction(() => !document.documentElement.classList.contains('drums'))
  assert.ok((await views()).every(([, disabled]) => !disabled), 'every view is back for the guitar')
  pass('back on the guitar the drum lock is gone and every view is available')

  assert.deepEqual(errors, [], 'no page errors')
  pass('no page or console errors')
} finally {
  await browser.close()
  server.close()
}
