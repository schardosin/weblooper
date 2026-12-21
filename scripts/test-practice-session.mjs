// Unit tests for the redesign's practice services: PracticeSession (loop,
// nudge/snap, saved loops, speed, key), keymap, routes, library merge and
// prefs. Plus a live block (when the dev server is up) that checks the
// StemPlayer level meters in a real browser.
// Run with: npm run test:practice-session  (tsx scripts/test-practice-session.mjs)
import assert from 'node:assert/strict'

// --- localStorage polyfill (before importing modules that read it) ---
const mem = new Map()
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
  clear: () => mem.clear(),
  key: i => [...mem.keys()][i] ?? null,
  get length() { return mem.size },
}

const { fromAllInOne } = await import('../src/structure/model.ts')
const { createPracticeSession, formatTime, parseTime } = await import('../src/app/services/practice-session.ts')
const { matchKey, KEYMAP } = await import('../src/app/services/keymap.ts')
const { parseRoute, href } = await import('../src/app/services/routes.ts')
const { buildSongs, parseYouTubeId, sanitizeVideoState } = await import('../src/app/services/library.ts')

let passed = 0
async function test(name, fn) {
  await fn()
  passed++
  console.log(`  ✓ ${name}`)
}
const close = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${msg ?? ''} expected ${b}, got ${a}`)

// 4/4 @ 120 BPM, 20 s: beats every 0.5 s, bars every 2 s.
const beats = Array.from({ length: 40 }, (_, i) => i * 0.5)
const structure = fromAllInOne({
  bpm: 120, beats, downbeats: beats.filter((_, i) => i % 4 === 0), beat_positions: beats.map((_, i) => (i % 4) + 1),
  segments: [
    { start: 0, end: 4, label: 'intro' }, { start: 4, end: 8, label: 'verse' }, { start: 8, end: 12, label: 'chorus' },
    { start: 12, end: 16, label: 'verse' }, { start: 16, end: 20, label: 'chorus' },
  ],
}, 20, 'allin1')

console.log('practice-session')

await test('clamps loop edges and keeps a 0.2 s minimum', () => {
  localStorage.setItem('weblooper_snap_mode', 'off')
  const s = createPracticeSession({ duration: 30 })
  s.setStart(-5); close(s.loopStart.value, 0)
  s.setEnd(99); close(s.loopEnd.value, 30)
  s.setStart(40); close(s.loopStart.value, 29.8, 'start stays before end')
  s.setEnd(1); close(s.loopEnd.value, 30, 'end clamps to start + 0.2 when below start')
  s.setStart(10); s.setEnd(10.05); close(s.loopEnd.value, 10.2)
})

await test('nudges 0.5 s with snap off', () => {
  localStorage.setItem('weblooper_snap_mode', 'off')
  const s = createPracticeSession({ duration: 30, loopStart: 5, loopEnd: 10, structure })
  assert.equal(s.snap.value, 'off')
  s.nudge('start', 1); close(s.loopStart.value, 5.5)
  s.nudge('end', -1); close(s.loopEnd.value, 9.5)
  assert.equal(s.nudgeLabels().inc, '+0.5 s')
})

await test('snap defaults to bar when the song has bars; nudges by bar and beat', () => {
  localStorage.removeItem('weblooper_snap_mode')
  const s = createPracticeSession({ duration: 20, loopStart: 4, loopEnd: 8, structure })
  assert.equal(s.snap.value, 'bar')
  s.nudge('start', 1); close(s.loopStart.value, 6, 'next bar line')
  s.nudge('end', 1); close(s.loopEnd.value, 10)
  assert.deepEqual([s.nudgeLabels().dec, s.nudgeLabels().inc], ['−1 bar', '+1 bar'])
  s.setSnap('beat')
  assert.equal(localStorage.getItem('weblooper_snap_mode'), 'beat')
  s.nudge('start', 1); close(s.loopStart.value, 6.5, 'next beat')
  s.nudge('start', -1); close(s.loopStart.value, 6)
  s.setStart(7.3); close(s.loopStart.value, 7.5, 'setStart snaps to the nearest beat')
  const noBars = createPracticeSession({ duration: 20 })
  assert.equal(noBars.snap.value, 'off', 'no bar grid → snap off')
})

await test('saved loops dedupe within ±0.2 s (new replaces old, newest first)', () => {
  const s = createPracticeSession({ duration: 30, presets: [{ id: 'a', name: 'Old', start: 4.1, end: 8.1 }, { id: 'b', name: 'Other', start: 20, end: 25 }] })
  s.setRegion(4, 8)
  const p = s.savePreset('  Riff  ')
  assert.equal(p.name, 'Riff')
  assert.deepEqual(s.presets.value.map(x => x.name), ['Riff', 'Other'])
  assert.equal(s.activePreset.value?.name, 'Riff')
  assert.equal(s.savePreset('   '), null, 'empty name is ignored')
})

await test('active preset is the nearest within 0.3 s; clearLoop leaves the full track', () => {
  const s = createPracticeSession({ duration: 30, presets: [
    { id: 'a', name: 'Section 1', start: 0, end: 2 },
    { id: 'b', name: 'Section 2', start: 0.1, end: 2.05 },
    { id: 'c', name: 'Section 3', start: 0.2, end: 2.1 },
  ] })
  s.loadPreset(s.presets.value[2])
  assert.equal(s.isLooping.value, true)
  assert.equal(s.activePreset.value?.name, 'Section 3', 'closest match wins')
  assert.equal(s.loopSummary.value.label, 'Section 3')
  s.clearLoop()
  assert.equal(s.fullTrack.value, true)
  assert.equal(s.isLooping.value, false)
  assert.equal(s.activePreset.value, undefined)
  assert.equal(s.loopSummary.value.label, null)
  s.loadPreset(s.presets.value[0])
  assert.equal(s.activePreset.value?.name, 'Section 1', 'loading clears the "cleared" flag')
})

await test('rename and delete saved loops', () => {
  const s = createPracticeSession({ duration: 30, presets: [{ id: 'a', name: 'A', start: 1, end: 2 }, { id: 'b', name: 'B', start: 3, end: 4 }] })
  s.renamePreset('a', 'Intro riff')
  s.deletePreset('b')
  assert.deepEqual(s.presets.value.map(p => p.name), ['Intro riff'])
})

await test('section presets are named "<Section> · bars a–b" and skip existing ranges', () => {
  const s = createPracticeSession({ duration: 20, structure, presets: [{ id: 'x', name: 'Mine', start: 8.05, end: 12.1 }] })
  const n = s.saveSectionPresets()
  assert.equal(n, 4)
  const names = s.presets.value.map(p => p.name)
  assert.ok(names.includes('Chorus 2 · bars 9–10'), names.join(', '))
  assert.ok(names.includes('Verse 1 · bars 3–4'))
  assert.ok(!names.some(n => n.startsWith('Chorus 1')), 'existing range skipped')
  assert.equal(s.saveSectionPresets(), 0, 'second run adds nothing')
})

await test('selectRange loops a Song Map section with its label', () => {
  const s = createPracticeSession({ duration: 20, structure })
  s.selectRange(8, 12, 'Chorus 1')
  assert.equal(s.isLooping.value, true)
  assert.equal(s.loopSummary.value.label, 'Chorus 1')
  assert.equal(s.barRangeText(), 'bars 5–6')
})

await test('speed rounds to 0.01 within 0.25–2; ±0.05 steps; key is an integer within ±12', () => {
  const s = createPracticeSession({ duration: 10 })
  s.setRate(0.123); close(s.rate.value, 0.25)
  s.setRate(3); close(s.rate.value, 2)
  s.setRate(0.756); close(s.rate.value, 0.76)
  s.setRate(1); s.stepRate(-1); close(s.rate.value, 0.95)
  for (let i = 0; i < 40; i++) s.stepRate(1)
  close(s.rate.value, 2)
  s.setPitch(4.6); assert.equal(s.pitch.value, 5)
  s.setPitch(-20); assert.equal(s.pitch.value, -12)
  s.setPitch(99); assert.equal(s.pitch.value, 12)
})

await test('formatTime / parseTime match the original app', () => {
  assert.equal(formatTime(83.4, true), '1:23.4')
  assert.equal(formatTime(83), '1:23')
  assert.equal(formatTime(3725), '1:02:05')
  close(parseTime('1:23.4'), 83.4)
  close(parseTime('83'), 83)
  assert.ok(Number.isNaN(parseTime('abc')))
})

console.log('keymap')

await test('every documented key maps to the same command as before', () => {
  const k = (key, extra = {}) => matchKey({ key, target: null, ...extra })
  assert.deepEqual(k(' '), { type: 'toggle-play' })
  assert.deepEqual(k('r'), { type: 'restart' })
  assert.deepEqual(k('R'), { type: 'restart' })
  assert.deepEqual(k('ArrowLeft'), { type: 'seek-by', seconds: -1 })
  assert.deepEqual(k('ArrowRight'), { type: 'seek-by', seconds: 1 })
  assert.equal(k('ArrowLeft', { altKey: true }), null, 'Alt+← is left to the tab view (sync nudge)')
  assert.deepEqual(k('['), { type: 'set-start' })
  assert.deepEqual(k(']'), { type: 'set-end' })
  assert.deepEqual(k('l'), { type: 'toggle-loop' })
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => k(String(n)).rate), [0.25, 0.75, 1, 1.25, 1.5, 2])
  assert.deepEqual(k('-'), { type: 'step-rate', dir: -1 })
  assert.deepEqual(k('='), { type: 'step-rate', dir: 1 })
  assert.deepEqual(k('+'), { type: 'step-rate', dir: 1 })
  assert.deepEqual(k(',', { code: 'Comma' }), { type: 'section', dir: -1, extend: false })
  assert.deepEqual(k('>', { code: 'Period', shiftKey: true }), { type: 'section', dir: 1, extend: true })
  assert.deepEqual(k('p'), { type: 'toggle-inspector' })
  assert.deepEqual(k('f'), { type: 'focus-view' })
  assert.deepEqual(k('?'), { type: 'shortcuts' })
  assert.deepEqual(k('Escape'), { type: 'escape' })
  assert.equal(k('x'), null)
  assert.equal(k('r', { metaKey: true }), null, 'Cmd/Ctrl shortcuts belong to the browser')
})

await test('keys typed into text fields are ignored, except Escape', () => {
  const input = { tagName: 'INPUT', type: 'text' }
  assert.equal(matchKey({ key: ' ', target: input }), null)
  assert.equal(matchKey({ key: 'l', target: { tagName: 'TEXTAREA' } }), null)
  assert.deepEqual(matchKey({ key: 'Escape', target: input }), { type: 'escape' })
  assert.deepEqual(matchKey({ key: ' ', target: { tagName: 'INPUT', type: 'range' } }), { type: 'toggle-play' }, 'sliders do not swallow shortcuts')
})

await test('the shortcut table lists P and F', () => {
  const all = KEYMAP.flatMap(e => e.keys)
  for (const key of ['Space', 'R', '[', ']', 'L', 'P', 'F', '?', 'Esc', ',', '.']) assert.ok(all.includes(key), key)
})

console.log('routes')

await test('parses and builds every route', () => {
  const cases = [
    ['', { name: 'landing' }], ['#/', { name: 'landing' }], ['#/library', { name: 'library' }],
    ['#/song/sess_abc/mixer', { name: 'song', id: 'sess_abc', view: 'mixer' }],
    ['#/song/yt-dQw4w9WgXcQ', { name: 'song', id: 'yt-dQw4w9WgXcQ' }],
    ['#/settings/storage', { name: 'settings', section: 'storage' }], ['#/settings', { name: 'settings' }],
    ['#/__kit', { name: 'kit' }],
  ]
  for (const [hash, expected] of cases) assert.deepEqual(parseRoute(hash), expected, hash)
  for (const [, r] of cases.slice(1)) assert.deepEqual(parseRoute(href(r)), r, `round trip ${href(r)}`)
  assert.equal(href({ name: 'song', id: 'a b/c', view: 'tabs3d' }), '#/song/a%20b%2Fc/tabs3d')
  assert.deepEqual(parseRoute('#/song/a%20b%2Fc/tabs3d'), { name: 'song', id: 'a b/c', view: 'tabs3d' })
})

await test('legacy #/workspace and unknown routes go to the Library; bad views are dropped', () => {
  assert.deepEqual(parseRoute('#/workspace'), { name: 'library' })
  assert.deepEqual(parseRoute('#/nope/x'), { name: 'library' })
  assert.deepEqual(parseRoute('#/song/abc/bogus'), { name: 'song', id: 'abc' })
  assert.deepEqual(parseRoute('#/settings/bogus'), { name: 'settings' })
})

console.log('library')

await test('buildSongs merges a video into its stem session and sets badges', () => {
  const now = Date.now()
  const videos = [
    { videoId: 'AAAAAAAAAAA', title: 'Song A', lastVisited: now - 1000, presets: [{ id: 'p', name: 'x', start: 0, end: 1 }] },
    { videoId: 'BBBBBBBBBBB', title: 'Song B', lastVisited: now - 5000 },
  ]
  const local = [
    { id: 'sess_a', fileName: 'YouTube — Song A', youtubeVideoId: 'AAAAAAAAAAA', youtubeVideoTitle: 'Song A', duration: 200, createdAt: now - 9000, stemNames: ['drums', 'bass'], model: 'm', tabSheet: { fileName: 't.gp' }, songStructure: structure, lyricTrack: { segments: [{ text: 'hi' }] } },
    { id: 'sess_file', fileName: 'my-take.wav', duration: 90, createdAt: now - 100, stemNames: ['drums'], model: 'm' },
  ]
  const cloud = [
    { id: 'sess_a', fileName: 'x', duration: 1, createdAt: 0, stemNames: [], model: 'm' },
    { id: 'sess_cloud', fileName: 'Cloud only.mp3', duration: 60, createdAt: now - 20000, stemNames: ['drums'], model: 'm' },
  ]
  const songs = buildSongs(videos, local, cloud, { CCCCCCCCCCC: { title: 'Cloud video', lastVisited: now - 30000 } })
  assert.deepEqual(songs.map(s => s.id), ['sess_file', 'sess_a', 'yt-BBBBBBBBBBB', 'sess_cloud', 'yt-CCCCCCCCCCC'])
  const a = songs.find(s => s.id === 'sess_a')
  assert.equal(a.title, 'Song A')
  assert.deepEqual([a.hasStems, a.hasTabs, a.hasLyrics, a.hasSongMap, a.inCloud, a.localAvailable], [true, true, true, true, true, true])
  assert.equal(a.updatedAt, now - 1000, 'most recent of session and video')
  assert.equal(songs.filter(s => s.youtubeVideoId === 'AAAAAAAAAAA').length, 1, 'one card per video')
  const c = songs.find(s => s.id === 'sess_cloud')
  assert.deepEqual([c.localAvailable, c.inCloud], [false, true])
  const yb = songs.find(s => s.id === 'yt-BBBBBBBBBBB')
  assert.deepEqual([yb.source, yb.hasStems, yb.localAvailable], ['youtube', false, true])
  assert.equal(songs.find(s => s.id === 'yt-CCCCCCCCCCC').localAvailable, false)
})

await test('parseYouTubeId accepts the same link shapes as before', () => {
  for (const url of ['dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ']) {
    assert.equal(parseYouTubeId(url), 'dQw4w9WgXcQ', url)
  }
  assert.equal(parseYouTubeId('https://example.com/watch'), null)
  assert.equal(parseYouTubeId(''), null)
  assert.deepEqual(Object.keys(sanitizeVideoState({ videoId: 'x', source: 'cloud', start: 1 })).sort(), ['start', 'videoId'])
})

console.log('prefs')

await test('defaults and round trips use the existing keys and shapes', async () => {
  mem.clear()
  localStorage.setItem('weblooper_loops_panel', 'closed')
  localStorage.setItem('weblooper_tab_display', '2d')
  const prefs = await import('../src/app/services/prefs.ts?fresh=' + Date.now())
  assert.equal(prefs.processingDefault.value, 'ask')
  assert.equal(prefs.inspectorOpen.value, false, "'closed' → closed")
  assert.equal(prefs.tabDisplay.value, '2d')
  assert.equal(prefs.noteSpeed.value, 'normal')
  assert.equal(prefs.snapDefault.value, null)
  prefs.inspectorOpen.value = true
  assert.equal(localStorage.getItem('weblooper_loops_panel'), 'open')
  prefs.processingDefault.value = 'browser'
  assert.equal(localStorage.getItem('weblooper_processing_default'), 'browser')
  prefs.showEngineDetails.value = true
  assert.equal(localStorage.getItem('weblooper_show_engine_details'), '1')
  prefs.setLastPracticeView('sess_a', 'tabs3d')
  assert.equal(prefs.lastPracticeView('sess_a'), 'tabs3d')
})


// ---------------------------------------------------------------------------
// Live: StemPlayer level meters
// ---------------------------------------------------------------------------
const url = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
let reachable = false
try { reachable = (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok } catch {}
if (!reachable) {
  console.log(`SKIP StemPlayer level meters (dev server not reachable at ${url})`)
} else {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE, args: ['--autoplay-policy=no-user-gesture-required'] })
  try {
    const page = await browser.newPage()
    await page.goto(`${url}#/__kit`)
    const levels = await page.evaluate(async () => {
      const { StemPlayer } = await import('/src/stems/stem-player.ts')
      const sr = 44100
      const sine = new AudioBuffer({ length: sr * 2, sampleRate: sr, numberOfChannels: 1 })
      const d = sine.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / sr)
      const silent = new AudioBuffer({ length: sr * 2, sampleRate: sr, numberOfChannels: 1 })
      const p = new StemPlayer()
      p.loadStems([{ name: 'tone', buffer: sine }, { name: 'silent', buffer: silent }])
      const before = p.getStemLevels()
      p.play()
      await new Promise(r => setTimeout(r, 400))
      const playing = p.getStemLevels()
      p.setStemMuted('tone', true)
      await new Promise(r => setTimeout(r, 300))
      const muted = p.getStemLevels()
      await p.replaceStems(['silent'], [{ name: 'silent2', buffer: silent }])
      const names = Object.keys(p.getStemLevels())
      p.dispose()
      return { before, playing, muted, names }
    })
    assert.equal(levels.before.tone, -100, 'silent before playback')
    assert.ok(levels.playing.tone > -20, `1 kHz sine above −20 dBFS (got ${levels.playing.tone})`)
    assert.equal(levels.playing.silent, -100, 'silent stem reads −100')
    assert.ok(levels.muted.tone < -60, `muted stem is post-fader silent (got ${levels.muted.tone})`)
    assert.deepEqual(levels.names.sort(), ['silent2', 'tone'], 'analysers follow replaceStems')
    passed++
    console.log('  ✓ StemPlayer.getStemLevels reports per-stem RMS dBFS (live)')
  } finally {
    await browser.close()
  }
}

console.log(`\n${passed} passed`)
