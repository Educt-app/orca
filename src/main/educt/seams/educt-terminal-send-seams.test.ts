// Educt fork: upstream's `terminal.send` with educt-users.json on. A command the terminal took from a
// person's device is audited with who sent it, an agent prompt taken before its observation failed
// included.
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { TerminalSend } from '../../../shared/rpc-contract/terminal/terminal-handle-params'
import type { RuntimeTerminalSend } from '../../../shared/terminal/runtime/runtime-terminal-send-contract'
import type { RpcContext } from '../../runtime/rpc/core'
import { TERMINAL_SEND_METHODS } from '../../runtime/rpc/methods/terminal/terminal-send-method'
import { eductAuditPath } from '../audit/educt-audit-store'
import { eductAuditRows, resetEductAudit } from '../audit/educt-audit.test-fixture'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'
import { DESKTOP, eductTerminalRuntime, HANDLE } from './educt-terminal-seams.test-fixture'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-terminal-send-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** Ana's device on a new server in its own folder, with users on or off. */
async function anaOn(usersOn = true) {
  const home = mkdtempSync(join(dir, 'server-'))
  return { home, caller: (await eductRolesServer(home, usersOn)).as('ana') }
}

type SendMethods = (typeof TERMINAL_SEND_METHODS)[number]

function isTerminalSend(
  method: SendMethods
): method is Extract<SendMethods, { name: 'terminal.send' }> {
  return method.name === 'terminal.send'
}

function terminalSend() {
  const method = TERMINAL_SEND_METHODS.find(isTerminalSend)
  if (!method) {
    throw new Error('terminal.send is not registered')
  }
  return (params: Record<string, unknown>, context: RpcContext) =>
    method.handler(TerminalSend.parse({ terminal: HANDLE, ...params }), context)
}

/** The audit's rows in `home`, as their action, person and detail. */
function audited(home: string) {
  return eductAuditRows(home).map(({ action, user_id, detail }) => ({
    action,
    user_id,
    detail: JSON.parse(String(detail))
  }))
}

describe("Educt audit on upstream's terminal.send", () => {
  it('records a command the terminal took, with who sent it (eductAuditTerminalSend)', async () => {
    const send = terminalSend()
    const { home, caller } = await anaOn()
    const { runtime, typed } = eductTerminalRuntime()
    const taken = await send({ text: 'git status', enter: true }, { runtime, caller })
    expect(taken.send.accepted).toBe(true)
    // Refused by the terminal: not recorded.
    typed.mockResolvedValueOnce({ handle: HANDLE, accepted: false, bytesWritten: 0 })
    await send({ text: 'make', enter: true }, { runtime, caller })
    expect(audited(home)).toEqual([
      {
        action: 'terminal.send',
        user_id: 'ana',
        detail: { terminal: HANDLE, text: 'git status' }
      }
    ])

    // Users off: the send goes through, as upstream, and nothing is recorded.
    const off = await anaOn(false)
    const upstream = eductTerminalRuntime()
    await send(
      { text: 'git status', enter: true },
      { runtime: upstream.runtime, caller: off.caller }
    )
    expect(upstream.typed).toHaveBeenCalledTimes(1)
    expect(existsSync(eductAuditPath(off.home))).toBe(false)
  })

  it('records an agent prompt the terminal took before its observation failed (eductAuditedCheckpoint)', async () => {
    const send = terminalSend()
    const { home, caller } = await anaOn()
    const { runtime } = eductTerminalRuntime()
    vi.spyOn(runtime, 'isTerminalRunningSettledPromptAgent').mockResolvedValue(true)
    const accepted: RuntimeTerminalSend = { handle: HANDLE, accepted: true, bytesWritten: 6 }
    vi.spyOn(runtime, 'sendTerminalAgentPrompt').mockImplementation(
      async (_handle, _text, options) => {
        options.onInputAccepted?.(accepted)
        throw new Error('prompt_observation_failed')
      }
    )
    const orchestrationMutation = {
      callerFingerprint: 'fp-1',
      requestId: 'req-1',
      method: 'terminal.send',
      payloadHash: 'hash-1'
    }
    const answer = await send(
      { text: 'revisa o PR', enter: true, agentPrompt: true, client: DESKTOP },
      { runtime, caller, orchestrationMutation }
    )
    expect(answer).toEqual({ send: accepted })
    expect(audited(home)).toEqual([
      {
        action: 'terminal.send',
        user_id: 'ana',
        detail: { terminal: HANDLE, text: 'revisa o PR' }
      }
    ])
  })
})
