// Educt fork: the checks every request upstream admitted takes before it runs: the caller's role
// (educt-roles.ts), their reach on the bots and private chats it names (educt-bot-access.ts,
// educt-chat-privacy.ts), then what only a turn's own person may do (educt-turn-gate.ts), then the
// audit row; a new chat in a bot's home is its person's from then on.
import type { RpcResponse } from '../../runtime/rpc/core'
import { resolveRpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import type { RpcMethodPermission } from '../../runtime/rpc/callers/rpc-method-permission'
import { eductAuditRequest } from '../audit/educt-audit-requests'
import type { RpcMethodShare } from '../../../shared/bots/bot-share-rpc-methods'
import { eductChatRefusal, eductClaimNewChat } from '../chats/educt-chat-privacy'
import { eductBotRefusal } from './educt-bot-access'
import { eductRoleRefusal } from './educt-roles'
import { eductTurnRefusal } from './educt-turn-gate'

type Admitted = {
  method: { name: string; permission?: RpcMethodPermission; share?: RpcMethodShare }
  params: unknown
}
type Refused = { rejected: RpcResponse }

function admittedPart(admission: Admitted | Refused): Admitted | null {
  return 'rejected' in admission ? null : admission
}

function check<R extends Admitted | Refused>(
  admission: R,
  transport: Parameters<typeof resolveRpcCallerIdentity>[0],
  refuse: (message: string) => RpcResponse
): R | Refused | Promise<R | Refused> {
  const admitted = admittedPart(admission)
  if (!admitted) {
    return admission
  }
  const { method, params } = admitted
  const caller = resolveRpcCallerIdentity(transport)
  const role =
    eductRoleRefusal(method.name, method.permission, caller, params) ??
    eductBotRefusal(method, caller, params) ??
    eductChatRefusal(method, caller, params)
  if (role) {
    return { rejected: refuse(role) }
  }
  const audited = (): R => {
    eductClaimNewChat(method.name, caller, params)
    eductAuditRequest(method.name, caller, params)
    return admission
  }
  const turn = eductTurnRefusal(method.name, caller, params)
  return turn
    ? turn.then((message) => (message ? { rejected: refuse(message) } : audited()))
    : audited()
}

/** Upstream's admission, refused for the caller's role or turn with `refuse(message)`; a Promise
 *  when upstream's is one, or when a chat's journal or a room's posts must be read first. */
export function eductAdmit<R extends Admitted | Refused>(
  admission: R | Promise<R>,
  transport: Parameters<typeof resolveRpcCallerIdentity>[0],
  refuse: (message: string) => RpcResponse
): R | Refused | Promise<R | Refused> {
  return admission instanceof Promise
    ? admission.then((settled) => check(settled, transport, refuse))
    : check(admission, transport, refuse)
}
