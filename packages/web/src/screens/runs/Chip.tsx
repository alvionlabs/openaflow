import type { Chip as ChipView } from './runs-view.ts'

export function Chip({ chip }: { chip: ChipView }) {
  return (
    <span className={`chip ${chip.cls}`} data-slot="status" data-tone={chip.cls}>
      {chip.label}
    </span>
  )
}
