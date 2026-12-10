// @vitest-environment happy-dom
// Educt fork: who this app is on each bot host, and the "You" the screens draw from it.
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

const call = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: call }))
vi.mock('@/lib/bot-hosts', () => ({ botHostTarget: (hostId: string) => ({ hostId }) }))
vi.mock('@/store', () => ({
  useAppStore: (
    pick: (state: { orcaProfileAuthStatus: { cloud: { userId: string } } }) => unknown
  ) => pick({ orcaProfileAuthStatus: { cloud: { userId: 'cloud-1' } } })
}))

const {
  resetEductMeForTests,
  useEductMeOn,
  useEductMyAccounts,
  useEductOtherTypist,
  useEductViewerAccount
} = await import('./educt-me')

const SERVER: ExecutionHostId = 'runtime:server'
const OFFICIAL: ExecutionHostId = 'runtime:official'
const seen: string[][] = []

function Probe({ hostIds }: { hostIds: readonly ExecutionHostId[] }): null {
  useEductMeOn(hostIds)
  const mine = useEductMyAccounts()
  const other = useEductOtherTypist({ name: 'Ana', accountId: 'educt:ana' })
  const own = useEductOtherTypist({ name: 'Bia', accountId: 'educt:bia' })
  const yours = useEductViewerAccount({
    kind: 'owner',
    person: { accountId: 'educt:bia', name: 'Bia' }
  })
  const theirs = useEductViewerAccount({
    kind: 'owner',
    person: { accountId: 'educt:ana', name: 'Ana' }
  })
  seen.push([
    [...mine].join(','),
    other?.name ?? '-',
    own?.name ?? '-',
    String(yours),
    String(theirs)
  ])
  return null
}

beforeEach(() => {
  seen.length = 0
  call.mockReset()
  resetEductMeForTests()
})

afterEach(() => cleanup())

it("knows this app's person on a fork's server, and draws their own as yours", async () => {
  call.mockResolvedValue({ me: { id: 'bia', name: 'Bia', role: 'member', accountId: 'educt:bia' } })
  render(<Probe hostIds={[SERVER]} />)
  await waitFor(() =>
    expect(seen.at(-1)).toEqual(['educt:bia', 'Ana', '-', 'educt:bia', 'cloud-1'])
  )
  expect(call).toHaveBeenCalledWith({ hostId: SERVER }, 'bots.educt.me')
})

it('is no one on a host without the method, and asks it once', async () => {
  call.mockRejectedValue(
    new RuntimeRpcCallError({
      id: 'r',
      ok: false,
      error: { code: 'method_not_found', message: 'Unknown method' },
      _meta: { runtimeId: 'official' }
    })
  )
  const view = render(<Probe hostIds={[OFFICIAL]} />)
  await waitFor(() => expect(call).toHaveBeenCalledOnce())
  view.rerender(<Probe hostIds={[OFFICIAL]} />)
  expect(seen.at(-1)).toEqual(['', 'Ana', 'Bia', 'cloud-1', 'cloud-1'])
  expect(call).toHaveBeenCalledOnce()
})
