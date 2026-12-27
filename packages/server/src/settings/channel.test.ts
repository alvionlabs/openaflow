import { expect, test } from 'vitest'
import { CHANNELS, readServerArgs, serverArgs, type Channel } from './channel.ts'

test('a server reads its version from its own arguments, and with none it is Dev', () => {
  expect(readServerArgs([])).toEqual({ channel: 'dev' })
  for (const channel of Object.keys(CHANNELS) as Channel[]) expect(readServerArgs(serverArgs({ channel }))).toEqual({ channel })
  const build = 'OpenAFlow Nightly 0.1.0, commit 1a2b3c'
  expect(readServerArgs(serverArgs({ channel: 'nightly', build }))).toEqual({ channel: 'nightly', build })
  // A typo must not open the wrong folders.
  for (const bad of ['--channel=', '--channel=Nightly', '--channel=toString', '--channel']) expect(() => readServerArgs([bad]), bad).toThrow(/--channel/)
})
