import type { MouseEvent } from 'react'
import { Ellipsis, Plus, Trash2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../../../components/ui/DropdownMenu.tsx'
import { REMOVE_ITEM } from '../repo-actions/remove-flow.ts'

/** A button that shows while the pointer is on the repo row (`group/repo`), while the row holds focus, and on a touch screen. */
export const onRowClass = 'opacity-0 group-focus-within/repo:opacity-100 group-hover/repo:opacity-100 [@media(hover:none)]:opacity-100'

/**
 * A repo row's ⋯ button and its menu: New session, as the row's +, and the same Remove repo item as the header's.
 * `repoName` names the button: `More for <repo>`. `triggerId` is its id: the remove confirm gives focus back to it.
 *
 * It shows while the pointer is on the row (`group/repo`), while the row holds focus, and while its menu is open. On a
 * touch screen it always shows, with a 44 px target around its 24 px box.
 */
export function RepoMenu({ repoName, triggerId, newSession, onNewSession, onRemove }: { repoName: string; triggerId: string; newSession: string; onNewSession: (e: MouseEvent) => void; onRemove: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        id={triggerId}
        aria-label={`More for ${repoName}`}
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            className={`${onRowClass} relative aria-expanded:opacity-100 [@media(hover:none)]:after:absolute [@media(hover:none)]:after:-inset-2.75 [@media(hover:none)]:after:content-['']`}
          />
        }
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem className="no-underline" render={<a href={newSession} onClick={onNewSession} />}>
          <Plus />
          New session
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <Trash2 />
          {REMOVE_ITEM}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
