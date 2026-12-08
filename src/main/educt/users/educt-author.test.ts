import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { BotGroupRemoteMember } from '../../../shared/bots/bot-group'
import { botGroupPostLabel } from '../../bots/bot-group-post-label'
import { remoteAsksFor } from '../../bots/bot-group-remote-question'
import { botStructuredSessionWiring } from '../../bots/bot-structured-session-wiring'
import { NO_BOT_CHAT_JOURNAL } from '../../bots/bot-turn-rows'
import { setEductAuditTarget } from '../audit/educt-audit'
import { eductAuthorLine, eductStampedFirstMessage, eductWithAuthorLine } from './educt-author'
import { eductServerWithAna } from './educt-test-server.test-fixture'

type WiringDeps = Parameters<typeof botStructuredSessionWiring>[0]

// Only the parts a person's message note reads; the rest of the wiring is never called here.
function fake<T>(value: Partial<T>): T {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double for the members the mentions hook never reaches.
  return value as T
}

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-author-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  setEductAuditTarget(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

/** A message as the server stamps it when a device bound to `userId` sends it. */
function typed(deviceId: string, text: string, userId = 'ana'): AgentJournalMessageItem {
  return {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text }],
    typedBy: { by: 'device', deviceId, account: 'Other name', accountId: `educt:${userId}` }
  }
}

describe('Educt author of a message', () => {
  it("names the person of a bound device to the agent, by the server's stamp and the binding", async () => {
    const { deviceId } = await eductServerWithAna(dir)
    const line = eductAuthorLine(typed(deviceId, 'oi').typedBy)
    expect(line).toContain('this message is from "Ana" (Educt user "ana", role member)')
    expect(eductAuthorLine({ by: 'host' })).toBeNull()
    expect(eductAuthorLine({ by: 'agent', deviceId })).toBeNull()
    expect(eductAuthorLine(typed('unbound', 'oi').typedBy)).toBeNull()
    // Stamped for someone else: the device was bound to another person since (a queued message).
    expect(eductAuthorLine(typed(deviceId, 'oi', 'bia').typedBy)).toBeNull()
    // A queued batch ("send all") keeps only its first card's device: upstream heads each card.
    expect(eductAuthorLine({ by: 'device', deviceId, own: false })).toBeNull()
    const failing = eductWithAuthorLine(() => Promise.reject(new Error('mentions failed')))
    expect(await failing('s1', typed(deviceId, 'oi'))).toBe(line)
  })

  it("rides with every person's message through the bots' session wiring", async () => {
    const { deviceId } = await eductServerWithAna(dir)
    const wiring = botStructuredSessionWiring({
      store: () => fake<ReturnType<WiringDeps['store']>>({ getBots: () => [], getRepos: () => [] }),
      bots: fake<WiringDeps['bots']>({}),
      chats: NO_BOT_CHAT_JOURNAL,
      work: fake<WiringDeps['work']>({}),
      lookAround: fake<WiringDeps['lookAround']>({}),
      turnReplied: () => {}
    })
    const note = await wiring.turnContext.mentions?.(
      's1',
      typed(deviceId, 'quem está falando comigo?')
    )
    expect(note).toBe(eductAuthorLine(typed(deviceId, 'x').typedBy))
    expect(note).toContain('"Ana"')
  })

  it("stamps a new chat's first message with who typed it, as every later send is", () => {
    const first = { clientMessageId: 'm1', body: { kind: 'message', text: 'oi' } }
    const typedBy = { by: 'device' as const, deviceId: 'd1' }
    expect(eductStampedFirstMessage(first, typedBy)).toEqual({
      clientMessageId: 'm1',
      body: { kind: 'message', text: 'oi', typedBy }
    })
    expect(eductStampedFirstMessage(first, undefined)).toBe(first)
  })

  it('adds nothing while users are off', async () => {
    const { deviceId } = await eductServerWithAna(dir, false)
    expect(eductAuthorLine(typed(deviceId, 'oi').typedBy)).toBeNull()
  })

  it("names a room post's person in the member's turn", () => {
    const person = { id: 'ana', name: 'Ana' }
    expect(botGroupPostLabel({ author: { kind: 'owner', person } })).toBe(
      'Original human instruction from "Ana"'
    )
    expect(botGroupPostLabel({ author: { kind: 'owner' } })).toBe('Original human instruction')
    // A member on another computer is told the same.
    const remote = fake<BotGroupRemoteMember>({ environmentId: 'env', botId: 'rb', name: 'Longe' })
    const asked = remoteAsksFor(
      { remoteMembers: [remote] },
      ['remote:env:rb'],
      [],
      new Map(),
      { id: 'p1', text: 'revisa o PR', person },
      'Sala'
    )
    expect([...(asked?.bodies.values() ?? [])].join('')).toContain(
      'Original human instruction from "Ana" (room message p1)'
    )
  })
})
