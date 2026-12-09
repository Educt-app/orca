import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

// Each folder call waits for the test to answer it; the host's notices go to `notice`.
const calls: { method: string; answer: (value: unknown) => void }[] = []
let notice: (() => void) | null = null
vi.mock('@/lib/bot-hosts', () => ({
  callBotRpc: (_host: unknown, method: string) =>
    new Promise((answer) => calls.push({ method, answer }))
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: (listener: () => void) => {
    notice = listener
    return () => {
      notice = null
    }
  }
}))
vi.mock('sonner', () => ({ toast: { error: () => {} } }))
vi.mock('@/components/bots/bot-presentation', () => ({ botErrorMessage: String }))

const { callEductFolders, eductHostFolders, resetEductHostFolders, watchEductHostFolders } =
  await import('./bot-folder-catalog')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test host id, as the app keys them.
const SERVER = 'runtime:server' as ExecutionHostId
const answer = (names: string[]) => ({
  folders: names.map((name) => ({ id: name, name })),
  places: {},
  machine: 'servidor'
})
const names = () => eductHostFolders(SERVER)?.folders.map(({ name }) => name)
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  calls.length = 0
  resetEductHostFolders()
})

afterEach(() => {
  notice = null
})

describe('Educt folders on each host, as the app keeps them', () => {
  it("never lets a read started before a change overwrite the change's answer", async () => {
    const stop = watchEductHostFolders([SERVER])
    expect(calls.map(({ method }) => method)).toEqual(['bots.folders.list'])
    // Someone makes a folder while the first read is out.
    const made = callEductFolders(SERVER, 'create', { name: 'Produto' })
    calls[1]!.answer(answer(['Produto']))
    await made
    calls[0]!.answer(answer([]))
    await settle()
    expect(names()).toEqual(['Produto'])
    stop()
  })

  it('reads again, once the running read ends, when the host says something changed', async () => {
    const stop = watchEductHostFolders([SERVER])
    notice?.()
    // One read at a time: the notice waits for the running one.
    expect(calls).toHaveLength(1)
    calls[0]!.answer(answer(['Velha']))
    await settle()
    expect(calls).toHaveLength(2)
    calls[1]!.answer(answer(['Nova']))
    await settle()
    expect(names()).toEqual(['Nova'])
    stop()
  })

  it('asks a host that had no answer again, and keeps the last answer when a read fails', async () => {
    const first = watchEductHostFolders([SERVER])
    calls[0]!.answer(Promise.reject(new Error('offline')))
    await settle()
    expect(eductHostFolders(SERVER)).toBeUndefined()
    first()
    const second = watchEductHostFolders([SERVER])
    expect(calls).toHaveLength(2)
    calls[1]!.answer(answer(['Produto']))
    await settle()
    // Answered once, it isn't asked on every watch, only on its notices.
    second()
    watchEductHostFolders([SERVER])()
    expect([calls.length, names()]).toEqual([2, ['Produto']])
  })
})
