import { useState } from 'react'
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '../../../components/ui/DropdownMenu.tsx'
import { applyTheme, readChoice, saveChoice, type ChoiceStorage, type ThemeChoice } from '../../../theme/theme.ts'

const CHOICES: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
]

const storage = (): ChoiceStorage | undefined => {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

/** The System / Dark / Light choice, as radio items in the ⋯ menu. A pick applies and saves at once, and the menu stays open. */
export function ThemeControl() {
  const [choice, setChoice] = useState<ThemeChoice>(() => readChoice(storage()))
  const pick = (c: ThemeChoice) => {
    setChoice(c)
    saveChoice(storage(), c)
    applyTheme(c, document.documentElement)
  }
  return (
    <DropdownMenuRadioGroup value={choice} onValueChange={pick}>
      <DropdownMenuLabel>Theme</DropdownMenuLabel>
      {CHOICES.map((c) => (
        <DropdownMenuRadioItem key={c.value} value={c.value}>
          {c.label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}
