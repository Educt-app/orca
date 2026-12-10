// Educt fork: upstream's terminal multiplex (the desktop's binary terminal stream) with
// educt-users.json on. A reader's view types nothing, sets no size and starts no terminal; the keys
// a member's terminal took are audited.
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import {
  encodeTerminalStreamJson,
  encodeTerminalStreamText,
  TerminalStreamOpcode
} from '../../../shared/terminal/stream/terminal-stream-protocol'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { TERMINAL_MULTIPLEX_METHODS } from '../../runtime/rpc/methods/terminal/terminal-multiplex-method'
import { eductAuditPath } from '../audit/educt-audit-store'
import { eductAuditRows, resetEductAudit } from '../audit/educt-audit.test-fixture'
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

const STREAM = 1

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-terminal-multiplex-'))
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
async function deviceOf(person: string, usersOn = true) {
  const home = mkdtempSync(join(dir, 'server-'))
  return { home, deviceId: (await eductRolesServer(home, usersOn)).as(person).deviceId }
}

/** A device's `terminal.multiplex` connection, its stream 1 subscribed to `t1` from a desktop view
 *  (with `viewport`, its size), once the subscription answered. */
async function multiplexView(
  runtime: OrcaRuntimeService,
  deviceId: string,
  viewport?: typeof SIZE
) {
  const method = TERMINAL_MULTIPLEX_METHODS.find(({ name }) => name === 'terminal.multiplex')
  if (!method) {
    throw new Error('terminal.multiplex is not registered')
  }
  const client = eductTerminalClient(runtime, deviceId)
  void method.handler({}, client.context, client.emit)
  await vi.waitFor(() => expect(client.handlers.has(0)).toBe(true))
  const subscribe = { streamId: STREAM, terminal: HANDLE, client: DESKTOP, viewport }
  client.frame(0, TerminalStreamOpcode.Subscribe, encodeTerminalStreamJson(subscribe))
  // `subscribed`, or `end` for a view that got no terminal.
  await vi.waitFor(() => expect(client.emitted.length).toBeGreaterThan(1))
  const send = (opcode: TerminalStreamOpcode, payload: Uint8Array) =>
    client.frame(STREAM, opcode, payload)
  return { send, emitted: client.emitted }
}

describe("Educt roles on upstream's terminal multiplex", () => {
  it("drops a reader's keys (terminal-multiplex-input-frame)", async () => {
    const { runtime, typed } = eductTerminalRuntime()
    const reader = await multiplexView(runtime, (await deviceOf('rui')).deviceId)
    reader.send(TerminalStreamOpcode.Input, encodeTerminalStreamText('rm -rf build\r'))
    await settled()
    expect(typed).not.toHaveBeenCalled()

    // Users off: the same device types, as upstream.
    const off = eductTerminalRuntime()
    const upstream = await multiplexView(off.runtime, (await deviceOf('rui', false)).deviceId)
    upstream.send(TerminalStreamOpcode.Input, encodeTerminalStreamText('ls\r'))
    await vi.waitFor(() => expect(off.typed).toHaveBeenCalledTimes(1))
  })

  it("audits the keys a member's terminal took (terminal-multiplex-input-frame)", async () => {
    const ana = await deviceOf('ana')
    const { runtime, typed } = eductTerminalRuntime()
    const member = await multiplexView(runtime, ana.deviceId)
    member.send(TerminalStreamOpcode.Input, encodeTerminalStreamText('ls\r'))
    await vi.waitFor(() => expect(typed).toHaveBeenCalledTimes(1))
    await settled()
    expect(
      eductAuditRows(ana.home).map(({ action, user_id, device_id, detail }) => ({
        action,
        user_id,
        device_id,
        detail
      }))
    ).toEqual([
      {
        action: 'terminal.typed',
        user_id: 'ana',
        device_id: ana.deviceId,
        detail: JSON.stringify({ terminal: HANDLE })
      }
    ])

    // Users off: no audit at all.
    const usersOff = await deviceOf('ana', false)
    const off = eductTerminalRuntime()
    const upstream = await multiplexView(off.runtime, usersOff.deviceId)
    upstream.send(TerminalStreamOpcode.Input, encodeTerminalStreamText('ls\r'))
    await vi.waitFor(() => expect(off.typed).toHaveBeenCalledTimes(1))
    await settled()
    expect(existsSync(eductAuditPath(usersOff.home))).toBe(false)
  })

  it("drops a reader's resize and viewport claim (terminal-multiplex-slot-frames)", async () => {
    const { runtime, sized } = eductTerminalRuntime()
    const reader = await multiplexView(runtime, (await deviceOf('rui')).deviceId)
    reader.send(TerminalStreamOpcode.Resize, encodeTerminalStreamJson(SIZE))
    reader.send(TerminalStreamOpcode.ClaimViewport, encodeTerminalStreamJson(SIZE))
    await settled()
    expect(sized).not.toHaveBeenCalled()

    // Users off: both reach the terminal's size, as upstream.
    const off = eductTerminalRuntime()
    const upstream = await multiplexView(off.runtime, (await deviceOf('rui', false)).deviceId)
    upstream.send(TerminalStreamOpcode.Resize, encodeTerminalStreamJson(SIZE))
    upstream.send(TerminalStreamOpcode.ClaimViewport, encodeTerminalStreamJson(SIZE))
    await vi.waitFor(() => expect(off.sized).toHaveBeenCalledTimes(2))
    expect(off.sized).toHaveBeenLastCalledWith(PTY, expect.any(String), DESKTOP.id, 120, 40, true)
  })

  it("never sizes the terminal from a reader's subscription (terminal-multiplex-stream-initialization)", async () => {
    const { runtime, sized } = eductTerminalRuntime()
    const reader = await multiplexView(runtime, (await deviceOf('rui')).deviceId, SIZE)
    expect(reader.emitted).toContainEqual(expect.objectContaining({ type: 'subscribed' }))
    await settled()
    expect(sized).not.toHaveBeenCalled()

    // A member's subscription registers its size, as upstream.
    const member = eductTerminalRuntime()
    await multiplexView(member.runtime, (await deviceOf('ana')).deviceId, SIZE)
    expect(member.sized).toHaveBeenCalledWith(PTY, expect.any(String), DESKTOP.id, 120, 40, true)
  })

  it("never starts a terminal for a reader's view (terminal-multiplex-subscribe-resolution)", async () => {
    const { runtime, mounted } = eductTerminalRuntime(false)
    const reader = await multiplexView(runtime, (await deviceOf('rui')).deviceId)
    expect(reader.emitted).toContainEqual({ type: 'end', streamId: STREAM })
    expect(mounted).not.toHaveBeenCalled()

    // A member's view asks the tab to start its PTY, as upstream.
    const member = eductTerminalRuntime(false)
    await multiplexView(member.runtime, (await deviceOf('ana')).deviceId)
    expect(member.mounted).toHaveBeenCalledWith(HANDLE)
  })
})
