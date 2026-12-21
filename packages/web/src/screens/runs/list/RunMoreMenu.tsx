import { Ellipsis, Trash2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../../../components/ui/DropdownMenu.tsx'
import { REMOVE_ITEM } from '../repo-actions/remove-flow.ts'
import './run-more-menu.css'

/**
 * A sidebar card's ⋯ button and its menu, which holds the same Remove repo item as the header's. `runName` names the
 * button: `More for <run name>`. `triggerId` is its id: the remove confirm gives focus back to it.
 */
export function RunMoreMenu({ runName, triggerId, onRemove }: { runName: string; triggerId: string; onRemove: () => void }) {
  return (
    <div className="run-more-wrap">
      <DropdownMenu>
        <DropdownMenuTrigger id={triggerId} aria-label={`More for ${runName}`} render={<Button variant="ghost" size="icon-xs" className="run-more" />}>
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem variant="destructive" onClick={onRemove}>
            <Trash2 />
            {REMOVE_ITEM}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
