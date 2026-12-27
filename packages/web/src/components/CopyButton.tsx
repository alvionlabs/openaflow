import { useEffect, useRef, useState } from 'react'
import { COPIED, COPIED_MS, COPY_FAILED, copyText, type CopyResult } from '../copy.ts'
import { Button } from './ui/Button.tsx'
import { Input } from './ui/Input.tsx'

/** A quiet Copy button. `Copied` for COPIED_MS; on a failed copy, the text shown selected to copy by hand. */
export function CopyButton({ text, what }: { text: string; what: string }) {
  const [result, setResult] = useState<CopyResult | undefined>()
  const fieldRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (result !== 'copied') return
    const t = setTimeout(() => setResult(undefined), COPIED_MS)
    return () => clearTimeout(t)
  }, [result])
  useEffect(() => {
    if (result === 'failed') fieldRef.current?.select()
  }, [result])

  return (
    <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @max-sm/main:w-full">
      <Button variant="ghost" className="@max-sm/main:w-full" aria-label={`Copy ${what}`} onClick={() => void copyText(text).then(setResult)}>
        {result === 'copied' ? COPIED : 'Copy'}
      </Button>
      {result === 'copied' && (
        <span className="sr-only" role="status">
          {COPIED}
        </span>
      )}
      {result === 'failed' && (
        <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1" role="alert">
          <Input ref={fieldRef} className="max-w-full min-w-0 flex-[1_1_12rem]" readOnly value={text} aria-label={what} onFocus={(e) => e.currentTarget.select()} />
          <span className="text-[0.8125rem] text-muted-foreground">{COPY_FAILED}</span>
        </span>
      )}
    </span>
  )
}
