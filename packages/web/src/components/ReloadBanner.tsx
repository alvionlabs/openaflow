import { useSyncExternalStore } from 'react'
import { reloadFlag, RELOAD_NOTE, RELOAD_TITLE, type ReloadFlag } from '../reload-flag.ts'
import { AlertBanner } from './AlertBanner.tsx'
import { Button } from './ui/Button.tsx'

/** The banner after an API restart: why the actions fail, and the one button that fixes it. */
export function ReloadBannerView({ onReload, className }: { onReload: () => void; className?: string | undefined }) {
  return (
    <AlertBanner kind="reload-banner" title={RELOAD_TITLE} note={RELOAD_NOTE} className={className}>
      <Button variant="outline" size="sm" onClick={onReload}>
        Reload
      </Button>
    </AlertBanner>
  )
}

/** Loads the page again: a new page gets a new token. */
export const reloadPage = () => location.reload()

/**
 * The Reload banner once any request finds the page's token stale (reload-flag.ts), until the page reloads. Each
 * screen's main column mounts it first, above the host banner: it holds the only way out.
 */
type Props = { flag?: ReloadFlag | undefined; reload?: () => void; className?: string | undefined }

export function ReloadBanner({ flag = reloadFlag, reload = reloadPage, className }: Props) {
  const shown = useSyncExternalStore(flag.subscribe, flag.get, flag.get)
  return shown ? <ReloadBannerView onReload={reload} className={className} /> : null
}
