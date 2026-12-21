import type { ComponentChildren } from 'preact'
import { Icon, type IconName } from '../icons'
import { cx } from './controls'
import './layout.css'

export function Toolbar({ left, center, right, class: cls }: { left?: ComponentChildren; center?: ComponentChildren; right?: ComponentChildren; class?: string }) {
  return (
    <header class={cx('wl-toolbar material', cls)}>
      <div class="wl-toolbar__side wl-toolbar__left">{left}</div>
      <div class="wl-toolbar__center">{center}</div>
      <div class="wl-toolbar__side wl-toolbar__right">{right}</div>
    </header>
  )
}

export function Card({ children, class: cls, interactive, ...rest }: { children?: ComponentChildren; class?: string; interactive?: boolean; [key: string]: unknown }) {
  return <div {...rest} class={cx('wl-card', interactive && 'is-interactive', cls)}>{children}</div>
}

export function InspectorSection({ title, action, children, class: cls }: { title: string; action?: ComponentChildren; children?: ComponentChildren; class?: string }) {
  return (
    <section class={cx('wl-insp', cls)} aria-label={title}>
      <header class="wl-insp__head">
        <h3 class="wl-insp__title">{title}</h3>
        {action && <div class="wl-insp__action">{action}</div>}
      </header>
      <div class="wl-insp__body">{children}</div>
    </section>
  )
}

export function EmptyState({ icon, title, text, actions, class: cls }: { icon?: IconName; title: string; text?: ComponentChildren; actions?: ComponentChildren; class?: string }) {
  return (
    <div class={cx('wl-empty', cls)}>
      {icon && <div class="wl-empty__icon"><Icon name={icon} size={30} /></div>}
      <h2 class="wl-empty__title">{title}</h2>
      {text && <p class="wl-empty__text">{text}</p>}
      {actions && <div class="wl-empty__actions">{actions}</div>}
    </div>
  )
}

export function Skeleton({ width, height = 14, radius, class: cls }: { width?: number | string; height?: number | string; radius?: number; class?: string }) {
  return <span class={cx('wl-skeleton', cls)} style={{ width, height, borderRadius: radius }} aria-hidden="true" />
}
