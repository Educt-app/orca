import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { makeTestBot } from '../../bots/bot.test-fixture'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { RpcDispatcher } from '../../runtime/rpc/dispatcher'
import { ALL_RPC_METHODS } from '../../runtime/rpc/methods/rpc-method-registry'
import { resetEductAudit } from '../audit/educt-audit.test-fixture'
import { eductRolesServer } from './educt-roles.test-fixture'

const SECRET = makeTestBot({ id: 'secret', name: 'Segredo', folderWorkspaceId: 'home-secret' })
const OPEN = makeTestBot({ id: 'open', name: 'Aberto', folderWorkspaceId: 'home-open' })

let dir: string
let rpc: RpcDispatcher

/** A partial fake: only the fields the code under test reads. */
function fake<T>(value: unknown): T {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test fake carries only the fields the code under test reads.
  return value as T
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-bot-dispatch-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  // The bot store upstream requires; nothing here writes to it.
  const store = {
    getBots: () => [SECRET, OPEN],
    getSettings: () => ({ botsEnabled: true }),
    getUI: () => ({}),
    listAutomationsForScope: () => ({ automations: [] }),
    saveBot: vi.fn(),
    removeBot: vi.fn(),
    getProjectGroups: () => [],
    createProjectGroup: vi.fn(),
    getFolderWorkspaces: () => [],
    updateFolderWorkspace: vi.fn()
  }
  const runtime = new OrcaRuntimeService(fake(store))
  vi.spyOn(runtime.bots, 'list').mockReturnValue([SECRET, OPEN])
  rpc = new RpcDispatcher({ runtime, methods: ALL_RPC_METHODS })
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

describe("Educt access per bot, through upstream's own methods", () => {
  it('hides a bot from the bot list and from the methods that name it', async () => {
    const { devices } = await eductRolesServer(dir, true, {
      secret: { others: 'none', access: { ana: 'talk' } }
    })
    const call = async (who: string, method: string, params?: unknown) => {
      const response = await rpc.dispatch(
        { id: 'r', authToken: '', method, params },
        { pairedDeviceId: devices[who] }
      )
      return response
    }
    const ids = async (who: string) => {
      const response = await call(who, 'bots.list')
      return response.ok
        ? fake<{ bots: { id: string }[] }>(response.result).bots.map(({ id }) => id)
        : response
    }
    expect(await ids('bia')).toEqual(['open'])
    expect(await ids('ana')).toEqual(['secret', 'open'])
    expect(await ids('adm')).toEqual(['secret', 'open'])
    for (const [method, params] of [
      ['bots.chats', { botId: 'secret' }],
      ['bots.update', { botId: 'secret', updates: { name: 'x' } }],
      ['bots.delete', { botId: 'secret' }]
    ] as const) {
      expect([method, await call('bia', method, params)]).toEqual([
        method,
        expect.objectContaining({
          ok: false,
          error: expect.objectContaining({
            code: 'forbidden',
            message: 'Bot não encontrado neste servidor.'
          })
        })
      ])
    }
    // Who may see it gets past the check (whatever the handler then answers).
    const asAna = await call('ana', 'bots.chats', { botId: 'secret' })
    expect(asAna.ok ? 'ok' : asAna.error.message).not.toBe('Bot não encontrado neste servidor.')
  })
})
