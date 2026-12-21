import { render } from 'preact'
import '@fontsource-variable/inter'
import './ui/tokens.css'
import './ui/base.css'
import { App } from './app'
import { overlayRoot } from './ui/kit/overlays'
import { installTestApi } from './test-api'

document.documentElement.classList.add('wl-next')
document.body.removeAttribute('class')
overlayRoot()
installTestApi()
render(<App />, document.getElementById('app')!)
