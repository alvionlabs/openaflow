import { describe, expect, test, vi } from 'vitest'
import { afterRestart, closeAction, createWindowFlow, frameNavigateAction, hashOf, navigateAction, newWindowAction, originOf, windowOptions, windowUrl, type WindowHandle } from './window-rules.ts'

const ORIGIN = originOf(3130)
const PRELOAD = 'C:\\app\\dist\\preload.cjs'

const fakeWindow = (url = '') => {
  const win = {
    url,
    reveal: vi.fn(),
    setHash: vi.fn(),
    load: vi.fn((next: string) => void (win.url = next)),
    reload: vi.fn(),
    currentUrl: () => win.url,
  }
  return win satisfies WindowHandle
}

const flowWith = (o: { hiddenStart?: boolean } = {}) => {
  const opened: { url: string; win: ReturnType<typeof fakeWindow> }[] = []
  const flow = createWindowFlow({
    hiddenStart: o.hiddenStart ?? false,
    open: (url) => {
      const win = fakeWindow(url)
      opened.push({ url, win })
      return win
    },
  })
  return { flow, opened }
}

describe('windowOptions', () => {
  test('window options with the preload', () => {
    const o = windowOptions({ width: 1280, height: 800 }, PRELOAD, 'OpenAFlow Dev')
    expect(o).toMatchObject({ title: 'OpenAFlow Dev', width: 1280, height: 800, minWidth: 800, minHeight: 600, show: false, backgroundColor: '#000000' })
    // The page stays isolated and sandboxed. The preload is its one bridge, and it gives the page no Node.
    expect(o.webPreferences).toEqual({ contextIsolation: true, nodeIntegration: false, sandbox: true, preload: PRELOAD })
    // The normal Windows frame: nothing here changes it.
    for (const key of ['frame', 'titleBarStyle', 'titleBarOverlay', 'transparent']) expect(o).not.toHaveProperty(key)
    for (const key of ['nodeIntegrationInSubFrames', 'nodeIntegrationInWorker', 'webviewTag']) expect(o.webPreferences).not.toHaveProperty(key)
  })

  test('a saved place carries through', () => {
    expect(windowOptions({ x: -1000, y: 20, width: 900, height: 700 }, PRELOAD, 'OpenAFlow')).toMatchObject({ x: -1000, y: 20, width: 900, height: 700 })
  })
})

describe('closeAction', () => {
  test('close hides to the tray', () => {
    expect(closeAction({ quitting: false, sessionEnded: false })).toBe('hide')
    expect(closeAction({ quitting: true, sessionEnded: false })).toBe('close')
    expect(closeAction({ quitting: false, sessionEnded: true })).toBe('close')
  })
})

