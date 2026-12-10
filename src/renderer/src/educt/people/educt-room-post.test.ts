// Educt fork: a room post as the Educt app draws it.
import { expect, it } from 'vitest'
import { eductRoomPostRow } from './educt-room-post'

it("takes the server's name prefix out of another person's post and tags it with them", () => {
  expect(
    eductRoomPostRow({
      author: { kind: 'owner', person: { id: 'ana', name: 'Ana' } },
      text: 'Ana: oi'
    })
  ).toEqual({
    blocks: [{ type: 'text', text: 'oi' }],
    typist: { name: 'Ana', accountId: 'educt:ana', own: false }
  })
})

it("tags the viewer's own post, which comes without the prefix", () => {
  expect(
    eductRoomPostRow({ author: { kind: 'owner', person: { id: 'bia', name: 'Bia' } }, text: 'oi' })
  ).toEqual({
    blocks: [{ type: 'text', text: 'oi' }],
    typist: { name: 'Bia', accountId: 'educt:bia', own: false }
  })
})

it('draws a post with no person as upstream does', () => {
  expect(eductRoomPostRow({ author: { kind: 'owner' }, text: 'Ana: oi' })).toEqual({
    blocks: [{ type: 'text', text: 'Ana: oi' }]
  })
})
