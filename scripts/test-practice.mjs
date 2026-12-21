import assert from 'node:assert/strict'
import { chromium } from 'playwright'

// Practice screen : one screen for stem songs and YouTube songs —
// view switcher, Song Map/timeline, Player & Loops inspector, transport,
// keyboard, reload restore, responsive layout, and no native dialogs.
const base = process.env.WEBLOOPER_URL || 'http://127.0.0.1:5173/weblooper/'
const browser = await chromium.launch({ headless: true, channel: process.env.CURRENT_CHROMIUM_EXECUTABLE ? undefined : 'chrome', executablePath: process.env.CURRENT_CHROMIUM_EXECUTABLE, args: ['--autoplay-policy=no-user-gesture-required'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await context.route(/youtube\.com\/iframe_api|i\.ytimg\.com|youtube\.com\/oembed/, r => r.fulfill({ status: 404, body: '' }))
// Fake YouTube player (duration 445 s) driven by wall-clock time.
await context.addInitScript(() => {
  window.__weblooperTestHooks = {
    youtubePlayer: (host, cfg) => {
      const frame = document.createElement('div')
      frame.className = 'fake-yt'
      frame.style.cssText = 'width:100%;height:100%;background:#222'
      host.appendChild(frame)
      let t = 0, playing = false, rate = 1, last = performance.now(), muted = false, volume = 100
      const tick = () => { const now = performance.now(); if (playing) t = Math.min(445, t + ((now - last) / 1000) * rate); last = now }
      const fire = state => cfg.events.onStateChange({ data: state })
      const p = {
        getDuration: () => 445,
        getCurrentTime: () => { tick(); return t },
        seekTo: s => { tick(); t = s; window.__ytSeeks = (window.__ytSeeks || []).concat(s) },
        playVideo: () => { tick(); playing = true; fire(1) },
        pauseVideo: () => { tick(); playing = false; fire(2) },
        getPlayerState: () => (playing ? 1 : 2),
        setPlaybackRate: r => { tick(); rate = r; window.__ytRate = r },
        mute: () => { muted = true }, unMute: () => { muted = false }, isMuted: () => muted,
        setVolume: v => { volume = v }, getVolume: () => volume,
        destroy: () => frame.remove(),
        _jump: s => { tick(); t = s },
      }
      window.__fakeYT = p
      setTimeout(() => cfg.events.onReady({}), 30)
      return p
    },
  }
})
const page = await context.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('dialog', async d => { errors.push(`native ${d.type()} dialog: ${d.message()}`); await d.dismiss() })
const pass = m => console.log(`PASS ${m}`)
const raf = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))

const PRESETS = Array.from({ length: 12 }, (_, i) => ({ id: `loop-${i}`, name: `Section ${i + 1}`, start: i / 10, end: 2 + i / 20 }))
const SONG_ID = 'practice-test'
async function openStem({ persist = false, view } = {}) {
  await page.evaluate(async ({ PRESETS, SONG_ID, persist, view }) => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('weblooper_stem_state_') || k.startsWith('weblooper_view_')) localStorage.removeItem(k)
    const sr = 44100
    const tone = hz => { const b = new AudioBuffer({ length: sr * 3, sampleRate: sr, numberOfChannels: 1 }); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = 0.2 * Math.sin(2 * Math.PI * hz * i / sr); return b }
    await window.__weblooper.openStemSong({ id: SONG_ID, fileName: 'Responsive practice test — long track title', duration: 3, presets: PRESETS },
      ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'].map((name, i) => ({ name, buffer: tone(220 + i * 40) })), { persist, view })
  }, { PRESETS, SONG_ID, persist, view })
  await page.waitForSelector('[data-screen=practice][data-song-id] [data-role=transport]')
}
const ctlEval = fn => page.evaluate(`(${fn})(window.__weblooper.practice())`)
const stripText = () => page.locator('[data-role=strip-loop]').textContent()
const inspectorShown = () => page.locator('[data-role=inspector]').count().then(n => n > 0)

