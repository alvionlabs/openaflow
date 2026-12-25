import { LocateFixed, Maximize, Minus, Plus, type LucideIcon } from 'lucide-react'
import { Button } from '../../../../components/ui/Button.tsx'

type Props = { zoom: number; onZoomOut: () => void; onZoomIn: () => void; onWhole: () => void; onCurrent: () => void }

function ZoomButton({ name, icon: Icon, onClick }: { name: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={name} title={name} onClick={onClick}>
      <Icon />
    </Button>
  )
}

/** The zoom bar, at the canvas's bottom left. `ZOOM_BAR` in canvas-view.ts is the corner it takes: change them together. */
export function ZoomBar({ zoom, onZoomOut, onZoomIn, onWhole, onCurrent }: Props) {
  return (
    <div role="group" aria-label="Zoom" className="absolute bottom-3 left-3 z-10 flex items-center rounded-lg border bg-card p-0.5">
      <ZoomButton name="Zoom out" icon={Minus} onClick={onZoomOut} />
      <span className="w-11 text-center font-mono text-xs text-muted-foreground">{`${Math.round(zoom * 100)}%`}</span>
      <ZoomButton name="Zoom in" icon={Plus} onClick={onZoomIn} />
      <ZoomButton name="Fit the whole flow" icon={Maximize} onClick={onWhole} />
      <ZoomButton name="Go to the current step" icon={LocateFixed} onClick={onCurrent} />
    </div>
  )
}