describe('link rules', () => {
  test('links go to the system browser', () => {
    expect(newWindowAction('https://cli.github.com/', ORIGIN)).toBe('external')
    expect(newWindowAction('http://example.com/a?b=1#c', ORIGIN)).toBe('external')
    // Another port on one host is another origin.
    expect(newWindowAction('http://127.0.0.1:9/', ORIGIN)).toBe('external')
    expect(newWindowAction(`${ORIGIN}/`, ORIGIN)).toBe('deny')
    expect(newWindowAction(`${ORIGIN}/#/repo/plan`, ORIGIN)).toBe('deny')
    for (const url of ['file:///C:/Windows/notepad.exe', 'javascript:alert(1)', 'ms-settings:display', 'vscode://x', 'about:blank', 'data:text/html,x', 'not a url', '']) {
      expect(newWindowAction(url, ORIGIN), url).toBe('deny')
    }
  })

  test('new windows', () => {
    // A view file opens in the system browser: Open in browser, and a frame's _blank link to another view file.
    expect(newWindowAction(`${ORIGIN}/view/x`, ORIGIN)).toBe('external')
    expect(newWindowAction(`${ORIGIN}/view/0123456789abcdef0123456789abcdef/reports/a%20b.html#top`, ORIGIN)).toBe('external')
    // The rest of the server's origin never opens: the page, the API, a path that only starts with "view", and /view itself.
    for (const path of ['/', '/viewer', '/view', '/view/', '/api/board', '/views/x', '/x/view/y', '/view/../api/board', '/view/%2e%2e/api/board']) {
      expect(newWindowAction(`${ORIGIN}${path}`, ORIGIN), path).toBe('deny')
    }
    // /view/ on another origin is off-origin, so the system browser as before.
    expect(newWindowAction('https://example.com/view/x', ORIGIN)).toBe('external')
    expect(newWindowAction('https://github.com/x', ORIGIN)).toBe('external')
    for (const url of ['file:///C:/view/x.html', 'about:blank', 'data:text/html,x', 'javascript:alert(1)']) expect(newWindowAction(url, ORIGIN), url).toBe('deny')
    // No origin yet (between servers): a /view/ path has no server to match, so it reads as off-origin http.
    expect(newWindowAction(`${ORIGIN}/view/x`, '')).toBe('external')
  })

  test('frame navigations', () => {
    expect(frameNavigateAction(`${ORIGIN}/view/x`, ORIGIN)).toBe('allow')
    expect(frameNavigateAction(`${ORIGIN}/view/0123456789abcdef0123456789abcdef/feature-details/x.md?a=1#b`, ORIGIN)).toBe('allow')
    expect(frameNavigateAction('about:blank', ORIGIN)).toBe('allow')
    expect(frameNavigateAction('about:srcdoc', ORIGIN)).toBe('allow')
    expect(frameNavigateAction('about:blank#top', ORIGIN)).toBe('allow')
    // Off-origin web links: the frame stays, and the system browser opens them.
    expect(frameNavigateAction('https://github.com/x', ORIGIN)).toBe('external')
    expect(frameNavigateAction('http://127.0.0.1:9/view/x', ORIGIN)).toBe('external')
    expect(frameNavigateAction('http://127.0.0.1.evil.example:3130/view/x', ORIGIN)).toBe('external')
    // The rest of the board's origin, and anything that isn't the web, never loads in a frame.
    for (const path of ['/', '/#/repo', '/api/board', '/viewer', '/view', '/view/', '/view/../api/board', '/view/%2e%2e/api/board']) {
      expect(frameNavigateAction(`${ORIGIN}${path}`, ORIGIN), path).toBe('deny')
    }
    for (const url of ['data:text/html,<p>x', 'javascript:alert(1)', 'file:///C:/a.html', 'about:settings', 'about:blank/x', 'about:blank?x=1', 'about:srcdoc?x', 'blob:http://127.0.0.1:3130/abc', 'vscode://x', 'not a url', '']) {
      expect(frameNavigateAction(url, ORIGIN), url).toBe('deny')
    }
    // The origin follows the current port: an old port's /view/ is now off-origin.
    expect(frameNavigateAction(`${ORIGIN}/view/x`, originOf(3999))).toBe('external')
  })

  test('the window stays on the board', () => {
    expect(navigateAction(`${ORIGIN}/`, ORIGIN)).toBe('allow')
    expect(navigateAction(`${ORIGIN}/x#/y`, ORIGIN)).toBe('allow')
    expect(navigateAction('https://cli.github.com/', ORIGIN)).toBe('external')
    // A host that only starts with the board's host is off-origin, and a port that isn't one reads as unreadable.
    expect(navigateAction('http://127.0.0.1.evil.example:3130/', ORIGIN)).toBe('external')
    for (const url of [`${ORIGIN}.evil.example/`, 'file:///C:/a.txt', 'javascript:alert(1)', 'pod://x', 'not a url']) expect(navigateAction(url, ORIGIN), url).toBe('deny')
    // The origin follows the current port: the old one is now off-origin.
    expect(navigateAction(`${ORIGIN}/`, originOf(3999))).toBe('external')
    expect(navigateAction(`${originOf(3999)}/`, originOf(3999))).toBe('allow')
  })
})

describe('window URLs', () => {
  test('a URL takes a port and a hash', () => {
    expect(windowUrl(3130)).toBe('http://127.0.0.1:3130/')
    expect(windowUrl(3130, '')).toBe('http://127.0.0.1:3130/')
    expect(windowUrl(3130, '#/a/b%20c')).toBe('http://127.0.0.1:3130/#/a/b%20c')
    expect(windowUrl(3130, '/a')).toBe('http://127.0.0.1:3130/#/a')
  })

  test('hashOf reads a kept hash', () => {
    expect(hashOf('http://127.0.0.1:1/#/a/b%20c')).toBe('#/a/b%20c')
    expect(hashOf('http://127.0.0.1:1/')).toBeUndefined()
    expect(hashOf('')).toBeUndefined()
  })

  test('a restart moves the window to the new port', () => {
    expect(afterRestart('http://127.0.0.1:3130/#/repo/plan/board', 3999)).toEqual({ kind: 'load', url: 'http://127.0.0.1:3999/#/repo/plan/board' })
    expect(afterRestart('http://127.0.0.1:3130/', 3999)).toEqual({ kind: 'load', url: 'http://127.0.0.1:3999/' })
    // One port, one URL: a load could keep the page, and the page needs the new token.
    expect(afterRestart('http://127.0.0.1:3130/#/repo', 3130)).toEqual({ kind: 'reload' })
    // A window with no page yet, or on Chromium's error page, loads.
    expect(afterRestart('', 3130)).toEqual({ kind: 'load', url: 'http://127.0.0.1:3130/' })
    expect(afterRestart('chrome-error://chromewebdata/', 3130)).toEqual({ kind: 'load', url: 'http://127.0.0.1:3130/' })
  })
})

