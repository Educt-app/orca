import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as z from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { defineMethod } from '../../runtime/rpc/core'
import type { RpcMethodPermission } from '../../runtime/rpc/callers/rpc-method-permission'
import { RpcDispatcher } from '../../runtime/rpc/dispatcher'
import { SHARE_BY_BOT } from '../../../shared/bots/bot-share-rpc-methods'
import { setEductAuditBots } from '../audit/educt-audit'
import { eductAuditRows, resetEductAudit } from '../audit/educt-audit.test-fixture'
import { resetEductChatOwners } from '../chats/educt-chat-owners'
import { eductRolesServer, serveChats } from './educt-roles.test-fixture'

let dir: string
const ran: string[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-admission-'))
  ran.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  resetEductAudit()
  resetEductChatOwners()
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

function method(name: string, permission: RpcMethodPermission = 'workspace') {
  return defineMethod({
    name,
    permission,
    share: 'not-shared',
    params: z.object({ envelope: z.object({ sessionId: z.string() }) }).partial(),
    handler: async () => {
      ran.push(name)
      return 'feito'
    }
  })
}

const dispatcher = () =>
  new RpcDispatcher({
    runtime: new OrcaRuntimeService(),
    methods: [
      method('agentSession.cancel'),
      method('terminal.create'),
      method('accounts.add', 'accounts-admin')
    ]
  })

describe('Educt checks in the dispatcher', () => {
  it('refuses by role or by turn before the handler runs, and audits only what runs', async () => {
    const { devices } = await eductRolesServer(dir)
    serveChats({
      s1: {
        working: true,
        turns: [{ turnId: 't1', opener: { deviceId: devices.ana!, person: 'ana' }, running: true }]
      }
    })
    const rpc = dispatcher()
    const call = async (who: string, name: string) => {
      const response = await rpc.dispatch(
        { id: 'r', authToken: '', method: name, params: { envelope: { sessionId: 's1' } } },
        { pairedDeviceId: devices[who] }
      )
      return response.ok ? 'ok' : `${response.error.code}: ${response.error.message.slice(0, 20)}`
    }
    expect(await call('bia', 'accounts.add')).toBe('forbidden: Só um admin pode faz')
    expect(await call('rui', 'terminal.create')).toBe('forbidden: Seu papel neste serv')
    // The turn's rule reads the chat's journal: the dispatcher waits for it.
    expect(await call('bia', 'agentSession.cancel')).toBe('forbidden: Só quem pediu o turn')
    expect(await call('ana', 'agentSession.cancel')).toBe('ok')
    expect(await call('bia', 'terminal.create')).toBe('ok')
    expect(ran).toEqual(['agentSession.cancel', 'terminal.create'])
    // A refused request leaves no row; stopping a turn isn't one the audit keeps.
    expect(eductAuditRows(dir).map(({ action, user_id }) => [action, user_id])).toEqual([
      ['terminal.create', 'bia']
    ])
  })

  it('leaves a hidden bot out of the bot list, and answers a request naming it as not found', async () => {
    const { devices } = await eductRolesServer(dir, true, { secret: { others: 'none' } })
    const rpc = new RpcDispatcher({
      runtime: new OrcaRuntimeService(),
      methods: [
        defineMethod({
          name: 'bots.list',
          permission: 'workspace',
          share: 'not-shared',
          params: null,
          handler: async () => ({ bots: [{ id: 'secret' }, { id: 'open' }] })
        }),
        defineMethod({
          name: 'bots.chats',
          permission: 'workspace',
          share: SHARE_BY_BOT,
          params: z.object({ botId: z.string() }),
          handler: async () => ({ chats: [] })
        })
      ]
    })
    const call = (who: string, name: string, params: unknown) =>
      rpc.dispatch(
        { id: 'r', authToken: '', method: name, params },
        { pairedDeviceId: devices[who] }
      )
    expect(await call('bia', 'bots.list', undefined)).toMatchObject({
      ok: true,
      result: { bots: [{ id: 'open' }] }
    })
    expect(await call('adm', 'bots.list', undefined)).toMatchObject({
      result: { bots: [{ id: 'secret' }, { id: 'open' }] }
    })
    expect(await call('bia', 'bots.chats', { botId: 'secret' })).toMatchObject({
      ok: false,
      error: { code: 'forbidden', message: 'Bot não encontrado neste servidor.' }
    })
    expect(await call('bia', 'bots.chats', { botId: 'open' })).toMatchObject({ ok: true })
  })

  it("makes a chat a person opens in a bot's home theirs, and answers it as not there to others", async () => {
    const { devices } = await eductRolesServer(dir)
    serveChats({})
    setEductAuditBots({
      name: () => 'Bot',
      ofSession: () => null,
      ofWorkspace: (key) => (key === 'folder:home-b1' ? { id: 'b1', name: 'Bot' } : null)
    })
    const loose = z.object({}).passthrough()
    const rpc = new RpcDispatcher({
      runtime: new OrcaRuntimeService(),
      methods: ['agentSession.create', 'agentSession.cancel'].map((name) =>
        defineMethod({
          name,
          permission: 'workspace',
          share: 'not-shared',
          params: loose,
          handler: async () => 'feito'
        })
      )
    })
    const call = async (who: string, name: string, params: unknown) => {
      const response = await rpc.dispatch(
        { id: 'r', authToken: '', method: name, params },
        { pairedDeviceId: devices[who] }
      )
      return response.ok ? 'ok' : response.error.message
    }
    const create = { envelope: { sessionId: 'novo' }, worktree: 'id:folder:home-b1' }
    expect(await call('ana', 'agentSession.create', create)).toBe('ok')
    const cancel = { envelope: { sessionId: 'novo' } }
    expect(await call('bia', 'agentSession.cancel', cancel)).toBe(
      'Chat não encontrado neste servidor.'
    )
    expect(await call('ana', 'agentSession.cancel', cancel)).toBe('ok')
    expect(await call('adm', 'agentSession.cancel', cancel)).toBe('ok')
  })
})
