import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Library at #/library: one grid of songs merged from recent videos
// and stem sessions, search + filters, in-app delete confirm, Add song
// (YouTube link), empty state, keyboard, and no page scroll at 7 viewports.
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
// No network for thumbnails / YouTube in tests.
await context.route(/i\.ytimg\.com|youtube\.com\/iframe_api|youtube\.com\/oembed/, route => route.fulfill({ status: 404, body: '' }))
const page = await context.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('dialog', async d => { errors.push(`native ${d.type()} dialog: ${d.message()}`); await d.dismiss() })
const pass = m => console.log(`PASS ${m}`)

const now = Date.now()
const ids = ['AAAAAAAAAA1', 'BBBBBBBBBB2', 'CCCCCCCCCC3', 'DDDDDDDDDD4', 'EEEEEEEEEE5']
const videos = Object.fromEntries(ids.map((id, i) => [id, { videoId: id, title: ['Hotel California', 'Comfortably Numb', 'Little Wing', 'Sultans of Swing', 'Wish You Were Here'][i], lastVisited: now - (i + 1) * 60_000, start: 0, end: 30, isLooping: false, playbackRate: 1, presets: [] }]))
const sessions = [
  { id: 'sess_hotel', fileName: 'YouTube — Hotel California', youtubeVideoId: ids[0], youtubeVideoTitle: 'Hotel California', duration: 391, createdAt: now - 3 * 86400_000, stemNames: ['drums', 'bass', 'guitar_lead', 'guitar_rhythm', 'piano', 'vocals', 'other'], model: 'local-bs_roformer_sw', tabSheet: { fileName: 'hotel.gp', format: 'gp' }, songStructure: { version: 1, bpm: 74, beatsPerBar: 4, beats: [], bars: [], sections: [], source: 'allin1', duration: 391 } },
  { id: 'sess_take', fileName: 'Practice take.wav', duration: 125, createdAt: now - 10_000, stemNames: ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'], model: 'bs_roformer_sw (browser)', lyricTrack: { segments: [{ text: 'la', start: 0, end: 1 }] } },
  { id: 'sess_jam', fileName: 'Blues jam.mp3', duration: 240, createdAt: now - 20 * 86400_000, stemNames: ['drums', 'bass', 'guitar'], model: 'htdemucs_6s (browser)' },
]
async function seed(data) {
  await page.evaluate(({ videos, sessions }) => {
    localStorage.clear()
    if (videos) localStorage.setItem('weblooper_state_v1', JSON.stringify(videos))
    if (sessions) localStorage.setItem('weblooper_stem_sessions_v1', JSON.stringify(sessions))
  }, data)
}
const cards = () => page.locator('[data-role=song-card]')
const titles = () => page.locator('[data-role=song-card] .wl-song__title').allTextContents()

try {
  await page.goto(`${base}#/library`)
  await seed({ videos, sessions })
  await page.reload()
  await page.waitForSelector('[data-role=song-grid]')

  // ---------- Merge + badges ----------
  assert.equal(await cards().count(), 7, '5 videos + 3 sessions, one merged → 7 cards')
  assert.equal((await titles()).filter(t => t === 'Hotel California').length, 1, 'video and its stem session are one card')
  const hotel = page.locator('[data-song-id=sess_hotel]')
  const badges = await hotel.locator('.wl-badge').allTextContents()
  assert.ok(badges.includes('Stems') && badges.includes('Tabs') && badges.includes('Song Map'), badges.join(','))
  assert.ok((await page.locator('[data-song-id=sess_take] .wl-badge').allTextContents()).includes('Lyrics'))
  assert.ok((await page.locator('[data-song-id="yt-BBBBBBBBBB2"] .wl-badge').allTextContents()).includes('Video'))
  assert.deepEqual((await titles()).slice(0, 2), ['Practice take.wav', 'Hotel California'], 'newest first')
  pass('7 cards: video + matching stem session merged; Stems/Tabs/Lyrics/Song Map badges; newest first')

  // ---------- Search + filters ----------
  await page.locator('input[data-role=search]').fill('LITTLE w')
  assert.deepEqual(await titles(), ['Little Wing'])
  await page.locator('input[data-role=search]').fill('zzz')
  await page.waitForSelector('text=No songs match “zzz”')
  await page.locator('button', { hasText: 'Show all songs' }).click()
  assert.equal(await cards().count(), 7)
  await page.locator('[role=radio][data-value=stems]').click()
  assert.equal(await cards().count(), 3)
  await page.locator('[role=radio][data-value=youtube]').click()
  assert.equal(await cards().count(), 4)
  await page.locator('[role=radio][data-value=all]').click()
  pass('search filters case-insensitively; no-results state; All / Stems / YouTube chips')

  // ---------- Delete with in-app confirm ----------
  const menuFor = id => page.locator(`[data-song-id="${id}"] .wl-song__menu button`)
  await page.locator('[data-song-id=sess_jam]').hover()
  await menuFor('sess_jam').click()
  await page.locator('[role=menuitem]', { hasText: 'Delete…' }).click()
  const confirm = page.locator('[data-role=confirm-sheet]')
  await confirm.waitFor()
  assert.match(await confirm.textContent(), /Delete “Blues jam\.mp3”\?/)
  assert.match(await confirm.textContent(), /Removes stems, tabs, loops and lyrics from this device/)
  await confirm.locator('[data-action=cancel]').click()
  await confirm.waitFor({ state: 'detached' })
  assert.equal(await cards().count(), 7, 'Cancel keeps the song')
  await page.locator('[data-song-id=sess_jam]').hover()
  await menuFor('sess_jam').click()
  await page.locator('[role=menuitem]', { hasText: 'Delete…' }).click()
  await confirm.waitFor()
  await confirm.locator('[data-action=confirm]').click()
  await page.waitForFunction(() => document.querySelectorAll('[data-role=song-card]').length === 6)
  await page.waitForSelector('.wl-toast:has-text("Deleted")')
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).some(s => s.id === 'sess_jam')), false)
  // YouTube-only delete removes the recent video entry.
  await page.locator('[data-song-id="yt-EEEEEEEEEE5"]').hover()
  await menuFor('yt-EEEEEEEEEE5').click()
  await page.locator('[role=menuitem]', { hasText: 'Delete…' }).click()
  await confirm.waitFor()
  await confirm.locator('[data-action=confirm]').click()
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('weblooper_state_v1'))['EEEEEEEEEE5'])
  pass('Delete asks in an in-app sheet: Cancel keeps it, Delete removes the session / video and toasts')

  // ---------- Card menu: Separate stems only for videos ----------
  await page.locator('[data-song-id="yt-BBBBBBBBBB2"]').hover()
  await menuFor('yt-BBBBBBBBBB2').click()
  const items = await page.locator('[role=menuitem]').allTextContents()
  assert.ok(items.some(t => t.startsWith('Separate stems')), items.join('|'))
  await page.keyboard.press('Escape')
  await page.locator('[data-song-id=sess_take]').hover()
  await menuFor('sess_take').click()
  assert.ok(!(await page.locator('[role=menuitem]').allTextContents()).some(t => t.startsWith('Separate')), 'stem songs have no Separate item')
  await page.keyboard.press('Escape')
  pass('card ⋯ menu: Open / Separate stems (videos only) / Sync / Delete')

  // ---------- Keyboard: Tab + Enter opens a card ----------
  await page.locator('input[data-role=search]').focus()
  let opened = false
  for (let i = 0; i < 12 && !opened; i++) {
    await page.keyboard.press('Tab')
    opened = await page.evaluate(() => !!document.activeElement?.closest('[data-role=song-card]') && document.activeElement.classList.contains('wl-song__link'))
  }
  assert.ok(opened, 'a card link receives focus via Tab')
  const focusedId = await page.evaluate(() => document.activeElement.closest('[data-role=song-card]').dataset.songId)
  await page.keyboard.press('Enter')
  await page.waitForFunction(id => location.hash.startsWith(`#/song/${encodeURIComponent(id)}`), focusedId)
  await page.goBack()
  await page.waitForSelector('[data-role=song-grid]')
  pass('Tab reaches a card and Enter opens it; Back returns to the Library')

  // ---------- Add song: YouTube link ----------
  await page.locator('[data-action=add-song]').click()
  const sheet = page.locator('[data-role=add-song-sheet]')
  await sheet.waitFor()
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'INPUT', 'link field focused')
  await sheet.locator('input[data-role=youtube-input]').fill('https://example.com/not-youtube')
  await sheet.locator('[data-action=open-link]').click()
  await sheet.locator('text=That isn’t a YouTube link.').waitFor()
  await sheet.locator('input[data-role=youtube-input]').fill('https://youtu.be/dQw4w9WgXcQ')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => location.hash === '#/song/yt-dQw4w9WgXcQ/video')
  assert.ok(await page.evaluate(() => !!JSON.parse(localStorage.getItem('weblooper_state_v1')).dQw4w9WgXcQ), 'recent-video entry saved')
  await page.evaluate(() => { location.hash = '#/library' })
  await page.waitForSelector('[data-song-id="yt-dQw4w9WgXcQ"]')
  pass('Add song: invalid link shows an inline error; a valid link opens #/song/yt-<id>/video and joins the Library')

  // ---------- Add song: Drive section signed out ----------
  await page.locator('[data-action=add-song]').click()
  await sheet.waitFor()
  await sheet.locator('text=Sign in to see songs saved in your Google Drive.').waitFor()
  assert.equal(await sheet.locator('[data-role=drop-zone]').count(), 1)
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  pass('Add song sheet offers YouTube link, audio file (choose or drop) and Google Drive')

  // ---------- No page scroll at 7 viewports ----------
  for (const [w, h] of [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]) {
    await page.setViewportSize({ width: w, height: h })
    await page.waitForTimeout(80)
    const m = await page.evaluate(() => {
      const d = document.documentElement
      const grid = document.querySelector('[data-role=song-grid]').getBoundingClientRect()
      const tb = document.querySelector('.wl-toolbar').getBoundingClientRect()
      const add = document.querySelector('[data-action=add-song]').getBoundingClientRect()
      return { sx: d.scrollWidth - d.clientWidth, sy: d.scrollHeight - d.clientHeight, gridRight: grid.right, tbBottom: tb.bottom, addRight: add.right, addVisible: add.width > 0 }
    })
    assert.ok(m.sx <= 0 && m.sy <= 0, `no page scroll at ${w}×${h}: ${JSON.stringify(m)}`)
    assert.ok(m.gridRight <= w + 0.5, `grid fits at ${w}×${h}`)
    assert.ok(m.addVisible && m.addRight <= w, `Add song visible at ${w}×${h}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  pass('no page scrolling and toolbar/grid fit at 1728×963, 1440×900, 1024×768, 768×1024, 390×844, 360×640, 844×390')

  // ---------- Empty state ----------
  await seed({})
  await page.reload()
  await page.waitForSelector('text=Add your first song')
  await page.locator('.wl-library__empty button', { hasText: 'Add song' }).click()
  await page.locator('[data-role=add-song-sheet]').waitFor()
  await page.keyboard.press('Escape')
  pass('empty Library shows “Add your first song” with Add song')

  // ---------- Saved data from the previous app opens unchanged ----------
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(async () => {
    localStorage.clear()
    const fileName = 'Old take.wav'
    const presets = [{ id: 'p1', name: 'Solo', start: 1, end: 2 }, { id: 'p2', name: 'Outro', start: 2, end: 2.8 }]
    const stemMix = { drums: { gain: 0.5, muted: false, soloed: false }, bass: { gain: 1, muted: true, soloed: false }, guitar: { gain: 1.5, muted: false, soloed: false } }
    const songStructure = { version: 1, bpm: 120, beatsPerBar: 4, beats: [0, 0.5, 1, 1.5, 2, 2.5], bars: [{ index: 0, start: 0, end: 2 }, { index: 1, start: 2, end: 3 }], sections: [{ label: 'verse', start: 0, end: 2 }, { label: 'chorus', start: 2, end: 3 }], source: 'allin1', duration: 3 }
    const lyricTrack = { id: 'lt', stemSessionId: 'old_sess', duration: 3, version: 1, metadata: { generatedAt: 1, vocalsStemUsed: true }, segments: [{ id: 's', start: 0.2, end: 1, text: 'hello', source: 'ai' }] }
    const tabSheet = { version: 1, fileName: 'old.gp', format: 'gp', trackIndex: 0, syncPoints: [], confidence: 'none', offsetMs: 0, anchors: [] }
    const { saveStemSession } = await import('/src/stems/persistence.ts')
    const sr = 22050
    const stems = ['drums', 'bass', 'guitar'].map(name => ({ name, buffer: new AudioBuffer({ length: sr * 3, sampleRate: sr, numberOfChannels: 1 }) }))
    await saveStemSession({ fileName, duration: 3, stemNames: stems.map(s => s.name), model: 'htdemucs_6s (browser)' }, stems, 'old_sess')
    const list = JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1'))
    list[0] = { ...list[0], presets, stemMix, songStructure, lyricTrack, tabSheet }
    localStorage.setItem('weblooper_stem_sessions_v1', JSON.stringify(list))
    // Legacy per-song state (same key and hash as before), panel closed, tab display 2D.
    let h = 0
    for (let i = 0; i < fileName.length; i++) h = ((h << 5) - h + fileName.charCodeAt(i)) | 0
    localStorage.setItem('weblooper_stem_state_' + Math.abs(h).toString(36), JSON.stringify({ start: 1, end: 2, isLooping: true, playbackRate: 0.75, pitchSemitones: 0, presets }))
    localStorage.setItem('weblooper_state_v1', JSON.stringify({ ZZZZZZZZZZ9: { videoId: 'ZZZZZZZZZZ9', title: 'Old video', lastVisited: Date.now() - 1000, start: 10, end: 20, isLooping: true, playbackRate: 1, presets: [] } }))
    localStorage.setItem('weblooper_loops_panel', 'closed')
    localStorage.setItem('weblooper_tab_display', '2d')
  })
  await page.goto(`${base}#/library`)
  await page.reload()
  await page.waitForSelector('[data-role=song-grid]')
  assert.equal(await cards().count(), 2, 'old stem session and old recent video')
  const oldBadges = await page.locator('[data-song-id=old_sess] .wl-badge').allTextContents()
  for (const b of ['Stems', 'Tabs', 'Lyrics', 'Song Map']) assert.ok(oldBadges.includes(b), `${b} badge (${oldBadges.join(',')})`)
  assert.ok((await page.locator('[data-song-id="yt-ZZZZZZZZZZ9"] .wl-badge').allTextContents()).includes('Video'))
  await page.locator('[data-song-id=old_sess]').click()
  await page.waitForFunction(() => window.__weblooper.practice()?.song.id === 'old_sess', null, { timeout: 20000 })
  const restored = await page.evaluate(() => {
    const c = window.__weblooper.practice()
    const mix = c.playback.value.player.getStemMix()
    return {
      view: c.view.value, hash: location.hash,
      loop: [c.session.loopStart.value, c.session.loopEnd.value, c.session.isLooping.value],
      rate: c.session.rate.value, presets: c.session.presets.value.map(p => p.name),
      mix: [mix.drums.gain, mix.bass.muted, mix.guitar.gain],
      inspector: !!document.querySelector('[data-role=inspector]'),
      strip: document.querySelector('[data-role=strip-loop]')?.textContent,
    }
  })
  assert.deepEqual(restored, {
    view: 'tabs2d', hash: '#/song/old_sess/tabs2d', loop: [1, 2, true], rate: 0.75, presets: ['Solo', 'Outro'],
    mix: [0.5, true, 1.5], inspector: false, strip: 'Solo · 0:01–0:02',
  })
  await page.waitForFunction(() => window.__weblooperTabView?.getDisplay() === '2d')
  pass('old saved data opens unchanged: badges, loop, speed, saved loops and mix restored; inspector closed and tabs in 2D as saved')

  assert.deepEqual(errors, [], 'no page errors and no native dialogs')
  pass('no page errors and no native alert/confirm/prompt')
} finally {
  await browser.close()
}
