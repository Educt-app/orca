// Educt fork: who this app is to each bot host's users (`bots.educt.me`), asked once per host while
// the Bots section shows it. A host without the method (the official Orca) is no one for good; one
// that didn't answer is asked again on the next render. The person's account on each host
// (`educt:<id>`) is how the screens tell their own messages, posts and Activity from other people's.
import { useEffect, useSyncExternalStore } from 'react'
import { botHostTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStore } from '@/store'
import type { PersonTypist } from '../../../../shared/agent-session/journal/agent-journal-typed-by'
import type { BotItemEvent } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

/** The account a person of the server's users has on it, as their marks and authorship carry it. */
export const EDUCT_ACCOUNT_PREFIX = 'educt:'

export type EductMe = { id: string; name: string; role: string; accountId: string }

const known = new Map<ExecutionHostId, EductMe | null>()
const asking = new Set<ExecutionHostId>()
const listeners = new Set<() => void>()
let accounts: ReadonlySet<string> = new Set()

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

function meOf(answer: unknown): EductMe | null {
  const me = fieldsOf(fieldsOf(answer).me)
  const [id, name, role, accountId] = [me.id, me.name, me.role, me.accountId].map(text)
  return id && name && role && accountId ? { id, name, role, accountId } : null
}

function publish(): void {
  accounts = new Set([...known.values()].flatMap((me) => (me ? [me.accountId] : [])))
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

async function ask(hostId: ExecutionHostId): Promise<void> {
  if (known.has(hostId) || asking.has(hostId)) {
    return
  }
  asking.add(hostId)
  try {
    known.set(hostId, meOf(await callRuntimeRpc<unknown>(botHostTarget(hostId), 'bots.educt.me')))
  } catch (error) {
    if (error instanceof RuntimeRpcCallError && error.code === 'method_not_found') {
      known.set(hostId, null)
    }
  } finally {
    asking.delete(hostId)
    publish()
  }
}

/** Asks each of `hostIds` with no answer yet who this app is there. */
export function useEductMeOn(hostIds: readonly ExecutionHostId[]): void {
  useEffect(() => {
    hostIds.forEach((hostId) => void ask(hostId))
  }, [hostIds])
}

/** This app's accounts among the users of the hosts it was told about. */
export function useEductMyAccounts(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => accounts)
}

/** The typist, unless it is this app's own person on the host (then the message is "yours"). */
export function useEductOtherTypist(typist: PersonTypist | undefined): PersonTypist | undefined {
  const mine = useEductMyAccounts()
  return typist && mine.has(typist.accountId) ? undefined : typist
}

/** The account Activity names "You" for: this app's person when the event is theirs, else the
 *  window's Orca account, as upstream. */
export function useEductViewerAccount(
  actor: BotItemEvent['actor'] | undefined
): string | null | undefined {
  const cloud = useAppStore((state) => state.orcaProfileAuthStatus?.cloud?.userId)
  const mine = useEductMyAccounts()
  const person = actor?.kind === 'owner' ? actor.person : undefined
  return person && mine.has(person.accountId) ? person.accountId : cloud
}

export function resetEductMeForTests(): void {
  known.clear()
  asking.clear()
  publish()
}
