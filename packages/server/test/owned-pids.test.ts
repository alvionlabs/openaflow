import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test as base, vi } from 'vitest'
import { cleanupInTime } from './cleanup-limit.ts'
import { alive, commandLines, killOwned, leftRunning, ownedPids, parseLines, runningWith, signalOwned, stopOwned, tempToken, type Processes } from './owned-pids.ts'

// The rule is a decision over a list of processes, so its tests give it a made-up list and a fake clock. Only the
// first tests start real programs: they prove that the real list and the real kill fit the rule. Each real read of
// the list starts a PowerShell on Windows, about 0.5 s, so add a case to the made-up list first.

const LOOP = "console.log('up'); setInterval(() => {}, 1000)"

/**
 * Resolves with the program's exit code and signal, or with `running` once `ms` pass. Reading command lines blocks this
 * process, so the limit can pass before Node has seen an exit that came in time: it looks once more, a turn later.
 */
const endOf = async (c: ChildProcess, ms: number): Promise<string> => {
  const ended = () => c.exitCode !== null || c.signalCode !== null
  if (!ended()) {
    await Promise.race([new Promise((resolve) => c.once('exit', resolve)), new Promise((resolve) => setTimeout(resolve, ms))])
    await new Promise((resolve) => setImmediate(resolve))
  }
  return ended() ? `exit ${c.exitCode}, signal ${c.signalCode}` : 'running'
}

