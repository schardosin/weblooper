// Practice views other than Video: Tabs (3D and 2D share one tab view), Mixer and Lyrics.
import type { FunctionComponent } from 'preact'
import type { PracticeView } from '../../services/routes'
import type { PracticeController } from './controller'
import { TabsView } from './tabs-view'
import { MixerView } from './mixer-view'
import { LyricsView } from './lyrics-view'

type ViewComponent = FunctionComponent<{ ctl: PracticeController }>

export const views: Partial<Record<PracticeView, ViewComponent>> = {
  tabs3d: TabsView,
  tabs2d: TabsView,
  mixer: MixerView,
  lyrics: LyricsView,
}
