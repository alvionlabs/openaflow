import { describe, expect, test } from 'vitest'
import { APP_ID, APP_NAME, appIdFor, dataDirOverride, DEV_APP_ID, SERVER_SERVICE_NAME } from './shell-config.ts'

describe('shell config', () => {
  test('reads the data folder', () => {
    expect(dataDirOverride({})).toBeUndefined()
    expect(dataDirOverride({ OPENAFLOW_DESKTOP_DATA_DIR: '' })).toBeUndefined()
    expect(dataDirOverride({ OPENAFLOW_DESKTOP_DATA_DIR: 'C:\\tmp\\shell' })).toBe('C:\\tmp\\shell')
  })

  test('the identity is fixed', () => {
    expect(APP_NAME).toBe('OpenAFlow')
    expect(APP_ID).toBe('com.alvionlabs.openaflow')
    // Task Manager shows this name for the server process.
    expect(SERVER_SERVICE_NAME).toBe('OpenAFlow server')
  })

  // A dev run on the installed app's ID could take that app's toast clicks.
  test('only a packaged app uses the installed app ID', () => {
    expect(appIdFor(true)).toBe('com.alvionlabs.openaflow')
    expect(appIdFor(false)).toBe('com.alvionlabs.openaflow.dev')
    expect(DEV_APP_ID).toBe('com.alvionlabs.openaflow.dev')
  })
})
