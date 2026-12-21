import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

// Tab file ↔ Google Drive: "Sync to Drive" (uploadStemSession) uploads the imported
// tab with the session, and Remove deletes it from the session's Drive folder.
// Drive is a fake in-memory server (no network, no real account).
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', error => console.error('pageerror:', error.stack))
const nativeDialogs = []
page.on('dialog', dialog => { nativeDialogs.push(dialog.message()); dialog.dismiss() })
// Keep the Google sign-in script out of the test.
await page.route('https://accounts.google.com/**', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }))

// ---------- fake Drive v3 ----------
const files = new Map() // id → { id, name, mimeType, parents, data: Buffer, trashed }
let nextId = 1
const add = (name, mimeType, parents, data = Buffer.alloc(0)) => { const id = `f${nextId++}`; files.set(id, { id, name, mimeType, parents, data, size: String(data.length) }); return id }
function matches(f, q) {
  if (!q) return true
  for (const part of q.split(/\s+and\s+/)) {
    let m
    if ((m = /^'([^']+)' in parents$/.exec(part))) { if (!f.parents.includes(m[1])) return false }
    else if ((m = /^name = '([^']+)'$/.exec(part))) { if (f.name !== m[1]) return false }
    else if ((m = /^name contains '([^']+)'$/.exec(part))) { if (!f.name.includes(m[1])) return false }
    else if ((m = /^mimeType = '([^']+)'$/.exec(part))) { if (f.mimeType !== m[1]) return false }
    else if (part === 'trashed = false') { /* deleted files are removed */ }
  }
  return true
}
const meta = f => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size, parents: f.parents, modifiedTime: new Date().toISOString() })
await page.route('https://www.googleapis.com/**', async route => {
  const req = route.request()
  const url = new URL(req.url())
  const json = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const method = req.method()
  if (url.pathname === '/drive/v3/files' && method === 'GET') {
    return json({ files: [...files.values()].filter(f => matches(f, url.searchParams.get('q'))).map(meta) })
  }
  if (url.pathname === '/drive/v3/files' && method === 'POST') {
    const b = JSON.parse(req.postData() || '{}')
    return json({ id: add(b.name, b.mimeType, b.parents || []) })
  }
  if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
    const body = req.postDataBuffer()
    const ct = req.headers()['content-type'] || ''
    const boundary = /boundary=(.+)$/.exec(ct)?.[1]
    if (!boundary) return route.fulfill({ status: 400 })
    const text = body.toString('latin1')
    const parts = text.split(`--${boundary}`)
    const md = JSON.parse(parts[1].split('\r\n\r\n')[1].trim())
    const p2 = parts[2]
    const start = p2.indexOf('\r\n\r\n') + 4
    const data = Buffer.from(p2.slice(start, p2.length - 2), 'latin1')
    return json({ id: add(md.name, 'application/octet-stream', md.parents || [], data) })
  }
  let m
  if ((m = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname)) && method === 'PATCH') {
    const f = files.get(m[1]); if (f) { f.data = req.postDataBuffer() ?? Buffer.alloc(0); f.size = String(f.data.length) }
    return json({ id: m[1] })
  }
  if ((m = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname))) {
    const f = files.get(m[1])
    if (method === 'DELETE') { files.delete(m[1]); return route.fulfill({ status: 204, body: '' }) }
    if (!f) return route.fulfill({ status: 404, body: '' })
    if (url.searchParams.get('alt') === 'media') return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: f.data })
    return json(meta(f))
  }
  return route.fulfill({ status: 404, body: '' })
})

const FIXTURE = readFileSync(new URL('./fixtures/tab-fixture.gp', import.meta.url))
const ID = 'tab-drive-test'
const tabFilesInDrive = () => [...files.values()].filter(f => /^tab\./.test(f.name))
const sessionFolder = () => [...files.values()].find(f => f.name === ID && f.mimeType === 'application/vnd.google-apps.folder')

