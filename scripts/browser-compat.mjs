// Production-build smoke tests using raw CDP, including a real Chromium 95 engine.
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdir, stat, rm, mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve, join, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const CACHE = join(ROOT, '.browser-compat.local')
process.env.PLAYWRIGHT_BROWSERS_PATH = join(CACHE, 'current')
const REVISION = '916288'
const EXPECTED_OLD_MAJOR = 95
const MODE = { BASELINE: 'baseline', NORMAL: 'normal' }
const PLATFORMS = {
  'darwin-arm64': { folder: 'Mac_Arm', archive: 'chrome-mac.zip', executable: 'chrome-mac/Chromium.app/Contents/MacOS/Chromium' },
  'linux-x64': { folder: 'Linux_x64', archive: 'chrome-linux.zip', executable: 'chrome-linux/chrome' },
}
const TIMEOUT = 30000
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const hash = (bytes, algorithm = 'sha256', encoding = 'hex') => createHash(algorithm).update(bytes).digest(encoding)
const args = process.argv.slice(2)
// Without --base, serve dist/ at whatever base it was built for
// (GITHUB_PAGES=true builds use /weblooper/, plain builds use /).
async function detectBase() {
  try { return (await readFile(join(ROOT, 'dist/index.html'), 'utf8')).includes('/weblooper/assets/') ? '/weblooper/' : '/' } catch { return '/weblooper/' }
}
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : await detectBase()
const mode = args.includes('--baseline') ? MODE.BASELINE : MODE.NORMAL
const artifactPrefix = mode === MODE.BASELINE ? mode : `${mode}-${base === '/' ? 'root' : 'pages'}`
assert(base?.startsWith('/') && base.endsWith('/'), '--base must start and end with /')

async function executablePaths() {
  const platform = PLATFORMS[`${process.platform}-${process.arch}`]
  assert(platform || process.env.CHROMIUM95_EXECUTABLE, 'Unsupported platform: provide CHROMIUM95_EXECUTABLE')
  const { chromium } = await import('playwright')
  return {
    old: process.env.CHROMIUM95_EXECUTABLE || join(CACHE, REVISION, platform.executable),
    current: process.env.CURRENT_CHROMIUM_EXECUTABLE || chromium.executablePath(),
  }
}

async function setupBrowsers() {
  await mkdir(CACHE, { recursive: true })
  if (!process.env.CURRENT_CHROMIUM_EXECUTABLE) {
    execFileSync(process.execPath, [join(ROOT, 'node_modules/playwright/cli.js'), 'install', 'chromium'], { stdio: 'inherit', timeout: 300000 })
  }
  const paths = await executablePaths()
  if (!process.env.CHROMIUM95_EXECUTABLE) {
    const platform = PLATFORMS[`${process.platform}-${process.arch}`]
    const object = `${platform.folder}/${REVISION}/${platform.archive}`
    const url = `https://storage.googleapis.com/chromium-browser-snapshots/${object}`
    const metadataURL = `https://storage.googleapis.com/storage/v1/b/chromium-browser-snapshots/o/${encodeURIComponent(object)}`
    const dir = join(CACHE, REVISION)
    await mkdir(dir, { recursive: true })
    const archive = join(dir, platform.archive)
    const metadataResponse = await fetch(metadataURL, { signal: AbortSignal.timeout(TIMEOUT) })
    assert(metadataResponse.ok, `Archive metadata: ${metadataResponse.status}`)
    const metadata = await metadataResponse.json()
    let bytes
    try { bytes = await readFile(archive) } catch { /* first setup */ }
    if (!bytes || hash(bytes, 'md5', 'base64') !== metadata.md5Hash) {
      console.log(`Downloading historical browser: ${url}`)
      const response = await fetch(url, { signal: AbortSignal.timeout(300000) })
      assert(response.ok, `Archive download: ${response.status}`)
      bytes = Buffer.from(await response.arrayBuffer())
      assert.equal(hash(bytes, 'md5', 'base64'), metadata.md5Hash, 'Upstream archive integrity')
      assert.equal(String(bytes.length), metadata.size, 'Archive size')
      await writeFile(archive, bytes)
    }
    execFileSync('unzip', ['-q', '-o', archive, '-d', dir], { timeout: 60000 })
    const version = execFileSync(paths.old, ['--version'], { encoding: 'utf8', timeout: TIMEOUT }).trim()
    assert.match(version, /Chromium 95\./)
    await writeFile(join(dir, 'provision.json'), JSON.stringify({ url, revision: REVISION, md5Hash: metadata.md5Hash, sha256: hash(bytes), version }, null, 2))
  }
  for (const path of Object.values(paths)) await stat(path)
  console.log('Browser setup ready:', paths)
}

