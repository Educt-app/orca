import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import type { PairedDeviceTypist } from '../../runtime/rpc/server/pairing/device-entry'
import { eductUserOfPairedDevice } from './educt-device-registry'

/** A message from a bound device names its person from educt-users.json, not the account the client
 *  claims. `own: false` because the server has no owner account: every client draws "From <name>". */
export function eductTypedByOf(
  deviceId: string,
  claim: PairedDeviceTypist | null | undefined
): AgentJournalTypedBy | null {
  const user = eductUserOfPairedDevice(deviceId)
  if (!user) {
    return null
  }
  return {
    by: 'device',
    deviceId,
    account: user.name,
    accountId: `educt:${user.id}`,
    own: false,
    ...(claim?.computer ? { computer: claim.computer } : {}),
    ...(claim?.phone ? { phone: claim.phone } : {})
  }
}
