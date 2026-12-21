// In-app replacement for window.alert / confirm / prompt. Works from any
// module (Preact or not): each call renders its own sheet into #wl-overlays.
import { render } from 'preact'
import { useState } from 'preact/hooks'
import { Button } from './kit/controls'
import {
  ConfirmSheet, PromptSheet, Sheet, ToastHost, overlayRoot, toast,
  type ConfirmOptions, type ConfirmResult, type PromptOptions, type ToastOptions,
} from './kit/overlays'
import type { Tone } from './kit/controls'

function host(): HTMLElement {
  const el = document.createElement('div')
  el.className = 'wl-dialog-host'
  overlayRoot().appendChild(el)
  return el
}

/** Renders `node(resolve)`; closes it (with exit animation) once resolved. */
function mount<T>(node: (open: boolean, resolve: (v: T) => void) => preact.ComponentChild): Promise<T> {
  return new Promise<T>(done => {
    const el = host()
    function Wrapper() {
      const [open, setOpen] = useState(true)
      const resolve = (v: T) => {
        if (!open) return
        setOpen(false)
        done(v)
        setTimeout(() => { render(null, el); el.remove() }, 260)
      }
      return <>{node(open, resolve)}</>
    }
    render(<Wrapper />, el)
  })
}

let toastHostMounted = false
function ensureToastHost() {
  if (toastHostMounted || document.querySelector('.wl-toasts')) return
  toastHostMounted = true
  const el = document.createElement('div')
  el.className = 'wl-toast-host'
  overlayRoot().appendChild(el)
  render(<ToastHost />, el)
}

export const dialogs = {
  confirm(options: ConfirmOptions): Promise<ConfirmResult> {
    return mount<ConfirmResult>((open, resolve) => <ConfirmSheet open={open} options={options} onResolve={resolve} />)
  },
  prompt(options: PromptOptions): Promise<string | null> {
    return mount<string | null>((open, resolve) => <PromptSheet open={open} options={options} onResolve={resolve} />)
  },
  alert({ title, message, okLabel = 'OK' }: { title: string; message?: preact.ComponentChildren; okLabel?: string }): Promise<void> {
    return mount<void>((open, resolve) => (
      <Sheet open={open} onClose={() => resolve()} title={title} size="sm" role="alertdialog" hideClose class="wl-confirm" data-role="alert-sheet"
        footer={<Button variant="primary" onClick={() => resolve()} data-action="confirm" data-autofocus="">{okLabel}</Button>}>
        {message && <p class="wl-confirm__msg">{message}</p>}
      </Sheet>
    ))
  },
  notify(message: string, tone?: Tone, action?: ToastOptions['action']): number {
    ensureToastHost()
    return toast({ message, tone, action })
  },
}

export { toast, ToastHost }
