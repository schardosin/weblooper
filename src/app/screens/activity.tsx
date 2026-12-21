// Activity: one toolbar indicator + popover for every running job.
import { useState } from 'preact/hooks'
import { activeJobs, averageProgress, clearFinished, jobs, onJobFinished, removeJob, type Job, type JobKind } from '../services/separation-jobs'
import { Button, IconButton, ProgressBar, ProgressRing, cx } from '../ui/kit/controls'
import { Popover, toast } from '../ui/kit/overlays'
import { Icon, type IconName } from '../ui/icons'
import { navigate, route } from '../services/routes'
import './activity.css'

const KIND_ICON: Record<JobKind, IconName> = {
  'separate-browser': 'stems', 'separate-local': 'stems', 'separate-colab': 'cloud', 'capture-youtube': 'youtube',
  upload: 'upload', analyze: 'waveform', lyrics: 'lyrics', 'split-guitar': 'split',
}

const OPENS_SONG: JobKind[] = ['separate-browser', 'separate-local', 'separate-colab']

export function openJobResult(job: Job) {
  const id = job.result?.sessionId
  if (id) navigate({ name: 'song', id, view: 'mixer' })
}

/** Toast "“x” is ready" when a separation finishes. Returns an unsubscribe. */
export function watchJobs(): () => void {
  return onJobFinished(job => {
    if (!OPENS_SONG.includes(job.kind) || !job.result?.sessionId) return
    // Separated the YouTube song that's open: turn the page into the stem song in place.
    const r = route.value
    const videoId = job.result.meta?.youtubeVideoId
    if (r.name === 'song' && videoId && r.id === `yt-${videoId}`) {
      const view = r.view === 'tabs3d' || r.view === 'tabs2d' ? r.view : 'mixer'
      navigate({ name: 'song', id: job.result.sessionId, view }, { replace: true })
      toast({ message: `Stems ready for “${job.title}”`, tone: 'accent' })
      return
    }
    toast({ message: `“${job.title}” is ready`, tone: 'accent', action: { label: 'Open', run: () => openJobResult(job) }, duration: 8000 })
  })
}

async function copy(text: string, btn: HTMLButtonElement | null) {
  try {
    await navigator.clipboard.writeText(text.trim())
    if (btn) { const prev = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = prev }, 1600) }
  } catch {
    toast({ message: 'Couldn’t copy. Select the command and copy it manually.', tone: 'orange' })
  }
}

export function JobRow({ job }: { job: Job }) {
  const running = job.status === 'running' || job.status === 'waiting' || job.status === 'queued'
  return (
    <li class={cx('wl-job', `is-${job.status}`)} data-role="job" data-kind={job.kind} data-status={job.status}>
      <div class="wl-job__icon"><Icon name={job.status === 'error' ? 'warning' : job.status === 'done' ? 'check' : KIND_ICON[job.kind]} size={18} /></div>
      <div class="wl-job__main">
        <div class="wl-job__title">{job.title}</div>
        <div class="wl-job__step" data-role="job-step">{job.status === 'error' ? job.error : job.step}</div>
        {running && <ProgressBar value={job.status === 'waiting' && job.progress == null ? null : job.progress} label={`${job.title} progress`} />}
        {running && job.detail?.command && (
          <div class="wl-job__cmd">
            <pre class="mono">{job.detail.command.trim()}</pre>
            <Button size="sm" icon="check" onClick={e => void copy(job.detail!.command!, e.currentTarget as HTMLButtonElement)}>Copy command</Button>
          </div>
        )}
        <div class="wl-job__actions">
          {running && job.detail?.link && <Button size="sm" variant="plain" icon="external" onClick={() => window.open(job.detail!.link!.url, '_blank')}>{job.detail.link.label}</Button>}
          {running && <Button size="sm" onClick={() => job.cancel()} data-action="cancel">Cancel</Button>}
          {job.status === 'done' && job.result?.sessionId && OPENS_SONG.includes(job.kind) && <Button size="sm" variant="primary" onClick={() => openJobResult(job)} data-action="open">Open</Button>}
          {job.status === 'error' && <Button size="sm" variant="primary" onClick={() => job.retry()} data-action="retry">Try again</Button>}
          {!running && <IconButton size="sm" icon="close" label="Remove from Activity" onClick={() => removeJob(job.id)} />}
        </div>
      </div>
    </li>
  )
}

export function ActivityButton() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const list = jobs.value
  if (!list.length) return null
  const active = activeJobs.value.length
  const avg = averageProgress.value
  return (
    <>
      <button ref={setAnchor as never} type="button" class={cx('wl-activity-btn', active > 0 && 'is-active')} data-role="activity-button"
        aria-label={active ? `Activity: ${active} running` : 'Activity'} title="Activity" aria-expanded={open ? 'true' : 'false'} onClick={() => setOpen(o => !o)}>
        {active ? <ProgressRing value={avg} size={22} /> : <Icon name={list.some(j => j.status === 'error') ? 'warning' : 'activity'} size={18} />}
        {active > 0 && <span class="wl-activity-btn__count">{active}</span>}
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Activity" class="wl-activity-pop">
          <div class="wl-activity-pop__head">
            <h3>Activity</h3>
            {list.some(j => j.status === 'done' || j.status === 'error' || j.status === 'cancelled') && <Button size="sm" variant="plain" onClick={() => clearFinished()}>Clear finished</Button>}
          </div>
          <ul class="wl-activity-list" data-role="activity-list">
            {[...list].reverse().map(j => <JobRow key={j.id} job={j} />)}
          </ul>
        </Popover>
      )}
    </>
  )
}
