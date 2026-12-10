// Educt fork: a person's first Claude account becomes theirs as the server's sign-in for it ends,
// whether or not their device is still there. A sign-in flow's owner, for a paired device, is the
// device's id.
import type { HostAccountSignInProvider } from '../../../shared/agent-accounts/host-account-sign-in-types'
import type { ClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-router'
import { getClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { eductUserOfPairedDevice, eductUsersOnNow } from '../users/educt-device-registry'
import {
  bindEductClaudeAccount,
  eductLiveClaudeAccountOf,
  eductPersonOfClaudeAccount
} from './educt-claude-accounts'

const BIND_FAILED =
  'A conta Claude entrou no servidor, mas não deu para ligá-la a você. Peça ao admin para apagá-la e entre de novo.'

type ClaudeAccountsState = { accounts: readonly { id: string; createdAt?: number }[] }

/** The sign-in's run. For a paired device's person with no Claude account yet, signing in for a
 *  first one, the account it made becomes theirs when it ends. */
export async function eductHostSignIn<R extends { claude?: ClaudeAccountsState }>(
  provider: HostAccountSignInProvider,
  accountId: string | undefined,
  owner: string | undefined,
  run: () => Promise<R>,
  router:
    | Pick<ClaudeProfileRouter, 'accountHome' | 'accountHomes'>
    | undefined = getClaudeProfileRouter()
): Promise<R> {
  const user = owner && eductUsersOnNow() ? eductUserOfPairedDevice(owner) : null
  if (provider !== 'claude' || accountId || !user || !router || eductLiveClaudeAccountOf(user.id)) {
    return run()
  }
  // The account folders as the sign-in starts; its own folder is made after.
  const known = new Set(router.accountHomes())
  const result = await run()
  // Every Claude account change on the server waits for the one before it: a folder new since the
  // start is this sign-in's account, or one an earlier change made first (older).
  const made = (result.claude?.accounts ?? [])
    .filter(({ id }) => !known.has(router.accountHome(id)))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
  if (!made) {
    return result
  }
  if (eductPersonOfClaudeAccount(made.id) || eductLiveClaudeAccountOf(user.id)) {
    console.error('[educt] a new Claude account was left without a person:', made.id)
    return result
  }
  await bindEductClaudeAccount(user.id, made.id).catch((error: unknown) => {
    throw new Error(BIND_FAILED, { cause: error })
  })
  return result
}