/** One test's own temp folder, its token, and the programs it starts. */
const makeWorld = () => {
  const dir = mkdtempSync(join(tmpdir(), 'owned-pids-'))
  const held: ChildProcess[] = []
  /** Resolves once the program's own code runs: the OS then lists its full command line. */
  const start = async (args: string[]): Promise<ChildProcess> => {
    const c = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    held.push(c)
    await once(c.stdout!, 'data')
    return c
  }
  return {
    dir,
    token: basename(dir),
    /** A program with the token in its command line: what a test's own fake looks like. */
    ours: () => {
      const script = join(dir, 'ours.mjs')
      writeFileSync(script, LOOP)
      return start([script])
    },
    /**
     * A program without the token: what a program that took a freed ID looks like. This test holds its handle, so its
     * ID can't go to anyone else.
     */
    standIn: () => start(['-e', LOOP]),
    /** The ID of a program that ended. */
    gone: async () => {
      const c = await start(['-e', "console.log('up')"])
      await endOf(c, 10_000)
      return c.pid!
    },
    remove: async () => {
      // Through the handle only, and only while it runs: the handle keeps the ID ours.
      for (const c of held) {
        if (c.exitCode === null && c.signalCode === null) {
          c.kill()
          await endOf(c, 10_000)
        }
      }
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** Each test gets its own world. A failed test's programs and folder are cleaned too. */
const test = base.extend<{ world: ReturnType<typeof makeWorld> }>({
  // oxlint-disable-next-line no-empty-pattern -- Vitest reads which fixtures this one needs from the pattern.
  world: async ({}, use) => {
    const world = makeWorld()
    try {
      await use(world)
    } finally {
      await cleanupInTime(world.remove)
    }
  },
})

describe('real programs', () => {
  test('both queries read a running command line, and skip a gone program', async ({ world: { token, ours, standIn, gone } }) => {
    const [mine, , ended] = await Promise.all([ours(), standIn(), gone()])
    const byId = commandLines([mine.pid!, ended])
    expect(byId.get(mine.pid!)).toContain(token)
    expect(byId.has(ended)).toBe(false)
    // Every process: on Windows, another query.
    expect(runningWith([token])).toEqual([mine.pid])
  })

  // The flake: a recorded process ended, Windows gave its ID to another program (a vitest worker, a server under
  // test, the user's app), and a cleanup that signals every live recorded ID ended that program: exit 1, signal null.
  test('stopOwned ends the owned one, and leaves alone a program that now holds a recorded ID', async ({ world: { token, ours, standIn, gone } }) => {
    const [mine, other, ended] = await Promise.all([ours(), standIn(), gone()])
    expect(await stopOwned([other.pid!, ended, mine.pid!], token)).toEqual([mine.pid])
    expect(alive(mine.pid!)).toBe(false)
    expect(await endOf(mine, 5_000)).not.toBe('running')
    expect(await endOf(other, 250)).toBe('running')
  })

  test('no IDs: an empty map, and no process is started to ask', () => {
    expect(commandLines([])).toEqual(new Map())
  })
})

describe('parseLines', () => {
  test("reads ps output: a right-aligned ID, then the arguments with their spaces", () => {
    // procps-ng 4.0.4 (`ps -axww -o pid= -o args=`), as Linux CI prints it.
    const text = '      1 /init\n    693 bash -c sleep 7 marker-x 2>/dev/null & ps\n    695 ps -axww -o pid= -o args=\n'
    expect(parseLines(text, ' ')).toEqual(
      new Map([
        [1, '/init'],
        [693, 'bash -c sleep 7 marker-x 2>/dev/null & ps'],
        [695, 'ps -axww -o pid= -o args='],
      ]),
    )
  })

  test('reads the Windows query output, with an empty command line and CRLF ends', () => {
    expect(parseLines('4\t\r\n1234\t"C:\\node.exe" "C:\\a b\\x.mjs"\r\n\r\n', '\t')).toEqual(
      new Map([
        [4, ''],
        [1234, '"C:\\node.exe" "C:\\a b\\x.mjs"'],
      ]),
    )
  })

  test('skips a line with no ID', () => {
    expect(parseLines('header\n  \n0 idle\n-5 x\n', ' ')).toEqual(new Map())
  })
})

describe('tempToken', () => {
  test("a mkdtemp folder's own name", ({ world: { dir, token } }) => {
    expect(tempToken(dir)).toBe(token)
    expect(tempToken(join(tmpdir(), 'openaflow-install-proof-aB3dE9'))).toBe('openaflow-install-proof-aB3dE9')
  })

  test("a folder in the temp folder's real path counts, and one already removed", ({ world: { dir, token } }) => {
    // Windows CI's TEMP can be an 8.3 path, and the proofs take the real path of their folder.
    expect(tempToken(join(realpathSync.native(tmpdir()), 'openaflow-real-exit-Zq81xA'))).toBe('openaflow-real-exit-Zq81xA')
    rmSync(dir, { recursive: true, force: true })
    expect(tempToken(dir)).toBe(token)
  })

  // A cleanup must never match the user's installed app by its path alone: no part of that path is a token.
  test.each([
    'C:\\Users\\u\\AppData\\Local\\Programs\\openaflow\\OpenAFlow.exe',
    'C:\\Users\\u\\AppData\\Local\\Programs\\openaflow',
    'C:\\Users\\u\\AppData\\Roaming\\OpenAFlow',
    '/home/u/.config/OpenAFlow',
    '/opt/OpenAFlow/openaflow',
    // Real folders whose names end in a hyphen and 6 letters: the server's default config folder on each OS, and a
    // repo folder. Only a folder directly in the temp folder can be a mkdtemp folder.
    'C:\\Users\\u\\AppData\\Roaming\\openaflow-server',
    '/home/u/.config/openaflow-server',
    '/Users/u/Library/Application Support/openaflow-server',
    'E:\\alvionlabs\\pod-review',
    join(tmpdir(), 'nested', 'openaflow-harness-aB3dE9'),
    join(homedir(), 'openaflow-harness-aB3dE9'),
    tmpdir(),
    '',
  ])('refuses %j: not a mkdtemp folder', (path) => {
    expect(() => tempToken(path)).toThrow('is not a mkdtemp folder')
  })
})

describe('the rule', () => {
  const TOKEN = 'owned-pids-aB3dE9'
  const [MINE, MINE2, OTHER, GONE] = [101, 102, 201, 301]
  let lines: Map<number, string>
  let os: Processes & { commandLines: ReturnType<typeof vi.fn<typeof commandLines>> }
  let signalled: number[]
  /** Ends the process at once, as a signal to a real one does. */
  const kill = (pid: number) => {
    signalled.push(pid)
    lines.delete(pid)
  }
  /** Signals a process that stays. */
  const noKill = (pid: number) => void signalled.push(pid)

  beforeEach(() => {
    lines = new Map([
      [MINE, `node /tmp/${TOKEN}/fake.mjs`],
      [MINE2, `node /tmp/${TOKEN}/child.mjs`],
      [OTHER, '/opt/OpenAFlow/openaflow'],
    ])
    os = {
      alive: (pid) => lines.has(pid),
      commandLines: vi.fn((pids?: number[]) => new Map([...lines].filter(([pid]) => pids?.includes(pid) ?? true))),
    }
    signalled = []
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Whether the promise has settled by now, on the fake clock. */
  const watch = (p: Promise<unknown>) => {
    const state = { done: false }
    const done = () => void (state.done = true)
    p.then(done, done)
    return state
  }

  test('ownedPids keeps each running process with the token, once', () => {
    expect(ownedPids([OTHER, MINE, GONE, MINE], TOKEN, os)).toEqual([MINE])
  })

  test('ownedPids: an empty token owns nothing', () => {
    expect(ownedPids([MINE, OTHER], '', os)).toEqual([])
  })

  test('signalOwned signals only the owned ones, each once', () => {
    expect(signalOwned([OTHER, MINE, GONE, MINE], TOKEN, noKill, os)).toEqual([MINE])
    expect(signalled).toEqual([MINE])
  })

  test('a kill that throws (the process ended in between) stops no other kill, and the answer holds both IDs', async () => {
    const late = (pid: number) => {
      kill(pid)
      throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
    }
    await expect(stopOwned([MINE, MINE2], TOKEN, { kill: late, os })).resolves.toEqual([MINE, MINE2])
    expect(signalled).toEqual([MINE, MINE2])
  })

  test('killOwned signals a process that is ours, once', () => {
    killOwned(MINE, TOKEN, noKill, os)
    expect(signalled).toEqual([MINE])
  })

  test.each([
    ['a program that now holds the ID', OTHER],
    ['a process that ended', GONE],
  ])('killOwned throws for %s, and signals nothing', (_what, pid) => {
    expect(() => killOwned(pid, TOKEN, kill, os)).toThrow(`process ${pid} is not this test's`)
    expect(signalled).toEqual([])
  })

  test('stopOwned resolves only once the signalled processes ended', async () => {
    const stopped = stopOwned([MINE, OTHER], TOKEN, { kill: noKill, os })
    const state = watch(stopped)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(state.done).toBe(false)
    lines.delete(MINE)
    await vi.advanceTimersByTimeAsync(100)
    expect(state.done).toBe(true)
    await expect(stopped).resolves.toEqual([MINE])
    expect(signalled).toEqual([MINE])
  })

  test('stopOwned gives up the wait on a program that took a stopped ID', async () => {
    const stopped = stopOwned([MINE], TOKEN, { kill: noKill, ms: 5_000, os })
    const state = watch(stopped)
    lines.set(MINE, lines.get(OTHER)!)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(state.done).toBe(true)
    await expect(stopped).resolves.toEqual([MINE])
    // The kill's own read and the wait's: a read on each poll would slow every cleanup on Windows.
    expect(os.commandLines).toHaveBeenCalledTimes(2)
  })

  test('stopOwned fails for a process that stays ours past the limit, and names only that one', async () => {
    const failed = expect(stopOwned([MINE, MINE2], TOKEN, { kill: (pid) => pid === MINE2 && kill(pid), ms: 300, os })).rejects.toThrow(/still running after 300 ms: 101$/)
    await vi.advanceTimersByTimeAsync(1_000)
    await failed
  })

  test('nothing recorded that runs: resolves at once, and reads no command line', async () => {
    await expect(stopOwned([GONE], TOKEN, { kill, os })).resolves.toEqual([])
    expect(signalled).toEqual([])
    expect(os.commandLines).not.toHaveBeenCalled()
  })

  test('runningWith finds every process with one of the tokens, never this one, and none for an empty token', () => {
    lines.set(process.pid, `node vitest ${TOKEN}`)
    expect(runningWith([TOKEN, 'OpenAFlow'], os)).toEqual([MINE, MINE2, OTHER])
    expect(runningWith([''], os)).toEqual([])
  })

  test('leftRunning waits for a process that ends a moment later', async () => {
    lines.delete(MINE2)
    setTimeout(() => lines.delete(MINE), 500)
    const left = leftRunning([TOKEN], 10_000, os)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(left).resolves.toEqual([])
  })

  test('leftRunning names the processes that stay past the limit', async () => {
    const left = leftRunning([TOKEN], 300, os)
    const state = watch(left)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(state.done).toBe(true)
    await expect(left).resolves.toEqual([MINE, MINE2])
  })
})
