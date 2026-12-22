import { cn } from './ui/cn.ts'
import { Status, type Tone } from './Status.tsx'

type Props = { result: { chip: { cls: Tone; label: string }; words: string; note?: string | undefined }; className?: string }

/** What a press came to: its status, its words, and a quiet note. The answer form, the merge confirm, and the reply panel share it. */
export function ResultLine({ result, className }: Props) {
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] wrap-anywhere', className)} role="status">
      <Status tone={result.chip.cls}>{result.chip.label}</Status>
      <span>{result.words}</span>
      {result.note && <span className="text-muted-foreground">{result.note}</span>}
    </div>
  )
}
