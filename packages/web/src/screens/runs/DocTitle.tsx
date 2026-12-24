import { titleParts } from './runs-view.ts'

/** A sprint or plan doc title, with its backticked spans shown as inline code. */
export function DocTitle({ text }: { text: string }) {
  return (
    <>
      {titleParts(text).map((part, i) =>
        part.code ? (
          <code key={i} className="rounded-sm bg-hover px-1 font-mono text-[0.8125rem] leading-none font-normal wrap-anywhere text-foreground">
            {part.text}
          </code>
        ) : (
          part.text
        ),
      )}
    </>
  )
}
