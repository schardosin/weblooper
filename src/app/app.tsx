// App shell: routes, toolbar, global keyboard, overlays.
import type { ComponentChildren } from 'preact'
import { lazy, Suspense } from 'preact/compat'
import { useEffect } from 'preact/hooks'
import { route, startRouter } from './services/routes'
import { matchKey } from './services/keymap'
import { hasOverlay } from './ui/kit/overlays'
import { ToastHost } from './ui/kit/overlays'
import { ProgressRing } from './ui/kit/controls'
import { initDrive, refresh } from './services/library'
import { watchJobs } from './screens/activity'
import { getCommandTarget } from './shell'
import { LibraryScreen } from './screens/library'
import { SettingsScreen } from './screens/settings'
import { LandingScreen } from './screens/landing'
import { AddSongHost } from './screens/add-song-sheet'
import { SeparateSheetHost } from './screens/separate-sheet'
import './app.css'

const PracticeScreen = lazy(() => import('./screens/practice/practice-screen').then(m => ({ default: m.PracticeScreen })))

// The design-system preview is a development tool only.
const KitPreview = import.meta.env.DEV ? lazy(() => import('./kit-preview').then(m => ({ default: m.KitPreview }))) : null

function Loading() {
  return <div class="wl-screen wl-center"><ProgressRing size={28} label="Loading" /></div>
}

export function App() {
  const r = route.value
  useEffect(() => {
    const stop = startRouter()
    void initDrive()
    void refresh()
    const stopJobs = watchJobs()
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const cmd = matchKey(e)
      if (!cmd) return
      // Sheets and menus handle their own keys (Escape is routed by the overlay stack).
      if (hasOverlay()) return
      const target = getCommandTarget()
      if (target && target(cmd, e) !== false) e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => { stop(); stopJobs(); document.removeEventListener('keydown', onKey) }
  }, [])

  let screen: ComponentChildren
  switch (r.name) {
    case 'landing': screen = <LandingScreen />; break
    case 'library': screen = <LibraryScreen />; break
    case 'settings': screen = <SettingsScreen section={r.section} />; break
    case 'song': screen = <Suspense fallback={<Loading />}><PracticeScreen key={r.id} id={r.id} view={r.view} /></Suspense>; break
    case 'kit': screen = KitPreview ? <Suspense fallback={<Loading />}><KitPreview /></Suspense> : <LibraryScreen />; break
  }
  return (
    <>
      {screen}
      <AddSongHost />
      <SeparateSheetHost />
      <ToastHost />
    </>
  )
}
