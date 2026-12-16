// Educt fork: the folders of the Bots section on each bot host, as `bots.folders.list` answers, read
// again when the host says its rooms or bots changed. A host that doesn't answer (the official
// Orca, or one offline when first asked) shows no folders. Which folders are folded is this
// window's own, kept in localStorage.
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { callBotRpc } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export type EductBotFolder = { id: string; name: string }
export type EductHostFolders = {
  folders: EductBotFolder[]
  /** Each placed entry's folder, by `eductFolderPlaceKey`. */
  places: Record<string, string>
  /** The host's computer, to tell several hosts' folders apart. */
  machine: string
}
export type EductFolderEntry = { kind: 'bot' | 'group'; id: string }

const COLLAPSED_KEY = 'educt.botFolders.collapsed'

const hosts = new Map<ExecutionHostId, EductHostFolders>()
const reading = new Map<ExecutionHostId, Promise<void>>()
// Hosts told of a change while a read was running: read again once it ends.
const stale = new Set<ExecutionHostId>()
// Each host's count of kept change answers: a read started before one never overwrites it.
const changes = new Map<ExecutionHostId, number>()
const listeners = new Set<() => void>()
let collapsed: Set<string> | null = null

/** What a view reads: a new object after every answer or fold, the same one in between. */
export type EductFoldersSnapshot = {
  hosts: ReadonlyMap<ExecutionHostId, EductHostFolders>
  /** The folded folders, by `<host>/<folder id>`. */
  collapsed: ReadonlySet<string>
}
let snapshot: EductFoldersSnapshot | null = null

function currentSnapshot(): EductFoldersSnapshot {
  snapshot ??= { hosts: new Map(hosts), collapsed: new Set(collapsedKeys()) }
  return snapshot
}

function publish(): void {
  snapshot = null
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

/** A host's answer as kept: anything malformed left out. */
function readAnswer(answer: unknown): EductHostFolders {
  const fields: Record<string, unknown> =
    typeof answer === 'object' && answer !== null ? { ...answer } : {}
  const folders = Array.isArray(fields.folders) ? fields.folders : []
  const places: Record<string, unknown> =
    typeof fields.places === 'object' && fields.places !== null ? { ...fields.places } : {}
  return {
    folders: folders.flatMap((entry: unknown) => {
      const folder: Record<string, unknown> =
        typeof entry === 'object' && entry !== null ? { ...entry } : {}
      const id = text(folder.id)
      const name = text(folder.name)
      return id && name ? [{ id, name }] : []
    }),
    places: Object.fromEntries(
      Object.entries(places).flatMap(([key, value]) => (text(value) ? [[key, String(value)]] : []))
    ),
    machine: text(fields.machine) ?? ''
  }
}

export function eductFolderPlaceKey({ kind, id }: EductFolderEntry): string {
  return `${kind}:${id}`
}

/** Reads a host's folders; a host that refuses keeps what it last answered, or shows none. */
function read(hostId: ExecutionHostId): Promise<void> {
  const running = reading.get(hostId)
  if (running) {
    stale.add(hostId)
    return running
  }
  const changedBefore = changes.get(hostId) ?? 0
  const started = callBotRpc<unknown>({ hostId }, 'bots.folders.list')
    .then((answer) => {
      if ((changes.get(hostId) ?? 0) === changedBefore) {
        hosts.set(hostId, readAnswer(answer))
      }
    })
    .catch(() => {})
    .finally(() => {
      reading.delete(hostId)
      publish()
      if (stale.delete(hostId)) {
        void read(hostId)
      }
    })
  reading.set(hostId, started)
  return started
}

/** Reads each of `hostIds` that has no answer yet, and again when it says its rooms, bots or
 *  access changed; the returned function stops watching. */
export function watchEductHostFolders(hostIds: readonly ExecutionHostId[]): () => void {
  const stops = hostIds.map((hostId) => {
    // A host with no answer yet (new, or offline when last asked) is asked again.
    if (!hosts.has(hostId)) {
      void read(hostId)
    }
    // Rooms and bots come and go; access decides which places the host lists.
    return onBotsChanged(() => void read(hostId), hostId, {
      kinds: ['groups', 'bot', 'access', 'settings']
    })
  })
  return () => stops.forEach((stop) => stop())
}

/** A host's folders as last answered; undefined when it has none. */
export function eductHostFolders(hostId: ExecutionHostId): EductHostFolders | undefined {
  return hosts.get(hostId)
}

/** The folders of each of `hostIds` that has them, and the folds, read and kept current while
 *  mounted. */
export function useEductHostFolders(hostIds: readonly ExecutionHostId[]): EductFoldersSnapshot {
  const current = useSyncExternalStore(subscribe, currentSnapshot)
  const key = [...hostIds].sort().join('\n')
  useEffect(() => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the key joins the ExecutionHostIds this effect was given.
    const watched = (key ? key.split('\n') : []) as ExecutionHostId[]
    return watchEductHostFolders(watched)
  }, [key])
  return current
}

/** Calls a folder method on `hostId` and keeps its answer; a refusal shows as a toast. */
export async function callEductFolders(
  hostId: ExecutionHostId,
  method: 'create' | 'rename' | 'delete' | 'move',
  params: Record<string, unknown>
): Promise<boolean> {
  try {
    const answer = await callBotRpc<unknown>({ hostId }, `bots.folders.${method}`, params)
    changes.set(hostId, (changes.get(hostId) ?? 0) + 1)
    hosts.set(hostId, readAnswer(answer))
    publish()
    return true
  } catch (error) {
    toast.error(botErrorMessage(error))
    return false
  }
}

function collapsedKeys(): Set<string> {
  if (!collapsed) {
    collapsed = new Set()
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]')
      for (const entry of Array.isArray(saved) ? saved : []) {
        if (typeof entry === 'string') {
          collapsed.add(entry)
        }
      }
    } catch {
      // A broken value folds nothing.
    }
  }
  return collapsed
}

export function toggleEductFolderCollapsed(folderKey: string): void {
  const keys = collapsedKeys()
  if (!keys.delete(folderKey)) {
    keys.add(folderKey)
  }
  localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys]))
  publish()
}

/** Tests and fixtures: `hostId`'s folders, as if it had answered `answer`. */
export function setEductHostFoldersForTest(hostId: ExecutionHostId, answer: unknown): void {
  // A read that started before this must not overwrite it.
  changes.set(hostId, (changes.get(hostId) ?? 0) + 1)
  hosts.set(hostId, readAnswer(answer))
  publish()
}

/** Tests: forget every host's folders and the folds. */
export function resetEductHostFolders(): void {
  hosts.clear()
  reading.clear()
  stale.clear()
  changes.clear()
  collapsed = null
  publish()
}
