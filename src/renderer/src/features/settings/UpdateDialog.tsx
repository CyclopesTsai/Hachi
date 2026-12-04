import { Loader2 } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { useUpdateStore } from '@renderer/stores/update-store'
import { localeOf, msg } from '@shared/i18n'

const formatDate = (iso: string) => new Date(iso).toLocaleDateString(localeOf())
const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(localeOf(), { dateStyle: 'medium', timeStyle: 'short' })

/**
 * Help / Hachi → Check for Updates…, and the status bar reminder (decision 150). The
 * download link opens the release page in the system browser; nothing is downloaded here.
 */
export function UpdateDialog() {
  const open = useUpdateStore((s) => s.dialogOpen)
  const status = useUpdateStore((s) => s.status)
  const checking = useUpdateStore((s) => s.checking)
  const error = useUpdateStore((s) => s.error)
  const m = msg().update
  const latest = status?.latest ?? null
  const newer = !checking && !error && !!status?.newer && !!latest

  let body: React.ReactNode
  if (checking) {
    body = (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {m.checking}
      </p>
    )
  } else if (error) {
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
  } else if (newer) {
    body = (
      <div className="flex flex-col gap-1 text-sm">
        <p>{m.newer(latest.version, status.current)}</p>
        {latest.publishedAt && (
          <p className="text-muted-foreground">{m.publishedAt(formatDate(latest.publishedAt))}</p>
        )}
        {status.skipped && <p className="text-muted-foreground">{m.skipped}</p>}
      </div>
    )
  } else if (status && latest) {
    body = <p className="text-sm">{m.upToDate(status.current)}</p>
  } else {
    body = null
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && useUpdateStore.getState().close()}>
      <DialogContent data-testid="update-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle>{newer ? m.newerTitle : error ? m.failed : m.title}</DialogTitle>
        </DialogHeader>
        <div
          data-testid="update-result"
          data-state={checking ? 'checking' : error ? 'error' : newer ? 'newer' : 'latest'}
        >
          {body}
        </div>
        <DialogFooter>
          {newer && (
            <Button
              type="button"
              variant="ghost"
              className="sm:mr-auto"
              data-testid="update-skip"
              onClick={() =>
                void useUpdateStore.getState().skip(status.skipped ? null : latest.version)
              }
            >
              {status.skipped ? m.unskip : m.skip}
            </Button>
          )}
          {error && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void useUpdateStore.getState().checkNow()}
            >
              {m.retry}
            </Button>
          )}
          <Button
            type="button"
            variant={newer ? 'outline' : 'default'}
            onClick={() => useUpdateStore.getState().close()}
          >
            {msg().common.close}
          </Button>
          {newer && (
            <Button asChild>
              <a href={latest.url} target="_blank" rel="noreferrer" data-testid="update-download">
                {m.download}
              </a>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Status bar reminder: a newer version that was not skipped. */
export function UpdateIndicator() {
  const status = useUpdateStore((s) => s.status)
  if (!status?.newer || status.skipped || !status.latest) return null
  return (
    <button
      type="button"
      data-testid="update-indicator"
      className="flex items-center gap-1.5 rounded-sm px-1.5 text-primary hover:bg-accent"
      title={msg().update.indicatorTitle}
      onClick={() => useUpdateStore.getState().show()}
    >
      <span className="size-1.5 rounded-full bg-primary" aria-hidden />
      {msg().update.indicator(status.latest.version)}
    </button>
  )
}
