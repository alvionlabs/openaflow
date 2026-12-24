// The Board's live stream from /api/events, through the page's transport: the preload's events in the desktop app, an
// EventSource in the browser build. While the stream is lost, the health probe checks the server. The stream's rules
// are in board-stream.ts.

import type { Board } from '@openaflow/model'
import { eventSource } from './api-transport.ts'
import { createBoardStream, healthProbe, type StreamState } from './board-stream.ts'

/** Opens the Board stream; `stop()` closes it. */
export function openBoardStream(onBoard: (b: Board) => void, onState: (s: StreamState) => void): { stop(): void } {
  return createBoardStream(eventSource(), onBoard, onState, { probe: () => healthProbe() })
}
