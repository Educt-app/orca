// Educt fork: a room post as the Educt app draws it.
import { expect, it } from 'vitest'
import { eductRoomPostRow } from './educt-room-post'

const ANA = { kind: 'owner' as const, person: { id: 'ana', name: 'Ana' } }
const MINE: ReadonlySet<string> = new Set(['educt:bia'])

it("takes the server's name prefix out of another person's post and tags it with them", () => {
  expect(eductRoomPostRow({ author: ANA, text: 'Ana: oi' }, MINE)).toEqual({
    blocks: [{ type: 'text', text: 'oi' }],
    typist: { name: 'Ana', accountId: 'educt:ana', own: false }
  })
})

it("keeps the viewer's own post whole, even when it starts with their name", () => {
  const own = { kind: 'owner' as const, person: { id: 'bia', name: 'Bia' } }
  expect(eductRoomPostRow({ author: own, text: 'Bia: revisa o texto' }, MINE).blocks).toEqual([
    { type: 'text', text: 'Bia: revisa o texto' }
  ])
})

it('draws a post with no person as upstream does', () => {
  expect(eductRoomPostRow({ author: { kind: 'owner' }, text: 'Ana: oi' }, MINE)).toEqual({
    blocks: [{ type: 'text', text: 'Ana: oi' }]
  })
})
