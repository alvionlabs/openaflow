// The server's port for a test that starts the real app. The app has no fallback for a port that a test sets.

import { createServer } from 'node:net'

// Below every range that an OS takes "any free port" from: 32768 and up on Linux, 49152 and up on Windows and macOS.
// The app opens such ports itself before its server starts (`--inspect=0`, `--remote-debugging-port=0`). A port that
// the OS gave this test, then took back, can go to one of them, and the server then fails with EADDRINUSE.
const LOW = 20_000
const HIGH = 30_000

const isFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer()
    // Taken, or refused: Windows reserves some ranges.
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })

/** A free port on 127.0.0.1 that the OS gives to nobody who asks for any port. */
export async function freePort(): Promise<number> {
  for (let tries = 0; tries < 100; tries++) {
    const port = LOW + Math.floor(Math.random() * (HIGH - LOW))
    if (await isFree(port)) return port
  }
  throw new Error(`no free port from ${LOW} to ${HIGH}`)
}
