// Open at login: the settings page's switch. Windows and macOS use Electron's login item API; Linux writes an XDG
// autostart file (login-autostart.ts). A start from either carries --hidden and stays in the tray. On Windows a read
// compares the arguments too, so a read and a write always carry the same ones. No `node:` import: the sandboxed
// preload imports the channels and loginAnswerOf. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/settings.md §7.

import { senderAllowed, type BridgeCaller } from '../window/folder-bridge.ts'
import { ownAppImage } from '../app/own-appimage.ts'
import type { DesktopFileFs } from '../app/desktop-file.ts'
import { autostartDir, createAutostart } from './login-autostart.ts'

export const HIDDEN_FLAG = '--hidden'
export const LOGIN_GET_CHANNEL = 'openaflow:login-item:get'
export const LOGIN_SET_CHANNEL = 'openaflow:login-item:set'

export type LoginPlace = { packaged: boolean; appPath: string }
export type LoginOptions = { openAtLogin: boolean; args: string[] }
export type LoginApi = { get(query: { args: string[] }): { openAtLogin: boolean }; set(options: LoginOptions): void }
export type LoginItem = {
  /** Throws when the state can't be read. */
  isOn(): boolean
  /** Answers what a read returns after the write, not what was asked for. Throws only when that read throws. */
  set(on: boolean): boolean
}

/** Unpackaged, Electron's exe needs the app's folder as well. */
const loginArgs = (p: LoginPlace) => (p.packaged ? [HIDDEN_FLAG] : [p.appPath, HIDDEN_FLAG])

export function loginItemOptions(on: boolean, p: LoginPlace): LoginOptions {
  return { openAtLogin: on, args: loginArgs(p) }
}

export function isLoginStart(argv: string[]): boolean {
  return argv.includes(HIDDEN_FLAG)
}

/** A write that fails is logged; the read after it tells the truth. */
const readAfterWrite = (write: (on: boolean) => void, isOn: () => boolean, log?: (message: string) => void): LoginItem => ({
  isOn,
  set(on) {
    try {
      write(on)
    } catch (err) {
      log?.(`openaflow desktop: turning Open at login ${on ? 'on' : 'off'} failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    return isOn()
  },
})

export function createLoginItem(o: LoginPlace & { api: LoginApi; log?(message: string): void }): LoginItem {
  return readAfterWrite((on) => o.api.set(loginItemOptions(on, o)), () => o.api.get({ args: loginArgs(o) }).openAtLogin, o.log)
}

type LinuxPlace = { packaged: boolean; execPath: string; env: Record<string, string | undefined>; fs: Pick<DesktopFileFs, 'realPath'> }
const appImageOf = (o: LinuxPlace) => (o.packaged ? ownAppImage({ env: o.env, execPath: o.execPath, realPath: (path) => o.fs.realPath(path) }) : undefined)

/** The autostart file's program: the AppImage this app runs from when packaged, else the executable (linux-unpacked, or Electron's). */
export const linuxProgram = (o: LinuxPlace): string => appImageOf(o) ?? o.execPath

export type LoginPlatform = LoginPlace & {
  /** This version of the app: its autostart file and the name in it are its own. */
  app: { name: string; fileName: string }
  platform: NodeJS.Platform
  execPath: string
  env: Record<string, string | undefined>
  home: string
  fs: DesktopFileFs
  log?(message: string): void
}

const linuxAutostart = (o: LoginPlatform) =>
  createAutostart({ app: o.app, fs: o.fs, dir: autostartDir(o.env, o.home), program: linuxProgram(o), args: loginArgs(o) })

export function loginItemFor(o: LoginPlatform & { api: LoginApi }): LoginItem {
  if (o.platform !== 'linux') return createLoginItem(o)
  const file = linuxAutostart(o)
  return readAfterWrite((on) => file.write(on), () => file.isOn(), o.log)
}

/**
 * At start on Linux, from an AppImage: an on autostart entry of the app's own that names another program (an update
 * moved the AppImage to a new versioned name) is pointed at this one. Never throws: a failure is logged.
 */
export function repairLoginItem(o: LoginPlatform): void {
  if (o.platform !== 'linux' || appImageOf(o) === undefined) return
  try {
    const old = linuxAutostart(o).repair()
    if (old !== undefined) o.log?.(`openaflow desktop: Open at login now starts ${linuxProgram(o)} (was ${old})`)
  } catch (err) {
    o.log?.(`openaflow desktop: updating Open at login's program failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

export type LoginReply = { on: boolean } | { error: 'forbidden' | 'bad request' | 'login item failed' }

/** Main's side of the two channels. The folder bridge's sender rule, then the value, then the item. */
export function createLoginBridge<W>(o: {
  item: LoginItem
  origin(): string | undefined
  appWindow(): W | undefined
  log?(message: string): void
}): { get(caller: BridgeCaller<W>): LoginReply; set(caller: BridgeCaller<W>, on: unknown): LoginReply } {
  const answer = (read: () => boolean): LoginReply => {
    try {
      return { on: read() }
    } catch (err) {
      o.log?.(`openaflow desktop: reading Open at login failed: ${err instanceof Error ? err.message : String(err)}`)
      return { error: 'login item failed' }
    }
  }
  const allowed = (caller: BridgeCaller<W>) => senderAllowed(caller, o.origin(), o.appWindow())
  return {
    get: (caller) => (allowed(caller) ? answer(() => o.item.isOn()) : { error: 'forbidden' }),
    set(caller, on) {
      if (!allowed(caller)) return { error: 'forbidden' }
      if (typeof on !== 'boolean') return { error: 'bad request' }
      return answer(() => o.item.set(on))
    },
  }
}

const WORDS: readonly unknown[] = ['forbidden', 'bad request', 'login item failed']

/** The preload's side: a reply becomes a boolean, or a rejection with the reply's word. */
export function loginAnswerOf(reply: unknown): boolean {
  if (typeof reply === 'object' && reply !== null) {
    if ('on' in reply && typeof reply.on === 'boolean') return reply.on
    if ('error' in reply && WORDS.includes(reply.error)) throw new Error(reply.error as string)
  }
  throw new Error('login item failed')
}
