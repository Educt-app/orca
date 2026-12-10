// Educt fork: upstream's chat message sender with a send the server refused at admission. The text
// goes back to the composer with the server's reason, as a refusal before forwarding does upstream.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  mocks,
  SESSION,
  phases,
  send,
  sendCalls
} from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender.test-fixture'
import { resetStructuredAgentSessionSendsForTests } from '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender'
import { getStructuredAgentSessionSendNotice } from '@/components/native-chat/session/structured/delivery/structured-agent-session-pending-sends'
import { noteStructuredAgentSessionFence } from '@/components/native-chat/session/structured/delivery/structured-agent-session-send-attempt'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'

const REASON = 'Você é leitor neste servidor: só vê, não manda mensagem.'

function refusal(code: string): RuntimeRpcCallError {
  return new RuntimeRpcCallError({
    id: 'agentSession.send',
    ok: false,
    error: { code, message: REASON },
    _meta: { runtimeId: 'runtime-1' }
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.call.mockReset()
  mocks.handBack.mockClear()
  mocks.compatible.mockReset()
  mocks.compatible.mockResolvedValue(undefined)
  noteStructuredAgentSessionFence(SESSION, 4)
})

afterEach(() => {
  resetStructuredAgentSessionSendsForTests()
  vi.useRealTimers()
})

it("gives a refused message back to the composer with the server's reason", async () => {
  mocks.call.mockRejectedValue(refusal('forbidden'))
  const a = send('a')
  expect(await a.outcome).toBe('returned')
  expect(mocks.handBack).toHaveBeenCalledOnce()
  expect(phases()).toEqual([])
  expect(getStructuredAgentSessionSendNotice(SESSION)).toContain(REASON)
  expect(sendCalls()).toBe(1)
})

it('keeps a message whose request failed otherwise, as upstream does', async () => {
  mocks.call.mockRejectedValue(refusal('runtime_error'))
  const a = send('a')
  expect(await a.outcome).toBe('unconfirmed')
  expect(mocks.handBack).not.toHaveBeenCalled()
  expect(phases()).toEqual(['a:unconfirmed'])
})
