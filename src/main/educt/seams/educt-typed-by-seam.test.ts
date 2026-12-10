// Educt fork: upstream's typedByOf with educt-users.json on. A message typed on a device bound to a
// person names that person, not the account the device claims; with users off it names the claim.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { typedByOf } from '../../runtime/rpc/callers/rpc-caller-typed-by'
import type { PairedDeviceTypist } from '../../runtime/rpc/server/pairing/device-entry'
import { setEductAuditTarget } from '../audit/educt-audit'
import { eductServerWithAna } from '../users/educt-test-server.test-fixture'

// The account the paired desktop claims, signed in on its own computer.
const CLAIM: PairedDeviceTypist = { id: 'acct-sam', name: 'Sam', computer: 'iMac' }
const runtime = {
  pairedDeviceAccount: () => CLAIM,
  getConnectorCloud: () => ({ signedInAccount: () => 'acct-owner' })
}

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-typed-by-seam-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  setEductAuditTarget(null)
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

describe('Educt seam: where a message was typed', () => {
  it('names the person the device is bound to, keeping the computer it claims', async () => {
    const { deviceId, caller } = await eductServerWithAna(dir)
    expect(typedByOf({ caller, runtime })).toEqual({
      by: 'device',
      deviceId,
      account: 'Ana',
      accountId: 'educt:ana',
      own: false,
      computer: 'iMac'
    })
  })

  it('names the account the device claims while users are off, as upstream does', async () => {
    const { deviceId, caller } = await eductServerWithAna(dir, false)
    expect(typedByOf({ caller, runtime })).toEqual({
      by: 'device',
      deviceId,
      account: 'Sam',
      accountId: 'acct-sam',
      own: false,
      computer: 'iMac'
    })
  })
})
