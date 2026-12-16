// Educt fork: this app's person on each bot host (`bots.educt.me`), so screens can tell "yours" apart.
import { useEffect, useSyncExternalStore } from 'react'
import { botHostTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { PersonTypist } from '../../../../shared/agent-session/journal/agent-journal-typed-by'
import type { BotItemEvent } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

/** The account a person of the server's users has on it, as their marks and authorship carry it. */
export const EDUCT_ACCOUNT_PREFIX = 'educt:'

export type EductMe = { id: string; name: string; role: string; accountId: string }

// Answers that won't change: the method is missing (the official Orca) or refused (no person).
const FINAL_REFUSALS: ReadonlySet<string> = new Set([
  'method_not_found',
  'forbidden',
  'unauthorized'
])
const RETRY_MS = 60_000

const known = new Map<ExecutionHostId, EductMe | null>()
const asking = new Set<ExecutionHostId>()
const retryAt = new Map<ExecutionHostId, number>()
const listeners = new Set<() => void>()
let accounts: ReadonlySet<string> = new Set()

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

export function eductMeOf(answer: unknown): EductMe | null {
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

/** Whether a failed ask is final (no one there) rather than worth asking again later. */
export function eductMeRefusedForGood(error: unknown): boolean {
  return error instanceof RuntimeRpcCallError && FINAL_REFUSALS.has(error.code)
}

function keep(hostId: ExecutionHostId, me: EductMe | null): void {
  const before = known.get(hostId)
  known.set(hostId, me)
  if (before?.accountId !== me?.accountId) {
    publish()
  }
}

async function ask(hostId: ExecutionHostId): Promise<void> {
  if (known.has(hostId) || asking.has(hostId) || (retryAt.get(hostId) ?? 0) > Date.now()) {
    return
  }
  asking.add(hostId)
  try {
    keep(hostId, eductMeOf(await callRuntimeRpc<unknown>(botHostTarget(hostId), 'bots.educt.me')))
  } catch (error) {
    if (eductMeRefusedForGood(error)) {
      keep(hostId, null)
    } else {
      retryAt.set(hostId, Date.now() + RETRY_MS)
    }
  } finally {
    asking.delete(hostId)
  }
}

/** Asks each of `hostIds` with no answer yet who this app is there. */
export function useEductMeOn(hostIds: readonly ExecutionHostId[]): void {
  useEffect(() => {
    hostIds.forEach((hostId) => void ask(hostId))
  }, [hostIds])
}

/** This app's accounts on all the hosts asked (one set: the same id on two servers is one person). */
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
  const cloud = useAppStoreKey(
    'orcaProfileAuthStatus',
    (orcaProfileAuthStatus) => orcaProfileAuthStatus?.cloud?.userId
  )
  const mine = useEductMyAccounts()
  const person = actor?.kind === 'owner' ? actor.person : undefined
  return person && mine.has(person.accountId) ? person.accountId : cloud
}
