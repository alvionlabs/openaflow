import { Ellipsis, Trash2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../../../components/ui/DropdownMenu.tsx'
import { REMOVE_ITEM } from '../repo-actions/remove-flow.ts'

/**
 * A sidebar card's ⋯ button and its menu, which holds the same Remove repo item as the header's. `runName` names the
 * button: `More for <run name>`. `triggerId` is its id: the remove confirm gives focus back to it.
 *
 * It sits at the card's bottom right (the card is `group/card`): on the repo line or, stacked with no repo line, on
 * the status line. It shows on hover, while the card holds focus, and while its menu is open. On a touch screen it
 * always shows, with a 44 px target around its 24 px box.
 */
export function SidebarCardMenu({ runName, triggerId, onRemove }: { runName: string; triggerId: string; onRemove: () => void }) {
  return (
    <div className="absolute right-3 bottom-2 flex">
      <DropdownMenu>
        <DropdownMenuTrigger
          id={triggerId}
          aria-label={`More for ${runName}`}
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              className="relative opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100 [@media(hover:none)]:after:absolute [@media(hover:none)]:after:-inset-2.75 [@media(hover:none)]:after:content-['']"
            />
          }
        >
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
