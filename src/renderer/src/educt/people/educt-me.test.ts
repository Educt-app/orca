// Educt fork: reading `bots.educt.me`, and which failures mean no one there for good.
import { expect, it } from 'vitest'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { eductMeOf, eductMeRefusedForGood } from './educt-me'

function failure(code: string): RuntimeRpcCallError {
  return new RuntimeRpcCallError({
    id: 'r',
    ok: false,
    error: { code, message: code },
    _meta: { runtimeId: 'server' }
  })
}

it("reads this app's person, and no one from a partial answer", () => {
  const me = { id: 'bia', name: 'Bia', role: 'member', accountId: 'educt:bia' }
  expect(eductMeOf({ me })).toEqual(me)
  expect(eductMeOf({ me: null })).toBeNull()
  expect(eductMeOf({ me: { id: 'bia', name: 'Bia' } })).toBeNull()
})

it('takes a missing method or a refusal as no one for good, and asks again after anything else', () => {
  expect(eductMeRefusedForGood(failure('method_not_found'))).toBe(true)
  expect(eductMeRefusedForGood(failure('forbidden'))).toBe(true)
  expect(eductMeRefusedForGood(failure('runtime_unavailable'))).toBe(false)
  expect(eductMeRefusedForGood(new Error('socket closed'))).toBe(false)
})
