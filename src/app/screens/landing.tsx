// Landing page (#/): what WebLooper is, in one screen and a short scroll.
// The product visual is drawn with CSS/SVG only (no images).
import { useEffect, useRef, useState } from 'preact/hooks'
import { Button, Badge } from '../ui/kit/controls'
import { Sheet } from '../ui/kit/overlays'
import { Icon, type IconName } from '../ui/icons'
import { navigate } from '../services/routes'
import { AppMark } from '../shell'
import './landing.css'

const FEATURES: Array<{ icon: IconName; title: string; text: string; tone: string }> = [
  { icon: 'tabs-3d', title: '3D tab highway', text: 'Notes fall toward a 3D fretboard, synced to the real recording.', tone: 'guitar' },
  { icon: 'stems', title: 'Stem separation', text: 'Drums, bass, lead and rhythm guitar, piano, vocals and more.', tone: 'bass' },
  { icon: 'mixer', title: 'Mixer', text: 'Solo or mute any instrument. Practice with the band minus you.', tone: 'drums' },
  { icon: 'loop', title: 'Song Map & looping', text: 'Tap a section to loop it. Snap to bars and beats.', tone: 'piano' },
  { icon: 'waveform', title: 'Speed & key', text: 'Slow down without changing pitch. Change key without changing speed.', tone: 'vocals' },
  { icon: 'lyrics', title: 'Lyrics & chords', text: 'Follow along line by line.', tone: 'other' },
]

const PROCESSING: Array<{ icon: IconName; title: string; text: string }> = [
  { icon: 'activity', title: 'This computer', text: 'Fastest. A free helper uses your computer’s GPU — one command, no install wizard.' },
  { icon: 'waveform', title: 'Browser', text: 'Runs right in this tab with WebGPU. Works offline once the model is downloaded.' },
  { icon: 'cloud', title: 'Cloud', text: 'A free Google Colab GPU in your own Google account, for when your computer is busy.' },
]

const FAQ: Array<{ q: string; a: preact.ComponentChildren }> = [
  { q: 'Is it free?', a: 'Yes. WebLooper is free and open source (MIT). There are no accounts, plans or ads. Processing runs on hardware you already have.' },
  { q: 'Where does my audio go?', a: 'Nowhere we can see. Audio, stems and tabs stay on your device, and — if you turn on sync — in your own Google Drive. WebLooper has no server.' },
  { q: 'Which file formats?', a: 'Audio: MP3, WAV, FLAC, M4A/AAC and anything else your browser can play. Tabs: Guitar Pro (.gp, .gp3–.gp7, .gpx) and MusicXML. You can also paste a YouTube link.' },
  { q: 'Where do I get Guitar Pro tabs?', a: <>Search <a href="https://www.ultimate-guitar.com/search.php?search_type=title&type=500" target="_blank" rel="noopener noreferrer">Ultimate Guitar</a> (Guitar Pro files, free account) or <a href="https://gprotab.net/en" target="_blank" rel="noopener noreferrer">GProTab</a>. The Tabs view links straight to a search for the song you’re practicing.</> },
  { q: 'Which browsers?', a: 'Chrome, Edge, Safari 15+ and Firefox. Separating stems in the browser needs WebGPU (recent Chrome, Edge or Safari); This computer and Cloud work everywhere.' },
]

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })

