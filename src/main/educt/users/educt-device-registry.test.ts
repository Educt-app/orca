import { chmodSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { livePushTargets } from '../../runtime/push/push-target-registry'
import { createEductDeviceRegistry } from './educt-device-registry'
import { eductTypedByOf } from './educt-typed-by'
import {
  eductParentsIn,
  eductUserOfDevice,
  eductUsersPath,
  type EductUsersFile
} from './educt-users-file'

const KEY = Buffer.alloc(32, 1).toString('base64')
const ANA = { id: 'ana', name: 'Ana', role: 'member' as const }
// 2100-01-01: a registration that never expires during the test.
const FAR_FUTURE = 4_102_444_800_000

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-users-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

// Rename, as the admin script does: the reader notices a new file even within the same millisecond.
function writeUsers(contents: EductUsersFile | string): void {
  const path = eductUsersPath(dir)
  writeFileSync(`${path}.tmp`, typeof contents === 'string' ? contents : JSON.stringify(contents))
  renameSync(`${path}.tmp`, path)
}

function users(devices: Record<string, string>): EductUsersFile {
  return { users: [ANA], devices }
}

function pairDesktop(registry: ReturnType<typeof createEductDeviceRegistry>) {
  const desktop = registry.addDevice('Desktop', 'runtime')
  registry.updateLastSeen(desktop.deviceId)
  const principal = {
    deviceId: desktop.deviceId,
    credentialRevision: 0,
    deviceToken: desktop.token
  }
  return { desktop, principal }
}

describe('Educt device registry', () => {
  it('acts as upstream when the server starts without educt-users.json', () => {
    const registry = createEductDeviceRegistry(dir)
    const { desktop } = pairDesktop(registry)
    expect(registry.validateToken(desktop.token)?.deviceId).toBe(desktop.deviceId)
    expect(eductTypedByOf(desktop.deviceId, null)).toBeNull()
  })

  it('turns users on when the file appears, refusing an unbound device on every check', async () => {
    const registry = createEductDeviceRegistry(dir)
    const { desktop, principal } = pairDesktop(registry)
    const keyed = registry.forkDeviceKey(desktop.deviceId, KEY, 'Browser')
    writeUsers(users({}))
    await registry.refreshUsers()

    expect(registry.validateToken(desktop.token)).toBeNull()
    expect(registry.lookupDeviceKey(keyed.deviceId)).toEqual({ kind: 'refused' })
    expect(registry.resolveAuthenticatedPrincipal(principal)).toBeNull()
  })

  it('admits a bound device and its key fork, and refuses them once unbound', async () => {
    const registry = createEductDeviceRegistry(dir)
    const { desktop, principal } = pairDesktop(registry)
    const keyed = registry.forkDeviceKey(desktop.deviceId, KEY, 'Browser')
    writeUsers(users({ [desktop.deviceId]: 'ana' }))
    await registry.refreshUsers()

    expect(registry.validateToken(desktop.token)?.deviceId).toBe(desktop.deviceId)
    expect(registry.lookupDeviceKey(keyed.deviceId).kind).toBe('found')
    expect(registry.resolveAuthenticatedPrincipal(principal)?.deviceId).toBe(desktop.deviceId)
    expect(registry.userOf(keyed.deviceId)?.id).toBe('ana')

    writeUsers(users({}))
    await registry.refreshUsers()
    expect(registry.resolveAuthenticatedPrincipal(principal)).toBeNull()
    expect(registry.lookupDeviceKey(keyed.deviceId)).toEqual({ kind: 'refused' })
  })

  it('keeps the last valid file through an invalid edit and a missing file', async () => {
    const registry = createEductDeviceRegistry(dir)
    const { desktop, principal } = pairDesktop(registry)
    writeUsers(users({ [desktop.deviceId]: 'ana' }))
    await registry.refreshUsers()

    writeUsers('{ "users": [')
    await registry.refreshUsers()
    expect(registry.resolveAuthenticatedPrincipal(principal)?.deviceId).toBe(desktop.deviceId)

    rmSync(eductUsersPath(dir))
    await registry.refreshUsers()
    expect(registry.resolveAuthenticatedPrincipal(principal)?.deviceId).toBe(desktop.deviceId)

    writeUsers(users({}))
    await registry.refreshUsers()
    expect(registry.resolveAuthenticatedPrincipal(principal)).toBeNull()
  })

  // Throwing makes pairing report device_registry_unavailable: clients retry, never think they were revoked.
  it('does not start pairing with an invalid file', () => {
    writeUsers('{ "users": [')
    expect(() => createEductDeviceRegistry(dir)).toThrow(/is invalid/)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'does not start pairing with a file it cannot read',
    () => {
      writeUsers(users({}))
      chmodSync(eductUsersPath(dir), 0o000)
      try {
        expect(() => createEductDeviceRegistry(dir)).toThrow(/cannot read/)
      } finally {
        chmodSync(eductUsersPath(dir), 0o600)
      }
    }
  )

  it('reports devices that lose their person so their connections can close', async () => {
    const refused: string[][] = []
    const registry = createEductDeviceRegistry(dir, (deviceIds) => refused.push(deviceIds))
    const { desktop } = pairDesktop(registry)
    writeUsers(users({ [desktop.deviceId]: 'ana' }))
    await registry.refreshUsers()
    expect(refused).toEqual([])

    writeUsers(users({}))
    await registry.refreshUsers()
    expect(refused).toEqual([[desktop.deviceId]])
  })

  it('stamps messages from a bound device with the person from the file', async () => {
    const registry = createEductDeviceRegistry(dir)
    const { desktop } = pairDesktop(registry)
    writeUsers(users({ [desktop.deviceId]: 'ana' }))
    await registry.refreshUsers()

    expect(
      eductTypedByOf(desktop.deviceId, { id: 'claimed', name: 'Someone else', computer: 'iMac' })
    ).toEqual({
      by: 'device',
      deviceId: desktop.deviceId,
      account: 'Ana',
      accountId: 'educt:ana',
      own: false,
      computer: 'iMac'
    })
  })

  it('keeps a refused phone out of push targets without touching its registration', async () => {
    const registration = { registrationId: 'r1', filter: {}, expiresAt: FAR_FUTURE }
    const registry = createEductDeviceRegistry(dir)
    const phone = registry.addDevice('Phone', 'mobile')
    registry.updateLastSeen(phone.deviceId)
    registry.setPushRegistration(phone.deviceId, registration)
    const targets = () => livePushTargets(registry.listDevices(), 0).map((t) => t.deviceId)
    writeUsers(users({ [phone.deviceId]: 'ana' }))
    await registry.refreshUsers()
    expect(targets()).toEqual([phone.deviceId])

    writeUsers(users({}))
    await registry.refreshUsers()
    expect(targets()).toEqual([])
    const kept = registry.listDevices().find((device) => device.deviceId === phone.deviceId)
    expect(kept?.pushRegistration?.registrationId).toBe('r1')

    writeUsers(users({ [phone.deviceId]: 'ana' }))
    await registry.refreshUsers()
    expect(targets()).toEqual([phone.deviceId])
  })
})

describe('Educt device links', () => {
  const file = { users: [ANA], devices: { desktop: 'ana' } }
  const devices = [
    { deviceId: 'desktop', scope: 'runtime' },
    { deviceId: 'relayed-phone', scope: 'mobile', parentDeviceId: 'desktop' },
    { deviceId: 'phone-own-pairing', scope: 'runtime', createdByDeviceId: 'relayed-phone' },
    { deviceId: 'minted-in-terminal', scope: 'runtime', createdByDeviceId: 'desktop' }
  ]

  it("follows a relayed phone and the pairing it mints, not a device minted from a desktop's terminal", () => {
    const parentsOf = eductParentsIn(devices)
    expect(eductUserOfDevice(file, 'relayed-phone', parentsOf)?.id).toBe('ana')
    expect(eductUserOfDevice(file, 'phone-own-pairing', parentsOf)?.id).toBe('ana')
    expect(eductUserOfDevice(file, 'minted-in-terminal', parentsOf)).toBeNull()
  })
})
