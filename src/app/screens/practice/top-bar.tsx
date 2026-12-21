// Practice top bar: back, title, view switcher, Activity, inspector toggle, menu.
import { IconButton, SegmentedControl } from '../../ui/kit/controls'
import { MenuButton, toast, type MenuItem } from '../../ui/kit/overlays'
import { dialogs } from '../../ui/dialogs'
import { Icon, type IconName } from '../../ui/icons'
import { ActivityButton } from '../activity'
import { navigate, type PracticeView } from '../../services/routes'
import { deleteSong, drive, findSong, syncSong } from '../../services/library'
import { openSeparateSheet } from '../separate-sheet'
import type { PracticeController } from './controller'
import { useEffect, useState } from 'preact/hooks'

export const VIEW_META: Record<PracticeView, { label: string; icon: IconName }> = {
  video: { label: 'Video', icon: 'video' },
  tabs3d: { label: '3D Tabs', icon: 'tabs-3d' },
  tabs2d: { label: '2D Tabs', icon: 'tabs-2d' },
  mixer: { label: 'Mixer', icon: 'mixer' },
  lyrics: { label: 'Lyrics', icon: 'lyrics' },
}

function useNarrow(px: number) {
  const q = `(max-width: ${px - 1}px)`
  const [n, setN] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const on = () => setN(m.matches)
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [])
  return n
}

export function TopBar({ ctl, disabledViews = {} }: { ctl: PracticeController; disabledViews?: Partial<Record<PracticeView, string>> }) {
  const song = ctl.song
  const iconOnly = useNarrow(900)
  const libSong = findSong(song.id)
  const subtitle = song.kind === 'stems' ? `Stems · ${song.stems.length} tracks` : 'YouTube'
  const menu = (): MenuItem[] => [
    ...(song.kind === 'youtube'
      ? [{ label: 'Separate stems…', icon: 'stems' as const, run: () => openSeparateSheet({ kind: 'youtube', videoId: song.videoId, title: song.title, duration: ctl.session.duration.value < 35999 ? ctl.session.duration.value : 0 }) }]
      : []),
    libSong?.inCloud
      ? { label: 'Synced to Google Drive', icon: 'cloud-check', disabled: true, run: () => {} }
      : { label: 'Sync to Google Drive', icon: 'upload', disabled: !drive.signedIn.value || !libSong, hint: drive.signedIn.value ? undefined : 'Sign in first', run: async () => {
          toast('Syncing to Google Drive…')
          toast(libSong && (await syncSong(libSong)) ? { message: 'Synced to Google Drive', tone: 'accent' } : { message: 'Couldn’t sync to Google Drive', tone: 'red' })
        } },
    { label: 'Keyboard shortcuts', icon: 'keyboard', hint: '?', run: () => { ctl.shortcutsOpen.value = true } },
    'separator',
    { label: 'Delete song…', icon: 'trash', destructive: true, run: async () => {
      const s = findSong(song.id)
      if (!s) return
      const r = await dialogs.confirm({
        title: `Delete “${song.title}”?`,
        message: song.kind === 'stems' ? 'Removes stems, tabs, loops and lyrics from this device.' : 'Removes this video and its saved loops from your library on this device.',
        confirmLabel: 'Delete', destructive: true,
        checkbox: s.inCloud ? { label: 'Also delete from Google Drive' } : undefined,
      })
      if (!r.ok) return
      ctl.pause()
      navigate({ name: 'library' })
      await deleteSong(s, { cloud: r.checked })
      toast('Deleted')
    } },
  ]
  return (
    <header class="wl-ptop material" data-role="practice-top">
      <div class="wl-ptop__left">
        <button type="button" class="wl-back" onClick={() => { ctl.pause(); navigate({ name: 'library' }) }} data-action="back-library"><Icon name="chevron-left" size={20} /><span class="wl-ptop__back-label">Library</span></button>
        <div class="wl-ptop__titles">
          <h1 class="wl-ptop__title" title={song.title} data-role="song-title">{song.title}</h1>
          <p class="wl-ptop__sub">{subtitle}</p>
        </div>
      </div>
      <div class="wl-ptop__center">
        <SegmentedControl ariaLabel="View" size="sm" iconOnly={iconOnly} value={ctl.view.value} onChange={v => ctl.setView(v)} class="wl-ptop__views"
          options={ctl.views.map(v => ({ value: v, label: VIEW_META[v].label, icon: VIEW_META[v].icon, disabled: !!disabledViews[v], title: disabledViews[v] ?? VIEW_META[v].label }))} />
      </div>
      <div class="wl-ptop__right">
        <ActivityButton />
        <IconButton icon="sidebar" label="Player & Loops (P)" pressed={ctl.inspectorVisible.value} onClick={() => ctl.toggleInspector()} data-action="toggle-inspector" />
        <MenuButton items={menu} label="More" />
      </div>
    </header>
  )
}
