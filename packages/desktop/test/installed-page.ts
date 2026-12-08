// The install proofs' way to the API of an installed app. The page holds no token, and the desktop server answers no
// read or action without it. So a proof starts the installed exe with a DevTools port, finds the app's page there,
// and calls the preload's `window.openaflow.request`, as electron-harness.ts's `pageRequest` does. Test-only.

import { chromium } from 'playwright-core'

export type PageRequest = { method?: 'GET' | 'POST'; path: string; body?: string }
export type PageAnswer = { status: number; body: string }
type Bridged = { openaflow: { request(req: PageRequest): Promise<PageAnswer> } }

/** The argument that opens the DevTools port. Pass it to `launch` for a start the proof sends requests to. */
export const devtoolsArg = (port: number): string => `--remote-debugging-port=${port}`

/**
 * One request through the app window's preload. `origin` is the server's, such as `http://127.0.0.1:3100`. Rejects when
 * no page on that origin is open: a `--hidden` start has none until a second launch shows the window.
 */
export async function installedRequest(devtoolsPort: number, origin: string, req: PageRequest): Promise<PageAnswer> {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${devtoolsPort}`)
  try {
    const page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().startsWith(`${origin}/`))
    if (!page) throw new Error(`no app page on ${origin}`)
    return await page.evaluate((r) => (window as unknown as Bridged).openaflow.request(r), req)
  } finally {
    // A browser reached over CDP is only let go: the app keeps running.
    await browser.close()
  }
}

/** The Board, through the preload. */
export async function installedBoard<T>(devtoolsPort: number, origin: string): Promise<T> {
  const res = await installedRequest(devtoolsPort, origin, { path: '/api/board' })
  if (res.status !== 200) throw new Error(`GET /api/board answered ${res.status}`)
  return JSON.parse(res.body) as T
}

/** A POST to an API path through the preload, with `body` as JSON. */
export async function installedPost(devtoolsPort: number, origin: string, path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await installedRequest(devtoolsPort, origin, { method: 'POST', path, body: JSON.stringify(body) })
  return { status: res.status, body: JSON.parse(res.body) as Record<string, unknown> }
}