async function startStaticServer(basePath) {
  const dist = join(ROOT, 'dist')
  const requests = []
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm' }
  const server = http.createServer(async (req, res) => {
    let status = 200
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      assert(pathname.startsWith(basePath))
      const file = resolve(dist, pathname.slice(basePath.length) || 'index.html')
      assert(file.startsWith(dist + sep))
      const bytes = await readFile(file)
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
      res.end(bytes)
    } catch {
      status = 404
      res.writeHead(status).end('Not found')
    }
    requests.push({ url: req.url, status })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}${basePath}`, requests, close: () => new Promise(resolve => server.close(resolve)) }
}

async function launchBrowser(executable, old) {
  await stat(executable)
  const profile = await mkdtemp(join(CACHE, 'profile-'))
  const browser = spawn(executable, [old ? '--headless' : '--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const exited = new Promise(resolve => browser.once('exit', resolve))
  const stop = async () => {
    if (browser.exitCode === null && browser.signalCode === null) {
      browser.kill('SIGTERM')
      await Promise.race([exited, sleep(3000)])
      if (browser.exitCode === null && browser.signalCode === null) { browser.kill('SIGKILL'); await exited }
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Browser launch timed out: ${output}`)), TIMEOUT)
      const consume = data => {
        output += data.toString()
        const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/)
        if (match) { clearTimeout(timer); resolve(match[1]) }
      }
      browser.stdout.on('data', consume)
      browser.stderr.on('data', consume)
      browser.once('error', error => { clearTimeout(timer); reject(error) })
      browser.once('exit', code => { clearTimeout(timer); reject(new Error(`Browser exited (${code}): ${output}`)) })
    })
    return { endpoint, stop }
  } catch (error) { await stop(); throw error }
}

async function connectCDP(endpoint) {
  const socket = new WebSocket(endpoint)
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
  let id = 0
  const pending = new Map()
  const listeners = new Map()
  socket.on('message', bytes => {
    const message = JSON.parse(bytes.toString())
    if (process.env.DEBUG_CDP) console.log('CDP', message.id || message.method, message.sessionId || '', message.error || '')
    if (message.id) {
      const call = pending.get(message.id)
      if (!call) return
      pending.delete(message.id)
      clearTimeout(call.timer)
      message.error ? call.reject(new Error(JSON.stringify(message.error))) : call.resolve(message.result)
    } else {
      for (const fn of listeners.get(message.method) || []) fn(message.params, message.sessionId)
    }
  })
  socket.on('close', () => {
    for (const call of pending.values()) { clearTimeout(call.timer); call.reject(new Error('CDP closed')) }
    pending.clear()
  })
  return {
    send(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        const current = ++id
        const timer = setTimeout(() => { pending.delete(current); reject(new Error(`CDP timeout: ${method}`)) }, TIMEOUT)
        pending.set(current, { resolve, reject, timer })
        socket.send(JSON.stringify({ id: current, method, params, ...(sessionId ? { sessionId } : {}) }))
      })
    },
    on(method, fn) { const list = listeners.get(method) || []; list.push(fn); listeners.set(method, list) },
    close() { socket.close() },
  }
}

