// Educt fork: a runtime whose terminal handle `t1` is the open PTY `pty-1` (or a tab whose PTY hasn't
// started), with what a view's keys, sizes and starts reach recorded, and a client's binary streams.
import { vi } from 'vitest'
import type {
  TerminalStreamFrame,
  TerminalStreamOpcode
} from '../../../shared/terminal/stream/terminal-stream-protocol'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { RpcContext } from '../../runtime/rpc/core'

export const HANDLE = 't1'
export const PTY = 'pty-1'
export const DESKTOP: { id: string; type: 'desktop' } = { id: 'desk-1', type: 'desktop' }
export const SIZE = { cols: 120, rows: 40 }

/** `typed`: keys the terminal got; `sized`: a desktop view's size; `mounted`: a tab asked to start. */
export function eductTerminalRuntime(started = true) {
  const runtime = new OrcaRuntimeService()
  runtime.setPtyController({
    write: () => true,
    kill: () => true,
    getForegroundProcess: async () => 'bash'
  })
  runtime.registerPty(PTY, 'wt-1')
  const leaf = { ptyId: started ? PTY : null }
  vi.spyOn(runtime, 'resolveLeafForHandle').mockReturnValue(leaf)
  vi.spyOn(runtime, 'resolveLiveLeafForHandle').mockReturnValue(leaf)
  vi.spyOn(runtime, 'readTerminal').mockResolvedValue({
    handle: HANDLE,
    status: 'running',
    tail: [],
    truncated: false,
    nextCursor: null
  })
  // The PTY stays open, and one that hasn't started never does.
  vi.spyOn(runtime, 'waitForTerminal').mockReturnValue(new Promise<never>(() => {}))
  vi.spyOn(runtime, 'waitForLeafPtyId').mockRejectedValue(new Error('pty_not_started'))
  const typed = vi.spyOn(runtime, 'sendTerminal').mockResolvedValue({
    handle: HANDLE,
    accepted: true,
    bytesWritten: 3
  })
  const sized = vi.spyOn(runtime, 'updateRemoteDesktopViewer').mockResolvedValue(true)
  const mounted = vi.spyOn(runtime, 'requestRendererTerminalTabMount').mockReturnValue(false)
  return { runtime, typed, sized, mounted }
}

/** A paired device's socket: its binary stream handlers by stream id, and the results emitted. */
export function eductTerminalClient(runtime: OrcaRuntimeService, pairedDeviceId: string) {
  const handlers = new Map<number, (frame: TerminalStreamFrame) => void>()
  const emitted: unknown[] = []
  const context: RpcContext = {
    runtime,
    connectionId: 'conn-1',
    pairedDeviceId,
    sendBinary: () => true,
    registerBinaryStreamHandler: (streamId, handler) => {
      handlers.set(streamId, handler)
      return () => handlers.delete(streamId)
    }
  }
  const emit = (result: unknown): void => {
    emitted.push(result)
  }
  const frame = (streamId: number, opcode: TerminalStreamOpcode, payload: Uint8Array): void =>
    handlers.get(streamId)?.({ opcode, streamId, seq: 0, payload })
  return { context, emit, emitted, handlers, frame }
}

/** Every promise and callback the frames queued has run. */
export function settled(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}
