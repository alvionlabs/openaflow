import { Status } from '../../../components/Status.tsx'
import { overlayView } from './host-banner.ts'

/** The page while a confirmed quit ends the sessions: a dot and a line, no buttons. It stays until the window closes. */
export function QuitOverlay({ count }: { count: number }) {
  const view = overlayView(count)
  if (!view) return null
  return (
    // A full page over the screen: nothing under it takes a click while the sessions end.
    <div className="fixed inset-0 z-100 grid place-items-center bg-background p-4">
      <p role={view.role}>
        <Status tone="s-run" className="text-base leading-tight whitespace-normal text-foreground">
          {view.text}
        </Status>
      </p>
    </div>
  )
}