try {
  const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
  await page.goto(`${base}#/library`)
  await page.waitForFunction(() => window.__weblooper?.openStemSong)
  // Signed in with a fake token; a local session whose imported tab is in OPFS.
  await page.evaluate(async ({ ID, bytes }) => {
    localStorage.setItem('weblooper_drive_token', 'fake-token')
    localStorage.setItem('weblooper_drive_token_expiry', String(Date.now() + 3600_000))
    localStorage.setItem('weblooper_drive_was_signed_in', '1')
    const p = await import('/src/stems/persistence.ts')
    await p.saveStemSessionTabFile(ID, new Uint8Array(bytes), 'gp')
  }, { ID, bytes: [...FIXTURE] })
  await page.reload()
  await page.waitForFunction(() => window.__weblooper?.openStemSong)

  // 1. "Sync to Drive" after the tab was imported: the tab file is uploaded with the stems.
  const uploaded = await page.evaluate(async ({ ID }) => {
    const drive = await import('/src/drive/index.ts')
    if (!drive.isSignedIn()) return 'not signed in'
    const sheet = { version: 1, fileName: 'riff.gp', format: 'gp', trackIndex: 0, syncPoints: [{ barIndex: 0, barOccurence: 0, barPosition: 0, millisecondOffset: 2000 }], confidence: 'high', offsetMs: 0, anchors: [] }
    const buffer = new AudioBuffer({ length: 4800, sampleRate: 48000, numberOfChannels: 1 })
    let last = ''
    await drive.uploadStemSession({ id: ID, fileName: 'Drive tab test', duration: 0.1, createdAt: Date.now(), stemNames: ['guitar'], model: 'test', tabSheet: sheet }, [{ name: 'guitar', buffer }], p => { last = p.phase + ': ' + p.message })
    return { last, inCloud: drive.isSessionInCloud(ID) }
  }, { ID })
  assert.deepEqual(uploaded, { last: 'done: Uploaded to cloud', inCloud: true }, `upload finished (${JSON.stringify(uploaded)})`)
  const folder = sessionFolder()
  assert(folder, 'session folder created in Drive')
  const tabs = tabFilesInDrive()
  assert.equal(tabs.length, 1, 'one tab file in Drive')
  assert.equal(tabs[0].name, 'tab.gp')
  assert(tabs[0].parents.includes(folder.id), 'tab file is in the session folder')
  assert(tabs[0].data.equals(FIXTURE), 'Drive has the exact tab bytes')
  const metaJson = [...files.values()].find(f => f.name === 'meta.json' && f.parents.includes(folder.id))
  assert.equal(JSON.parse(metaJson.data.toString()).tabSheet.fileName, 'riff.gp', 'sync data in meta.json')
  // And it can be read back the way another device restores it.
  const back = await page.evaluate(async ({ ID }) => {
    const drive = await import('/src/drive/index.ts')
    const f = await drive.downloadTabFileFromCloud(ID)
    return f && { ext: f.ext, len: f.bytes.length }
  }, { ID })
  assert.deepEqual(back, { ext: 'gp', len: FIXTURE.length })
  console.log('PASS Sync to Drive uploads the imported tab file with the session (tab.gp next to meta.json)')

  // 2. Remove in the Tabs page deletes the file from Drive as well as from this device.
  await page.evaluate(async ({ ID }) => {
    const sheet = { version: 1, fileName: 'riff.gp', format: 'gp', trackIndex: 0, syncPoints: [], confidence: 'none', offsetMs: 0, anchors: [] }
    const buffer = new AudioBuffer({ length: 22050 * 20, sampleRate: 22050, numberOfChannels: 1 })
    await window.__weblooper.openStemSong({ id: ID, fileName: 'Drive tab test', duration: 20, createdAt: Date.now(), model: 'test', presets: [], tabSheet: sheet }, [{ name: 'guitar', buffer }])
  }, { ID })
  await page.locator('[aria-label=View] [role=radio][data-value=tabs3d]').click()
  await page.waitForFunction(() => ['ready', 'error'].includes(document.querySelector('[data-role=tab-panel]')?.dataset.state), null, { timeout: 30000 })
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  const confirmSheet = page.locator('[data-role=confirm-sheet]')
  await confirmSheet.waitFor()
  assert.match(await confirmSheet.textContent(), /Remove this tab\?/)
  await confirmSheet.locator('[data-action=confirm]').click()
  await page.waitForFunction(() => document.querySelector('[data-role=tab-panel]').dataset.state === 'empty')
  for (let i = 0; i < 50 && tabFilesInDrive().length; i++) await page.waitForTimeout(100)
  assert.equal(tabFilesInDrive().length, 0, 'tab file deleted from Drive')
  assert(sessionFolder(), 'the session folder itself is kept')
  const local = await page.evaluate(async ({ ID }) => (await import('/src/stems/persistence.ts')).loadStemSessionTabFile(ID), { ID })
  assert.equal(local, null, 'tab file deleted from this device')
  assert.deepEqual(nativeDialogs, [], 'Remove asks in an in-app sheet, not a browser dialog')
  console.log('PASS Remove (confirmed in an in-app sheet) deletes the tab file from Drive and from this device')

  console.log('PASS tab Drive sync suite')
} finally {
  await page.evaluate(() => { for (const k of ['weblooper_drive_token', 'weblooper_drive_token_expiry', 'weblooper_drive_was_signed_in']) localStorage.removeItem(k) }).catch(() => {})
  await browser.close()
}
