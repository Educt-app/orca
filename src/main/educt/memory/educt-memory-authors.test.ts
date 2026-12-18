import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { BotMemoryHistoryRow } from '../../../shared/bots/bot-memory-history'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { botHomeFolder } from '../../bots/bot-home'
import type * as BotHome from '../../bots/bot-home'
import { createBotMemoryHistory } from '../../bots/bot-memory-history'
import { createBotMemoryRecord } from '../../bots/bot-memory-record'
import { createBotTurnContext } from '../../bots/bot-turn-context'
import { HELD_BOT_RULES } from '../../bots/bot-turn-rules.test-fixture'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { RpcContext } from '../../runtime/rpc/core'
import { BOT_MEMORY_METHODS } from '../../runtime/rpc/methods/bots-memory'
import { BOT_TIDY_UP_METHODS } from '../../runtime/rpc/methods/bots-tidy-up'
import {
  eductRecordChatOwner,
  loadEductChatOwners,
  resetEductChatOwners
} from '../chats/educt-chat-owners'
import { eductAfterResult } from '../educt-results'
import { eductRolesServer, serveChats } from '../roles/educt-roles.test-fixture'
import {
  EDUCT_MEMORY_SERVER,
  EDUCT_MEMORY_SETTINGS,
  EDUCT_MEMORY_UNDO,
  eductMemoryHistoryFor,
  eductMemoryPersonOf,
  eductTurnMemoryPerson
} from './educt-memory-authors'

// The bots' folder, fixed: the memory methods find a bot's home by it, with no app around.
const BOTS_ROOT = vi.hoisted(() => '/home/me/.orca/bots')
vi.mock('../../bots/bot-home', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHome>()),
  botHomeFolder: (bot: { folder: string }) => `${BOTS_ROOT}/${bot.folder}`
}))

let dir: string
/** The history row of the last Tidy-up, as the bot's state names it. */
let tidied = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-memory-'))
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  resetEductChatOwners()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the memory methods read only the bot's id and folder.
const BOT = { id: 'b1', folder: 'scout' } as Bot
const FOLDER = botHomeFolder(BOT)
const MEMORY = join(FOLDER, 'MEMORY.md')
const OLD = '# Memory\n- 2026-11-01 owner fact\n'

/** Bot b1's MEMORY.md, its history and record as the host keeps them, and its chat `chat`. */
function botMemory() {
  const files = new Map([[MEMORY, OLD]])
  const fs = {
    readText: async (path: string) => files.get(path) ?? null,
    replaceText: async (path: string, expected: string, text: string) => {
      if (files.get(path) !== expected) {
        return false
      }
      files.set(path, text)
      return true
    },
    writeText: async (path: string, text: string) => {
      files.set(path, text)
      return true
    }
  }
  const stored = new Map<string, string>()
  const io = {
    read: async (botId: string) => stored.get(botId) ?? null,
    write: async (botId: string, text: string | null) => {
      void (text === null ? stored.delete(botId) : stored.set(botId, text))
    },
    bots: async () => [...stored.keys()]
  }
  const history = createBotMemoryHistory(io)
  const record = createBotMemoryRecord(fs, history)
  const context = createBotTurnContext(fs, undefined, undefined, undefined, record)
  context.launched(
    'chat',
    'b1',
    FOLDER,
    { soul: 'Be brief.', memory: OLD },
    true,
    HELD_BOT_RULES,
    false
  )
  const journal: AgentJournalRenderItem[] = []
  return {
    read: () => files.get(MEMORY) ?? '',
    write: (text: string) => files.set(MEMORY, text),
    record,
    /** The rows as a restarted host reads them from disk. */
    reopened: async () => {
      await history.settled()
      return createBotMemoryHistory(io).list('b1')
    },
    /** Turn `turnId` of chat `chat` ended, having written MEMORY.md. */
    turnEnded: async (turnId: string) => {
      journal.push({
        itemId: `i${journal.length}`,
        revision: 1,
        sequence: journal.length + 1,
        observedAt: 1,
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'remember' }] }
      })
      // The turn's own edit of MEMORY.md: since v1.4.313 upstream credits a chat's turn with a
      // memory change only when the turn shows the edit.
      journal.push({
        itemId: `i${journal.length}`,
        revision: 1,
        sequence: journal.length + 1,
        observedAt: 1,
        body: {
          kind: 'diff',
          path: MEMORY,
          patch: {
            head: '--- MEMORY.md\n+++ MEMORY.md\n',
            byteLength: 28,
            digest: 'd',
            truncated: false
          }
        }
      })
      context.turnEnded?.('chat', turnId, async () => ({ items: journal, openerIds: new Map() }))
      await record.after('b1', async () => undefined)
    }
  }
}

