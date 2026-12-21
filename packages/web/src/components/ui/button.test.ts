// @vitest-environment jsdom
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderDom } from '../../../test/dom.ts'
import { Button, buttonVariants } from './Button.tsx'
import { cn } from './cn.ts'

describe('button', () => {
  it('is a button with type="button" unless told otherwise', () => {
    const dom = renderDom(createElement('div', {}, createElement(Button, {}, 'Save'), createElement(Button, { type: 'submit' }, 'Send')))
    const save = dom.getByRole('button', { name: 'Save' })
    expect(save.tagName).toBe('BUTTON')
    expect(save.getAttribute('type')).toBe('button')
    expect(dom.getByRole('button', { name: 'Send' }).getAttribute('type')).toBe('submit')
  })

  it('passes disabled, so a click does nothing', async () => {
    const onClick = vi.fn()
    const dom = renderDom(createElement('div', {}, createElement(Button, { onClick, disabled: true }, 'Off'), createElement(Button, { onClick }, 'On')))
    const off = dom.getByRole('button', { name: 'Off' }) as HTMLButtonElement
    expect(off.disabled).toBe(true)
    await dom.user.click(off)
    expect(onClick).not.toHaveBeenCalled()
    await dom.user.click(dom.getByRole('button', { name: 'On' }))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('the solid red variant is a plain button', async () => {
    // The variant exists: it styles the button, where a name cva doesn't know adds nothing.
    expect(buttonVariants({ variant: 'destructive-solid' })).not.toBe(buttonVariants({ variant: 'no-such' as never }))
    const onClick = vi.fn()
    const dom = renderDom(
      createElement('div', {}, createElement(Button, { variant: 'destructive-solid', onClick }, 'Remove'), createElement(Button, { variant: 'destructive-solid', onClick, disabled: true }, 'Forget')),
    )
    const remove = dom.getByRole('button', { name: 'Remove' })
    expect(remove.tagName).toBe('BUTTON')
    expect(remove.getAttribute('type')).toBe('button')
    const forget = dom.getByRole('button', { name: 'Forget' }) as HTMLButtonElement
    expect(forget.disabled).toBe(true)
    await dom.user.click(forget)
    expect(onClick).not.toHaveBeenCalled()
    await dom.user.click(remove)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('cn lets a later class win over an earlier one of the same kind', () => {
    expect(cn('px-2 text-sm', 'px-4')).toBe('text-sm px-4')
    expect(cn('h-8', undefined, false, 'w-full')).toBe('h-8 w-full')
    // So a caller's class beats the variant's.
    const dom = renderDom(createElement(Button, { variant: 'outline', className: 'h-12' }, 'Tall'))
    const classes = dom.getByRole('button').className.split(' ')
    expect(buttonVariants({ variant: 'outline' }).split(' ')).toContain('h-8')
    expect(classes).toContain('h-12')
    expect(classes).not.toContain('h-8')
  })
})