// Production build smoke test of the app on one engine and viewport:
// landing, Library empty state, Add song sheet (focus trap), Settings › About,
// design tokens, the solid material fallback, the focus ring and compatible CSS.
async function runSmoke(executable, old, site, viewport) {
  const launched = await launchBrowser(executable, old)
  let cdp
  const evidence = { engine: old ? 'chromium95' : 'current', base, build: hash(await readFile(join(ROOT, 'dist/index.html'))), node: process.version, platform: `${process.platform}-${process.arch}`, executable, sha256: hash(await readFile(executable)), viewport, mode, externalServices: 'Scripts replaced with empty responses; third-party media/auth not tested', assertions: [] }
  try {
    cdp = await connectCDP(launched.endpoint)
    evidence.version = await cdp.send('Browser.getVersion')
    const major = Number(evidence.version.product.match(/\/(\d+)\./)?.[1])
    assert(old ? major === EXPECTED_OLD_MAJOR : major > EXPECTED_OLD_MAJOR, `Wrong browser version: ${evidence.version.product}`)
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (method, params) => cdp.send(method, params, sessionId)
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
      return result.result.value
    }
    const wait = async expression => {
      const deadline = Date.now() + TIMEOUT
      while (Date.now() < deadline) { if (await evaluate(expression)) return; await sleep(50) }
      throw new Error(`Page condition timed out: ${expression}`)
    }
    const errors = []
    const network = []
    let dialogs = 0
    cdp.on('Runtime.exceptionThrown', (event, session) => { if (session === sessionId) errors.push(event.exceptionDetails) })
    cdp.on('Runtime.consoleAPICalled', (event, session) => { if (session === sessionId && event.type === 'error') errors.push(event.args.map(arg => arg.value || arg.description).join(' ')) })
    cdp.on('Network.responseReceived', (event, session) => { if (session === sessionId) network.push({ url: event.response.url, status: event.response.status, mime: event.response.mimeType }) })
    cdp.on('Page.javascriptDialogOpening', (event, session) => { if (session === sessionId) { dialogs++; send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {}) } })
    cdp.on('Fetch.requestPaused', (event, session) => {
      if (session !== sessionId) return
      const local = event.request.url.startsWith(new URL(site.url).origin + '/')
      send(local ? 'Fetch.continueRequest' : 'Fetch.fulfillRequest', local ? { requestId: event.requestId } : { requestId: event.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }], body: '' }).catch(error => errors.push(String(error)))
    })
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Network.enable')
    await send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Script' }] })
    await send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.touch })
    await send('Emulation.setTouchEmulationEnabled', { enabled: viewport.touch })
    const check = async (label, expression) => {
      const value = await evaluate(expression)
      assert(value, `${evidence.engine} ${viewport.name}: ${label}`)
      evidence.assertions.push(label)
    }
    const key = async (k, code, vk, modifiers = 0) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers })
    }
    const screenshot = async name => {
      const result = await send('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(CACHE, `${artifactPrefix}-${evidence.engine}-${viewport.name}-${name}.png`), Buffer.from(result.data, 'base64'))
    }
    const noPageScroll = `(document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1)`

    // ---------- Landing ----------
    await send('Page.navigate', { url: site.url })
    await wait('!!document.querySelector("[data-screen=landing] h1")')
    await wait('Array.from(document.styleSheets).some(s => s.href && s.href.includes("/assets/"))')
    await check('Landing headline', `document.querySelector('h1').textContent === 'Pro practice tools for musicians.'`)
    await check('Accent token', `getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toUpperCase() === '#30D158'`)
    await check('Dark body and readable foreground', `(() => { const s=getComputedStyle(document.body); const rgb=v=>{const c=document.createElement('canvas'); c.width=c.height=1; const ctx=c.getContext('2d'); ctx.fillStyle=v; ctx.fillRect(0,0,1,1); return Array.from(ctx.getImageData(0,0,1,1).data)}; return rgb(s.backgroundColor).slice(0,3).every(v=>v<40) && rgb(s.color).slice(0,3).every(v=>v>180) })()`)
    await check('Font stack starts with the system font', `getComputedStyle(document.body).fontFamily.startsWith('-apple-system')`)
    await check('Hero buttons laid out', `(() => { const r = document.querySelector('[data-action=open-app]').getBoundingClientRect(); return r.width > 120 && r.height >= 40 && parseFloat(getComputedStyle(document.querySelector('[data-action=open-app]')).borderRadius) >= 8 })()`)
    await check('Sticky nav has a material background', `(() => { const s = getComputedStyle(document.querySelector('.wl-lnav')); return s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.position === 'sticky' })()`)
    // Material: blurred where backdrop-filter is supported, a solid surface where it isn't.
    await check('Material blur or solid fallback', `(() => { const s = getComputedStyle(document.querySelector('.wl-lnav')); const blur = (s.backdropFilter || s.webkitBackdropFilter || 'none') !== 'none'; const supported = CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)'); return supported ? blur : s.backgroundColor === 'rgb(28, 28, 30)' })()`)
    await check('Landing fits (no page scroll)', noPageScroll)
    if (mode === MODE.NORMAL) {
      const { default: postcss } = await import('postcss')
      for (const url of await evaluate('Array.from(document.styleSheets).filter(s=>s.href).map(s=>s.href)')) {
        const response = await fetch(url)
        assert(response.ok)
        const ast = postcss.parse(await response.text())
        ast.walkAtRules(rule => assert(!['layer', 'property', 'container'].includes(rule.name), `Unsupported @${rule.name}`))
        ast.walkDecls(decl => assert(!/\b(?:oklch|oklab|color-mix)\(/.test(decl.value), `Unsupported color: ${decl.value}`))
      }
      evidence.assertions.push('Emitted CSS has compatible syntax')
    }
    await screenshot('landing')

    // ---------- Library empty state ----------
    await evaluate(`document.querySelector('[data-action=open-app]').click()`)
    await wait(`location.hash === '#/library' && !!document.querySelector('[data-screen=library]')`)
    await wait(`!!document.querySelector('.wl-empty__title')`)
    await check('Library empty state', `document.querySelector('.wl-empty__title').textContent === 'Add your first song'`)
    await check('Library fits (no page scroll)', noPageScroll)
    await screenshot('library')

    // ---------- Add song sheet: modal, focus trap, Escape ----------
    await evaluate(`document.querySelector('[data-action=add-song]').focus(); document.querySelector('[data-action=add-song]').click()`)
    await wait(`!!document.querySelector('[data-role=add-song-sheet]') && document.querySelector('[data-role=add-song-sheet]').contains(document.activeElement)`)
    await check('Add song sheet is modal', `document.querySelector('[data-role=add-song-sheet]').getAttribute('aria-modal') === 'true' && document.getElementById('app').getAttribute('aria-hidden') === 'true'`)
    await wait(`(() => { const b = document.activeElement.closest('.wl-field__box'); return !!b && getComputedStyle(b).borderTopColor === 'rgb(10, 132, 255)' })()`)
    await check('Focused field shows the focus colour', `(() => { const el = document.activeElement; const box = el.closest('.wl-field__box'); return el.tagName === 'INPUT' && !!box && getComputedStyle(box).borderTopColor === 'rgb(10, 132, 255)' })()`)
    for (let i = 0; i < 6; i++) await key('Tab', 'Tab', 9)
    await check('Focus trapped in the sheet', `document.querySelector('[data-role=add-song-sheet]').contains(document.activeElement)`)
    await screenshot('add-song')
    await key('Escape', 'Escape', 27)
    await wait(`!document.querySelector('[data-role=add-song-sheet]') && document.activeElement?.dataset.action === 'add-song'`)
    evidence.assertions.push('Escape closes the sheet and returns focus')
    await check('Keyboard focus ring on a button', `getComputedStyle(document.activeElement).outlineWidth === '2px' && getComputedStyle(document.activeElement).outlineColor === 'rgb(10, 132, 255)'`)

    // ---------- Settings › About (direct address + reload) ----------
    await send('Page.navigate', { url: site.url + '#/settings/about' })
    await wait(`!!document.querySelector('[data-role=privacy]')`)
    await send('Page.reload')
    await wait(`document.readyState === 'complete' && !!document.querySelector('[data-role=privacy]')`)
    await check('Settings › About with credits', `(() => { const t = document.querySelector('[data-role=settings-pane]').textContent; return /alphaTab/.test(t) && /Lucide/.test(t) && /Inter/.test(t) })()`)
    await check('Settings fits (no page scroll)', noPageScroll)
    await screenshot('settings-about')
    await send('Page.navigate', { url: site.url + '#/workspace' })
    await wait(`location.hash === '#/library' && !!document.querySelector('[data-screen=library]')`)
    evidence.assertions.push('Legacy #/workspace opens the Library')

    assert(network.some(r => r.url.includes('/assets/') && r.mime === 'text/css' && r.status === 200), 'CSS served successfully')
    assert.equal(dialogs, 0, 'No native dialogs')
    assert.deepEqual(errors, [], 'No unexpected application errors')
    evidence.network = network
    evidence.assertions.push('Production CSS HTTP 200; no console errors or native dialogs')
    await writeFile(join(CACHE, `${artifactPrefix}-${evidence.engine}-${viewport.name}.json`), JSON.stringify(evidence, null, 2))
    console.log(`PASS ${evidence.engine} ${viewport.name}: ${evidence.assertions.join('; ')}`)
    return evidence
  } catch (error) {
    await writeFile(join(CACHE, `failure-${evidence.engine}-${viewport.name}.json`), JSON.stringify({ ...evidence, error: error.stack }, null, 2))
    throw error
  } finally { cdp?.close(); await launched.stop() }
}

async function main() {
  await mkdir(CACHE, { recursive: true })
  if (args.includes('--setup')) { await setupBrowsers(); return }
  const paths = await executablePaths()
  const site = await startStaticServer(base)
  try {
    for (const viewport of [{ name: 'desktop', width: 1280, height: 900, touch: false }, { name: 'tablet', width: 800, height: 1280, touch: true }, { name: 'phone', width: 390, height: 844, touch: true }]) {
      await runSmoke(paths.current, false, site, viewport)
      await runSmoke(paths.old, true, site, viewport)
    }
    assert.deepEqual(site.requests.filter(r => r.status !== 200), [], 'First-party assets must load')
  } finally { await site.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
