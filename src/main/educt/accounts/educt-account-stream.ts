// Educt fork: the accounts stream (`accounts.subscribe`) as each person may see it.
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductRoleUserOf } from '../roles/educt-roles'
import { eductAccountsFor, eductOwnClaudeSelected } from './educt-claude-account-views'

type StreamHandler<P, C extends { caller?: RpcCallerIdentity }, E> = (
  params: P,
  context: C,
  emit: (event: E) => void
) => Promise<void>

/** `handler`, with every event it emits shown as the caller's person, read at each event, may see
 *  it. */
export function eductAccountsStream<P, C extends { caller?: RpcCallerIdentity }, E>(
  handler: StreamHandler<P, C, E>
): StreamHandler<P, C, E> {
  return (params, context, emit) => {
    // Whether the last snapshot had the person's own account selected: a usage reading with no
    // account is that account's then.
    let ownSelected = false
    return handler(params, context, (event) => {
      const user = eductRoleUserOf(context.caller)
      ownSelected = eductOwnClaudeSelected(user, event) ?? ownSelected
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: eductAccountsFor keeps an event's shape and only drops other people's accounts from it.
      emit(eductAccountsFor(user, event, ownSelected) as E)
    })
  }
}
