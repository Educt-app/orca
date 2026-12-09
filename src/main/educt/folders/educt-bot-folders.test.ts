import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../../shared/bots/bot-group-schema'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { RpcContext } from '../../runtime/rpc/core'
import { EDUCT_BOT_HIDDEN, EDUCT_BOT_READ_ONLY } from '../roles/educt-bot-access'
import { eductRoleRefusal } from '../roles/educt-roles'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'
import { setEductRoomPosts } from '../rooms/educt-room-store'
import { EDUCT_BOT_FOLDER_METHODS } from './educt-bot-folder-methods'
import {
  EDUCT_BOT_FOLDERS_FILENAME,
  createEductBotFolders,
  setEductBotFoldersFolder
} from './educt-bot-folders'

// The server's rooms: `g1` with bot b1, `g2` with b1 and b2.
const ROOMS: Record<string, string[]> = { g1: ['b1'], g2: ['b1', 'b2'] }
vi.mock('../../bots/bot-group-runtime', () => ({
  runtimeBotGroups: () => ({
    store: { listing: () => Object.keys(ROOMS).map((id) => ({ id })) }
  })
}))

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-folders-'))
  setEductBotFoldersFolder(() => dir)
  const room = (id: string) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rules read only a room's id and members.
    ({ id, members: (ROOMS[id] ?? []).map((botId) => ({ botId })) }) as unknown as BotGroup
  setEductRoomPosts({
    get: room,
    memberOf: () => null,
    operationMessage: () => null,
    message: () => null,
    roomMessages: () => []
  })
})

