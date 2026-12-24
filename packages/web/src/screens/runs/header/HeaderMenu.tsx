import { useState } from 'react'
import { Ellipsis, EyeOff, Terminal, Trash2 } from 'lucide-react'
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
 * The run header's ⋯ menu: the theme switch, the run's port base, New session (desktop app only), Forget this run, and
 * Remove repo. Auto-continue is not here: it is a switch in the run header's progress row. The screen keys the menu by
 * run, so a new run gets a closed menu. `newSession`: the selected run's repo, which the New session dialog starts in;
 * the dialog gets each Board's copy of it, to see the new session's marker. An item that opens a dialog gives it the
 * focus.
 */
export function HeaderMenu({ portBase, newSession, forget, remove }: { portBase?: number; newSession?: BoardRepo | undefined; forget?: MenuAction; remove?: MenuAction }) {
  const [starting, setStarting] = useState(false)
  const repo = menuRepo(newSession, terminalBridge())
  return (
    <>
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
          {repo && (
            <DropdownMenuItem onClick={() => setStarting(true)}>
              <Terminal aria-hidden />
              New session
            </DropdownMenuItem>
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
      {starting && repo && <NewSessionDialog repo={repo} onClose={() => setStarting(false)} />}
    </>
  )
}
