// Educt fork: the folders that organize a server's Bots section, kept in educt-bot-folders.json in
// the server's data folder. A folder has an id and a name; each bot or room sits in at most one.
// The folders are the server's, so everyone paired with it sees the same ones. Read on first use,
// each change written whole, one at a time; a file that can't be read is left as it is.
import { randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { EDUCT_FOLDER_NAME_MAX } from '../../../shared/rpc-contract/educt-bot-folders-params'

export const EDUCT_BOT_FOLDERS_FILENAME = 'educt-bot-folders.json'
const UNREADABLE =
  'O arquivo de pastas (educt-bot-folders.json) não pôde ser lido; corrija-o no servidor.'

export type EductBotFolder = { id: string; name: string }
export type EductBotFolderEntry = { kind: 'bot' | 'group'; id: string }
/** `places` holds each placed entry's folder, by `eductFolderEntryKey`. */
export type EductBotFolders = { folders: EductBotFolder[]; places: Record<string, string> }

const FileSchema = lazyZodSchema(() =>
  z.object({
    folders: z.array(z.object({ id: z.string(), name: z.string() })),
    places: z.record(z.string(), z.string())
  })
)

export function eductFolderEntryKey({ kind, id }: EductBotFolderEntry): string {
  return `${kind}:${id}`
}

/** A folder name as kept: trimmed; refused when empty, too long or already another folder's. */
function folderName(state: EductBotFolders, name: string, except?: string): string {
  const kept = name.trim()
  if (!kept || kept.length > EDUCT_FOLDER_NAME_MAX) {
    throw new Error(`O nome da pasta precisa ter de 1 a ${EDUCT_FOLDER_NAME_MAX} caracteres.`)
  }
  const taken = state.folders.some(
    (folder) =>
      folder.id !== except &&
      folder.name.localeCompare(kept, 'pt-BR', { sensitivity: 'accent' }) === 0
  )
  if (taken) {
    throw new Error('Já existe uma pasta com esse nome.')
  }
  return kept
}

function knownFolder(state: EductBotFolders, folderId: string): EductBotFolder {
  const folder = state.folders.find((entry) => entry.id === folderId)
  if (!folder) {
    throw new Error('Pasta não encontrada neste servidor.')
  }
  return folder
}

/** The entries moved to `folderId`, or out of any folder for null. */
export function movedToFolder(
  state: EductBotFolders,
  entries: readonly EductBotFolderEntry[],
  folderId: string | null
): EductBotFolders {
  if (folderId !== null) {
    knownFolder(state, folderId)
  }
  const places = { ...state.places }
  for (const entry of entries) {
    if (folderId === null) {
      delete places[eductFolderEntryKey(entry)]
    } else {
      places[eductFolderEntryKey(entry)] = folderId
    }
  }
  return { ...state, places }
}

/** A new folder named `name`, with `entries` moved into it. */
export function withNewFolder(
  state: EductBotFolders,
  name: string,
  entries: readonly EductBotFolderEntry[] = []
): { state: EductBotFolders; folder: EductBotFolder } {
  const folder = { id: randomUUID(), name: folderName(state, name) }
  const added = { ...state, folders: [...state.folders, folder] }
  return { state: movedToFolder(added, entries, folder.id), folder }
}

export function renamedFolder(
  state: EductBotFolders,
  folderId: string,
  name: string
): EductBotFolders {
  knownFolder(state, folderId)
  const kept = folderName(state, name, folderId)
  return {
    ...state,
    folders: state.folders.map((folder) =>
      folder.id === folderId ? { ...folder, name: kept } : folder
    )
  }
}

/** Without folder `folderId`: what was in it goes back to the list; nothing else is touched. */
export function withoutFolder(state: EductBotFolders, folderId: string): EductBotFolders {
  knownFolder(state, folderId)
  return {
    folders: state.folders.filter((folder) => folder.id !== folderId),
    places: Object.fromEntries(Object.entries(state.places).filter(([, id]) => id !== folderId))
  }
}

export type EductBotFoldersStore = {
  read: () => Promise<EductBotFolders>
  change: (next: (state: EductBotFolders) => EductBotFolders) => Promise<EductBotFolders>
}

/** One server's folders file in `folder()` (the server's data folder). */
export function createEductBotFolders(
  folder: () => string = getProfileUserDataPath
): EductBotFoldersStore {
  const path = (): string => join(folder(), EDUCT_BOT_FOLDERS_FILENAME)
  let loaded: Promise<EductBotFolders | null> | null = null
  let writes: Promise<unknown> = Promise.resolve()
  // Told once until the file reads again, though every use tries it.
  let reported = false
  const report = (message: string, error: unknown): null => {
    if (!reported) {
      reported = true
      console.error(message, error)
    }
    return null
  }
  const load = async (): Promise<EductBotFolders | null> => {
    let raw: string
    try {
      raw = await readFile(path(), 'utf8')
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return { folders: [], places: {} }
      }
      return report('[educt] the bot folders file could not be read:', error)
    }
    try {
      const state = FileSchema.parse(JSON.parse(raw))
      reported = false
      return state
    } catch (error) {
      return report('[educt] the bot folders file is not valid; it is left as it is:', error)
    }
  }
  // Null: the file is there but unreadable, so the list shows no folders and nothing is written.
  // Not kept: the next use reads it again, so a fixed file works without a restart.
  const current = async (): Promise<EductBotFolders | null> => {
    const state = await (loaded ??= load())
    if (!state) {
      loaded = null
    }
    return state
  }
  return {
    read: async () => (await current()) ?? { folders: [], places: {} },
    change: (next) => {
      const run = writes.then(async () => {
        const state = await current()
        if (!state) {
          throw new Error(UNREADABLE)
        }
        const changed = next(state)
        // Whole or not at all: written beside the file, then put in its place.
        const staged = `${path()}.${process.pid}.tmp`
        await writeFile(staged, `${JSON.stringify(changed, null, 2)}\n`, { mode: 0o600 })
        await rename(staged, path())
        loaded = Promise.resolve(changed)
        return changed
      })
      writes = run.catch(() => {})
      return run
    }
  }
}

let store: EductBotFoldersStore | null = null

/** This server's folders. */
export function eductBotFolders(): EductBotFoldersStore {
  store ??= createEductBotFolders()
  return store
}

/** Tests: the folders kept in `folder()` from now on. */
export function setEductBotFoldersFolder(folder: (() => string) | null): void {
  store = folder ? createEductBotFolders(folder) : null
}
