import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { CHANNELS, type Channel } from './channel.ts'
import { configPath as configPathOf, listenConfig, liveConfigDir, oldConfigDir as oldConfigDirOf, portFromEnv, type Env } from './config.ts'

// The release's folders, unless a test names another version.
const configPath = (env: Env, platform: NodeJS.Platform, home: string, channel: Channel = 'release') => configPathOf(env, platform, home, channel)
const oldConfigDir = (env: Env, platform: NodeJS.Platform, home: string, channel: Channel = 'release') => oldConfigDirOf(env, platform, home, channel)

// Temp folders only: APPDATA and XDG_CONFIG_HOME point into a fresh mkdtemp root.
describe.runIf(process.platform === 'win32' || process.platform === 'linux')('liveConfigDir: the folder the server uses now', () => {
  const withBase = (fn: (base: string, env: Record<string, string>) => void) => {
    const base = mkdtempSync(join(tmpdir(), 'openaflow-live-'))
    try {
      fn(base, { APPDATA: base, XDG_CONFIG_HOME: base })
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  }
  const at = (env: Record<string, string>, base: string, channel: Channel = 'release') => liveConfigDir(env, process.platform, base, channel)

  test('the new folder when it exists, and when neither exists', () =>
    withBase((base, env) => {
      expect(at(env, base)).toBe(join(base, 'openaflow-server'))
      mkdirSync(join(base, 'pod-board'))
      mkdirSync(join(base, 'openaflow-server'))
      expect(at(env, base)).toBe(join(base, 'openaflow-server'))
    }))

  test('the old folder while only it exists: a start whose copy failed runs there', () =>
    withBase((base, env) => {
      mkdirSync(join(base, 'pod-board'))
      expect(at(env, base)).toBe(join(base, 'pod-board'))
    }))

  // The old folder and `openaflow-server` hold the release's data.
  test('Dev and Nightly use only their own folder, also while only the old one or the release\'s exists', () =>
    withBase((base, env) => {
      for (const name of [undefined, 'pod-board', 'openaflow-server']) {
        if (name) mkdirSync(join(base, name))
        expect(at(env, base, 'dev')).toBe(join(base, 'openaflow-server-dev'))
        expect(at(env, base, 'nightly')).toBe(join(base, 'openaflow-server-nightly'))
      }
      expect(at({ ...env, OPENAFLOW_CONFIG_DIR: join(base, 'cfg') }, base, 'dev')).toBe(join(base, 'cfg'))
    }))

  test('an old path that is a file is no folder', () =>
    withBase((base, env) => {
      writeFileSync(join(base, 'pod-board'), 'x')
      expect(at(env, base)).toBe(join(base, 'openaflow-server'))
    }))

  test('OPENAFLOW_CONFIG_DIR wins, even with an old folder', () =>
    withBase((base, env) => {
      mkdirSync(join(base, 'pod-board'))
      expect(at({ ...env, OPENAFLOW_CONFIG_DIR: join(base, 'cfg') }, base)).toBe(join(base, 'cfg'))
    }))
})

describe('listenConfig', () => {
  test('binds 127.0.0.1 with the env port', () => {
    expect(listenConfig({ OPENAFLOW_API_PORT: '3010' })).toEqual({ hostname: '127.0.0.1', port: 3010 })
    expect(listenConfig({ OPENAFLOW_API_PORT: '1' })).toEqual({ hostname: '127.0.0.1', port: 1 })
    expect(listenConfig({ OPENAFLOW_API_PORT: '65535' })).toEqual({ hostname: '127.0.0.1', port: 65535 })
    // Other env vars never move the bind address.
    expect(listenConfig({ OPENAFLOW_API_PORT: '3010', HOST: '0.0.0.0', HOSTNAME: '0.0.0.0' }).hostname).toBe(
      '127.0.0.1',
    )
  })

  test('defaults to port 3000', () => {
    expect(listenConfig({})).toEqual({ hostname: '127.0.0.1', port: 3000 })
    // An empty value (`OPENAFLOW_API_PORT=`) counts as unset.
    expect(listenConfig({ OPENAFLOW_API_PORT: '' })).toEqual({ hostname: '127.0.0.1', port: 3000 })
  })

  test('rejects an invalid port', () => {
    for (const bad of ['0', '65536', 'abc', '-1', '3000.5', '1e3', '0x10', ' 3000', '3000abc', '99999999999']) {
      expect(() => listenConfig({ OPENAFLOW_API_PORT: bad }), bad).toThrowError(/OPENAFLOW_API_PORT/)
    }
    expect(() => listenConfig({ OPENAFLOW_API_PORT: 'abc' })).toThrowError(/"abc"/)
    expect(() => listenConfig({ OPENAFLOW_API_PORT: '0' })).toThrowError(/1 to 65535/)
  })
})

describe('portFromEnv', () => {
  test('reads any named variable with its own default', () => {
    expect(portFromEnv({ OPENAFLOW_WEB_PORT: '3011' }, 'OPENAFLOW_WEB_PORT', 3001)).toBe(3011)
    expect(portFromEnv({}, 'OPENAFLOW_WEB_PORT', 3001)).toBe(3001)
    expect(() => portFromEnv({ OPENAFLOW_WEB_PORT: 'x' }, 'OPENAFLOW_WEB_PORT', 3001)).toThrowError(
      /OPENAFLOW_WEB_PORT/,
    )
  })
})

describe('configPath per OS', () => {
  test('OPENAFLOW_CONFIG_DIR wins on every OS', () => {
    expect(configPath({ OPENAFLOW_CONFIG_DIR: 'D:\\cfg', APPDATA: 'C:\\A' }, 'win32', 'C:\\Users\\me')).toBe(
      'D:\\cfg\\config.json',
    )
    expect(configPath({ OPENAFLOW_CONFIG_DIR: '/tmp/cfg' }, 'darwin', '/Users/me')).toBe('/tmp/cfg/config.json')
    expect(configPath({ OPENAFLOW_CONFIG_DIR: '/tmp/cfg', XDG_CONFIG_HOME: '/x' }, 'linux', '/home/me')).toBe(
      '/tmp/cfg/config.json',
    )
  })

  test('win32 uses APPDATA, else the home Roaming folder', () => {
    expect(configPath({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'win32', 'C:\\Users\\me')).toBe(
      'C:\\Users\\me\\AppData\\Roaming\\openaflow-server\\config.json',
    )
    expect(configPath({}, 'win32', 'C:\\Users\\me')).toBe('C:\\Users\\me\\AppData\\Roaming\\openaflow-server\\config.json')
  })

  test('darwin uses Application Support', () => {
    expect(configPath({ XDG_CONFIG_HOME: '/x' }, 'darwin', '/Users/me')).toBe(
      '/Users/me/Library/Application Support/openaflow-server/config.json',
    )
  })

  test('linux uses XDG_CONFIG_HOME, else ~/.config', () => {
    expect(configPath({ XDG_CONFIG_HOME: '/x/cfg' }, 'linux', '/home/me')).toBe('/x/cfg/openaflow-server/config.json')
    expect(configPath({}, 'linux', '/home/me')).toBe('/home/me/.config/openaflow-server/config.json')
    expect(configPath({}, 'freebsd', '/home/me')).toBe('/home/me/.config/openaflow-server/config.json')
  })

  test('empty values count as unset; a relative XDG_CONFIG_HOME is ignored', () => {
    expect(configPath({ OPENAFLOW_CONFIG_DIR: '', APPDATA: '' }, 'win32', 'C:\\Users\\me')).toBe(
      'C:\\Users\\me\\AppData\\Roaming\\openaflow-server\\config.json',
    )
    expect(configPath({ XDG_CONFIG_HOME: '' }, 'linux', '/home/me')).toBe('/home/me/.config/openaflow-server/config.json')
    // The XDG spec says a relative value is invalid and must be ignored.
    expect(configPath({ XDG_CONFIG_HOME: 'cfg' }, 'linux', '/home/me')).toBe('/home/me/.config/openaflow-server/config.json')
  })
})

describe('the config folder of each version', () => {
  test('is its own on every OS, and OPENAFLOW_CONFIG_DIR still wins', () => {
    expect(configPath({}, 'linux', '/home/me', 'nightly')).toBe('/home/me/.config/openaflow-server-nightly/config.json')
    expect(configPath({}, 'linux', '/home/me', 'dev')).toBe('/home/me/.config/openaflow-server-dev/config.json')
    expect(configPath({}, 'win32', 'C:\\Users\\me', 'dev')).toBe('C:\\Users\\me\\AppData\\Roaming\\openaflow-server-dev\\config.json')
    for (const channel of Object.keys(CHANNELS) as Channel[]) {
      expect(configPath({ OPENAFLOW_CONFIG_DIR: '/tmp/cfg' }, 'linux', '/home/me', channel)).toBe('/tmp/cfg/config.json')
    }
  })
})

describe('oldConfigDir: the folder before the rename, where a copy comes from', () => {
  test('is the old pod-board folder in the same place, per OS', () => {
    expect(oldConfigDir({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'win32', 'C:\\Users\\me')).toBe(
      'C:\\Users\\me\\AppData\\Roaming\\pod-board',
    )
    expect(oldConfigDir({}, 'win32', 'C:\\Users\\me')).toBe('C:\\Users\\me\\AppData\\Roaming\\pod-board')
    expect(oldConfigDir({}, 'darwin', '/Users/me')).toBe('/Users/me/Library/Application Support/pod-board')
    expect(oldConfigDir({ XDG_CONFIG_HOME: '/x/cfg' }, 'linux', '/home/me')).toBe('/x/cfg/pod-board')
    expect(oldConfigDir({ XDG_CONFIG_HOME: 'cfg' }, 'linux', '/home/me')).toBe('/home/me/.config/pod-board')
  })

  test('is the release\'s only: Dev and Nightly never copy its data', () => {
    expect(oldConfigDir({}, 'linux', '/home/me', 'dev')).toBeUndefined()
    expect(oldConfigDir({}, 'linux', '/home/me', 'nightly')).toBeUndefined()
  })

  test('is none when OPENAFLOW_CONFIG_DIR is set, so a temp folder never copies from the real one', () => {
    expect(oldConfigDir({ OPENAFLOW_CONFIG_DIR: 'D:\\cfg', APPDATA: 'C:\\A' }, 'win32', 'C:\\Users\\me')).toBeUndefined()
    expect(oldConfigDir({ OPENAFLOW_CONFIG_DIR: '/tmp/cfg' }, 'linux', '/home/me')).toBeUndefined()
    // Empty counts as unset, as it does for configPath.
    expect(oldConfigDir({ OPENAFLOW_CONFIG_DIR: '', APPDATA: 'C:\\A' }, 'win32', 'C:\\Users\\me')).toBe('C:\\A\\pod-board')
  })
})
