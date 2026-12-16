import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { RpcContext } from '../../runtime/rpc/core'
import {
  itemMarksChange,
  itemMarksOf,
  itemsClearedOf,
  itemsSeenOf,
  itemsViewerOf,
  markItemsSeen,
  ownerActor
} from '../../runtime/rpc/methods/bots-items-owner-person'
import { eductAfterResult } from '../educt-results'
import { eductBotsWithOwnMarks } from './educt-item-marks'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-marks-'))
})

afterEach(() => {
  removeTreeSync(dir)
})

/** Bot b1 as the host keeps it, with the owner's seen mark at 7; `update` saves as the host does. */
function botsHost(fields: Partial<Bot> = {}) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the marks read only the bot's id and mark fields.
  let saved = { id: 'b1', itemsSeen: 7, ...fields } as Bot
  return {
    saved: () => saved,
    bots: {
      list: () => [saved],
      assertEnabled: () => {},
      update: async (_botId: string, change: (bot: Bot) => Partial<Bot> | null) => {
        saved = { ...saved, ...change(saved) }
        return saved
      }
    }
  }
}

/** A call from `deviceId` (none: the server's own window) on the host's bots. */
function callFrom(deviceId: string | undefined, bots: ReturnType<typeof botsHost>['bots']) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the marks read only the caller, its device and runtime.bots.
  return {
    caller: deviceId ? { kind: 'paired-device', deviceId } : { kind: 'desktop' },
    ...(deviceId ? { pairedDeviceId: deviceId } : {}),
    runtime: { bots }
  } as unknown as RpcContext
}

describe('Educt read marks per person', () => {
  it("moves each person's own seen mark, and leaves the owner's where it was", async () => {
    const { devices } = await eductRolesServer(dir)
    const host = botsHost()
    const ana = callFrom(devices.ana, host.bots)
    expect(await markItemsSeen(ana, 'b1', 12)).toBe('e12')
    // An older mark never moves it back.
    expect(await markItemsSeen(ana, 'b1', 3)).toBe('e12')
    const seen = [ana, callFrom(devices.bia, host.bots), callFrom(undefined, host.bots)].map(
      (call) => itemsSeenOf(call, host.saved())
    )
    expect(seen).toEqual([12, 0, 7])
    expect(host.saved().itemsSeenBy).toEqual({ 'educt:ana': 12 })
  })

  it("keeps each person's Activity marks apart from the owner's and the others'", async () => {
    const { devices } = await eductRolesServer(dir)
    const host = botsHost({ itemActivityMarks: { u1: { seen: 1 } } })
    const ana = callFrom(devices.ana, host.bots)
    // Her marks and her clear of every item through event 9, as upstream's mark call saves them.
    await host.bots.update(
      'b1',
      (bot) => itemMarksChange(ana, bot, { u2: { cleared: 4 } }, 9) ?? {}
    )
    const calls = [ana, callFrom(devices.bia, host.bots), callFrom(undefined, host.bots)]
    expect(calls.map((call) => itemMarksOf(call, host.saved()))).toEqual([
      { u2: { cleared: 4 } },
      {},
      { u1: { seen: 1 } }
    ])
    expect(calls.map((call) => itemsClearedOf(call, host.saved()))).toEqual([9, 0, 0])
    expect(host.saved().itemsClearedBy).toEqual({ 'educt:ana': 9 })
  })

  it('makes the person the author of what they do on an item, and its viewer', async () => {
    const { devices } = await eductRolesServer(dir)
    const { bots } = botsHost()
    const ana = callFrom(devices.ana, bots)
    expect(ownerActor(ana)).toEqual({
      kind: 'owner',
      device: devices.ana,
      person: { accountId: 'educt:ana', name: 'Ana' }
    })
    expect([itemsViewerOf(ana), itemsViewerOf(callFrom(undefined, bots))]).toEqual([
      'educt:ana',
      ''
    ])
    expect(ownerActor(callFrom(undefined, bots))).toEqual({ kind: 'owner' })
  })

  it("reads the owner's marks with users off, as upstream does", async () => {
    const { devices } = await eductRolesServer(dir, false)
    const host = botsHost()
    const call = callFrom(devices.ana, host.bots)
    expect([itemsSeenOf(call, host.saved()), itemsViewerOf(call)]).toEqual([7, ''])
  })

  it("lists each person's bots with their own marks, and no one else's", async () => {
    const { devices, as } = await eductRolesServer(dir)
    // An answer with no bots passes as it is.
    const plain = { botsEnabled: false }
    expect(eductBotsWithOwnMarks(as('ana'), plain)).toBe(plain)
    const listed = {
      bots: [
        {
          id: 'b1',
          itemsSeen: 7,
          itemActivityMarks: { u1: { seen: 1 } },
          itemsCleared: 5,
          itemsSeenBy: { 'educt:ana': 12, 'educt:bia': 3 },
          itemActivityMarksBy: { 'educt:ana': { u2: { seen: 2 } } },
          itemsClearedBy: { 'educt:ana': 9 }
        }
      ],
      botsEnabled: true
    }
    const list = (pairedDeviceId?: string) =>
      eductAfterResult(
        { method: { name: 'bots.list' }, params: {} },
        pairedDeviceId ? { pairedDeviceId } : {},
        listed
      )
    expect([list(devices.ana), list(devices.rui), list()]).toEqual([
      {
        bots: [
          { id: 'b1', itemsSeen: 12, itemsCleared: 9, itemActivityMarks: { u2: { seen: 2 } } }
        ],
        botsEnabled: true
      },
      { bots: [{ id: 'b1', itemActivityMarks: {} }], botsEnabled: true },
      listed
    ])
    const answered = ['bots.update', 'bots.create'].map((name) =>
      eductAfterResult(
        { method: { name }, params: {} },
        { pairedDeviceId: devices.ana },
        { bot: listed.bots[0] }
      )
    )
    const own = {
      bot: { id: 'b1', itemsSeen: 12, itemsCleared: 9, itemActivityMarks: { u2: { seen: 2 } } }
    }
    expect(answered).toEqual([own, own])
    expect(list(devices.bia)).toEqual({
      bots: [{ id: 'b1', itemsSeen: 3, itemActivityMarks: {} }],
      botsEnabled: true
    })
    // The roster's entries are not bots' records: no marks are added to them.
    const roster = { bots: [{ id: 'b1', name: 'Bot' }] }
    const rostered = eductAfterResult(
      { method: { name: 'bots.roster' }, params: {} },
      { pairedDeviceId: devices.bia },
      roster
    )
    expect(rostered).toEqual(roster)
  })
})
