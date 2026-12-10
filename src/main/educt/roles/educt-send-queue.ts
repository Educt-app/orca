// Educt fork: where a person's message goes when a turn is running in the chat. It joins the turn only
// when the turn is one their own message opened, or when the chat's bot lets messages join anyone's
// (`busy: steer` in educt-users.json); otherwise it waits in the queue.
import { eductUsersOnNow } from '../users/educt-device-registry'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductTurnPerson } from '../accounts/educt-turn-accounts'
import { eductStampedUser } from '../audit/educt-audit-asker'
import { eductBotOfSession, eductBotPolicy } from './educt-bot-access'
import { eductRoleUserOf } from './educt-roles'

type RunningWork = { working(): boolean; activeTurnOpener(): AgentJournalRenderItem | null }

/** For a person's send to chat `sessionId`, asked as it is admitted. Marked to wait, it waits only if
 *  a turn runs when the send commits, which upstream's writer decides, so a turn that starts
 *  meanwhile never takes it either. */
export function eductQueueRule(
  caller: RpcCallerIdentity | undefined,
  sessionId: string
): { eductQueue?: (work: RunningWork | null | undefined) => boolean } {
  const user = eductRoleUserOf(caller)
  if (caller?.kind === 'desktop' && eductUsersOnNow()) {
    // The server's own window: it waits behind a person's turn (a room's too), which runs on their
    // account.
    return {
      eductQueue: (work) =>
        eductStampedUser(work?.activeTurnOpener() ?? null) !== null ||
        eductTurnPerson(sessionId) !== null
    }
  }
  if (!user || eductBotPolicy(eductBotOfSession(sessionId)).busy === 'steer') {
    return {}
  }
  return {
    eductQueue: (work) =>
      !(work?.working() === true && eductStampedUser(work.activeTurnOpener()) === user.id)
  }
}
