import { useState } from 'react'
import { Ellipsis } from 'lucide-react'
import type { BoardRepo } from '@openaflow/model'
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
import { terminalBridge } from '../../../desktop-bridge.ts'
import { FORGET_ITEM } from '../repo-actions/forget-flow.ts'
import { REMOVE_ITEM } from '../repo-actions/remove-flow.ts'
import { NewSessionDialog } from '../sessions/NewSessionDialog.tsx'
import { menuRepo } from '../sessions/new-session-flow.ts'
import { ThemeControl } from './ThemeControl.tsx'

/** The menu's last items, each after a confirm: Forget drops the selected run's claim, Remove its repo. */
type MenuAction = { onPick: () => void }

/** The ⋯ trigger's id: the remove confirm sends focus back to it when it closes. */
export const MENU_TRIGGER_ID = 'run-menu-trigger'

/**
 * The run header's ⋯ menu: the theme, the run's port base, New session (desktop app only), Forget this run, and Remove
 * repo. Auto-continue is a button in the run header, not here. The screen keys the menu by run, so a new run gets a
 * closed menu. `newSession`: the selected run's repo, which the New session modal starts in; the modal gets each Board's
 * copy of it, to see the new session's marker. An item that opens a dialog gives it the focus.
 */
export function BarMenu({ portBase, newSession, forget, remove }: { portBase?: number; newSession?: BoardRepo | undefined; forget?: MenuAction; remove?: MenuAction }) {
  const [starting, setStarting] = useState(false)
  const repo = menuRepo(newSession, terminalBridge())
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger id={MENU_TRIGGER_ID} aria-label="Menu" render={<Button variant="ghost" size="icon-sm" />}>
          <Ellipsis />
        </DropdownMenuTrigger>
        {/* The stock menu is as wide as its button, which is only an icon here. */}
        <DropdownMenuContent align="end" className="w-40">
          <ThemeControl />
          {portBase !== undefined && (
            // A label needs a group around it.
            <DropdownMenuGroup>
              <DropdownMenuLabel>Ports {portBase}</DropdownMenuLabel>
            </DropdownMenuGroup>
          )}
          {repo && <DropdownMenuItem onClick={() => setStarting(true)}>New session</DropdownMenuItem>}
          {(forget || remove) && <DropdownMenuSeparator />}
          {forget && (
            <DropdownMenuItem variant="destructive" onClick={forget.onPick}>
              {FORGET_ITEM}
            </DropdownMenuItem>
          )}
          {remove && (
            <DropdownMenuItem variant="destructive" onClick={remove.onPick}>
              {REMOVE_ITEM}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {starting && repo && <NewSessionDialog repo={repo} onClose={() => setStarting(false)} />}
    </>
  )
}
