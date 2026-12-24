import { useState } from 'react'
import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react'
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '../../../components/ui/DropdownMenu.tsx'
import { applyTheme, readChoice, saveChoice, type ChoiceStorage, type ThemeChoice } from '../../../theme/theme.ts'

const CHOICES: { value: ThemeChoice; label: string; Icon: LucideIcon }[] = [
  { value: 'system', label: 'System', Icon: Monitor },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'light', label: 'Light', Icon: Sun },
]

const storage = (): ChoiceStorage | undefined => {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

/**
 * The System / Dark / Light switch at the top of the ⋯ menu: three segments in one row, each a radio item, on a
 * page-colored track. The segment that is on has the raised fill. A pick applies and saves at once, and the menu stays
 * open. A pick of the segment that is already on changes nothing.
 */
export function ThemeControl() {
  const [choice, setChoice] = useState<ThemeChoice>(() => readChoice(storage()))
  const pick = (c: ThemeChoice) => {
    // Base UI reports a pick of the checked item too.
    if (c === choice) return
    setChoice(c)
    saveChoice(storage(), c)
    applyTheme(c, document.documentElement)
  }
  return (
    <DropdownMenuRadioGroup
      value={choice}
      onValueChange={pick}
      className="m-1 grid grid-cols-3 gap-0.5 rounded-md border border-border bg-background p-0.5"
    >
      {/* The group keeps its name for screen readers; the row itself shows what it is. */}
      <DropdownMenuLabel className="sr-only">Theme</DropdownMenuLabel>
      {CHOICES.map(({ value, label, Icon }) => (
        // 12 px words and 14 px icons, as the draft draws them: three stock-size segments don't fit the 256 px menu.
        <DropdownMenuRadioItem
          key={value}
          value={value}
          className="justify-center gap-1 text-xs text-muted-foreground data-checked:text-foreground"
        >
          <Icon aria-hidden className="size-3.5" />
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}
