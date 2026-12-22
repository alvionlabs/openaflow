import { Status } from '../../components/Status.tsx'
import type { Chip as ChipView } from './runs-view.ts'

export function Chip({ chip }: { chip: ChipView }) {
  return <Status tone={chip.cls}>{chip.label}</Status>
}
