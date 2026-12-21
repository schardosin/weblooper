// Shared app chrome: app mark, toolbar, Drive status and the keyboard command target.
import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { navigate } from './services/routes'
import type { Command } from './services/keymap'
import { Toolbar } from './ui/kit/layout'
import { Button, IconButton, Spinner } from './ui/kit/controls'
import { Popover } from './ui/kit/overlays'
import { Icon } from './ui/icons'
import { drive, refresh, signIn } from './services/library'
import { ActivityButton } from './screens/activity'

/** The screen that owns keyboard commands (Practice registers itself). */
let commandTarget: ((c: Command, e: KeyboardEvent) => boolean | void) | null = null
export function setCommandTarget(fn: typeof commandTarget) { commandTarget = fn }
export function getCommandTarget() { return commandTarget }

export function AppMark({ withName = true }: { withName?: boolean }) {
  return (
    <a class="wl-mark" href="#/library" aria-label="WebLooper library">
      <span class="wl-mark__tile" aria-hidden="true"><Icon name="loop" size={16} /></span>
      {withName && <span class="wl-mark__name">WebLooper</span>}
    </a>
  )
}

const relTime = (t: number | null) => {
  if (!t) return 'not yet'
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function DriveButton() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const status = drive.status.value
  const icon = status === 'signed-out' ? 'cloud-off' : status === 'error' ? 'cloud-off' : status === 'synced' ? 'cloud-check' : 'cloud'
  return (
    <>
      <span class="wl-drive-btn" ref={setAnchor as never}>
        <IconButton icon={icon} label="Google Drive" data-role="drive-button" aria-expanded={open ? 'true' : 'false'} onClick={() => setOpen(o => !o)} active={status === 'synced'} />
        {(status === 'syncing' || status === 'signing-in') && <span class="wl-drive-btn__spin"><Spinner size={10} /></span>}
      </span>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Google Drive" class="wl-drive-pop">
          {drive.signedIn.value ? (
            <div class="wl-drive-pop__body">
              <div class="wl-drive-pop__row"><Icon name="cloud-check" size={22} class="wl-accent" /><div><strong>Google Drive is on</strong><p>{drive.account.value ?? 'Your library syncs across devices.'}</p></div></div>
              <p class="wl-muted">Last synced {status === 'syncing' ? 'now…' : relTime(drive.lastSync.value)}</p>
              <div class="wl-drive-pop__actions">
                <Button size="sm" onClick={() => void refresh()} icon="restart">Sync now</Button>
                <Button size="sm" variant="plain" onClick={() => { setOpen(false); navigate({ name: 'settings', section: 'account' }) }}>Settings…</Button>
              </div>
            </div>
          ) : (
            <div class="wl-drive-pop__body">
              <div class="wl-drive-pop__row"><Icon name="cloud" size={22} /><div><strong>Sync your library across devices</strong><p>Your songs, stems and tabs are saved in your own Google Drive.</p></div></div>
              <Button variant="primary" loading={status === 'signing-in'} onClick={async () => { await signIn(); setOpen(false) }}>Sign in with Google</Button>
            </div>
          )}
        </Popover>
      )}
    </>
  )
}

export function AppToolbar({ center, right }: { center?: ComponentChildren; right?: ComponentChildren }) {
  return (
    <Toolbar
      class="wl-app-toolbar"
      left={<AppMark />}
      center={center}
      right={<>
        <ActivityButton />
        {right}
        <DriveButton />
        <IconButton icon="gear" label="Settings" data-role="settings-button" onClick={() => navigate({ name: 'settings' })} />
      </>}
    />
  )
}

