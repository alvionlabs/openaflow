import { describe, expect, test } from 'vitest'
import { buildLine, dataDirOverride, IDENTITIES, readIdentity } from './shell-config.ts'

describe('shell config', () => {
  test('reads the data folder', () => {
    expect(dataDirOverride({})).toBeUndefined()
    expect(dataDirOverride({ OPENAFLOW_DESKTOP_DATA_DIR: '' })).toBeUndefined()
    expect(dataDirOverride({ OPENAFLOW_DESKTOP_DATA_DIR: 'C:\\tmp\\shell' })).toBe('C:\\tmp\\shell')
  })

  test('the identity of each version is fixed, and no two share a part', () => {
    // Real users' folders hang on the release's values.
    expect(IDENTITIES.release).toMatchObject({ name: 'OpenAFlow', appId: 'com.alvionlabs.openaflow', fileName: 'openaflow', icons: 'assets' })
    expect(IDENTITIES.nightly).toMatchObject({ name: 'OpenAFlow Nightly', appId: 'com.alvionlabs.openaflow.nightly' })
    expect(IDENTITIES.dev).toMatchObject({ name: 'OpenAFlow Dev', appId: 'com.alvionlabs.openaflow.dev' })
    for (const key of ['channel', 'name', 'appId', 'fileName', 'icons'] as const) {
      expect(new Set(Object.values(IDENTITIES).map((i) => i[key])).size, key).toBe(3)
    }
  })

  test('a run from the project folder is Dev, whatever its files say; a package says what it is', () => {
    const nightly = { version: '0.1.0', openaflow: { channel: 'nightly', commit: '1a2b3c4d5e6f7a8b', date: '2026-12-26T13:41:07.000Z' } }
    expect(readIdentity({ packaged: false, manifest: () => nightly })).toEqual({ app: IDENTITIES.dev })
    expect(readIdentity({ packaged: true, manifest: () => ({ version: '0.1.0' }) })).toEqual({ app: IDENTITIES.release })
    const read = readIdentity({ packaged: true, manifest: () => nightly })
    expect(read.app).toBe(IDENTITIES.nightly)
    expect(read.build).toBe(buildLine('OpenAFlow Nightly', '0.1.0', nightly.openaflow))
    // A guess could open another version's data.
    for (const channel of ['Nightly', 'dev', 'toString', undefined]) {
      expect(() => readIdentity({ packaged: true, manifest: () => ({ openaflow: { channel } }) }), String(channel)).toThrow(/version/)
    }
  })

  test('the build line names the commit and the time, and says when the commit is not the whole truth', () => {
    const date = '2026-12-26T13:41:07.000Z'
    const line = (build: object) => buildLine('OpenAFlow Nightly', '0.1.0', { date, ...build })
    const clean = line({ commit: '1a2b3c4d5e6f7a8b9c0d' })
    expect(clean).toContain('OpenAFlow Nightly 0.1.0')
    expect(clean).toContain('1a2b3c4d5e6f')
    expect(clean).toContain('2026-12-26 13:41 UTC')
    expect(clean).not.toMatch(/uncommitted|unknown/)
    expect(line({ commit: '1a2b3c4d5e6f7a8b9c0d', dirty: true })).toMatch(/1a2b3c4d5e6f.*uncommitted/)
    expect(line({})).toMatch(/commit unknown/)
  })
})
