import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { MAX_DOC_BYTES } from './repo-files.ts'
import { MAX_IMAGE_BYTES, readViewFile, stateFolderReal, VIEW_TYPES } from './view-files.ts'

let root: string
let repo: string
let folder: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'openaflow-view-files-')))
  repo = join(root, 'repo')
  folder = join(repo, 'pod-docs')
  await mkdir(join(folder, 'reports'), { recursive: true })
})

afterEach(async () => {
  // `rm` doesn't follow links, so a junction left in the folder never empties its target.
  await rm(root, { recursive: true, force: true })
})

async function put(rel: string, body: string | Buffer): Promise<string> {
  const full = join(root, ...rel.split('/'))
  await mkdir(join(full, '..'), { recursive: true })
  await writeFile(full, body)
  return full
}

/** A file symlink, or false when this machine won't make one (Windows without admin rights or developer mode). */
async function linkFile(target: string, at: string): Promise<boolean> {
  try {
    await symlink(target, at, 'file')
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EPERM') return false
    throw err
  }
}

describe('reads a view file', () => {
  test('a report gives its bytes, its type, and its extension', async () => {
    await put('repo/pod-docs/reports/x.html', '<h1>x</h1>')
    const file = await readViewFile(folder, ['reports', 'x.html'])
    expect(file?.type).toBe('text/html; charset=utf-8')
    expect(file?.ext).toBe('.html')
    expect(file?.bytes.toString('utf8')).toBe('<h1>x</h1>')
  })

  test('an upper-case extension has its type', async () => {
    await put('repo/pod-docs/A.PNG', Buffer.from([1, 2, 3]))
    expect((await readViewFile(folder, ['A.PNG']))?.type).toBe('image/png')
  })

  test('every view type of the contract, and nothing else', () => {
    expect(VIEW_TYPES).toEqual({
      '.html': 'text/html; charset=utf-8',
      '.md': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.webp': 'image/webp',
    })
  })

  test('bad names, a missing file, a folder, and an unknown type are refused', async () => {
    await put('repo/pod-docs/notes.txt', 'x')
    await put('repo/package.html', 'outside the folder')
    await mkdir(join(folder, 'd.html'))
    for (const names of [[], ['missing.html'], ['d.html'], ['notes.txt'], ['..', 'package.html'], ['.', 'reports'], [''], ['a/b.html'], ['a\\b.html'], ['x.md::$DATA'], ['a\u0000.html'], ['a\u001f.html'], ['reports', '']]) {
      expect(await readViewFile(folder, names), JSON.stringify(names)).toBeUndefined()
    }
  })
})

describe('links out of the folder', () => {
  test('a junction (Windows) or folder symlink (POSIX) to a folder outside: its files are refused', async () => {
    // The second is a sibling whose name starts with the folder's own name.
    for (const [name, outside] of [['out', 'outside'], ['private', 'repo/pod-docs-private']] as const) {
      await put(`${outside}/secret.html`, 'secret')
      await symlink(join(root, ...outside.split('/')), join(folder, name), process.platform === 'win32' ? 'junction' : 'dir')
      expect(await readViewFile(folder, [name, 'secret.html']), outside).toBeUndefined()
    }
  })

  test('a file symlink to a file outside is refused', async (ctx) => {
    const target = await put('outside/secret.html', 'secret')
    if (!(await linkFile(target, join(folder, 'reports', 'secret.html')))) {
      ctx.skip('this machine cannot make file symlinks (Windows without admin rights or developer mode)')
    }
    expect(await readViewFile(folder, ['reports', 'secret.html'])).toBeUndefined()
  })

  test('a junction inside the folder still works', async () => {
    await put('repo/pod-docs/research/r.html', 'inside')
    await symlink(join(folder, 'research'), join(folder, 'alias'), process.platform === 'win32' ? 'junction' : 'dir')
    expect((await readViewFile(folder, ['alias', 'r.html']))?.bytes.toString('utf8')).toBe('inside')
  })
})