/** Product visual: Song Map strip, a 3D highway with falling notes and mixer meters. */
function HeroVisual() {
  // A short riff: string (0 = low E), fret (1–5) and when it lands (s into the 6 s loop).
  const notes = [
    { s: 0, f: 3, d: 0 }, { s: 1, f: 2, d: 0.6 }, { s: 1, f: 5, d: 1.2 }, { s: 2, f: 2, d: 1.8 }, { s: 2, f: 4, d: 2.4 },
    { s: 3, f: 2, d: 3.0 }, { s: 4, f: 3, d: 3.6 }, { s: 5, f: 1, d: 4.2 }, { s: 3, f: 4, d: 4.8 }, { s: 0, f: 5, d: 5.4 },
  ]
  const FRETS = 5
  const laneX = (f: number) => `${((f - 0.5) / FRETS) * 100}%`
  const stringY = (s: number) => `${84 - s * 13.6}%`
  const sections = [['Intro', 'intro', 10], ['Verse', 'verse', 22], ['Chorus', 'chorus', 18], ['Solo', 'solo', 14], ['Chorus', 'chorus', 18], ['Outro', 'outro', 10]] as const
  const meters = [['drums', 0.82], ['bass', 0.64], ['guitar', 0.9], ['piano', 0.38], ['vocals', 0.72], ['other', 0.3]] as const
  return (
    <div class="wl-hv" aria-hidden="true">
      <div class="wl-hv__window">
        <div class="wl-hv__bar"><span /><span /><span /><em>Practice · Solo · 0.75×</em></div>
        <div class="wl-hv__map">
          {sections.map(([label, kind, w], i) => (
            <span key={i} class={`wl-hv__sec${label === 'Solo' ? ' is-loop' : ''}`} style={{ flex: w, background: `var(--sec-${kind})` }}>{label}</span>
          ))}
        </div>
        <div class="wl-hv__body">
          <div class="wl-hv__stage">
            {/* Note highway: one lane per fret, tipped back in 3D. */}
            <div class="wl-hv__road">
              {Array.from({ length: FRETS + 1 }, (_, i) => <span key={i} class="wl-hv__lane" style={{ left: `${(i / FRETS) * 100}%` }} />)}
              {notes.map((n, i) => <span key={i} class={`wl-hv__note s${n.s}`} style={{ left: laneX(n.f), animationDelay: `${-n.d}s` }}>{n.f}</span>)}
            </div>
            {/* The guitar: headstock, nut, fretboard with frets, inlays and six coloured strings. */}
            <div class="wl-hv__guitar">
              <svg class="wl-hv__head" viewBox="0 0 60 100" preserveAspectRatio="none">
                <path class="wl-hv__head-shape" d="M60 14 L60 86 L26 96 Q6 98 3 84 L3 16 Q6 2 26 4 Z" />
                {[0, 1, 2, 3, 4, 5].map(i => {
                  const pegY = i < 3 ? 22 + i * 14 : 50 + (i - 2) * 14
                  return <line key={i} class={`wl-hv__head-str s${i}`} x1="60" y1={84 - i * 13.6} x2="14" y2={100 - pegY} />
                })}
                {[0, 1, 2, 3, 4, 5].map(i => <circle key={i} class="wl-hv__peg" cx="11" cy={i < 3 ? 22 + i * 14 : 50 + (i - 2) * 14} r="4.2" />)}
              </svg>
              <div class="wl-hv__board">
                <span class="wl-hv__nut" />
                {Array.from({ length: FRETS }, (_, i) => <span key={i} class="wl-hv__fret" style={{ left: `${((i + 1) / FRETS) * 100}%` }} />)}
                {[3, 5].map(f => <span key={f} class="wl-hv__inlay" style={{ left: laneX(f) }} />)}
                {[0, 1, 2, 3, 4, 5].map(i => <span key={i} class={`wl-hv__str s${i}`} style={{ top: stringY(i), height: `${2.6 - i * 0.3}px` }} />)}
                {notes.map((n, i) => <span key={i} class={`wl-hv__hitfx s${n.s}`} style={{ left: laneX(n.f), top: stringY(n.s), animationDelay: `${-n.d}s` }} />)}
              </div>
            </div>
          </div>
          <div class="wl-hv__mixer">
            {meters.map(([name, v], i) => (
              <div key={name} class="wl-hv__ch" style={{ '--c': `var(--stem-${name})` } as never}>
                <span class="wl-hv__meter"><i style={{ animationDelay: `${-i * 0.37}s`, '--v': String(v) } as never} /></span>
                <span class="wl-hv__dot" />
              </div>
            ))}
          </div>
        </div>
        <div class="wl-hv__transport"><span class="wl-hv__time">1:42.3</span><span class="wl-hv__play"><Icon name="pause" size={16} /></span><span class="wl-hv__pill">0.75×</span></div>
      </div>
    </div>
  )
}

function useReveal(root: { current: HTMLElement | null }) {
  useEffect(() => {
    const el = root.current
    if (!el) return
    const items = Array.from(el.querySelectorAll<HTMLElement>('[data-reveal]'))
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || typeof IntersectionObserver === 'undefined') {
      items.forEach(i => i.classList.add('is-in'))
      return
    }
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target) }
    }, { root: el, threshold: 0.12 })
    items.forEach(i => io.observe(i))
    return () => io.disconnect()
  }, [])
}

