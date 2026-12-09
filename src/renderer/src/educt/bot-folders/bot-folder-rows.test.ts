import { describe, expect, it } from 'vitest'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { EductHostFolders } from './bot-folder-catalog'
import { eductFolderRows, type EductFolderableEntry } from './bot-folder-rows'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test host ids, as the app keys them.
const SERVER = 'runtime:server' as ExecutionHostId
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: as above.
const LOCAL = 'local' as ExecutionHostId

const bot = (hostId: ExecutionHostId, id: string): EductFolderableEntry => ({
  kind: 'bot',
  id: `${hostId}/${id}`,
  bot: { id, hostId }
})
const room = (hostId: ExecutionHostId, id: string): EductFolderableEntry => ({
  kind: 'group',
  id: `${hostId}/${id}`,
  group: { id, hostId }
})

// The section's order: b1, b2, g1 and b9 on the server, then b3 on this computer, which has no folders.
const ENTRIES = [
  bot(SERVER, 'b1'),
  bot(SERVER, 'b2'),
  room(SERVER, 'g1'),
  bot(SERVER, 'b9'),
  bot(LOCAL, 'b3')
]
const HOSTS = new Map<ExecutionHostId, EductHostFolders>([
  [
    SERVER,
    {
      folders: [
        { id: 'f2', name: 'Zeta' },
        { id: 'f1', name: 'alfa' }
      ],
      // b9's folder is gone, and a bot no longer listed is still placed.
      places: { 'bot:b1': 'f1', 'group:g1': 'f2', 'bot:b9': 'f-gone', 'bot:b0': 'f1' },
      machine: 'servidor'
    }
  ]
])

const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id)

describe("Educt folders' rows in the Bots section", () => {
  it("lists each host's folders by name, each with its entries, then the entries in no folder", () => {
    const { rows, rootEntries } = eductFolderRows(ENTRIES, HOSTS, () => false)
    expect(ids(rows)).toEqual([
      `educt-folder:${SERVER}/f1`,
      `${SERVER}/b1`,
      `educt-folder:${SERVER}/f2`,
      `${SERVER}/g1`,
      `${SERVER}/b2`,
      `${SERVER}/b9`,
      `${LOCAL}/b3`
    ])
    expect(ids(rootEntries)).toEqual([`${SERVER}/b2`, `${SERVER}/b9`, `${LOCAL}/b3`])
    expect(rows[0]).toMatchObject({ kind: 'educt-folder', count: 1, open: true })
  })

  it('hides the entries of a folded folder, unless one of them must be revealed', () => {
    const folded = (key: string) => key === `${SERVER}/f1`
    const { rows } = eductFolderRows(ENTRIES, HOSTS, folded)
    expect(ids(rows).slice(0, 2)).toEqual([
      `educt-folder:${SERVER}/f1`,
      `educt-folder:${SERVER}/f2`
    ])
    expect(rows[0]).toMatchObject({ open: false, count: 1 })
    const revealed = eductFolderRows(ENTRIES, HOSTS, folded, `${SERVER}/b1`)
    expect(ids(revealed.rows).slice(0, 2)).toEqual([`educt-folder:${SERVER}/f1`, `${SERVER}/b1`])
  })

  it('leaves everything in place with no folders', () => {
    const { rows, rootEntries } = eductFolderRows(ENTRIES, new Map(), () => false)
    expect([ids(rows), ids(rootEntries)]).toEqual([ids(ENTRIES), ids(ENTRIES)])
  })
})
