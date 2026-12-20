import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

// Tab storage: OPFS tab file round trip, tabSheet meta persistence, runtime guards,
// format detection, and alphaTab parsing of the committed Guitar Pro fixture.
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const page = await browser.newPage()
page.on('pageerror', error => console.error(error.message))
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const fixture = [...readFileSync(new URL('./fixtures/tab-fixture.gp', import.meta.url))]
try {
  await page.goto(base)
  const result = await page.evaluate(async fixture => {
    const p = await import('/src/stems/persistence.ts')
    const t = await import('/src/tabs/types.ts')
    const id = 'tab-storage-test'
    localStorage.setItem('weblooper_stem_sessions_v1', JSON.stringify([{ id, fileName: 'x', duration: 10, createdAt: Date.now(), stemNames: [], model: 't' }]))
    const bytes = new Uint8Array(fixture)
    await p.saveStemSessionTabFile(id, bytes, 'gp')
    const loaded = await p.loadStemSessionTabFile(id)
    // Replacing with another extension removes the old file.
    await p.saveStemSessionTabFile(id, new Uint8Array([1, 2, 3]), 'gp5')
    const replaced = await p.loadStemSessionTabFile(id)
    await p.saveStemSessionTabFile(id, bytes, 'gp')
    const sheet = { version: 1, fileName: 'Song.gp', format: 'gp', trackIndex: 0, confidence: 'high', offsetMs: 0,
      syncPoints: [{ barIndex: 0, barOccurence: 0, barPosition: 0, millisecondOffset: 2000 }], anchors: [], alignedAt: new Date().toISOString() }
    p.updateStemSessionTabSheet(id, sheet)
    const meta = p.listStemSessions().find(m => m.id === id)
    p.updateStemSessionTabSheet(id, undefined)
    const cleared = p.listStemSessions().find(m => m.id === id)
    await p.deleteStemSessionTabFile(id)
    const afterDelete = await p.loadStemSessionTabFile(id)
    const { importer, Settings } = await import('/@id/@coderline/alphatab')
    const score = importer.ScoreLoader.loadScoreFromBytes(bytes, new Settings())
    let unsupported = false
    try { importer.ScoreLoader.loadScoreFromBytes(new Uint8Array([1, 2, 3, 4]), new Settings()) } catch { unsupported = true }
    return {
      roundTrip: loaded && loaded.ext === 'gp' && loaded.bytes.length === bytes.length && loaded.bytes.every((b, i) => b === bytes[i]),
      replaced: replaced?.ext === 'gp5' && replaced.bytes.length === 3,
      metaSaved: t.isValidTabSheet(meta?.tabSheet) && meta.tabSheet.syncPoints[0].millisecondOffset === 2000,
      metaCleared: cleared && !('tabSheet' in cleared),
      deleted: afterDelete === null,
      guard: [t.isValidTabSheet(sheet), t.isValidTabSheet({}), t.isValidTabSheet({ ...sheet, format: 'pdf' }), t.isValidTabSheet({ ...sheet, syncPoints: [{ barIndex: 'a' }] }), t.isValidTabSheet(null)],
      formats: ['a.gp', 'b.GP3', 'c.gp4', 'd.gp5', 'e.gpx', 'f.musicxml', 'g.mxl', 'h.xml', 'i.pdf', 'noext'].map(t.tabFormatFromName),
      score: { bars: score.masterBars.length, tempo: score.tempo, tracks: score.tracks.map(x => x.name) },
      unsupported,
    }
  }, fixture)
  assert.equal(result.roundTrip, true, 'tab bytes round-trip through OPFS')
  assert.equal(result.replaced, true, 'saving a new tab replaces the previous tab.* file')
  assert.equal(result.metaSaved, true, 'tabSheet meta persists in the session list')
  assert.equal(result.metaCleared, true, 'tabSheet can be cleared')
  assert.equal(result.deleted, true, 'deleteStemSessionTabFile removes the file')
  assert.deepEqual(result.guard, [true, false, false, false, false], 'isValidTabSheet guard')
  assert.deepEqual(result.formats, ['gp', 'gp3', 'gp4', 'gp5', 'gpx', 'musicxml', 'mxl', 'xml', null, null], 'tabFormatFromName')
  assert.deepEqual(result.score, { bars: 8, tempo: 120, tracks: ['Lead Guitar'] }, 'alphaTab parses the Guitar Pro fixture')
  assert.equal(result.unsupported, true, 'unsupported bytes are rejected')
  console.log('PASS tab storage: OPFS round trip/replace/delete, tabSheet meta, guards, formats, GP fixture parsed by alphaTab')
} finally {
  await browser.close()
}
