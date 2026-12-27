import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { ignoresCase, isInsideRepo, normalizeRepoPath, repoId, repoIds, sameRepoPath } from './repo-paths.ts'

describe('repo identity', () => {
  test('drops trailing separators and uses \\ on win32', () => {
    expect(normalizeRepoPath('E:/Projects/openaflow/', 'win32')).toBe('E:\\Projects\\openaflow')
    expect(normalizeRepoPath('E:\\Projects/openaflow\\\\', 'win32')).toBe('E:\\Projects\\openaflow')
    expect(normalizeRepoPath('E:/Projects/./x/../openaflow', 'win32')).toBe('E:\\Projects\\openaflow')
    expect(normalizeRepoPath('E:/', 'win32')).toBe('E:\\')
  })

  test('drops trailing slashes on POSIX and keeps the root', () => {
    expect(normalizeRepoPath('/home/me/repo/', 'linux')).toBe('/home/me/repo')
    expect(normalizeRepoPath('/home/me//repo///', 'darwin')).toBe('/home/me/repo')
    expect(normalizeRepoPath('/', 'linux')).toBe('/')
  })

  test('repoId maps every non-alphanumeric character to - and lowercases where case is ignored', () => {
    expect(repoId('E:\\Projects\\OpenAFlow', 'win32', true)).toBe('e--projects-openaflow')
    expect(repoId('e:/projects/openaflow/', 'win32', true)).toBe('e--projects-openaflow')
    expect(repoId('/home/Me/my repo', 'linux', false)).toBe('-home-Me-my-repo')
    expect(repoId('/home/Me/my repo/', 'linux', false)).toBe('-home-Me-my-repo')
  })

  test('case follows the file system, not the OS name', () => {
    // A default macOS volume ignores case.
    expect(sameRepoPath('/Users/me/Repo-B', '/Users/me/repo-b/', 'darwin', true)).toBe(true)
    expect(repoId('/Users/me/Repo-B', 'darwin', true)).toBe(repoId('/users/me/repo-b', 'darwin', true))
    // A case-sensitive folder on Windows (fsutil, WSL) keeps it.
    expect(sameRepoPath('E:\\A\\B', 'e:/a/b', 'win32', false)).toBe(false)
    expect(repoId('E:\\A\\B', 'win32', false)).not.toBe(repoId('e:/a/b', 'win32', false))
    // Separators and trailing slashes never matter.
    expect(sameRepoPath('E:\\A\\B', 'E:/A/B/', 'win32', false)).toBe(true)
    expect(sameRepoPath('/A/B', '/a/b', 'linux', false)).toBe(false)
    expect(repoId('E:\\A\\B', 'win32', true)).toBe(repoId('e:/a/b', 'win32', true))
    expect(repoId('/A/B', 'linux', false)).not.toBe(repoId('/a/b', 'linux', false))
  })
})

