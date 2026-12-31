import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { resolveBin } from '../tools/bin-path.ts'
import { launchGpgAgent } from './gpg-agent.ts'

// The real git reads the settings here; `gpgconf` is a fake that notes its call. The real one, in a real run that
// ends, is in packages/desktop/src/terminal/session-ender.test.ts.
describe.skipIf(process.platform === 'win32')('launchGpgAgent', () => {
  let root: string
  let repo: string
  let tools: string
  const git = resolveBin('git', process.env)!

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'oaf-gpg-agent-')))
    repo = join(root, 'repo')
    tools = join(root, 'tools')
    mkdirSync(tools)
    spawnSync(git, ['init', '-q', repo], { windowsHide: true })
    tool('git', `exec '${git}' "$@"`)
    tool('gpgconf', '')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  /** A fake that notes its args, folder, GPG home, and run mark, then does what `body` says. */
  const tool = (name: string, body: string) => {
    writeFileSync(join(tools, name), `#!/bin/sh\necho "$*|$PWD|$GNUPGHOME|$OPENAFLOW_RUN" >> '${root}/${name}.runs'\n${body}\n`)
    chmodSync(join(tools, name), 0o755)
  }
  const launches = () => (existsSync(join(root, 'gpgconf.runs')) ? readFileSync(join(root, 'gpgconf.runs'), 'utf8').trim().split('\n') : [])

  async function launch(o: { user?: string; repoConfig?: string; timeoutMs?: number } = {}) {
    rmSync(join(root, 'gpgconf.runs'), { force: true })
    writeFileSync(join(root, 'user'), o.user ?? '')
    writeFileSync(join(repo, '.git', 'config'), o.repoConfig ?? '')
    const lines: string[] = []
    const env = { PATH: [tools, '/usr/bin', '/bin'].join(delimiter), HOME: root, GIT_CONFIG_GLOBAL: join(root, 'user'), GIT_CONFIG_NOSYSTEM: '1', GNUPGHOME: '/some/home', OPENAFLOW_RUN: 'app-run' }
    await launchGpgAgent({ repo, env, platform: process.platform, scope: { on: false, reason: 'test' }, log: (l) => lines.push(l), ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) })
    return { launches: launches(), lines }
  }

  test('launches only when Git signs commits with GPG', async () => {
    const on = '[commit]\n\tgpgsign = true\n'
    const launched = { launches: [`--launch gpg-agent|${repo}|/some/home|`], lines: [] }
    const nothing = { launches: [], lines: [] }
    const cases: [string, Parameters<typeof launch>[0], unknown][] = [
      ['on for the user', { user: on }, launched],
      ['on in the repo only', { repoConfig: on }, launched],
      ['yes', { user: '[commit]\n\tgpgsign = yes\n' }, launched],
      ['1', { user: '[commit]\n\tgpgsign = 1\n' }, launched],
      ['a bare key', { user: '[commit]\n\tgpgsign\n' }, launched],
      ['openpgp by name', { user: `${on}[gpg]\n\tformat = openpgp\n` }, launched],
      ['no setting', {}, nothing],
      ['off', { user: '[commit]\n\tgpgsign = false\n' }, nothing],
      ['off in the repo', { user: on, repoConfig: '[commit]\n\tgpgsign = no\n' }, nothing],
      ['ssh', { user: `${on}[gpg]\n\tformat = ssh\n` }, nothing],
    ]
    for (const [name, o, want] of cases) expect(await launch(o), name).toEqual(want)
  })

  test('a tool that fails, hangs, or is missing never stops the start', async () => {
    const user = '[commit]\n\tgpgsign = true\n'
    const line = (why: string) => [expect.stringMatching(new RegExp(`^openaflow: gpg-agent not started before the session: .*${why}`))]
    tool('gpgconf', 'echo "no home" >&2\nexit 1')
    expect((await launch({ user })).lines).toEqual(line('no home'))
    expect((await launch({ user: '[commit]\n\tgpgsign = maybe\n' })).lines).toEqual(line('bad boolean'))

    // `sleep` is a child that holds the pipes open: the limit doesn't wait for it.
    for (const name of ['gpgconf', 'git']) {
      tool('gpgconf', '')
      tool(name, 'sleep 20\nexit 0')
      const from = Date.now()
      expect((await launch({ user, timeoutMs: 300 })).lines, name).toEqual(line('no answer in time'))
      expect(Date.now() - from, name).toBeLessThan(10_000)
    }
  })

  test('no gpgconf, or no git', async () => {
    const lines: string[] = []
    writeFileSync(join(root, 'user'), '[commit]\n\tgpgsign = true\n')
    const start = () => launchGpgAgent({ repo, env: { PATH: tools, GIT_CONFIG_GLOBAL: join(root, 'user'), GIT_CONFIG_NOSYSTEM: '1' }, platform: process.platform, scope: { on: false, reason: 'test' }, log: (l) => lines.push(l) })
    rmSync(join(tools, 'gpgconf'))
    await start()
    expect(lines).toEqual(['openaflow: gpg-agent not started before the session: gpgconf not found'])
    rmSync(join(tools, 'git'))
    await start()
    expect(lines).toHaveLength(1)
  })
})
