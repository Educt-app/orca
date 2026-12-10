// Educt fork: a chat message the server refused at admission (`forbidden`: the fork's roles and bot
// rules, or a token's scope) wrote nothing, so it goes back to the composer with the server's reason.
// Upstream counts `forbidden` as "may have been sent" and keeps the bubble until a reload.
import type { AgentSessionWriteNoticePart } from '../../../../shared/agent-session/failures/agent-session-write-notice-copy'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'

export function eductRefusedSend(
  error: unknown
): { kind: 'not-sent'; parts: AgentSessionWriteNoticePart[] } | null {
  return error instanceof RuntimeRpcCallError && error.code === 'forbidden'
    ? { kind: 'not-sent', parts: [{ text: error.message }] }
    : null
}
