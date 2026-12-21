// Keyboard shortcuts sheet ("?").
import { Sheet } from '../../ui/kit/overlays'
import { ShortcutsList } from '../settings'

export function ShortcutsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Keyboard shortcuts" size="md" data-role="shortcuts-sheet">
      <ShortcutsList />
    </Sheet>
  )
}
