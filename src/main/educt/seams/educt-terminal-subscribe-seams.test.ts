// Educt fork: upstream's `terminal.subscribe` (one terminal per request, JSON or binary) with
// educt-users.json on. A reader's view starts no terminal, sets no size with its subscription, and
// its binary stream's keys and sizes are dropped.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { TerminalSubscribe } from '../../../shared/rpc-contract/terminal/terminal-stream-params'
import {
  encodeTerminalStreamJson,
  encodeTerminalStreamText,
  TerminalStreamOpcode
} from '../../../shared/terminal/stream/terminal-stream-protocol'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { TERMINAL_SUBSCRIBE_METHODS } from '../../runtime/rpc/methods/terminal/terminal-subscribe-method'
import { resetEductAudit } from '../audit/educt-audit.test-fixture'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'
import {
  DESKTOP,
  eductTerminalClient,
  eductTerminalRuntime,
  HANDLE,
  PTY,
  settled,
  SIZE
} from './educt-terminal-seams.test-fixture'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-terminal-subscribe-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** The device of `person` (`rui` is the reader) on a new server in its own folder, with users on or
 *  off; the server before it stops answering. */
async function deviceOf(person: string, usersOn = true): Promise<string> {
  const home = mkdtempSync(join(dir, 'server-'))
  return (await eductRolesServer(home, usersOn)).as(person).deviceId
}

function subscribeMethod() {
  const method = TERMINAL_SUBSCRIBE_METHODS.find(({ name }) => name === 'terminal.subscribe')
  if (!method) {
    throw new Error('terminal.subscribe is not registered')
  }
  return method
}

/** A device's `terminal.subscribe` to `t1` from a desktop view, once it answered; `binary` asks for
 *  the binary stream, whose frames `send` delivers. */
async function subscribedView(
  runtime: OrcaRuntimeService,
  deviceId: string,
  options: { viewport?: typeof SIZE; binary?: true } = {}
) {
  const method = subscribeMethod()
  const client = eductTerminalClient(runtime, deviceId)
  const params = TerminalSubscribe.parse({
    terminal: HANDLE,
    client: DESKTOP,
    ...(options.viewport ? { viewport: options.viewport } : {}),
    ...(options.binary ? { capabilities: { terminalBinaryStream: 1 } } : {})
  })
  void method.handler(params, client.context, client.emit)
  const answer = options.binary ? 'subscribed' : 'scrollback'
  await vi.waitFor(() =>
    expect(client.emitted).toContainEqual(expect.objectContaining({ type: answer }))
  )
  const send = (opcode: TerminalStreamOpcode, payload: Uint8Array) => {
    for (const streamId of client.handlers.keys()) {
      client.frame(streamId, opcode, payload)
    }
  }
  return { send, emitted: client.emitted }
}

describe("Educt roles on upstream's terminal.subscribe", () => {
  it("never starts a terminal for a reader's view (terminal-subscribe-method)", async () => {
    const { runtime, mounted } = eductTerminalRuntime(false)
    const method = subscribeMethod()
    const params = TerminalSubscribe.parse({ terminal: HANDLE, client: DESKTOP })
    const reader = eductTerminalClient(runtime, await deviceOf('rui'))
    await method.handler(params, reader.context, reader.emit)
    expect(reader.emitted).toContainEqual(
      expect.objectContaining({ type: 'subscribed', streamId: null })
    )
    expect(mounted).not.toHaveBeenCalled()

    // A member's view asks the tab to start its PTY, as upstream.
    const member = eductTerminalClient(runtime, await deviceOf('ana'))
    await method.handler(params, member.context, member.emit)
    expect(mounted).toHaveBeenCalledWith(HANDLE)
  })

  it("never sizes the terminal from a reader's subscription (terminal-subscribe-method)", async () => {
    const { runtime, sized } = eductTerminalRuntime()
    await subscribedView(runtime, await deviceOf('rui'), { viewport: SIZE })
    expect(sized).not.toHaveBeenCalled()

    // A member's subscription registers its size, as upstream.
    await subscribedView(runtime, await deviceOf('ana'), { viewport: SIZE })
    expect(sized).toHaveBeenCalledWith(PTY, expect.any(String), DESKTOP.id, 120, 40, true)
  })

  it("drops a reader's keys and sizes on its binary stream (terminal-subscribe-binary-control-frames)", async () => {
    const { runtime, typed, sized } = eductTerminalRuntime()
    const reader = await subscribedView(runtime, await deviceOf('rui'), { binary: true })
    reader.send(TerminalStreamOpcode.Input, encodeTerminalStreamText('rm -rf build\r'))
    reader.send(TerminalStreamOpcode.Resize, encodeTerminalStreamJson(SIZE))
    reader.send(TerminalStreamOpcode.ClaimViewport, encodeTerminalStreamJson(SIZE))
    await settled()
    expect(typed).not.toHaveBeenCalled()
    expect(sized).not.toHaveBeenCalled()

    // Users off: the same frames type and size the terminal, as upstream.
    const off = eductTerminalRuntime()
    const upstream = await subscribedView(off.runtime, await deviceOf('rui', false), {
      binary: true
    })
    upstream.send(TerminalStreamOpcode.Input, encodeTerminalStreamText('ls\r'))
    upstream.send(TerminalStreamOpcode.Resize, encodeTerminalStreamJson(SIZE))
    upstream.send(TerminalStreamOpcode.ClaimViewport, encodeTerminalStreamJson(SIZE))
    await vi.waitFor(() => expect(off.typed).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(off.sized).toHaveBeenCalledTimes(2))
  })
})
