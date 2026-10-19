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
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : '/weblooper/'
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
    cdp.on('Runtime.exceptionThrown', (event, session) => { if (session === sessionId) errors.push(event.exceptionDetails) })
    cdp.on('Runtime.consoleAPICalled', (event, session) => { if (session === sessionId && event.type === 'error') errors.push(event.args.map(arg => arg.value || arg.description).join(' ')) })
    cdp.on('Network.responseReceived', (event, session) => { if (session === sessionId) network.push({ url: event.response.url, status: event.response.status, mime: event.response.mimeType }) })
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
    const screenshot = async name => {
      const result = await send('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(CACHE, `${artifactPrefix}-${evidence.engine}-${viewport.name}-${name}.png`), Buffer.from(result.data, 'base64'))
    }
    await send('Page.navigate', { url: site.url })
    await wait('!!document.querySelector("#launch-workspace-btn")')
    await wait('Array.from(document.styleSheets).some(s => s.href && s.href.includes("/assets/"))')
    evidence.landing = await evaluate(`(() => { const root = document.querySelector('#app > div'); const s = getComputedStyle(root); const b = getComputedStyle(document.body); const r = document.querySelector('#launch-workspace-btn').getBoundingClientRect(); return {background:b.backgroundColor, display:s.display, fontSize:s.fontSize, buttonWidth:r.width, buttonHeight:r.height} })()`)
    const broken = evidence.landing.display !== 'flex' && ['rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)'].includes(evidence.landing.background)
    if (mode === MODE.BASELINE && old) {
      assert(broken, 'Baseline must reproduce missing dark body and flex utilities')
      evidence.assertions.push('Original Chromium 95 CSS regression reproduced')
    } else {
      assert(!broken && evidence.landing.display === 'flex', 'Landing flex layout')
      await check('Dark body and readable foreground', `(() => { const s=getComputedStyle(document.body); const rgb=v=>{const c=document.createElement('canvas'); c.width=c.height=1; const ctx=c.getContext('2d'); ctx.fillStyle=v; ctx.fillRect(0,0,1,1); return Array.from(ctx.getImageData(0,0,1,1).data)}; return rgb(s.backgroundColor).slice(0,3).every(v=>v<40) && rgb(s.backgroundColor)[3]>0 && rgb(s.color).slice(0,3).every(v=>v>180) })()`)
    }
    if (mode === MODE.NORMAL) {
      const { default: postcss } = await import('postcss')
      const cssURLs = await evaluate('Array.from(document.styleSheets).filter(s=>s.href).map(s=>s.href)')
      const selectors = []
      for (const url of cssURLs) {
        const response = await fetch(url)
        assert(response.ok)
        const css = await response.text()
        const ast = postcss.parse(css)
        ast.walkAtRules(rule => assert(!['layer', 'property'].includes(rule.name), `Unsupported @${rule.name}`))
        ast.walkDecls(decl => assert(!/\b(?:oklch|oklab|color-mix)\(/.test(decl.value), `Unsupported color: ${decl.value}`))
        ast.walkRules(rule => selectors.push(rule.selector))
      }
      for (const name of ['bg-black/65', 'text-amber-400', 'bg-zinc-900', 'text-emerald-400', 'grid-cols-[auto,1fr]', 'active:scale-[0.985]', 'hover:bg-white/5']) {
        const escaped = await evaluate(`CSS.escape(${JSON.stringify(name)})`)
        assert(selectors.some(selector => selector.includes('.' + escaped)), `Generated utility ${name}`)
      }
      evidence.assertions.push('Emitted CSS has compatible syntax and template utilities')
      if (!old) {
        // Measured in phase-one Chrome 156 on macOS for both viewports; keep
        // portable checks even on a fresh checkout without local baseline files.
        let reference = { fontSize: '16px', buttonWidth: 154.75, buttonHeight: 36 }
        try { reference = JSON.parse(await readFile(join(CACHE, `baseline-current-${viewport.name}.json`), 'utf8')).landing } catch (error) { if (error.code !== 'ENOENT') throw error }
        assert.equal(evidence.landing.fontSize, reference.fontSize)
        const tolerance = process.platform === 'darwin' ? 3 : 12
        for (const key of ['buttonWidth', 'buttonHeight']) assert(Math.abs(evidence.landing[key] - reference[key]) < tolerance, `Current-browser geometry: ${key}`)
      }
      await check('Rounded CTA', `parseFloat(getComputedStyle(document.querySelector('#launch-workspace-btn')).borderRadius)>15`)
      await check('Hero opacity and gradient', `getComputedStyle(document.getElementsByClassName('bg-black/65')[0]).backgroundColor === 'rgba(0, 0, 0, 0.65)' && getComputedStyle(document.getElementsByClassName('bg-gradient-to-b')[0]).backgroundImage.includes('linear-gradient')`)
      await check('Responsive navigation visible at tablet/desktop widths', `getComputedStyle(document.querySelector('header nav')).display === 'flex'`)
      await send('Emulation.setDeviceMetricsOverride', { width: 700, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.touch })
      await check('Responsive navigation hidden below md', `getComputedStyle(document.querySelector('header nav')).display === 'none'`)
      await send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.touch })
      await evaluate(`document.querySelector('#hero-url-input').focus()`)
      await check('Hero focus outline', `getComputedStyle(document.querySelector('#hero-url-input')).outlineWidth === '2px'`)
    }
    await screenshot('landing')
    await evaluate('document.querySelector("#launch-workspace-btn").click()')
    await wait('!!document.querySelector("#url-input")')
    await screenshot('workspace')
    if (!(mode === MODE.BASELINE && old)) {
      await check('Styled workspace root', `getComputedStyle(document.querySelector('#app > div')).display === 'flex'`)
    }
    if (mode === MODE.NORMAL) {
      await check('Player and shortcuts initially hidden', `['#player-section','#shortcuts-modal'].every(s=>getComputedStyle(document.querySelector(s)).display==='none')`)
      // Layout-only checks: reveal the real video markup without a YouTube
      // connection, and render the actual stem template without AI/OPFS setup.
      // These do not claim playback or separation coverage.
      const ts = await import('typescript')
      const source = ts.createSourceFile('main.ts', await readFile(join(ROOT, 'src/main.ts'), 'utf8'), ts.ScriptTarget.Latest, true)
      let stemMarkup
      const visit = node => {
        if (ts.isTemplateExpression(node) && node.getText(source).includes('id="stem-loop-toggle-real"')) {
          stemMarkup = node.head.text + node.templateSpans.map(span => '0' + span.literal.text).join('')
          return
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
      assert(stemMarkup, 'Stem practice template found')
      await evaluate(`(() => {
        document.querySelector('#player-section').classList.remove('hidden');
        const fixture=document.createElement('div'); fixture.id='compat-stem-layout';
        fixture.className='max-w-[1100px] mx-auto'; fixture.innerHTML=${JSON.stringify(stemMarkup)};
        document.querySelector('#player-section').parentElement.appendChild(fixture);
      })()`)
      for (const [view, rootSelector, toggleSelector, saveSelector] of [
        ['video', '#player-section', '#btn-loop-toggle', '#save-preset-btn'],
        ['stem template fixture', '#compat-stem-layout', '#stem-loop-toggle-real', '#stem-save-preset-btn'],
      ]) {
        for (const populated of [false, true]) {
          await check(`Layout: ${view}, ${populated ? 'populated' : 'empty'} saved loops stack below media and Loop Region`, `(() => {
            const root=document.querySelector(${JSON.stringify(rootSelector)});
            const loop=root.querySelector(${JSON.stringify(toggleSelector)}).parentElement.parentElement;
            const saved=root.querySelector(${JSON.stringify(saveSelector)}).parentElement.parentElement;
            const controls=loop.parentElement, grid=controls.parentElement, media=grid.firstElementChild;
            const list=saved.querySelector('[id$="presets-list"]');
            if (${populated}) list.innerHTML='<div>Layout test loop</div>';
            const a=media.getBoundingClientRect(), b=loop.getBoundingClientRect(), c=saved.getBoundingClientRect();
            return a.width>0 && b.height>0 && c.height>0 &&
              getComputedStyle(grid).gridTemplateColumns.split(' ').length===1 &&
              b.top>=a.bottom && c.top>=b.bottom &&
              Math.abs(a.left-b.left)<1 && Math.abs(b.left-c.left)<1 &&
              Math.abs(a.width-b.width)<1 && Math.abs(b.width-c.width)<1;
          })()`)
        }
      }
      await screenshot('stacked-layout-fixtures')
      await evaluate(`document.querySelector('#compat-stem-layout').remove(); document.querySelector('#player-section').classList.add('hidden')`)
      await evaluate(`document.querySelector('#url-input').focus()`)
      await check('Workspace focus and rounded input', `(() => {const s=getComputedStyle(document.querySelector('#url-input')); return s.outlineWidth==='2px' && s.outlineOffset==='2px' && s.outlineColor==='rgb(16, 185, 129)' && s.borderRadius==='16px'})()`)
      await check('Translucent borders', `getComputedStyle(document.querySelector('#drive-sync-btn')).borderTopColor === 'rgba(255, 255, 255, 0.1)'`)
      await evaluate(`document.querySelector('#shortcuts-btn').click()`)
      await wait(`getComputedStyle(document.querySelector('#shortcuts-modal')).display==='flex'`)
      await check('Shortcuts grid', `getComputedStyle(document.querySelector('#shortcuts-modal .grid')).gridTemplateColumns.split(' ').length===2`)
      await screenshot('shortcuts')
      await evaluate(`document.querySelector('#close-shortcuts').click()`)
      await check('Shortcuts close button', `getComputedStyle(document.querySelector('#shortcuts-modal')).display==='none'`)
      await evaluate(`document.querySelector('#shortcuts-btn').click(); document.activeElement.blur()`)
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await wait(`getComputedStyle(document.querySelector('#shortcuts-modal')).display==='none'`)
      await evaluate(`document.querySelector('#workspace-home-btn').click()`)
      await wait(`!!document.querySelector('#launch-workspace-btn')`)
      await send('Page.navigate', { url: site.url + '#/workspace' })
      await wait(`!!document.querySelector('#url-input')`)
      await send('Page.reload')
      await wait(`document.readyState==='complete' && !!document.querySelector('#url-input')`)
      evidence.assertions.push('Shortcuts Escape, Home and direct workspace reload')
      // Exercise actual Web Audio decoding, not a mocked application state.
      const wav = Buffer.alloc(44 + 16000)
      wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
      wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
      wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
      wav.write('data', 36); wav.writeUInt32LE(16000, 40)
      const wavPath = join(CACHE, 'compat-test.wav')
      await writeFile(wavPath, wav)
      const upload = async path => {
        const { root } = await send('DOM.getDocument')
        const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#audio-file-input' })
        assert(nodeId, 'Real audio input exists')
        await send('DOM.setFileInputFiles', { nodeId, files: [path] })
      }
      await evaluate(`window.__decodeLoading = null; window.__decodeObserver = new MutationObserver(() => {
        const loader=document.querySelector('#loader-section');
        if (loader && loader.textContent.includes('Decoding audio in browser')) {
          const container=loader.firstElementChild, label=container.firstElementChild;
          window.__decodeLoading={color:getComputedStyle(label).color,padding:getComputedStyle(container).paddingTop};
        }
      }); window.__decodeObserver.observe(document.querySelector('#loader-section'),{childList:true,subtree:true})`)
      await upload(wavPath)
      await wait(`!!document.querySelector('#btn-change-audio-file')`)
      evidence.loading = await evaluate('window.__decodeLoading')
      assert.equal(evidence.loading?.padding, '32px')
      assert.equal(evidence.loading?.color, 'rgb(52, 211, 153)')
      await check('Decoded file card is styled and populated', `(() => { const l=document.querySelector('#loader-section'); const c=l.querySelector('.rounded-3xl'); return l.textContent.includes('LOCAL AUDIO LOADED') && l.textContent.includes('compat-test.wav') && l.textContent.includes('8000 Hz') && getComputedStyle(c).backgroundColor==='rgb(24, 24, 27)' && getComputedStyle(c).borderRadius==='24px' })()`)
      await screenshot('local-audio')
      await evaluate(`document.querySelector('#btn-change-audio-file').click()`)
      await wait(`!!document.querySelector('#audio-file-input')`)
      // A fresh document ensures the error case cannot inherit the success card.
      await send('Page.reload')
      await wait(`document.readyState==='complete' && !!document.querySelector('#audio-file-input')`)
      const invalidPath = join(CACHE, 'invalid.wav')
      await writeFile(invalidPath, 'not an audio file')
      let decodeDialog = null
      cdp.on('Page.javascriptDialogOpening', (event, session) => {
        if (session !== sessionId) return
        decodeDialog = event
        send('Page.handleJavaScriptDialog', { accept: true }).catch(error => errors.push(String(error)))
      })
      const errorStart = errors.length
      await upload(invalidPath)
      const deadline = Date.now() + TIMEOUT
      while (!decodeDialog && Date.now() < deadline) await sleep(50)
      assert(decodeDialog?.message.includes('Could not decode "invalid.wav"'), 'Existing decode error alert')
      // Existing decoder retries the consumed buffer via the callback API, whose
      // returned rejected Promise is unhandled. Keep this narrowly recorded known
      // issue separate from unexpected errors; do not change decoding in a CSS fix.
      const decodeErrors = errors.slice(errorStart)
      const expectedErrors = decodeErrors.filter(error => typeof error === 'string' && error.startsWith('[weblooper] Audio decode failed'))
      assert.equal(expectedErrors.length, 1, 'Exactly one intentional decode error')
      assert(decodeErrors.every(error => expectedErrors.includes(error) || (error.text === 'Uncaught (in promise)' && ['DataCloneError: Cannot decode detached ArrayBuffer', 'DOMException: Cannot decode detached ArrayBuffer'].includes(error.exception?.description))), 'Only known deliberate invalid-file errors: ' + JSON.stringify(decodeErrors))
      evidence.knownInvalidAudioErrors = decodeErrors
      errors.splice(errorStart, decodeErrors.length)
      await check('Styled loader restored after invalid audio', `!!document.querySelector('#url-input') && getComputedStyle(document.querySelector('#url-input')).borderRadius==='16px' && getComputedStyle(document.querySelector('#app > div')).display==='flex'`)
      await screenshot('decode-error-restored')
      evidence.assertions.push('Real WAV decoding loading/populated states and invalid-file recovery')
      await check('Fixture: grid, spinner, disabled button and lyric/mixer colors', `(() => {
        const fixture=document.createElement('div'); fixture.style.width='500px';
        fixture.innerHTML='<div class="grid grid-cols-2"><span>A</span><span>B</span></div><div class="animate-spin text-amber-400">Loading</div><button disabled class="btn-primary opacity-60">Disabled</button><span class="text-emerald-400 bg-zinc-900">Mixer</span>';
        document.body.appendChild(fixture);
        const grid=getComputedStyle(fixture.children[0]), spinner=getComputedStyle(fixture.children[1]), button=getComputedStyle(fixture.children[2]);
        const ok=grid.gridTemplateColumns.split(' ').length===2 && spinner.animationName==='spin' && spinner.color==='rgb(251, 191, 36)' && button.opacity==='0.6' && button.cursor==='not-allowed' && button.backgroundColor==='rgb(22, 101, 52)' && getComputedStyle(fixture.children[3]).color==='rgb(52, 211, 153)' && getComputedStyle(fixture.children[3]).backgroundColor==='rgb(24, 24, 27)';
        fixture.remove(); return ok;
      })()`)
    }
    assert(network.some(r => r.url.includes('/assets/') && r.mime === 'text/css' && r.status === 200), 'CSS served successfully')
    assert.deepEqual(errors, [], 'No unexpected application errors')
    evidence.network = network
    evidence.assertions.push('Production CSS HTTP 200; application boots and opens workspace')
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
    for (const viewport of [{ name: 'desktop', width: 1280, height: 900, touch: false }, { name: 'tablet', width: 800, height: 1280, touch: true }]) {
      await runSmoke(paths.current, false, site, viewport)
      await runSmoke(paths.old, true, site, viewport)
    }
    assert.deepEqual(site.requests.filter(r => r.status !== 200), [], 'First-party assets must load')
  } finally { await site.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