describe('real file type', () => {
  test('a link inside the folder to a .txt file named x.md is refused', async (ctx) => {
    const target = await put('repo/pod-docs/notes.txt', '# not markdown')
    if (!(await linkFile(target, join(folder, 'x.md')))) {
      ctx.skip('this machine cannot make file symlinks (Windows without admin rights or developer mode)')
    }
    expect(await readViewFile(folder, ['x.md'])).toBeUndefined()
  })

  test('a link named x.txt to an .html file is refused: the asked name needs a view type too', async (ctx) => {
    const target = await put('repo/pod-docs/reports/x.html', '<h1>x</h1>')
    if (!(await linkFile(target, join(folder, 'x.txt')))) {
      ctx.skip('this machine cannot make file symlinks (Windows without admin rights or developer mode)')
    }
    expect(await readViewFile(folder, ['x.txt'])).toBeUndefined()
  })

  test('a junction named like a view file to a .txt folder path is refused', async () => {
    // Always runs: a folder link named `x.html` is a folder, never a plain file.
    await mkdir(join(folder, 'plain.txt'))
    await symlink(join(folder, 'plain.txt'), join(folder, 'x.html'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(await readViewFile(folder, ['x.html'])).toBeUndefined()
  })
})

describe('size caps', () => {
  test('a doc over 5 MB is refused, one at 5 MB is read', async () => {
    await put('repo/pod-docs/big.md', Buffer.alloc(MAX_DOC_BYTES + 1, 0x61))
    await put('repo/pod-docs/edge.md', Buffer.alloc(MAX_DOC_BYTES, 0x61))
    expect(await readViewFile(folder, ['big.md'])).toBeUndefined()
    expect((await readViewFile(folder, ['edge.md']))?.bytes.length).toBe(MAX_DOC_BYTES)
  })

  test('a 20 MB image is read; 20 MB + 1 byte is refused', async () => {
    expect(MAX_IMAGE_BYTES).toBe(20 * 1024 * 1024)
    await put('repo/pod-docs/edge.png', Buffer.alloc(MAX_IMAGE_BYTES, 1))
    await put('repo/pod-docs/big.png', Buffer.alloc(MAX_IMAGE_BYTES + 1, 1))
    expect((await readViewFile(folder, ['edge.png']))?.bytes.length).toBe(MAX_IMAGE_BYTES)
    expect(await readViewFile(folder, ['big.png'])).toBeUndefined()
  })

  test('a .css or .js over 5 MB is refused too', async () => {
    await put('repo/pod-docs/big.css', Buffer.alloc(MAX_DOC_BYTES + 1, 0x61))
    await put('repo/pod-docs/big.js', Buffer.alloc(MAX_DOC_BYTES + 1, 0x61))
    expect(await readViewFile(folder, ['big.css'])).toBeUndefined()
    expect(await readViewFile(folder, ['big.js'])).toBeUndefined()
  })
})

describe('state folder', () => {
  test('a state folder inside the repo gives its real path', async () => {
    expect(await stateFolderReal(repo, 'pod-docs')).toBe(folder)
    await mkdir(join(repo, '.openaflow', 'workflows', 'w', 'state'), { recursive: true })
    expect(await stateFolderReal(repo, '.openaflow/workflows/w/state')).toBe(join(repo, '.openaflow', 'workflows', 'w', 'state'))
  })

  test('a missing folder, a file, or a folder linked out of the repo gives undefined', async () => {
    expect(await stateFolderReal(repo, 'nope')).toBeUndefined()
    await put('repo/afile', 'x')
    expect(await stateFolderReal(repo, 'afile')).toBeUndefined()
    await mkdir(join(root, 'elsewhere'))
    await symlink(join(root, 'elsewhere'), join(repo, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(await stateFolderReal(repo, 'linked')).toBeUndefined()
    expect(await stateFolderReal(join(root, 'no-repo'), 'pod-docs')).toBeUndefined()
  })
})
