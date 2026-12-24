import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

// CI has no Electron binary, and importing `electron` under Node downloads one. So only the glue may import it.

const THIS_FILE = fileURLToPath(import.meta.url)
const pkg = join(dirname(THIS_FILE), '..', '..')
const FOLDERS = ['src', 'scripts', 'test']
const ELECTRON_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']electron(?:-updater)?["']/
const mayImport = (file: string) => /^main\.ts$|-main\.ts$/.test(basename(file))

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.[cm]?[jt]s$/.test(e.name))
    .map((e) => join(e.parentPath, e.name))

describe('electron imports', () => {
  test('the check sees every import form', () => {
    for (const line of [
      `import { app } from 'electron'`,
      `import type { App } from "electron"`,
      `import 'electron'`,
      `await import('electron')`,
      `const e = require("electron")`,
      `import { autoUpdater } from 'electron-updater'`,
      `import type { UpdateInfo } from "electron-updater"`,
      `import 'electron-updater'`,
      `await import('electron-updater')`,
      `const u = require("electron-updater")`,
    ]) {
      expect(ELECTRON_IMPORT.test(line), line).toBe(true)
    }
    for (const line of [`external: ['electron']`, `import x from 'electron-log'`, `import x from 'electron-builder'`, `// electron`, `// electron-updater`]) {
      expect(ELECTRON_IMPORT.test(line), line).toBe(false)
    }
    expect(mayImport('src/main.ts')).toBe(true)
    expect(mayImport('src/server-host-main.ts')).toBe(true)
    expect(mayImport('src/domain.ts')).toBe(false)
    expect(mayImport('src/server-host.ts')).toBe(false)
  })

  test('plain modules stay free of Electron', () => {
    const files = FOLDERS.flatMap((f) => sources(join(pkg, f)))
    expect(files.map((f) => basename(f))).toContain('server-host.ts')
    const offenders = files.filter((f) => f !== THIS_FILE && !mayImport(f) && ELECTRON_IMPORT.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })
})

// The glue is the edge of the app: main.ts and other glue import it, and plain modules never do, so a plain module
// stays testable with fakes and never pulls `electron` in through a glue file. Tests may import glue.
const GLUE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'][^"']*-main(?:\.ts)?["']/
const isTest = (file: string) => /\.test\.[cm]?[jt]s$/.test(basename(file))

describe('glue imports', () => {
  test('the check sees every import form of a -main file, and nothing else', () => {
    for (const line of [
      `import { startShell } from './app/shell-main.ts'`,
      `import type { X } from "../server/server-host-main.ts"`,
      `import './window/preload-main.ts'`,
      `await import('../quit/quit-main.ts')`,
      `const g = require('./login-item-main')`,
    ]) {
      expect(GLUE_IMPORT.test(line), line).toBe(true)
    }
    for (const line of [`import { x } from './server-host.ts'`, `import { y } from './domain.ts'`, `// see shell-main.ts`, `join(SRC, 'window', 'preload-main.ts')`]) {
      expect(GLUE_IMPORT.test(line), line).toBe(false)
    }
  })

  test('plain modules import no glue', () => {
    const plain = ['src', 'scripts'].flatMap((f) => sources(join(pkg, f))).filter((f) => !mayImport(f) && !isTest(f))
    expect(plain.map((f) => basename(f))).toContain('session-roster.ts')
    expect(plain.map((f) => basename(f))).toContain('build-config.ts')
    const offenders = plain.filter((f) => GLUE_IMPORT.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })
})
