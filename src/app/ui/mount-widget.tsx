// Hosts an imperative widget (StemPlayer UI, alphaTab, canvas, Song Map…)
// inside Preact without Preact ever touching the widget's DOM.
import { Component } from 'preact'

export interface WidgetHandle<P> {
  update?(props: P): void
  destroy(): void
}

export interface WidgetProps<P> {
  mount: (el: HTMLElement, props: P) => WidgetHandle<P>
  props: P
  class?: string
  style?: string | Record<string, string | number>
  [key: `data-${string}`]: string | undefined
}

export class Widget<P> extends Component<WidgetProps<P>> {
  private el: HTMLElement | null = null
  private handle: WidgetHandle<P> | null = null

  componentDidMount() {
    if (this.el) this.handle = this.props.mount(this.el, this.props.props)
  }

  shouldComponentUpdate(next: WidgetProps<P>) {
    if (next.props !== this.props.props) this.handle?.update?.(next.props)
    if (this.el && next.class !== this.props.class) this.el.className = next.class ?? ''
    return false
  }

  componentWillUnmount() {
    this.handle?.destroy()
    this.handle = null
  }

  render() {
    const { mount: _m, props: _p, ...rest } = this.props
    return <div {...(rest as Record<string, unknown>)} ref={(el: HTMLDivElement | null) => { this.el = el }} />
  }
}
