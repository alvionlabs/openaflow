// The Start menu and the HKCU CLSID keys that an unpackaged Electron's toast changes: Electron.lnk, its toast
// activator CLSID, and that CLSID's LocalServer32 key. Windows only. For the real tests that start Electron.

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { APP_ID } from '../src/app/shell-config.ts'

const WINDIR = process.env.SystemRoot ?? 'C:\\Windows'
export const START_MENU = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs')
export const POWERSHELL = join(WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
export const INSTALLED_LNK = join(START_MENU, 'OpenAFlow.lnk')
export const DEV_LNK = join(START_MENU, 'Electron.lnk')
/** The limit of one `reg` or PowerShell command: a test that changes the Start menu must always reach its cleanup. */
export const COMMAND_MS = 10_000
export const clsidKey = (clsid: string) => `HKCU\\Software\\Classes\\CLSID\\${clsid}`
/** The exe a CLSID's local server names, or undefined when the key is missing. Throws when `reg` doesn't answer. */
export const serverOf = (clsid: string): string | undefined => {
  const r = spawnSync('reg', ['query', `${clsidKey(clsid)}\\LocalServer32`, '/ve'], { encoding: 'utf8', windowsHide: true, timeout: COMMAND_MS })
  if (r.error) throw r.error
  return r.status === 0 ? /REG_SZ\s+(.+)/.exec(r.stdout)?.[1]?.trim() : undefined
}
/** Whether a registry key exists. The path comes in an env var, never in the script text. Throws when it can't tell. */
export const keyExists = (key: string): boolean => {
  const command = 'Test-Path -LiteralPath ("Registry::" + $env:OPENAFLOW_TEST_KEY)'
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command], { env: { ...process.env, OPENAFLOW_TEST_KEY: key }, encoding: 'utf8', windowsHide: true, timeout: COMMAND_MS })
  const out = (r.stdout ?? '').trim()
  if (r.status !== 0 || !['True', 'False'].includes(out)) throw new Error(`can't tell whether ${key} exists: ${out}${r.stderr}`)
  return out === 'True'
}
/**
 * The names of the CLSID keys under HKCU, upper case. A clean machine has no such key until Electron registers its
 * first activator: then the set is empty. Throws when the key exists and can't be listed.
 */
export const clsidKeys = (root = 'HKCU\\Software\\Classes\\CLSID'): Set<string> => {
  if (!keyExists(root)) return new Set()
  const r = spawnSync('reg', ['query', root], { encoding: 'utf8', windowsHide: true, timeout: COMMAND_MS })
  if (r.status !== 0) throw new Error(`can't list ${root}: ${r.stderr}`)
  return new Set([...r.stdout.matchAll(/\\CLSID\\(\{[0-9A-F-]{36}\})\s*$/gim)].map((m) => m[1]!.toUpperCase()))
}
// The path comes in an env var, never in the script text, so a quote in it can't break the script.
export const readProperty = (name: string) =>
  [
    "$ErrorActionPreference = 'Stop'",
    '$p = $env:OPENAFLOW_TEST_LNK',
    '$item = (New-Object -ComObject Shell.Application).NameSpace([IO.Path]::GetDirectoryName($p)).ParseName([IO.Path]::GetFileName($p))',
    "if ($null -eq $item) { throw 'no shortcut' }",
    `$item.ExtendedProperty('${name}')`,
  ].join('; ')
/** A property of a shortcut, '' when it has none. Throws when it can't read the shortcut. */
export const shortcutProperty = (lnk: string, name: string): string => {
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', readProperty(name)], { env: { ...process.env, OPENAFLOW_TEST_LNK: lnk }, encoding: 'utf8', windowsHide: true, timeout: COMMAND_MS })
  if (r.status !== 0) throw new Error(`can't read ${name} of ${lnk}: ${r.stderr}`)
  return (r.stdout ?? '').trim()
}
/** The AppUserModelID on a shortcut, '' when it has none. */
export const shortcutAppId = (lnk: string): string => shortcutProperty(lnk, 'System.AppUserModel.ID')
/** The Start-menu shortcuts, by file name, whose AppUserModelID is the installed app's. An exact match: the dev ID holds it. */
export const shortcutsOnAppId = (): string[] => {
  const command = `(New-Object -ComObject Shell.Application).NameSpace($env:OPENAFLOW_TEST_DIR).Items() | Where-Object { $_.ExtendedProperty('System.AppUserModel.ID') -ceq '${APP_ID}' } | ForEach-Object { [IO.Path]::GetFileName($_.Path) }`
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command], { env: { ...process.env, OPENAFLOW_TEST_DIR: START_MENU }, encoding: 'utf8', windowsHide: true, timeout: COMMAND_MS })
  if (r.status !== 0) throw new Error(`can't list the Start-menu shortcuts: ${r.stderr}`)
  return r.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '')
}
/** The toast activator CLSID on a shortcut, or undefined when it has none. Throws when it can't read the shortcut. */
export const shortcutClsid = (lnk: string): string | undefined => {
  const out = shortcutProperty(lnk, 'System.AppUserModel.ToastActivatorCLSID')
  if (out === '') return undefined
  if (!/^\{[0-9A-F-]{36}\}$/i.test(out)) throw new Error(`the toast activator CLSID of ${lnk} reads ${out}`)
  return out.toUpperCase()
}