describe('ignoresCase probe', () => {
  test('matches what the real file system does with another case', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openaflow-case-'))
    try {
      const dir = join(root, 'Probe-Dir')
      await mkdir(dir)
      // Independent check: does the other-case name reach the same folder?
      const truth = existsSync(join(root, 'pROBE-dIR'))
      expect(await ignoresCase(dir)).toBe(truth)
      // A name with no letters probes the nearest parent that has some.
      const digits = join(dir, '123')
      await mkdir(digits)
      expect(await ignoresCase(digits)).toBe(truth)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('two folders that differ only in case are a case-sensitive file system', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openaflow-case-'))
    try {
      await mkdir(join(root, 'twin'))
      if (existsSync(join(root, 'TWIN'))) return // this file system ignores case: no twins possible
      await mkdir(join(root, 'TWIN'))
      expect(await ignoresCase(join(root, 'twin'))).toBe(false)
      expect(await ignoresCase(join(root, 'TWIN'))).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a missing folder falls back to the OS default and never throws', async () => {
    const gone = join(tmpdir(), 'openaflow-case-gone-' + Date.now(), 'Nope')
    expect(await ignoresCase(gone)).toBe(process.platform === 'win32' || process.platform === 'darwin')
  })
})

describe('isInsideRepo', () => {
  test('the repo itself and anything under it, by the same case rule as sameRepoPath', () => {
    expect(isInsideRepo('E:/x/chess-web', 'E:/x/chess-web', 'win32', true)).toBe(true)
    expect(isInsideRepo('e:/X/CHESS-WEB/.claude/worktrees/w', 'E:/x/chess-web', 'win32', true)).toBe(true)
    expect(isInsideRepo('/x/Repo/sub', '/x/repo', 'linux', false)).toBe(false)
    expect(isInsideRepo('/x/repo/sub', '/x/repo', 'linux', false)).toBe(true)
  })

  test('a sibling, a longer name, and a relative path are not inside', () => {
    expect(isInsideRepo('E:/x/chess_web', 'E:/x/chess-web', 'win32', true)).toBe(false)
    expect(isInsideRepo('E:/x/chess-web-2', 'E:/x/chess-web', 'win32', true)).toBe(false)
    expect(isInsideRepo('chess-web', 'E:/x/chess-web', 'win32', true)).toBe(false)
  })

  test('a repo at a drive root holds what is on the drive', () => {
    expect(isInsideRepo('E:/x', 'E:/', 'win32', true)).toBe(true)
  })
})

describe('repoIds', () => {
  const W = (path: string) => ({ path, caseless: true })
  const L = (path: string) => ({ path, caseless: false })
  const SUFFIX = /^e--x-chess-web-[0-9a-f]{6}$/

  test('two paths that differ only in symbols get distinct ids, each with a 6-hex suffix', () => {
    const { ids } = repoIds([W('E:/x/chess-web'), W('E:/x/chess_web')], 'win32')
    expect(ids[0]).toMatch(SUFFIX)
    expect(ids[1]).toMatch(SUFFIX)
    expect(ids[0]).not.toBe(ids[1])
  })

  test('a repo with no clash keeps today’s id, byte for byte, beside a clash', () => {
    const { ids } = repoIds([W('E:/Projects/OpenAFlow'), W('E:/x/a-b'), W('E:/x/a_b'), L('/home/Me/my repo')], 'win32')
    expect(ids[0]).toBe('e--projects-openaflow')
    expect(ids[0]).toBe(repoId('E:/Projects/OpenAFlow', 'win32', true))
    expect(ids[3]).toBe(repoId('/home/Me/my repo', 'win32', false))
    expect(repoIds([L('/home/Me/my repo')], 'linux').ids).toEqual(['-home-Me-my-repo'])
  })

  test('ids do not change when the list is reordered', () => {
    const list = [W('E:/x/a-b'), W('E:/y'), W('E:/x/a_b'), W('E:/x/a b')]
    const byPath = (repos: typeof list) => {
      const { ids } = repoIds(repos, 'win32')
      return Object.fromEntries(repos.map((r, i) => [r.path, ids[i]]))
    }
    expect(byPath([...list].reverse())).toEqual(byPath(list))
    expect(byPath([list[2]!, list[0]!, list[3]!, list[1]!])).toEqual(byPath(list))
  })

  test('a member’s id does not depend on the other members', () => {
    const three = repoIds([W('E:/x/a-b'), W('E:/x/a_b'), W('E:/x/a b')], 'win32').ids
    const two = repoIds([W('E:/x/a_b'), W('E:/x/a b')], 'win32').ids
    expect(two).toEqual([three[1], three[2]])
  })

  test('the suffix ignores case where the file system does, and keeps it where it does not', () => {
    const one = repoIds([W('E:/X/Chess-Web'), W('E:/x/chess_web')], 'win32').ids
    const other = repoIds([W('e:/x/CHESS-WEB/'), W('e:/X/CHESS_web')], 'win32').ids
    expect(other).toEqual(one)
    const a = repoIds([L('/x/Chess-Web'), L('/x/Chess_Web')], 'linux').ids
    const b = repoIds([L('/x/chess-web'), L('/x/chess_web')], 'linux').ids
    expect(a[0]!.slice(-6)).not.toBe(b[0]!.slice(-6))
  })

  test('two paths that differ only in case on a case-sensitive file system are no clash', () => {
    expect(repoIds([L('/x/Repo'), L('/x/repo')], 'linux')).toEqual({ ids: ['-x-Repo', '-x-repo'] })
  })

  test('every id stays inside the id characters', () => {
    for (const id of repoIds([W('E:/x/é-b'), W('E:/x/é_b')], 'win32').ids) expect(id).toMatch(/^[A-Za-z0-9-]+$/)
  })

  test('a hash collision lengthens the suffix of the colliding repos only', () => {
    // The first 6 characters tie for a-b and a_b; the members of another set keep 6.
    const hash = (key: string) => ({ 'a-b': 'abcdef111111', a_b: 'abcdef222222', 'c-d': 'c0c0c0c0c0c0', c_d: 'd0d0d0d0d0d0' })[key.slice(-3)]!
    const { ids } = repoIds([W('E:/x/a-b'), W('E:/x/a_b'), W('E:/x/c-d'), W('E:/x/c_d')], 'win32', hash)
    expect(ids[0]).toBe('e--x-a-b-abcdef111111')
    expect(ids[1]).toBe('e--x-a-b-abcdef222222')
    expect(ids[2]).toBe('e--x-c-d-c0c0c0')
    expect(ids[3]).toBe('e--x-c-d-d0d0d0')
  })

  test('a suffixed id that equals another repo’s plain id: the plain repo keeps its id', () => {
    const hash = (key: string) => (key.endsWith('a-b') ? 'abcdef111111' : 'fedcba222222')
    const { ids } = repoIds([W('E:/x/a-b'), W('E:/x/a_b'), W('E:/x/a-b-abcdef')], 'win32', hash)
    expect(ids[2]).toBe('e--x-a-b-abcdef')
    expect(ids[0]).toBe('e--x-a-b-abcdef111111')
    expect(new Set(ids).size).toBe(3)
  })

  test('one spelling read two ways by mixed file-system rules still gets two ids', () => {
    // A case-sensitive folder beside a path that couldn't be probed: both fold to one key.
    const { ids } = repoIds([L('E:/x/repo'), W('E:/x/Repo')], 'win32')
    expect(ids[0]).not.toBe(ids[1])
  })
})

// A Windows drive letter ignores case on every file system, even in a case-sensitive folder, so `e:` and `E:` are one
// drive whatever `ignoresCase` says (.openaflow/workflows/claude-pod/state/known-issues/drive-letter-case.md, fixed).
describe('drive letter case on a case-sensitive folder', () => {
  test('sameRepoPath matches e: and E:', () => {
    expect(sameRepoPath('e:/x/repo', 'E:/x/repo', 'win32', false)).toBe(true)
  })

  test('isInsideRepo places e:/x/repo/sub in E:/x/repo', () => {
    expect(isInsideRepo('e:/x/repo/sub', 'E:/x/repo', 'win32', false)).toBe(true)
  })

  test('repoId gives e: and E: one id', () => {
    expect(repoId('e:/x/repo', 'win32', false)).toBe(repoId('E:/x/repo', 'win32', false))
  })

  test('normalizeRepoPath upper-cases only the drive letter on win32', () => {
    expect(normalizeRepoPath('e:/x/Repo', 'win32')).toBe('E:\\x\\Repo')
    expect(normalizeRepoPath('e:/', 'win32')).toBe('E:\\')
    expect(repoId('e:/x/Repo', 'win32', false)).toBe('E--x-Repo')
  })

  test('the rest of a case-sensitive path keeps its case', () => {
    expect(sameRepoPath('e:/x/repo', 'E:/x/Repo', 'win32', false)).toBe(false)
  })

  test('a caseless id stays lower case, as before the fix', () => {
    expect(repoId('E:/x/Repo', 'win32', true)).toBe('e--x-repo')
  })

  test('a network path has no drive letter to change', () => {
    expect(normalizeRepoPath('\\\\server\\share\\repo', 'win32')).toBe('\\\\server\\share\\repo')
  })

  test('POSIX keeps a leading letter and colon as it is: there it is a folder name', () => {
    expect(normalizeRepoPath('/e:/x', 'linux')).toBe('/e:/x')
    expect(sameRepoPath('/e:/x', '/E:/x', 'linux', false)).toBe(false)
  })
})
