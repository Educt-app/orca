// Educt fork: `bots.educt.me` through upstream's dispatcher, as each device asks it.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { RpcDispatcher } from '../../runtime/rpc/dispatcher'
import { ALL_RPC_METHODS } from '../../runtime/rpc/methods/rpc-method-registry'
import { resetEductAudit } from '../audit/educt-audit.test-fixture'
import { eductRolesServer } from '../roles/educt-roles.test-fixture'

let dir: string
let rpc: RpcDispatcher

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-me-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rpc = new RpcDispatcher({ runtime: new OrcaRuntimeService(null), methods: ALL_RPC_METHODS })
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

async function meOf(deviceId: string | undefined): Promise<unknown> {
  const response = await rpc.dispatch(
    { id: 'r', authToken: '', method: 'bots.educt.me' },
    deviceId ? { pairedDeviceId: deviceId } : {}
  )
  return response.ok ? response.result : response
}

it("names each device's person, a reader included", async () => {
  const { devices } = await eductRolesServer(dir)
  expect(await meOf(devices.ana)).toEqual({
    me: { id: 'ana', name: 'Ana', role: 'member', accountId: 'educt:ana' }
  })
  expect(await meOf(devices.rui)).toEqual({
    me: { id: 'rui', name: 'Rui', role: 'reader', accountId: 'educt:rui' }
  })
})

it("is no one for the server's own window and while users are off", async () => {
  const { devices } = await eductRolesServer(dir, false)
  expect(await meOf(devices.ana)).toEqual({ me: null })
  expect(await meOf(undefined)).toEqual({ me: null })
})
