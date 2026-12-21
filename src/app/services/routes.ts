// Hash routes for the redesigned app. One source of truth for parsing and
// building addresses so reload / Back always restore the same screen.
import { signal } from '@preact/signals'

export const PRACTICE_VIEWS = ['video', 'tabs3d', 'tabs2d', 'mixer', 'lyrics'] as const
export type PracticeView = (typeof PRACTICE_VIEWS)[number]

export const SETTINGS_SECTIONS = ['account', 'processing', 'practice', 'storage', 'shortcuts', 'about'] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

export type Route =
  | { name: 'landing' }
  | { name: 'library' }
  | { name: 'song'; id: string; view?: PracticeView }
  | { name: 'settings'; section?: SettingsSection }
  | { name: 'kit' }

const isView = (v: string | undefined): v is PracticeView => !!v && (PRACTICE_VIEWS as readonly string[]).includes(v)
const isSection = (v: string | undefined): v is SettingsSection => !!v && (SETTINGS_SECTIONS as readonly string[]).includes(v)

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '').replace(/^\/+/, '').replace(/\/+$/, '')
  if (!path) return { name: 'landing' }
  const [head, ...rest] = path.split('/')
  switch (head) {
    case 'library':
      return { name: 'library' }
    case 'song': {
      const id = rest[0] ? decodeURIComponent(rest[0]) : ''
      if (!id) return { name: 'library' }
      return isView(rest[1]) ? { name: 'song', id, view: rest[1] } : { name: 'song', id }
    }
    case 'settings':
      return isSection(rest[0]) ? { name: 'settings', section: rest[0] } : { name: 'settings' }
    case '__kit':
      return { name: 'kit' }
    default:
      // Legacy #/workspace and anything unknown land in the Library.
      return { name: 'library' }
  }
}

export function href(r: Route): string {
  switch (r.name) {
    case 'landing': return '#/'
    case 'library': return '#/library'
    case 'song': return `#/song/${encodeURIComponent(r.id)}${r.view ? `/${r.view}` : ''}`
    case 'settings': return `#/settings${r.section ? `/${r.section}` : ''}`
    case 'kit': return '#/__kit'
  }
}

const currentHash = () => (typeof location === 'undefined' ? '' : location.hash)

export const route = signal<Route>(parseRoute(currentHash()))

export function navigate(r: Route, opts: { replace?: boolean } = {}) {
  const next = href(r)
  if (typeof location === 'undefined') { route.value = r; return }
  if (location.hash === next) { route.value = parseRoute(next); return }
  if (opts.replace) {
    history.replaceState(history.state, '', `${location.pathname}${location.search}${next}`)
    route.value = parseRoute(next)
  } else {
    location.hash = next
  }
}

export function startRouter(): () => void {
  if (typeof window === 'undefined') return () => {}
  const sync = () => {
    const parsed = parseRoute(location.hash)
    // Normalise legacy / unknown addresses so the URL matches the screen.
    const canonical = href(parsed)
    if (location.hash && location.hash !== canonical && parsed.name === 'library' && !location.hash.startsWith('#/library')) {
      history.replaceState(history.state, '', `${location.pathname}${location.search}${canonical}`)
    }
    route.value = parsed
  }
  sync()
  window.addEventListener('hashchange', sync)
  window.addEventListener('popstate', sync)
  return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync) }
}
