import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import type { BotGroupMessage } from '../../../shared/bots/bot-group'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'
import { eductRoomPostJoins, setEductRoomPosts, type EductRoomPosts } from './educt-room-store'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-room-store-'))
})

afterEach(() => {
  setEductRoomPosts(null)
  removeTreeSync(dir)
})

/** A room line by `person` (none: the server's own window), or one a hand-off chain began at `root`. */
function post(id: string, person?: string, rootRequestId?: string): BotGroupMessage {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rule reads only the author and the chain's root.
  return {
    id,
    author: { kind: 'owner', ...(person ? { person: { id: person, name: person } } : {}) },
    ...(rootRequestId ? { rootRequestId } : {})
  } as BotGroupMessage
}

function roomWith(...posts: BotGroupMessage[]): void {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rule only looks a post up by id.
  setEductRoomPosts({
    message: (id: string) => posts.find((entry) => entry.id === id) ?? null
  } as EductRoomPosts)
}

describe('eductRoomPostJoins', () => {
  it("lets only the turn's own asker join it, with users on", async () => {
    await eductRolesServer(dir)
    const opening = post('p1', 'ana')
    expect(eductRoomPostJoins(opening, post('p2', 'ana'))).toBe(true)
    expect(eductRoomPostJoins(opening, post('p3', 'bia'))).toBe(false)
    // The server's own window is no person: it waits, and nothing joins a turn it asked for.
    expect(eductRoomPostJoins(opening, post('p4'))).toBe(false)
    expect(eductRoomPostJoins(post('p5'), post('p6'))).toBe(false)
  })

  it('reads who asked from the post a chain of hand-offs began at', async () => {
    await eductRolesServer(dir)
    const root = post('p1', 'ana')
    roomWith(root)
    const handed = post('p2', 'bia', 'p1')
    expect(eductRoomPostJoins(handed, post('p3', 'ana'))).toBe(true)
    expect(eductRoomPostJoins(handed, post('p4', 'bia'))).toBe(false)
  })

  it('joins as upstream does with users off', async () => {
    await eductRolesServer(dir, false)
    expect(eductRoomPostJoins(post('p1', 'ana'), post('p2', 'bia'))).toBe(true)
    expect(eductRoomPostJoins(post('p1'), post('p2'))).toBe(true)
  })
})
