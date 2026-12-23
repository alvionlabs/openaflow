import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, test as base } from 'vitest'
import { cleanupInTime } from './cleanup-limit.ts'
import { alive, commandLines, killOwned, leftRunning, ownedPids, parseLines, runningWith, signalOwned, stopOwned, tempToken } from './owned-pids.ts'

// A "stand-in" is a program this test starts and holds the handle of, so its process ID can't go to anyone else. It
// plays the program that took a recorded ID after the test's own process ended: its command line lacks the token.

const LOOP = 'setInterval(() => {}, 1000)'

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

/** Waits until the OS lists the program with its full command line (a new process can show an empty one). */
const listed = async (c: ChildProcess) => {
  for (let i = 0; i < 100; i++) {
    if ((commandLines([c.pid!]).get(c.pid!) ?? '').includes(process.execPath.slice(-8))) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`process ${c.pid} never listed`)
}

/** One test's own temp folder, its token, and the programs it starts. */
const makeWorld = () => {
  const dir = mkdtempSync(join(tmpdir(), 'owned-pids-'))
  writeFileSync(join(dir, 'loop.mjs'), LOOP)
  writeFileSync(join(dir, 'quick.mjs'), '')
  const held: ChildProcess[] = []
  const start = (args: string[]): ChildProcess => {
    const c = spawn(process.execPath, args, { stdio: 'ignore', windowsHide: true })
    held.push(c)
    return c
  }
  return {
    dir,
    token: basename(dir),
    start,
    /** A program with the token in its command line: what a test's own fake looks like. */
    ours: (): ChildProcess => {
      const script = join(dir, 'ours.mjs')
      copyFileSync(join(dir, 'loop.mjs'), script)
      return start([script])
    },
    /** A program without the token: what a program that took a freed ID looks like. */
    standIn: (): ChildProcess => start(['-e', LOOP]),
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

describe('commandLines', () => {
  test('reads the command line of a running process and skips a gone one', async ({ world: { token, ours } }) => {
    const c = ours()
    await listed(c)
    const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true })
    await endOf(gone, 10_000)
    const lines = commandLines([c.pid!, gone.pid!])
    expect(lines.get(c.pid!)).toContain(token)
    expect(lines.has(gone.pid!)).toBe(false)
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

describe('ownedPids', () => {
  test('keeps a running process with the token, drops one without it and one that is gone', async ({ world: { token, ours, standIn } }) => {
    const mine = ours()
    const other = standIn()
    await Promise.all([listed(mine), listed(other)])
    const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true })
    await endOf(gone, 10_000)
    expect(ownedPids([mine.pid!, other.pid!, gone.pid!], token)).toEqual([mine.pid])
  })

  test('an empty token owns nothing', async ({ world: { ours } }) => {
    const mine = ours()
    await listed(mine)
    expect(ownedPids([mine.pid!], '')).toEqual([])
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

describe('signalOwned', () => {
  test('a kill that throws (the process ended in between) still answers the ID', async ({ world: { token, ours } }) => {
    const mine = ours()
    await listed(mine)
    const kill = (pid: number) => {
      process.kill(pid)
      throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
    }
    expect(signalOwned([mine.pid!], token, kill)).toEqual([mine.pid])
  })
})

describe('killOwned', () => {
  test('signals a running process that is ours, once', async ({ world: { token, ours } }) => {
    const mine = ours()
    await listed(mine)
    const signalled: number[] = []
    killOwned(mine.pid!, token, (pid) => void signalled.push(pid))
    expect(signalled).toEqual([mine.pid])
  })

  test('throws for a process that ended on its own, and signals nothing', async ({ world: { dir, token, start } }) => {
    const quick = start([join(dir, 'quick.mjs')])
    await endOf(quick, 10_000)
    const signalled: number[] = []
    expect(() => killOwned(quick.pid!, token, (pid) => void signalled.push(pid))).toThrow(`process ${quick.pid} is not this test's`)
    expect(signalled).toEqual([])
  })
})

describe('stopOwned', () => {
  test('ends a recorded process that is still ours and waits for it', async ({ world: { token, ours } }) => {
    const mine = ours()
    await listed(mine)
    expect(await stopOwned([mine.pid!], token)).toEqual([mine.pid])
    expect(alive(mine.pid!)).toBe(false)
    expect(await endOf(mine, 5_000)).not.toBe('running')
  })

  test('a process that ends on its own before the cleanup is not signalled', async ({ world: { dir, token, start } }) => {
    const quick = start([join(dir, 'quick.mjs')])
    await endOf(quick, 10_000)
    const signalled: number[] = []
    expect(await stopOwned([quick.pid!], token, { kill: (pid) => void signalled.push(pid) })).toEqual([])
    expect(signalled).toEqual([])
  })

  test('a kill that throws (the process ended in between) still resolves', async ({ world: { token, ours } }) => {
    const mine = ours()
    await listed(mine)
    const kill = (pid: number) => {
      process.kill(pid)
      throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
    }
    await expect(stopOwned([mine.pid!], token, { kill })).resolves.toEqual([mine.pid])
  })

  test('the wait gives up on a process that took a stopped ID: it is not ours to wait for', async ({ world: { token, ours } }) => {
    // The kill is a no-op, so the owned process stays alive. Then its command line stops matching, as when the ID
    // went to another program; the wait must end without a timeout.
    const mine = ours()
    await listed(mine)
    let calls = 0
    const owned = (pids: number[], t: string) => (++calls === 1 ? ownedPids(pids, t) : [])
    await expect(stopOwned([mine.pid!], token, { kill: () => {}, ms: 5_000, owned })).resolves.toEqual([mine.pid])
    expect(calls).toBeGreaterThan(1)
  })

  test('a process that stays ours past the limit fails the wait, naming it', async ({ world: { token, ours } }) => {
    const mine = ours()
    await listed(mine)
    await expect(stopOwned([mine.pid!], token, { kill: () => {}, ms: 300 })).rejects.toThrow(`still running after 300 ms: ${mine.pid}`)
  })

  test('nothing recorded: resolves at once', async ({ world: { token } }) => {
    await expect(stopOwned([], token)).resolves.toEqual([])
  })
})

describe('runningWith', () => {
  test('finds every running process with one of the tokens, and none once they end', async ({ world: { token, ours, standIn } }) => {
    const a = ours()
    const other = standIn()
    await Promise.all([listed(a), listed(other)])
    expect(runningWith([token])).toEqual([a.pid])
    a.kill()
    await endOf(a, 10_000)
    expect(runningWith([token])).toEqual([])
    expect(runningWith([])).toEqual([])
  })

  test('leftRunning waits for a process that ends a moment later', async ({ world: { token, ours } }) => {
    const a = ours()
    await listed(a)
    setTimeout(() => a.kill(), 500)
    expect(await leftRunning([token], 10_000)).toEqual([])
  })

  test('leftRunning names a process that stays past the limit', async ({ world: { token, ours } }) => {
    const a = ours()
    await listed(a)
    expect(await leftRunning([token], 300)).toEqual([a.pid])
  })
})

// Each waits up to 1 s to prove that a program still runs, so they run at the same time.
describe('a program that is not ours keeps running', () => {
  test.concurrent('signalOwned: signals only the running owned ones, at once, without waiting', async ({ world: { token, ours, standIn } }) => {
    const mine = ours()
    const other = standIn()
    await Promise.all([listed(mine), listed(other)])
    const signalled: number[] = []
    expect(signalOwned([other.pid!, mine.pid!], token, (pid) => void signalled.push(pid))).toEqual([mine.pid])
    expect(signalled).toEqual([mine.pid])
    expect(await endOf(other, 500)).toBe('running')
  })

  test.concurrent('signalOwned: a program that now holds a recorded ID is not signalled', async ({ world: { token, standIn } }) => {
    const other = standIn()
    await listed(other)
    expect(signalOwned([other.pid!], token)).toEqual([])
    expect(await endOf(other, 1_000)).toBe('running')
  })

  test.concurrent('killOwned: throws for a program that now holds the ID, and leaves it running', async ({ world: { token, standIn } }) => {
    const other = standIn()
    await listed(other)
    expect(() => killOwned(other.pid!, token)).toThrow(`process ${other.pid} is not this test's`)
    expect(await endOf(other, 1_000)).toBe('running')
  })

  // The flake: a recorded process ended, Windows gave its ID to another program (a vitest worker, a server under
  // test, the user's app), and a cleanup that signals every live recorded ID ended that program: exit 1, signal null.
  test.concurrent('stopOwned: leaves alone a program that now holds a recorded ID', async ({ world: { token, standIn } }) => {
    const other = standIn()
    await listed(other)
    const signalled = await stopOwned([other.pid!], token)
    expect(await endOf(other, 1_000)).toBe('running')
    expect(signalled).toEqual([])
  })

  test.concurrent('stopOwned: signals only the owned ones of a mixed list, each once', async ({ world: { token, ours, standIn } }) => {
    const mine = ours()
    const other = standIn()
    await Promise.all([listed(mine), listed(other)])
    const signalled: number[] = []
    const kill = (pid: number) => {
      signalled.push(pid)
      process.kill(pid)
    }
    await stopOwned([other.pid!, mine.pid!, mine.pid!], token, { kill })
    expect(signalled).toEqual([mine.pid])
    expect(await endOf(other, 1_000)).toBe('running')
  })
})