export function LandingScreen() {
  const root = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState(false)
  useReveal(root)
  const open = () => navigate({ name: 'library' })
  const links = [['Features', 'features'], ['How it works', 'how'], ['FAQ', 'faq']] as const
  return (
    <div class="wl-landing" ref={root} data-screen="landing">
      <header class="wl-lnav material">
        <AppMark />
        <nav class="wl-lnav__links" aria-label="Sections">
          {links.map(([label, id]) => <button key={id} type="button" class="wl-lnav__link" onClick={() => scrollTo(id)}>{label}</button>)}
        </nav>
        <div class="wl-lnav__right">
          <Button variant="primary" size="sm" onClick={open} data-action="open-app-nav">Open WebLooper</Button>
          <button type="button" class="wl-lnav__menu" aria-label="Menu" aria-haspopup="dialog" aria-expanded={menu ? 'true' : 'false'} onClick={() => setMenu(true)} data-action="menu"><Icon name="menu" size={22} /></button>
        </div>
      </header>

      <main>
        <section class="wl-hero">
          <div class="wl-hero__copy">
            <Badge tone="accent">Free · Private · Runs on your computer</Badge>
            <h1 class="wl-hero__title">Pro practice tools for musicians.</h1>
            <p class="wl-hero__sub">Separate any song into stems, play along with 3D tabs, mix every instrument and loop the hard parts — processed on your own computer, available anywhere.</p>
            <div class="wl-hero__ctas">
              <Button variant="primary" size="lg" icon="play" onClick={open} data-action="open-app">Open WebLooper</Button>
              <Button variant="secondary" size="lg" onClick={() => scrollTo('how')} data-action="how-it-works">How it works</Button>
            </div>
            <p class="wl-hero__fine">No account. No upload. Works with any song you have — an audio file or a YouTube link.</p>
          </div>
          <HeroVisual />
        </section>

        <section class="wl-lsec" id="features" aria-labelledby="features-h">
          <header class="wl-lsec__head" data-reveal>
            <p class="wl-eyebrow">Features</p>
            <h2 id="features-h">Everything you need to learn a song.</h2>
            <p>One practice screen for every song — the tools pros pay for, in your browser.</p>
          </header>
          <div class="wl-features">
            {FEATURES.map(f => (
              <article key={f.title} class="wl-feature" data-reveal style={{ '--c': `var(--stem-${f.tone})` } as never}>
                <span class="wl-feature__icon"><Icon name={f.icon} size={22} /></span>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section class="wl-lsec" id="how" aria-labelledby="how-h">
          <header class="wl-lsec__head" data-reveal>
            <p class="wl-eyebrow">How it works</p>
            <h2 id="how-h">Your computer does the work.</h2>
            <p>Add a song, pick where to separate it, and start practicing. No uploads to us. Ever.</p>
          </header>
          <div class="wl-how">
            {PROCESSING.map((p, i) => (
              <article key={p.title} class="wl-how__card" data-reveal>
                <span class="wl-how__n">{i + 1}</span>
                <span class="wl-how__icon"><Icon name={p.icon} size={22} /></span>
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </article>
            ))}
          </div>
          <div class="wl-anywhere" data-reveal>
            <span class="wl-anywhere__icon"><Icon name="cloud-check" size={28} /></span>
            <div>
              <h3>Available anywhere.</h3>
              <p>Turn on Google Drive sync and your library — stems, tabs, saved loops, Song Maps and lyrics — follows you to your laptop, tablet and phone. It lives in your own Drive.</p>
            </div>
          </div>
        </section>

        <section class="wl-lsec" id="faq" aria-labelledby="faq-h">
          <header class="wl-lsec__head" data-reveal>
            <p class="wl-eyebrow">FAQ</p>
            <h2 id="faq-h">Questions, answered.</h2>
          </header>
          <div class="wl-faq" data-reveal>
            {FAQ.map(f => (
              <details key={f.q} class="wl-faq__item">
                <summary><span>{f.q}</span><Icon name="chevron-down" size={18} /></summary>
                <div class="wl-faq__a">{f.a}</div>
              </details>
            ))}
          </div>
        </section>

        <section class="wl-lcta" data-reveal>
          <h2>Start practicing in seconds.</h2>
          <Button variant="primary" size="lg" onClick={open}>Open WebLooper</Button>
        </section>
      </main>

      <footer class="wl-lfoot">
        <AppMark />
        <p>Built on alphaTab, fretfall, BS-RoFormer, Demucs, Beat This! and more — <a href="#/settings/about">credits</a>.</p>
        <p>MIT licence · <a href="https://github.com/schardosin/weblooper" target="_blank" rel="noopener noreferrer">Source on GitHub</a></p>
      </footer>

      <Sheet open={menu} onClose={() => setMenu(false)} title="WebLooper" size="sm" data-role="landing-menu">
        <nav class="wl-lmenu" aria-label="Sections">
          {links.map(([label, id]) => <button key={id} type="button" class="wl-lmenu__link" onClick={() => { setMenu(false); setTimeout(() => scrollTo(id), 220) }}>{label}<Icon name="chevron-right" size={18} /></button>)}
          <Button variant="primary" size="lg" onClick={() => { setMenu(false); open() }}>Open WebLooper</Button>
        </nav>
      </Sheet>
    </div>
  )
}
