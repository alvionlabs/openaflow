import { Ellipsis, EyeOff, Trash2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/DropdownMenu.tsx'
import { FORGET_ITEM } from '../repo-actions/forget-flow.ts'
import { REMOVE_ITEM } from '../repo-actions/remove-flow.ts'
import { ThemeControl } from './ThemeControl.tsx'

/** The menu's last items, each after a confirm: Forget drops the selected run's claim, Remove its repo. */
type MenuAction = { onPick: () => void }

/** The ⋯ trigger's id: the remove confirm sends focus back to it when it closes. */
export const MENU_TRIGGER_ID = 'run-menu-trigger'

/**
 * The run header's ⋯ menu: the theme switch, the run's port base, Forget this run, and Remove repo. Auto-continue is not
 * here: it is a switch in the run header's progress row. New session is at the top of the sidebar. The screen keys the
 * menu by run, so a new run gets a closed menu. An item that opens a dialog gives it the focus.
 */
export function HeaderMenu({ portBase, forget, remove }: { portBase?: number; forget?: MenuAction; remove?: MenuAction }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger id={MENU_TRIGGER_ID} aria-label="Menu" render={<Button variant="ghost" size="icon-sm" />}>
        <Ellipsis />
      </DropdownMenuTrigger>
      {/* The stock menu is as wide as its button, which is only an icon here; 256 px fits the theme switch's row. */}
      <DropdownMenuContent align="end" className="w-64">
        <ThemeControl />
        {portBase !== undefined && (
          // A label needs a group around it.
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex items-center justify-between">
              Ports <span className="font-mono text-foreground">{portBase}</span>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
        )}
        {(forget || remove) && <DropdownMenuSeparator />}
        {forget && (
          <DropdownMenuItem variant="destructive" onClick={forget.onPick}>
            <EyeOff aria-hidden />
            {FORGET_ITEM}
          </DropdownMenuItem>
        )}
        {remove && (
          <DropdownMenuItem variant="destructive" onClick={remove.onPick}>
            <Trash2 aria-hidden />
            {REMOVE_ITEM}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
