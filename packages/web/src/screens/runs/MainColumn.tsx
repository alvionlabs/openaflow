import type { ComponentProps } from 'react'
import { cva } from 'class-variance-authority'

// The column's most, 1120 px or 720 px, plus its 48 px on each side. The main element is the container for its content,
// and an element can't query itself, so its own padding follows the window (`app`).
const mainVariants = cva(
  '@container/main col-start-2 row-start-1 mx-auto grid w-full min-w-0 grid-cols-1 content-start px-12 pt-12 pb-16 @max-3xl/app:col-start-1 @max-3xl/app:row-start-2 @max-3xl/app:px-5 @max-3xl/app:pt-6 @max-3xl/app:pb-10 @max-md/app:px-4 @max-md/app:pt-5',
  { variants: { size: { run: 'max-w-304', board: '', page: 'max-w-204' } } }
)

/**
 * The main column, centered in the space beside the sidebar. `run`: 1120 px of content, as wide as the run flow needs,
 * so every part has the same edges. `board`: the whole width. `page`: 720 px, for settings and New session. It sits in an `@container/app`.
 */
export function MainColumn({ size, ...props }: Omit<ComponentProps<'main'>, 'className'> & { size: 'run' | 'board' | 'page' }) {
  return <main {...props} className={mainVariants({ size })} />
}
