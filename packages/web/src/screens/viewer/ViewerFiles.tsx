// The run's files in the viewer: a list of groups beside the frame, or, at 820 px and below, a dropdown above it.

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { RunFileKind } from '@openaflow/model'
import { CheckIcon, ChevronDownIcon, ChevronRightIcon } from 'lucide-react'
import { Button } from '../../components/ui/Button.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../components/ui/Collapsible.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from '../../components/ui/DropdownMenu.tsx'
import { readClosed, saveGroup, type GroupStorage } from './group-memory.ts'
import { CHOOSE_FILE, FILES, type RailGroup } from './viewer-view.ts'

/** The same width as the media query in viewer.css. */
const NARROW = '(max-width: 820px)'

function onNarrowChange(changed: () => void): () => void {
  const query = window.matchMedia(NARROW)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

/** Whether the page is narrow now. A string render has no window and reads as wide. */
const useNarrow = () =>
  useSyncExternalStore(
    onNarrowChange,
    () => window.matchMedia(NARROW).matches,
    () => false,
  )

/** The page's local storage, or nothing where there is none or it throws. */
function pageStorage(): GroupStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

type Closed = ReadonlySet<RunFileKind>
const withGroup = (closed: Closed, kind: RunFileKind, close: boolean): Closed => {
  const next = new Set(closed)
  if (close) next.add(kind)
  else next.delete(kind)
  return next
}

type ListProps = { rail: RailGroup[]; closed: Closed; onToggle: (kind: RunFileKind, open: boolean) => void }

function FileList({ rail, closed, onToggle }: ListProps) {
  return (
    <nav aria-label={FILES} className="flex w-52 shrink-0 flex-col gap-1 overflow-y-auto border-r p-2">
      {rail.map((g) => (
        <Collapsible key={g.kind} open={!closed.has(g.kind)} onOpenChange={(open) => onToggle(g.kind, open)}>
          <h2 className="text-xs font-medium tracking-normal">
            <CollapsibleTrigger className="group/heading relative flex h-7 w-full items-center gap-1 rounded-md px-1 text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid">
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 group-aria-expanded/heading:rotate-90" />
              {g.heading}
              <span className="ml-auto pr-1 tabular-nums">{g.rows.length}</span>
            </CollapsibleTrigger>
          </h2>
          <CollapsibleContent>
            <ul>
              {g.rows.map((r) => (
                <li key={r.path}>
                  <a
                    href={r.href}
                    title={r.path}
                    aria-current={r.current ? 'page' : undefined}
                    className="relative block truncate rounded-md py-1 pr-2 pl-6 text-sm text-foreground no-underline outline-none hover:bg-accent focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid aria-[current=page]:bg-accent aria-[current=page]:font-medium"
                  >
                    {r.name}
                  </a>
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      ))}
    </nav>
  )
}

function FileDropdown({ rail, name }: { rail: RailGroup[]; name: string }) {
  const [open, setOpen] = useState(false)
  // The page hears nothing when the frame takes the focus, only that its own window lost it.
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('blur', close)
    return () => window.removeEventListener('blur', close)
  }, [open])
  return (
    <nav aria-label={FILES} className="border-b p-2">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger aria-label={`${FILES}: ${name}`} render={<Button variant="outline" className="w-full" />}>
          <span className="truncate">{name}</span>
          <ChevronDownIcon aria-hidden data-icon="inline-end" className="ml-auto" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {rail.map((g) => (
            <DropdownMenuGroup key={g.kind}>
              <DropdownMenuLabel>{g.heading}</DropdownMenuLabel>
              {g.rows.map((r) => (
                <DropdownMenuLinkItem key={r.path} href={r.href} title={r.path} aria-current={r.current ? 'page' : undefined}>
                  <span className="truncate">{r.name}</span>
                  {r.current && <CheckIcon aria-hidden className="ml-auto" />}
                </DropdownMenuLinkItem>
              ))}
            </DropdownMenuGroup>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  )
}

/** The files of one run. A run with none shows nothing. */
export function ViewerFiles({ rail }: { rail: RailGroup[] }) {
  const narrow = useNarrow()
  const group = rail.find((g) => g.rows.some((r) => r.current))
  const file = group?.rows.find((r) => r.current)

  // What the page shows, which may differ from what is stored: the open file's group opens without a save. It lives
  // here, above both forms, so a resize keeps it.
  const [closed, setClosed] = useState<Closed>(() => readClosed(pageStorage()))
  const [shown, setShown] = useState<string>()
  if (file?.href !== shown) {
    setShown(file?.href)
    if (group) setClosed(withGroup(closed, group.kind, false))
  }

  const onToggle = (kind: RunFileKind, open: boolean) => {
    setClosed(withGroup(closed, kind, !open))
    saveGroup(pageStorage(), kind, !open)
  }

  if (rail.length === 0) return null
  return narrow ? <FileDropdown rail={rail} name={file?.name ?? CHOOSE_FILE} /> : <FileList rail={rail} closed={closed} onToggle={onToggle} />
}