try {
  await page.goto(`${base}#/library`)
  await page.waitForFunction(() => window.__weblooper?.openStemSong)
  await page.evaluate(() => { localStorage.removeItem('weblooper_loops_panel'); localStorage.removeItem('weblooper_snap_mode') })

  // ---------- Stem song ----------
  await openStem()
  const views = await page.locator('[aria-label=View] [role=radio]').evaluateAll(els => els.map(e => e.dataset.value))
  assert.deepEqual(views, ['tabs3d', 'tabs2d', 'mixer', 'lyrics'], 'no Video view for a file-based stem song')
  assert.equal(await page.locator('[aria-label=View] [aria-checked=true]').getAttribute('data-value'), 'mixer', 'Mixer is the default view')
  assert.equal(await page.evaluate(() => location.hash), `#/song/${SONG_ID}/mixer`)
  assert.match(await page.locator('[data-role=song-title]').textContent(), /Responsive practice test/)
  pass('stem song opens on the Mixer view with the views that apply (no Video)')

  // Inspector: docked, 320 px; P toggles; strip when closed.
  const w = await page.locator('[data-role=inspector]').evaluate(el => el.getBoundingClientRect().width)
  assert.ok(Math.abs(w - 320) <= 2, `inspector is 320 px (got ${w})`)
  await page.keyboard.press('p')
  await raf()
  assert.equal(await inspectorShown(), false, 'P hides the inspector')
  assert.equal(await page.evaluate(() => localStorage.getItem('weblooper_loops_panel')), 'closed')
  assert.equal(await stripText(), 'Full track')
  await ctlEval(c => c.loadPreset(c.session.presets.value[2]))
  await page.waitForFunction(() => document.querySelector('[data-role=strip-loop]').textContent === 'Section 3 · 0:00–0:02')
  assert.equal(await page.locator('[data-role=inspector-strip]').getAttribute('data-looping'), 'true')
  await ctlEval(c => c.pause())
  pass('inspector docks at 320 px; P toggles and remembers it; strip shows “Full track”, then “Section 3 · 0:00–0:02”')

  // Speed 0.75× shows in the strip and the speed pill.
  await page.keyboard.press('2')
  await page.waitForFunction(() => document.querySelector('[data-role=strip-rate]').textContent === '0.75×')
  assert.equal((await page.locator('[data-role=speed-pill]').textContent()).trim(), '0.75×')
  await page.waitForFunction(() => !window.__weblooper.playback().stretching.value.active, null, { timeout: 30000 })
  await page.keyboard.press('3')
  await page.waitForFunction(() => document.querySelector('[data-role=strip-rate]').textContent === '1×')
  await page.waitForFunction(() => !window.__weblooper.playback().stretching.value.active, null, { timeout: 30000 })
  pass('speed key 2 → 0.75× in the strip and the transport pill; 3 → 1×')

  // Clicking the strip opens the inspector.
  await page.locator('[data-role=inspector-strip]').click()
  await page.locator('[data-role=inspector]').waitFor()

  // Save loop "Riff" via the in-app prompt.
  await ctlEval(c => c.session.setRegion(0.5, 1.5))
  await page.locator('[data-action=save-loop]').click()
  const prompt = page.locator('[data-role=prompt-sheet]')
  await prompt.waitFor()
  assert.equal(await prompt.locator('input').inputValue(), 'Loop 0:00–0:01')
  await prompt.locator('input').fill('Riff')
  await page.keyboard.press('Enter')
  await prompt.waitFor({ state: 'detached' })
  const firstRow = page.locator('[data-role=saved-loops] [role=listitem]').first()
  assert.match(await firstRow.textContent(), /Riff/)
  assert.equal(await firstRow.evaluate(el => el.classList.contains('is-active')), true, 'new loop is first and active')
  assert.equal(await page.locator('[data-role=saved-loops] [role=listitem]').count(), 13)
  // Rename + delete through menus/sheets.
  await firstRow.locator('button[aria-haspopup=menu]').click()
  await page.locator('[role=menuitem]', { hasText: 'Rename…' }).click()
  await prompt.waitFor()
  await prompt.locator('input').fill('Main riff')
  await prompt.locator('[data-action=confirm]').click()
  await prompt.waitFor({ state: 'detached' })
  assert.match(await firstRow.textContent(), /Main riff/)
  await firstRow.locator('button[aria-haspopup=menu]').click()
  await page.locator('[role=menuitem]', { hasText: 'Delete' }).click()
  await page.waitForFunction(() => document.querySelectorAll('[data-role=saved-loops] [role=listitem]').length === 12)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(s => s.id === 'practice-test').presets.length)
  assert.equal(stored, 12, 'presets saved to the session meta')
  pass('Save loop names it in a sheet (first + active); Rename and Delete work from the row menu; presets persist')

  // Clear loop → Full track.
  await page.locator('[data-action=clear-loop]').click()
  assert.equal(await page.locator('[data-role=loop-switch]').getAttribute('aria-checked'), 'false')
  await page.keyboard.press('p')
  await raf()
  assert.equal(await stripText(), 'Full track')
  await page.keyboard.press('p')
  pass('Clear loop returns to “Full track”')

  // Limits: speed 0.25–2, key ±12.
  await ctlEval(c => { c.session.setRate(5); c.session.setPitch(30) })
  assert.deepEqual(await ctlEval(c => [c.session.rate.value, c.session.pitch.value]), [2, 12])
  await ctlEval(c => { c.session.setRate(0.01); c.session.setPitch(-30) })
  assert.deepEqual(await ctlEval(c => [c.session.rate.value, c.session.pitch.value]), [0.25, -12])
  await ctlEval(c => { c.session.setRate(1); c.session.setPitch(0) })
  await page.waitForFunction(() => !window.__weblooper.playback().stretching.value.active, null, { timeout: 60000 })
  pass('speed stays within 0.25–2× and key within ±12')

  // Transport: Play button, Space, Restart, [ and ].
  await page.locator('[data-action=play]').click()
  await page.waitForFunction(() => window.__weblooper.playback().playing.value)
  assert.equal(await page.locator('[data-action=play]').getAttribute('aria-label'), 'Pause')
  await page.waitForFunction(() => window.__weblooper.playback().time.value > 0.6)
  await page.keyboard.press('[')
  const start = await ctlEval(c => c.session.loopStart.value)
  assert.ok(start > 0.5, `[ sets loop start at the playhead (${start})`)
  await page.waitForFunction(s => window.__weblooper.playback().time.value > s + 0.5, start)
  await page.keyboard.press(']')
  const end = await ctlEval(c => c.session.loopEnd.value)
  assert.ok(end > start + 0.2, `] sets loop end (${end})`)
  await page.keyboard.press('l')
  assert.equal(await ctlEval(c => c.session.isLooping.value), true)
  await page.keyboard.press(' ')
  await page.waitForFunction(() => !window.__weblooper.playback().playing.value)
  await page.locator('[data-action=restart]').click()
  await page.waitForFunction(() => window.__weblooper.playback().playing.value)
  const t = await page.evaluate(() => window.__weblooper.playback().getTime())
  assert.ok(t >= start - 0.05 && t < start + 0.6, `Restart starts at the loop start (${t})`)
  await page.keyboard.press(' ')
  assert.match(await page.locator('[data-role=current-time]').textContent(), /^0:0\d/)
  pass('Play/Pause by button and Space; [ ] set loop edges at the playhead; L loops; Restart starts from the loop')

  // Shortcuts sheet.
  await page.keyboard.press('?')
  const sc = page.locator('[data-role=shortcuts-sheet]')
  await sc.waitFor()
  const keys = await sc.locator('kbd').allTextContents()
  assert.ok(keys.includes('P') && keys.includes('F'), 'shortcut list includes P and F')
  await page.keyboard.press('Escape')
  await sc.waitFor({ state: 'detached' })
  pass('? opens the shortcuts sheet (with P and F); Escape closes it')

  // ---------- Mixer: channels, dB faders, meters, Solo / Mute / Reset ----------
  await page.locator('[aria-label=View] [role=radio][data-value=mixer]').click()
  const channels = page.locator('[data-role=channel]')
  assert.deepEqual(await channels.evaluateAll(els => els.map(e => e.dataset.stem)), ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other'])
  assert.deepEqual(await channels.locator('[data-role=channel-name]').allTextContents(), ['Drums', 'Bass', 'Guitar', 'Piano', 'Vocals', 'Other'])
  assert.equal(await page.locator('[data-role=channel] .wl-ch__icon svg').count(), 6, 'one instrument icon per channel')
  const drumsFader = page.locator('[data-role=channel][data-stem=drums] [data-role=fader]')
  assert.equal(await drumsFader.getAttribute('aria-valuenow'), '0')
  await drumsFader.focus()
  await page.keyboard.press('PageDown')
  assert.equal(await drumsFader.getAttribute('aria-valuenow'), '-6')
  assert.equal((await page.locator('[data-role=channel][data-stem=drums] [data-role=db-value]').textContent()).trim(), '−6.0 dB')
  await page.waitForTimeout(950)
  const drumsGain = await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(s => s.id === 'practice-test').stemMix?.drums?.gain)
  assert.ok(Math.abs(drumsGain - 0.501) < 0.002, `−6 dB stores gain ≈ 0.501 (got ${drumsGain})`)
  // Bottom of the fader is silence (−∞); double-click resets to 0 dB.
  await page.keyboard.press('Home')
  assert.equal(await page.evaluate(() => window.__weblooper.playback().player.getStemMix().drums.gain), 0)
  assert.equal((await page.locator('[data-role=channel][data-stem=drums] [data-role=db-value]').textContent()).trim(), '−∞ dB')
  await drumsFader.dblclick()
  assert.equal(await page.evaluate(() => window.__weblooper.playback().player.getStemMix().drums.gain), 1)
  pass('Mixer: one channel per stem with icon and name; −6 dB stores gain ≈ 0.501 after 800 ms; −∞ is silence; double-click resets to 0 dB')

  // Meters move while playing and stop when the Mixer is hidden.
  await ctlEval(c => { c.session.clearLoop(); c.session.setLooping(true) })
  await page.locator('[data-action=play]').click()
  await page.waitForFunction(() => Number(document.querySelector('[data-role=meter][data-stem=bass]').dataset.db) > -30, null, { timeout: 5000 })
  const levelsSeen = await page.evaluate(() => [...document.querySelectorAll('[data-role=meter]')].map(m => Number(m.dataset.db)))
  assert.ok(levelsSeen.every(v => v > -40), `every non-silent stem shows a level (${levelsSeen.join(', ')})`)
  const barScale = await page.locator('[data-role=meter][data-stem=bass] .wl-meter__bar').evaluate(el => el.style.transform)
  assert.match(barScale, /scale3d\(1, ?0\.[1-9]/, `meter bar scales with the level (${barScale})`)
  await page.locator('[aria-label=View] [role=radio][data-value=lyrics]').click()
  await page.waitForTimeout(200)
  const hiddenDb = await page.evaluate(() => Number(document.querySelector('[data-role=meter][data-stem=bass]').dataset.db))
  assert.equal(hiddenDb, -100, 'meters stop (reset) while the Mixer is hidden')
  await page.locator('[aria-label=View] [role=radio][data-value=mixer]').click()
  await page.locator('[data-action=play]').click()
  pass('level meters move while a stem plays and stop while the Mixer is hidden')

  const bass = page.locator('[data-role=channel][data-stem=bass]')
  await bass.getByRole('button', { name: 'Solo Bass' }).click()
  assert.equal(await bass.getByRole('button', { name: 'Solo Bass' }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('[data-role=channel][data-stem=drums]').evaluate(el => el.classList.contains('is-quiet')), true, 'other channels dim while Bass is soloed')
  await page.locator('[data-role=channel][data-stem=vocals]').getByRole('button', { name: 'Mute Vocals' }).click()
  let mix = await page.evaluate(() => window.__weblooper.playback().player.getStemMix())
  assert.deepEqual([mix.bass.soloed, mix.vocals.muted], [true, true])
  await page.locator('[data-action=reset-mix]').click()
  mix = await page.evaluate(() => window.__weblooper.playback().player.getStemMix())
  assert.ok(Object.values(mix).every(m => m.gain === 1 && !m.muted && !m.soloed), 'Reset clears solo, mute and faders')
  assert.equal(await bass.getByRole('button', { name: 'Solo Bass' }).getAttribute('aria-pressed'), 'false')
  pass('Solo and Mute work per channel (with aria-pressed); Reset restores the mix')

  // ---------- Lyrics: tap a line to seek; edit in a sheet ----------
  await page.locator('[aria-label=View] [role=radio][data-value=lyrics]').click()
  await page.getByRole('button', { name: 'Get lyrics' }).waitFor()
  await page.evaluate(async () => {
    const track = { id: 'lt-1', stemSessionId: 'practice-test', duration: 3, version: 1, metadata: { generatedAt: Date.now(), vocalsStemUsed: true, lyricsModel: 'test' },
      segments: [{ id: 's0', start: 0.2, end: 1, text: 'first line', source: 'ai' }, { id: 's1', start: 1.4, end: 2.2, text: 'secnd line', source: 'ai', chords: [{ time: 1.4, chord: 'Am' }] }, { id: 's2', start: 2.3, end: 2.9, text: 'third line', source: 'ai' }] }
    await window.__weblooper.lyrics.setLyricTrack('practice-test', track)
  })
  const lines = page.locator('[data-role=lyric-lines] .wl-lyric')
  await lines.first().waitFor()
  assert.equal(await lines.count(), 3)
  assert.equal(await lines.nth(1).locator('.wl-chord').textContent(), 'Am', 'chord chips are shown')
  await lines.nth(1).locator('button').click()
  await page.waitForTimeout(150)
  const seekT = await page.evaluate(() => window.__weblooper.playback().getTime())
  assert.ok(Math.abs(seekT - 1.4) <= 0.1, `tapping line 2 seeks to 1.4 s (got ${seekT})`)
  await page.waitForFunction(() => document.querySelectorAll('[data-role=lyric-lines] .wl-lyric')[1].classList.contains('is-active'))
  pass('Lyrics: lines with chord chips; tapping line 2 seeks there (±0.1 s) and highlights it')
  await page.getByRole('button', { name: 'Lyrics options' }).click()
  await page.locator('[role=menuitem]', { hasText: 'Edit lyrics…' }).click()
  const editor = page.locator('[data-role=lyrics-editor]')
  await editor.waitFor()
  assert.equal(await editor.locator('textarea').inputValue(), 'first line\nsecnd line\nthird line')
  await editor.locator('textarea').fill('first line\nsecond line\nthird line')
  await editor.locator('[data-action=save-lyrics]').click()
  await editor.waitFor({ state: 'detached' })
  assert.equal(await lines.nth(1).locator('.wl-lyric__text').textContent(), 'second line')
  const savedTrack = await page.evaluate(() => JSON.parse(localStorage.getItem('weblooper_stem_sessions_v1')).find(s => s.id === 'practice-test').lyricTrack)
  assert.deepEqual(savedTrack.segments.map(s => [s.text, s.start]), [['first line', 0.2], ['second line', 1.4], ['third line', 2.3]], 'edit keeps the timing and saves the words')
  pass('Edit lyrics opens a sheet editor; Save keeps timing and stores the corrected words')

  // ---------- Reload restores song + view; Back → Library ----------
  await openStem({ persist: true })
  await page.locator('[aria-label=View] [role=radio][data-value=lyrics]').click()
  await page.waitForFunction(id => location.hash === `#/song/${id}/lyrics`, SONG_ID)
  await ctlEval(c => c.session.setRegion(1, 2))
  await page.waitForTimeout(100)
  await page.reload()
  await page.waitForSelector('[data-screen=practice] [data-role=transport]', { timeout: 30000 })
  assert.equal(await page.locator('[aria-label=View] [aria-checked=true]').getAttribute('data-value'), 'lyrics', 'reload restores the view')
  assert.deepEqual(await page.evaluate(() => [window.__weblooper.practice().session.loopStart.value, window.__weblooper.practice().session.loopEnd.value]), [1, 2], 'reload restores the loop')
  await page.locator('[data-action=back-library]').click()
  await page.waitForSelector('[data-screen=library]')
  await page.goBack()
  await page.waitForSelector('[data-screen=practice] [data-role=transport]')
  assert.equal(await page.evaluate(() => location.hash), `#/song/${SONG_ID}/lyrics`)
  await page.locator('[data-action=back-library]').click()
  await page.waitForSelector('[data-screen=library]')
  pass('reload reopens #/song/<id>/<view> with the same loop; ‹ Library goes back; browser Back returns to the song')

  // ---------- Regression: leave a song with a section looping, come back, press Play ----------
  // It used to play from 0:00 even though the section still showed as selected.
  await openStem({ persist: true })
  await ctlEval(c => { c.selectRange(1, 2); c.pause(); c.seek(1.5) })
  await page.waitForTimeout(350) // state saved
  await page.locator('[data-action=back-library]').click()
  await page.waitForSelector('[data-screen=library]')
  await page.locator(`[data-song-id=${SONG_ID}]`).click()
  await page.waitForFunction(id => window.__weblooper.practice()?.song.id === id, SONG_ID, { timeout: 20000 })
  assert.deepEqual(await ctlEval(c => [c.session.loopStart.value, c.session.loopEnd.value, c.session.isLooping.value]), [1, 2, true], 'loop restored')
  assert.ok(Math.abs((await page.evaluate(() => window.__weblooper.playback().getTime())) - 1) < 0.05, 'reopened with the playhead at the loop start')
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press(' ')
  await page.waitForFunction(() => window.__weblooper.playback().playing.value)
  await page.waitForTimeout(300)
  const tIn = await page.evaluate(() => window.__weblooper.playback().getTime())
  assert.ok(tIn >= 1 && tIn < 2, `Play after reopening starts inside the loop (${tIn})`)
  await page.waitForFunction(() => { const t = window.__weblooper.playback().getTime(); return t >= 1.9 || t < 1.2 }, null, { timeout: 3000 })
  await page.waitForTimeout(400)
  const tLoop = await page.evaluate(() => window.__weblooper.playback().getTime())
  assert.ok(tLoop >= 1 && tLoop < 2, `and keeps looping the section (${tLoop})`)
  // Playhead parked outside the loop (e.g. by a timeline click while paused): Play jumps to the loop start.
  await page.keyboard.press(' ')
  await page.waitForFunction(() => !window.__weblooper.playback().playing.value)
  await ctlEval(c => c.playback.value.seek(0.2))
  await page.locator('[data-action=play]').click()
  await page.waitForTimeout(250)
  const tJump = await page.evaluate(() => window.__weblooper.playback().getTime())
  assert.ok(tJump >= 1 && tJump < 1.6, `Play with the playhead outside the loop starts at the loop start (${tJump})`)
  await page.locator('[data-action=play]').click()
  pass('leaving and reopening a song with a looping section: Play starts in the section and keeps looping it')

  // ---------- YouTube song ----------
  await page.evaluate(() => { localStorage.removeItem('weblooper_state_v1') })
  await page.evaluate(() => window.__weblooper.openYouTubeSong('dQw4w9WgXcQ'))
  await page.waitForFunction(() => window.__weblooper.playback()?.ready.value)
  const ytViews = await page.locator('[aria-label=View] [role=radio]').evaluateAll(els => els.map(e => e.dataset.value))
  assert.deepEqual(ytViews, ['video', 'tabs3d', 'tabs2d'])
  const frame = await page.locator('[data-role=video-frame]').boundingBox()
  assert.ok(Math.abs(frame.width / frame.height - 16 / 9) < 0.02, `video is 16:9 (${frame.width}×${frame.height})`)
  assert.deepEqual(await ctlEval(c => [c.session.duration.value, c.session.loopStart.value, c.session.loopEnd.value]), [445, 0, 30], 'default 30 s loop')
  // Loop at end − 0.08.
  await ctlEval(c => { c.session.setRegion(100, 110); c.session.setLooping(true) })
  await page.evaluate(() => { window.__fakeYT._jump(109.95); window.__ytSeeks = [] })
  await page.waitForFunction(() => (window.__ytSeeks || []).includes(100), null, { timeout: 2000 })
  pass('YouTube song: Video view is 16:9; default 30 s loop; loop jumps back at end − 0.08 s')
  // Save loop + speed persist in weblooper_state_v1.
  await page.locator('[data-action=save-loop]').click()
  await prompt.waitFor()
  await prompt.locator('input').fill('Bridge')
  await page.keyboard.press('Enter')
  await prompt.waitFor({ state: 'detached' })
  await page.keyboard.press('2')
  await page.waitForFunction(() => window.__ytRate === 0.75)
  await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('weblooper_state_v1') || '{}').dQw4w9WgXcQ; return s && s.presets?.[0]?.name === 'Bridge' && s.playbackRate === 0.75 && s.start === 100 && s.end === 110 && s.isLooping === true })
  pass('YouTube: saved loops, loop and speed persist in weblooper_state_v1; speed reaches the player')

  // ---------- Stems finish for the YouTube song that's open: the page becomes the stem song ----------
  // It used to stay on the Video view; you had to leave and reopen to get the Mixer and Tabs.
  await page.evaluate(() => {
    const { jobs } = window.__weblooper
    jobs.startJob('separate-local', 'Rick test', async () => {
      const { saveStemSession } = await import('/src/stems/persistence.ts')
      const sr = 22050
      const names = ['drums', 'bass', 'guitar', 'piano', 'vocals', 'other']
      const stems = names.map(name => ({ name, buffer: new AudioBuffer({ length: sr * 3, sampleRate: sr, numberOfChannels: 1 }) }))
      const meta = { youtubeVideoId: 'dQw4w9WgXcQ', youtubeVideoTitle: 'Rick test', fileName: 'YouTube — Rick test', duration: 3, stemNames: names, model: 'test' }
      const id = await saveStemSession(meta, stems, 'rick-stems-test')
      await window.__weblooper.library.refresh()
      return { sessionId: id, meta: { ...meta, id, createdAt: Date.now() }, stems }
    })
  })
  await page.waitForFunction(() => window.__weblooper.practice()?.song.id === 'rick-stems-test', null, { timeout: 20000 })
  assert.equal(await page.evaluate(() => location.hash), '#/song/rick-stems-test/mixer')
  await page.locator('[data-role=channel]').first().waitFor()
  assert.deepEqual(await page.locator('[aria-label=View] [role=radio]').evaluateAll(els => els.map(e => e.dataset.value)), ['video', 'tabs3d', 'tabs2d', 'mixer', 'lyrics'])
  await page.locator('[aria-label=View] [role=radio][data-value=tabs3d]').click()
  await page.getByRole('button', { name: 'Import Guitar Pro / MusicXML' }).waitFor()
  pass('when stems finish for the open YouTube song, the page switches to the stem song (Mixer, Tabs with import) without reopening')
  await page.evaluate(() => window.__weblooper.openYouTubeSong('dQw4w9WgXcQ'))
  await page.waitForFunction(() => window.__weblooper.playback()?.ready.value)

  // ---------- Phone: overlay inspector ----------
  await page.setViewportSize({ width: 390, height: 844 })
  await raf()
  assert.equal(await inspectorShown(), false, 'phone starts with the inspector closed')
  const stripBox = await page.locator('[data-role=inspector-strip]').boundingBox()
  const transportBox = await page.locator('[data-role=transport]').boundingBox()
  assert.ok(stripBox.y + stripBox.height <= transportBox.y + 1, 'strip sits above the transport')
  await page.locator('[data-role=inspector-strip]').click()
  await page.locator('[data-role=inspector-overlay]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[data-role=inspector-overlay]').waitFor({ state: 'detached' })
  assert.ok(await page.locator('[data-action=play]').isVisible())
  await page.locator('[data-role=timeline]').click({ position: { x: 20, y: 10 } })
  pass('390×844: inspector is an overlay; strip above the transport; Escape closes it; Play and timeline stay usable')

  // ---------- Viewports × inspector open/closed: no page scroll, nothing clipped ----------
  await openStem()
  for (const [vw, vh] of [[1728, 963], [1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 640], [844, 390]]) {
    await page.setViewportSize({ width: vw, height: vh })
    for (const open of [false, true]) {
      await page.evaluate(o => {
        const c = window.__weblooper.practice()
        if (c.wide.value) window.__weblooper.prefs.inspectorOpen.value = o
        else c.overlayOpen.value = o
      }, open)
      await raf()
      const m = await page.evaluate(() => {
        const d = document.documentElement
        const inView = sel => { const el = document.querySelector(sel); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 }
        return {
          noScroll: d.scrollHeight <= innerHeight && d.scrollWidth <= innerWidth,
          play: inView('[data-action=play]'), timeline: inView('[data-role=timeline]'), views: inView('[aria-label=View]'),
          back: inView('[data-action=back-library]'),
        }
      })
      assert.deepEqual(m, { noScroll: true, play: true, timeline: true, views: true, back: true }, `${vw}×${vh} inspector ${open ? 'open' : 'closed'}`)
    }
  }
  pass('no page scroll and no clipped controls at all 7 viewports with the inspector open and closed')

  assert.deepEqual(errors, [], 'no page errors and no native dialogs')
  pass('no page errors and no native alert/confirm/prompt')
} finally {
  await browser.close()
}