afterEach(() => {
  setEductBotFoldersFolder(null)
  setEductRoomPosts(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** Bia may not see bot b2 and only reads b3; the server has bots b1, b2 and b3. */
async function server() {
  const { devices } = await eductRolesServer(dir, true, {
    b2: { access: { bia: 'none' } },
    b3: { access: { bia: 'read' } }
  })
  const notified: unknown[] = []
  const bots = ['b1', 'b2', 'b3']
  const contextOf = (deviceId?: string) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the folder methods read only these fields of a call.
    ({
      caller: deviceId ? { kind: 'paired-device', deviceId } : { kind: 'desktop' },
      runtime: {
        bots: {
          list: () => bots.map((id) => ({ id })),
          enabled: () => true,
          assertEnabled: () => {}
        },
        notifyBotsChanged: (scope: unknown) => notified.push(scope),
        readMachineName: () => 'servidor-educt'
      }
    }) as unknown as RpcContext
  const call = (name: string, params: unknown, deviceId?: string): Promise<unknown> => {
    const method = EDUCT_BOT_FOLDER_METHODS.find((entry) => entry.name === `bots.folders.${name}`)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each test passes its method's own params.
    return Promise.resolve(method!.handler(params as never, contextOf(deviceId)))
  }
  return { devices, notified, call, bots }
}

const bot = (id: string) => ({ kind: 'bot', id })

/** The new folder's id in a create's answer. */
function folderIdOf(answer: unknown): string {
  const folder =
    typeof answer === 'object' && answer !== null && 'folder' in answer ? answer.folder : null
  const id = typeof folder === 'object' && folder !== null && 'id' in folder ? folder.id : null
  return typeof id === 'string' ? id : ''
}
const room = (id: string) => ({ kind: 'group', id })

describe('Educt folders of the Bots section', () => {
  it('makes, renames, fills and deletes a folder, kept on disk for the next start', async () => {
    const folders = createEductBotFolders(() => dir)
    const made = await folders.change((state) => ({
      ...state,
      folders: [{ id: 'f1', name: 'Produto' }],
      places: { 'bot:b1': 'f1' }
    }))
    expect(made.places).toEqual({ 'bot:b1': 'f1' })
    // Read again as the server does when it starts.
    expect(await createEductBotFolders(() => dir).read()).toEqual(made)
  })

  it('lets a person organize the bots, and tells every app to read the folders again', async () => {
    const { devices, notified, call } = await server()
    const created = await call(
      'create',
      { name: '  Produto ', entries: [bot('b1'), room('g1')] },
      devices.ana
    )
    const folderId = folderIdOf(created)
    expect(created).toMatchObject({
      folder: { name: 'Produto' },
      places: { 'bot:b1': folderId, 'group:g1': folderId },
      machine: 'servidor-educt'
    })
    await call('rename', { folderId, name: 'Vendas' }, devices.ana)
    await call('move', { entries: [bot('b3')], folderId }, devices.ana)
    await call('move', { entries: [bot('b1')], folderId: null }, devices.ana)
    expect(await call('list', null, devices.ana)).toEqual({
      folders: [{ id: folderId, name: 'Vendas' }],
      places: { 'group:g1': folderId, 'bot:b3': folderId },
      machine: 'servidor-educt'
    })
    // Deleting the folder puts its bots and rooms back in the list; nothing else goes.
    expect(await call('delete', { folderId }, devices.ana)).toEqual({
      folders: [],
      places: {},
      machine: 'servidor-educt'
    })
    // No open room re-reads its posts: the notice names only a room that isn't there.
    expect(notified).toEqual(
      [1, 2, 3, 4, 5].map(() => ({ kinds: ['groups'], groupIds: ['educt-bot-folders'] }))
    )
  })

  it("never shows nor moves a bot or a room the person may not see, nor one that isn't there", async () => {
    const { devices, call } = await server()
    const created = await call('create', {
      name: 'Todos',
      entries: [bot('b2'), room('g2'), bot('b1')]
    })
    const folderId = folderIdOf(created)
    const listed = await call('list', null, devices.bia)
    const places =
      typeof listed === 'object' && listed !== null && 'places' in listed ? listed.places : null
    expect(places).toEqual({ 'bot:b1': folderId })
    const refused = (params: unknown) => call('move', params, devices.bia)
    await expect(refused({ entries: [bot('b2')], folderId: null })).rejects.toThrow(
      EDUCT_BOT_HIDDEN
    )
    await expect(refused({ entries: [room('g2')], folderId: null })).rejects.toThrow(
      EDUCT_BOT_HIDDEN
    )
    await expect(refused({ entries: [bot('gone')], folderId })).rejects.toThrow(EDUCT_BOT_HIDDEN)
    await expect(
      call('create', { name: 'Minha', entries: [bot('b2')] }, devices.bia)
    ).rejects.toThrow(EDUCT_BOT_HIDDEN)
    // A bot she only reads, she sees in its folder and doesn't move.
    await expect(refused({ entries: [bot('b3')], folderId: null })).rejects.toThrow(
      EDUCT_BOT_READ_ONLY
    )
  })

  it('forgets the place of a bot that is gone with the next change', async () => {
    const { call, bots } = await server()
    const folderId = folderIdOf(
      await call('create', { name: 'A', entries: [bot('b1'), bot('b3')] })
    )
    bots.splice(bots.indexOf('b3'), 1)
    await call('rename', { folderId, name: 'B' })
    // Back with the same id, it is in no folder.
    bots.push('b3')
    expect(await call('list', null)).toMatchObject({ places: { 'bot:b1': folderId } })
    expect(await call('list', null)).not.toMatchObject({ places: { 'bot:b3': folderId } })
  })

  it('refuses an empty, long or repeated name, and a folder that is not there', async () => {
    const { call } = await server()
    await call('create', { name: 'Produto' })
    await expect(call('create', { name: '   ' })).rejects.toThrow('1 a 60')
    await expect(call('create', { name: 'x'.repeat(61) })).rejects.toThrow('1 a 60')
    await expect(call('create', { name: 'produto' })).rejects.toThrow('Já existe')
    await expect(call('rename', { folderId: 'nope', name: 'A' })).rejects.toThrow('não encontrada')
    await expect(call('move', { entries: [bot('b1')], folderId: 'nope' })).rejects.toThrow(
      'não encontrada'
    )
  })

  it('leaves a folders file it cannot read as it is, and shows no folders', async () => {
    const { call } = await server()
    const file = join(dir, EDUCT_BOT_FOLDERS_FILENAME)
    writeFileSync(file, '{ not json')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await call('list', null)).toMatchObject({ folders: [], places: {} })
    await expect(call('create', { name: 'Produto' })).rejects.toThrow('não pôde ser lido')
    expect(readFileSync(file, 'utf8')).toBe('{ not json')
    // Fixed by hand, it works again with no restart.
    writeFileSync(file, JSON.stringify({ folders: [], places: {} }))
    expect(await call('create', { name: 'Produto' })).toMatchObject({ folder: { name: 'Produto' } })
  })

  it('lets a reader list the folders, and not change them', async () => {
    const { devices } = await server()
    const reader = { kind: 'paired-device' as const, deviceId: devices.rui! }
    expect(eductRoleRefusal('bots.folders.list', 'workspace', reader, {})).toBeNull()
    expect(eductRoleRefusal('bots.folders.create', 'workspace', reader, {})).not.toBeNull()
  })
})
