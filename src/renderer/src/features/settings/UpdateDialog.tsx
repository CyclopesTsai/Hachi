import { Loader2 } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { useMockStore } from '@renderer/stores/mock-store'
import { useRunnerStore } from '@renderer/stores/runner-store'
import { useUpdateStore } from '@renderer/stores/update-store'
import { isLive, useWsStore } from '@renderer/stores/ws-store'
import { localeOf, msg } from '@shared/i18n'

const formatDate = (iso: string) => new Date(iso).toLocaleDateString(localeOf())
const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(localeOf(), { dateStyle: 'medium', timeStyle: 'short' })

/** What Restart Now would stop (one line above the button; no extra confirmation). */
function useInterruptions(): string[] {
  const runner = useRunnerStore((s) =>
    Object.values(s.sessions).some((session) => session.run?.progress.status === 'running')
  )
  const websocket = useWsStore((s) => Object.values(s.sessions).some(isLive))
  const mock = useMockStore((s) => Object.values(s.statuses).some((status) => status.running))
  const m = msg().update.interrupt
  return [runner && m.runner, websocket && m.websocket, mock && m.mock].filter(
    (item): item is string => !!item
  )
}

function ReleasePageLink({ url, primary }: { url: string; primary: boolean }) {
  return (
    <Button asChild variant={primary ? 'default' : 'outline'}>
      <a href={url} target="_blank" rel="noreferrer" data-testid="update-download">
        {msg().update.download}
      </a>
    </Button>
  )
}

/**
 * Help / Hachi → Check for Updates…, and the status bar reminder (decision 150). Where the
 * App can update itself it downloads and installs the new version (decision 151); elsewhere
 * the download link opens the release page in the system browser, with the reason.
 */