describe('the window flow', () => {
  test('no window opens before the first ready', () => {
    const { flow, opened } = flowWith()
    flow.show()
    flow.show('#/a')
    expect(opened).toEqual([])
    expect(flow.origin()).toBeUndefined()
  })

  test('the first ready opens the window', () => {
    const { flow, opened } = flowWith()
    flow.ready(3130)
    expect(opened.map((o) => o.url)).toEqual(['http://127.0.0.1:3130/'])
    expect(flow.origin()).toBe('http://127.0.0.1:3130')
    flow.painted()
    expect(opened[0]!.win.reveal).toHaveBeenCalledOnce()
  })

  test('a show before the first ready runs on ready, with its hash', () => {
    const { flow, opened } = flowWith()
    flow.show('#/a')
    flow.ready(3130)
    expect(opened.map((o) => o.url)).toEqual(['http://127.0.0.1:3130/#/a'])
    expect(opened[0]!.win.setHash).not.toHaveBeenCalled()
  })

  test('a later show without a hash keeps the earlier hash', () => {
    const { flow, opened } = flowWith()
    flow.show('#/a')
    flow.show()
    flow.ready(3130)
    expect(opened.map((o) => o.url)).toEqual(['http://127.0.0.1:3130/#/a'])
  })

  test('a login start stays in the tray until a show', () => {
    const { flow, opened } = flowWith({ hiddenStart: true })
    flow.ready(3130)
    expect(opened).toEqual([])
    flow.ready(3999)
    expect(opened).toEqual([])
    flow.show('#/a')
    expect(opened.map((o) => o.url)).toEqual(['http://127.0.0.1:3999/#/a'])
  })

  test('a login start with a show before ready opens on ready', () => {
    const { flow, opened } = flowWith({ hiddenStart: true })
    flow.show()
    flow.ready(3130)
    expect(opened).toHaveLength(1)
  })

  test('a show on an open window reveals it and sets the hash', () => {
    const { flow, opened } = flowWith()
    flow.ready(3130)
    const win = opened[0]!.win
    flow.show()
    expect(win.reveal).toHaveBeenCalledOnce()
    expect(win.setHash).not.toHaveBeenCalled()
    flow.show('#/b')
    expect(win.reveal).toHaveBeenCalledTimes(2)
    expect(win.setHash).toHaveBeenCalledWith('#/b')
    expect(win.load).not.toHaveBeenCalled()
    expect(opened).toHaveLength(1)
  })

  test('a later ready moves the window and keeps its hash', () => {
    const { flow, opened } = flowWith()
    flow.ready(3130)
    const win = opened[0]!.win
    win.url = 'http://127.0.0.1:3130/#/moved/here'
    flow.ready(3999)
    expect(win.load).toHaveBeenCalledWith('http://127.0.0.1:3999/#/moved/here')
    expect(flow.origin()).toBe('http://127.0.0.1:3999')
    // A move never brings a hidden window up.
    expect(win.reveal).not.toHaveBeenCalled()
    expect(opened).toHaveLength(1)
  })

  test('a later ready on the same port reloads', () => {
    const { flow, opened } = flowWith()
    flow.ready(3130)
    const win = opened[0]!.win
    flow.ready(3130)
    expect(win.reload).toHaveBeenCalledOnce()
    expect(win.load).not.toHaveBeenCalled()
  })

  test('a later ready before the first page commits keeps the first hash', () => {
    const { flow, opened } = flowWith()
    flow.show('#/a')
    flow.ready(3130)
    const win = opened[0]!.win
    win.url = ''
    flow.ready(3999)
    expect(win.load).toHaveBeenCalledWith('http://127.0.0.1:3999/#/a')
  })

  test('close follows the quit and the session end', () => {
    const quit = flowWith().flow
    expect(quit.closeAction()).toBe('hide')
    quit.quitting()
    expect(quit.closeAction()).toBe('close')
    const end = flowWith().flow
    end.sessionEnded()
    expect(end.closeAction()).toBe('close')
  })

  test('nothing comes up once the quit has begun', () => {
    const { flow, opened } = flowWith()
    flow.ready(3130)
    const win = opened[0]!.win
    flow.quitting()
    flow.show('#/a')
    flow.painted()
    flow.ready(3999)
    expect(win.reveal).not.toHaveBeenCalled()
    expect(win.setHash).not.toHaveBeenCalled()
    expect(win.load).not.toHaveBeenCalled()
    expect(opened).toHaveLength(1)
  })

  test('a show before ready during a quit opens nothing', () => {
    const { flow, opened } = flowWith()
    flow.show()
    flow.quitting()
    flow.ready(3130)
    expect(opened).toEqual([])
  })

  test('a closed window opens again on the next show', () => {
    const { flow, opened } = flowWith()
    flow.ready(3130)
    flow.closed()
    flow.show()
    expect(opened).toHaveLength(2)
  })
})
