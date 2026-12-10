// Educt fork: a send refused at admission (`forbidden`) wrote nothing, so it goes back with the reason.
import type { AgentSessionWriteNoticePart } from '../../../../shared/agent-session/failures/agent-session-write-notice-copy'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'

export function eductRefusedSend(
  error: unknown
): { kind: 'not-sent'; parts: AgentSessionWriteNoticePart[] } | null {
  return error instanceof RuntimeRpcCallError && error.code === 'forbidden'
    ? { kind: 'not-sent', parts: [{ text: error.message }] }
    : null
}
