// Educt fork: the methods behind the folders of the Bots section (educt-bot-folders.ts). Anyone who
// may change bots organizes them; a reader only lists. A person never sees, nor moves, a bot or a
// room they may not see (educt-bot-access.ts). Each change tells every app to read the folders again.
import { runtimeBotGroups } from '../../bots/bot-group-runtime'
import { defineMethod, type RpcContext } from '../../runtime/rpc/core'
import { assertBotGroupOwner } from '../../runtime/rpc/methods/bot-groups'
import {
  EDUCT_BOT_HIDDEN,
  EDUCT_BOT_READ_ONLY,
  eductBotLevel,
  eductDeviceSeesBot,
  eductRoomBots
} from '../roles/educt-bot-access'
import { eductRoleUserOf } from '../roles/educt-roles'
import {
  EductBotFolderCreate,
  EductBotFolderDelete,
  EductBotFolderMove,
  EductBotFolderRename
} from '../../../shared/rpc-contract/educt-bot-folders-params'
import {
  eductBotFolders,
  movedToFolder,
  renamedFolder,
  withNewFolder,
  withoutFolder,
  type EductBotFolderEntry,
  type EductBotFolders
} from './educt-bot-folders'

type Context = Pick<RpcContext, 'caller' | 'runtime'>

// Named in each change's notice so every app reads the rooms and the folders again, while an open
// room, whose id is never this, doesn't re-read its posts.
const FOLDERS_NOTICE_ROOM = 'educt-bot-folders'

function deviceOf({ caller }: Context): string | undefined {
  return caller?.kind === 'paired-device' ? caller.deviceId : undefined
}

function rooms(context: Context): { id: string }[] {
  return context.runtime.bots.enabled() ? runtimeBotGroups(context.runtime).store.listing() : []
}

/** Whether the entry is on this server. */
function exists(context: Context, entry: EductBotFolderEntry): boolean {
  return entry.kind === 'bot'
    ? context.runtime.bots.list().some((bot) => bot.id === entry.id)
    : rooms(context).some((room) => room.id === entry.id)
}

/** The bots an entry is: the bot, or every bot of the room. */
function botsOf(entry: EductBotFolderEntry): string[] {
  return entry.kind === 'bot' ? [entry.id] : eductRoomBots(entry.id)
}

/** Whether the entry is on this server and the caller may see it. */
function seen(context: Context, entry: EductBotFolderEntry): boolean {
  const deviceId = deviceOf(context)
  return (
    exists(context, entry) && botsOf(entry).every((botId) => eductDeviceSeesBot(deviceId, botId))
  )
}

/** Refuses entries the caller may not see, or only see (a bot or a room with one they only read). */
function assertMayMove(context: Context, entries: readonly EductBotFolderEntry[]): void {
  if (!entries.every((entry) => seen(context, entry))) {
    throw new Error(EDUCT_BOT_HIDDEN)
  }
  const user = eductRoleUserOf(context.caller)
  const readOnly =
    user &&
    entries.some((entry) => botsOf(entry).some((botId) => eductBotLevel(user, botId) !== 'talk'))
  if (readOnly) {
    throw new Error(EDUCT_BOT_READ_ONLY)
  }
}

function admit(context: Context): void {
  assertBotGroupOwner(context)
  context.runtime.bots.assertEnabled()
}

/** The folders as the caller may see them: the places of what they don't see, or of what is gone,
 *  left out; and this server's name, for an app that lists folders of several. */
function listedFor(
  context: Context,
  state: EductBotFolders
): EductBotFolders & { machine: string } {
  const places = Object.entries(state.places).filter(([key]) => {
    const entry = entryOfKey(key)
    return entry !== null && seen(context, entry)
  })
  return {
    folders: state.folders,
    places: Object.fromEntries(places),
    machine: context.runtime.readMachineName()
  }
}

function entryOfKey(key: string): EductBotFolderEntry | null {
  const [kind, ...rest] = key.split(':')
  return kind === 'bot' || kind === 'group' ? { kind, id: rest.join(':') } : null
}

async function changed(
  context: Context,
  next: (state: EductBotFolders) => EductBotFolders
): Promise<EductBotFolders & { machine: string }> {
  admit(context)
  const state = await eductBotFolders().change((current) => {
    const made = next(current)
    // A bot or room deleted since leaves its place behind; it goes with the next change.
    const places = Object.entries(made.places).filter(([key]) => {
      const entry = entryOfKey(key)
      return entry !== null && exists(context, entry)
    })
    return { ...made, places: Object.fromEntries(places) }
  })
  context.runtime.notifyBotsChanged({ kinds: ['groups'], groupIds: [FOLDERS_NOTICE_ROOM] })
  return listedFor(context, state)
}

export const EDUCT_BOT_FOLDER_METHODS = [
  defineMethod({
    name: 'bots.folders.list',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, context) => listedFor(context, await eductBotFolders().read())
  }),
  defineMethod({
    name: 'bots.folders.create',
    permission: 'workspace',
    share: 'not-shared',
    params: EductBotFolderCreate,
    handler: async (params, context) => {
      admit(context)
      assertMayMove(context, params.entries ?? [])
      let folder = { id: '', name: '' }
      const state = await changed(context, (current) => {
        const made = withNewFolder(current, params.name, params.entries)
        folder = made.folder
        return made.state
      })
      return { folder, ...state }
    }
  }),
  defineMethod({
    name: 'bots.folders.rename',
    permission: 'workspace',
    share: 'not-shared',
    params: EductBotFolderRename,
    handler: (params, context) =>
      changed(context, (current) => renamedFolder(current, params.folderId, params.name))
  }),
  defineMethod({
    name: 'bots.folders.delete',
    permission: 'workspace',
    share: 'not-shared',
    params: EductBotFolderDelete,
    handler: (params, context) =>
      changed(context, (current) => withoutFolder(current, params.folderId))
  }),
  defineMethod({
    name: 'bots.folders.move',
    permission: 'workspace',
    share: 'not-shared',
    params: EductBotFolderMove,
    handler: async (params, context) => {
      admit(context)
      assertMayMove(context, params.entries)
      return changed(context, (current) => movedToFolder(current, params.entries, params.folderId))
    }
  })
]