/** A call on the memory methods from `deviceId` (none: the server's own window). */
function callFrom(deviceId: string | undefined, record: ReturnType<typeof botMemory>['record']) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the memory methods read only the caller and runtime.bots.
  return {
    caller: deviceId ? { kind: 'paired-device', deviceId } : { kind: 'desktop' },
    ...(deviceId ? { pairedDeviceId: deviceId } : {}),
    runtime: {
      bots: { assertEnabled: () => {}, enabled: () => true, list: () => [BOT], memory: record },
      // The Tidy-up summary the app shows is row `tidied`'s.
      lookAround: { get: () => ({ tidyUp: { runs: [], last: { rowId: tidied } } }) },
      notifyBotsChanged: () => {}
    }
  } as unknown as RpcContext
}

function method(name: string) {
  const found = [...BOT_MEMORY_METHODS, ...BOT_TIDY_UP_METHODS].find((entry) => entry.name === name)
  if (!found) {
    throw new Error(`no method ${name}`)
  }
  return (params: Record<string, unknown>, context: RpcContext) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each test passes its method's own params.
    found.handler(params as never, context)
}

const bys = (rows: readonly BotMemoryHistoryRow[]) => rows.map(({ by }) => by)

describe('Educt memory: who asked for each change', () => {
  it("keeps the person who asked for a chat's turn on its row, and nothing in MEMORY.md", async () => {
    const { devices } = await eductRolesServer(dir)
    serveChats({
      chat: {
        turns: [
          { turnId: 't1', opener: { deviceId: devices.ana!, person: 'ana' } },
          { turnId: 't2', opener: null }
        ]
      }
    })
    const memory = botMemory()
    memory.write('# Memory\n- 2026-11-06 releases go out Tuesdays\n- 2026-11-01 owner fact\n')
    await memory.turnEnded('t1')
    memory.write(
      '# Memory\n- 2026-11-07 standup at nine\n- 2026-11-06 releases go out Tuesdays\n- 2026-11-01 owner fact\n'
    )
    await memory.turnEnded('t2')
    const ana = { person: { id: 'ana', name: 'Ana' } }
    expect(bys(await memory.reopened())).toEqual([
      { kind: 'chat', sessionId: 'chat', source: null },
      { kind: 'chat', sessionId: 'chat', source: null, ...ana }
    ])
    // The bot reads the fact as everyone's: no source on its line.
    expect(memory.read()).not.toContain('Ana')
  })

  it('keeps who edited, forgot or undid in Settings, and no one from the server window', async () => {
    const { devices } = await eductRolesServer(dir)
    const memory = botMemory()
    const ana = callFrom(devices.ana, memory.record)
    await method('bots.memory.edit')({ botId: 'b1', text: 'deploys on Fridays' }, ana)
    await method('bots.memory.forget')({ botId: 'b1', fact: 'owner fact' }, ana)
    const [forgot, added] = await memory.record.history('b1')
    await method('bots.memory.undo')({ botId: 'b1', id: forgot!.id }, ana)
    // The Tidy-up summary's Undo is an Undo too.
    tidied = added!.id
    await method('bots.tidyUp.undo')({ botId: 'b1', rowId: added!.id }, ana)
    await method('bots.memory.edit')(
      { botId: 'b1', text: 'standup at nine' },
      callFrom(undefined, memory.record)
    )
    const person = { id: 'ana', name: 'Ana' }
    expect(bys(await memory.reopened())).toEqual([
      { kind: 'owner' },
      { kind: 'undo', of: added!.id, person },
      { kind: 'undo', of: forgot!.id, person },
      { kind: 'owner', person },
      { kind: 'owner', person }
    ])
  })

  it("names the person in the history the app gets, in the app's own words", async () => {
    const { devices } = await eductRolesServer(dir)
    loadEductChatOwners(dir)
    eductRecordChatOwner('ana-chat', 'ana')
    const person = { id: 'ana', name: 'Ana' }
    const row = (by: Record<string, unknown>, chat: string | null = null) => ({
      id: 'r',
      at: 1,
      by,
      change: { added: [], removed: [] },
      undoable: true,
      chat
    })
    const rows = [
      row({ kind: 'chat', sessionId: 'chat', source: null, person }, 'Main'),
      row({ kind: 'chat', sessionId: 'chat', source: 'Slack, Dana', person }, 'Main'),
      row({ kind: 'owner', person }),
      row({ kind: 'undo', of: 'x', person }),
      row({ kind: 'owner' }),
      row({ kind: 'kept', sessionId: 'chat' }, 'Main'),
      row({ kind: 'chat', sessionId: 'ana-chat', source: null, person }, 'Segredo'),
      row({ kind: 'kept', sessionId: 'ana-chat' }, 'Segredo')
    ]
    const history = (pairedDeviceId?: string) =>
      eductAfterResult(
        { method: { name: 'bots.memory.history' }, params: {} },
        pairedDeviceId ? { pairedDeviceId } : {},
        { rows }
      )
    const fromAna = { kind: 'chat', sessionId: '', source: 'Ana' }
    const anaChat = { kind: 'chat', sessionId: 'ana-chat', source: 'Ana', person }
    expect(history(devices.bia)).toEqual({
      rows: [
        row({ kind: 'chat', sessionId: 'chat', source: 'Ana', person }, 'Main'),
        rows[1],
        row(fromAna, EDUCT_MEMORY_SETTINGS),
        row(fromAna, EDUCT_MEMORY_UNDO),
        // The server's own window, not "You".
        row({ kind: 'chat', sessionId: '', source: EDUCT_MEMORY_SERVER }, EDUCT_MEMORY_SETTINGS),
        rows[5],
        // Ana's private chat: its title stays hers, whoever made the row.
        row(anaChat, null),
        row({ kind: 'kept', sessionId: 'ana-chat' }, null)
      ]
    })
    // Ana sees her chat's title; the server's window keeps "You" for its own change.
    const [anas, windows] = [history(devices.ana), history()].map((answer) =>
      typeof answer === 'object' &&
      answer !== null &&
      'rows' in answer &&
      Array.isArray(answer.rows)
        ? answer.rows
        : []
    )
    expect([anas?.[6], windows?.[4]]).toEqual([row(anaChat, 'Segredo'), rows[4]])
    // Rows with no one named, and an answer with no rows, pass as they are.
    const listed = eductMemoryHistoryFor(undefined, { rows })
    const passed =
      typeof listed === 'object' &&
      listed !== null &&
      'rows' in listed &&
      Array.isArray(listed.rows)
        ? listed.rows
        : []
    expect([passed[4] === rows[4], passed[5] === rows[5]]).toEqual([true, true])
    const plain = { other: true }
    expect(eductMemoryHistoryFor(devices.bia, plain)).toBe(plain)
  })

  it('names no one without users, without a chat host, or when the chat cannot be read', async () => {
    const { devices } = await eductRolesServer(dir, false)
    expect(
      eductMemoryPersonOf({ caller: { kind: 'paired-device', deviceId: devices.ana! } })
    ).toEqual({})
    expect(await eductTurnMemoryPerson('chat', 't1')).toEqual({})
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the read touches only journalReads.
    const failing = {
      journalReads: async () => {
        throw new Error('gone')
      }
    } as unknown as StructuredAgentSessionHost
    setStructuredAgentSessionHost(failing)
    expect(await eductTurnMemoryPerson('chat', 't1')).toEqual({})
  })
})