export function UpdateDialog() {
  const open = useUpdateStore((s) => s.dialogOpen)
  const status = useUpdateStore((s) => s.status)
  const checking = useUpdateStore((s) => s.checking)
  const error = useUpdateStore((s) => s.error)
  const interruptions = useInterruptions()
  const m = msg().update
  const store = useUpdateStore.getState
  const latest = status?.latest ?? null
  const install = status?.install ?? null
  // Downloading / downloaded / failed: shown instead of the check's result.
  const phase = !checking && !error && install && install.phase !== 'idle' ? install.phase : null
  const newer = !checking && !error && !phase && !!status?.newer && !!latest
  const releaseUrl = latest?.url ?? null

  let state: string
  let title: string
  let body: React.ReactNode
  let footer: React.ReactNode
  const close = (
    <Button type="button" variant="outline" onClick={() => store().close()}>
      {msg().common.close}
    </Button>
  )

  if (checking) {
    state = 'checking'
    title = m.title
    body = (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {m.checking}
      </p>
    )
    footer = close
  } else if (error) {
    state = 'error'
    title = m.failed
    body = (
      <div className="flex flex-col gap-2 text-sm">
        <p role="alert" className="text-destructive">
          {error.code === 'network' ? m.errors.network(error.detail) : m.errors[error.code]}
        </p>
        {latest && status?.checkedAt && (
          <p className="text-muted-foreground">
            {m.lastKnown(latest.version, formatTime(status.checkedAt))}
          </p>
        )}
      </div>
    )
    footer = (
      <>
        <Button type="button" variant="outline" onClick={() => void store().checkNow()}>
          {m.retry}
        </Button>
        {close}
      </>
    )
  } else if (phase === 'downloading' && install) {
    state = 'downloading'
    title = m.newerTitle
    body = (
      <div className="flex flex-col gap-2 text-sm">
        <p>{m.downloading(install.version ?? '', install.percent)}</p>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={install.percent}
          className="h-1.5 overflow-hidden rounded-full bg-accent"
        >
          <div className="h-full bg-primary" style={{ width: `${install.percent}%` }} />
        </div>
        <p className="text-muted-foreground">{m.downloadingHint}</p>
      </div>
    )
    footer = (
      <>
        <Button
          type="button"
          variant="ghost"
          className="sm:mr-auto"
          data-testid="update-cancel-download"
          onClick={() => void store().cancelDownload()}
        >
          {m.cancelDownload}
        </Button>
        {close}
      </>
    )
  } else if (phase === 'ready' && install) {
    state = 'ready'
    title = m.readyTitle
    body = (
      <div className="flex flex-col gap-2 text-sm">
        <p>{m.ready(install.version ?? '')}</p>
        {interruptions.length > 0 && (
          <p data-testid="update-interrupts" className="text-muted-foreground">
            {m.willInterrupt(interruptions.join(m.listSeparator))}
          </p>
        )}
      </div>
    )
    footer = (
      <>
        <Button
          type="button"
          variant="outline"
          data-testid="update-later"
          onClick={() => store().close()}
        >
          {m.installOnQuit}
        </Button>
        <Button type="button" data-testid="update-restart" onClick={() => void store().restart()}>
          {m.restartNow}
        </Button>
      </>
    )
  } else if (phase === 'error' && install?.error) {
    state = 'install-error'
    title = m.installFailedTitle
    body = (
      <p role="alert" className="text-sm text-destructive" data-code={install.error.code}>
        {m.installErrors[install.error.code](install.error.detail)}
      </p>
    )
    footer = (
      <>
        {install.error.code === 'network' && (
          <Button type="button" variant="outline" onClick={() => void store().download()}>
            {m.retry}
          </Button>
        )}
        {close}
        {releaseUrl && <ReleasePageLink url={releaseUrl} primary />}
      </>
    )
  } else if (newer && status && latest) {
    state = 'newer'
    title = m.newerTitle
    const blocker = status.install.blocker
    body = (
      <div className="flex flex-col gap-1 text-sm">
        <p>{m.newer(latest.version, status.current)}</p>
        {latest.publishedAt && (
          <p className="text-muted-foreground">{m.publishedAt(formatDate(latest.publishedAt))}</p>
        )}
        {status.skipped && <p className="text-muted-foreground">{m.skipped}</p>}
        {blocker && (
          <p className="text-muted-foreground" data-testid="update-manual-reason">
            {m.manual[blocker]}
          </p>
        )}
      </div>
    )
    footer = (
      <>
        <Button
          type="button"
          variant="ghost"
          className="sm:mr-auto"
          data-testid="update-skip"
          onClick={() => void store().skip(status.skipped ? null : latest.version)}
        >
          {status.skipped ? m.unskip : m.skip}
        </Button>
        {close}
        <ReleasePageLink url={latest.url} primary={!!blocker} />
        {!blocker && (
          <Button
            type="button"
            data-testid="update-download-install"
            onClick={() => void store().download()}
          >
            {m.downloadInstall}
          </Button>
        )}
      </>
    )
  } else {
    state = 'latest'
    title = m.title
    body = status && latest ? <p className="text-sm">{m.upToDate(status.current)}</p> : null
    footer = (
      <Button type="button" onClick={() => store().close()}>
        {msg().common.close}
      </Button>
    )
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && store().close()}>
      <DialogContent data-testid="update-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div data-testid="update-result" data-state={state}>
          {body}
        </div>
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Status bar: the download's progress, a downloaded version waiting for a restart, or a
 * newer version that was not skipped.
 */
export function UpdateIndicator() {
  const status = useUpdateStore((s) => s.status)
  const m = msg().update
  const install = status?.install
  let label: string
  if (install?.phase === 'downloading' && install.version) {
    label = m.indicatorDownloading(install.version, install.percent)
  } else if (install?.phase === 'ready' && install.version) {
    label = m.indicatorReady(install.version)
  } else if (status?.newer && !status.skipped && status.latest) {
    label = m.indicator(status.latest.version)
  } else {
    return null
  }
  return (
    <button
      type="button"
      data-testid="update-indicator"
      data-phase={install?.phase ?? 'idle'}
      className="flex items-center gap-1.5 rounded-sm px-1.5 text-primary hover:bg-accent"
      title={m.indicatorTitle}
      onClick={() => useUpdateStore.getState().show()}
    >
      <span className="size-1.5 rounded-full bg-primary" aria-hidden />
      {label}
    </button>
  )
}
