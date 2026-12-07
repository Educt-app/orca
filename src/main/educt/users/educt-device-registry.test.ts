import { mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { createEductDeviceRegistry } from './educt-device-registry'
import { eductTypedByOf } from './educt-typed-by'
import { eductUsersPath, type EductUsersFile } from './educt-users-file'

const KEY = Buffer.alloc(32, 1).toString('base64')
const ANA = { id: 'ana', name: 'Ana', role: 'member' as const }

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-users-'))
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

async function registryWithDesktop() {
  const registry = createEductDeviceRegistry(dir)
  await registry.refreshUsers()
  const desktop = registry.addDevice('Desktop', 'runtime')
  registry.updateLastSeen(desktop.deviceId)
  return { registry, desktop }
}

describe('Educt device registry', () => {
  it('acts as upstream when educt-users.json does not exist', async () => {
    const { registry, desktop } = await registryWithDesktop()
    expect(registry.validateToken(desktop.token)?.deviceId).toBe(desktop.deviceId)
    expect(eductTypedByOf(desktop.deviceId, null)).toBeNull()
  })

  it('refuses an unbound device on token, key and per-request checks', async () => {
    const { registry, desktop } = await registryWithDesktop()
    const keyed = registry.forkDeviceKey(desktop.deviceId, KEY, 'Browser')
    writeUsers(users({}))
    await registry.refreshUsers()

    expect(registry.validateToken(desktop.token)).toBeNull()
    expect(registry.lookupDeviceKey(keyed.deviceId)).toEqual({ kind: 'refused' })
    expect(
      registry.resolveAuthenticatedPrincipal({
        deviceId: desktop.deviceId,
        credentialRevision: 0,
        deviceToken: desktop.token
      })
    ).toBeNull()
  })

  it('admits a bound device and its key fork, and refuses them once unbound', async () => {
    const { registry, desktop } = await registryWithDesktop()
    const keyed = registry.forkDeviceKey(desktop.deviceId, KEY, 'Browser')
    writeUsers(users({ [desktop.deviceId]: 'ana' }))
    await registry.refreshUsers()
    const principal = {
      deviceId: desktop.deviceId,
      credentialRevision: 0,
      deviceToken: desktop.token
    }

    expect(registry.validateToken(desktop.token)?.deviceId).toBe(desktop.deviceId)
    expect(registry.lookupDeviceKey(keyed.deviceId).kind).toBe('found')
    expect(registry.resolveAuthenticatedPrincipal(principal)?.deviceId).toBe(desktop.deviceId)
    expect(registry.userOf(keyed.deviceId)?.id).toBe('ana')

    writeUsers(users({}))
    await registry.refreshUsers()
    expect(registry.resolveAuthenticatedPrincipal(principal)).toBeNull()
    expect(registry.lookupDeviceKey(keyed.deviceId)).toEqual({ kind: 'refused' })
  })

  it('refuses everyone while educt-users.json is unusable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { registry, desktop } = await registryWithDesktop()
    writeUsers('{ "users": [')
    await registry.refreshUsers()
    expect(registry.validateToken(desktop.token)).toBeNull()

    writeUsers({ users: [ANA], devices: { [desktop.deviceId]: 'nobody' } })
    await registry.refreshUsers()
    expect(registry.validateToken(desktop.token)).toBeNull()
  })

  it('answers unavailable, not refused, until the first read of educt-users.json lands', () => {
    const registry = createEductDeviceRegistry(dir)
    const desktop = registry.addDevice('Desktop', 'runtime')
    registry.updateLastSeen(desktop.deviceId)
    const keyed = registry.forkDeviceKey(desktop.deviceId, KEY, 'Browser')
    expect(registry.validateToken(desktop.token)).toBeNull()
    expect(registry.lookupDeviceKey(keyed.deviceId)).toEqual({ kind: 'unavailable' })
  })

  it('reports devices that lose their person so their connections can close', async () => {
    const refused: string[][] = []
    const registry = createEductDeviceRegistry(dir, (deviceIds) => refused.push(deviceIds))
    await registry.refreshUsers()
    const desktop = registry.addDevice('Desktop', 'runtime')
    writeUsers(users({ [desktop.deviceId]: 'ana' }))
    await registry.refreshUsers()
    expect(refused).toEqual([])

    writeUsers(users({}))
    await registry.refreshUsers()
    expect(refused).toEqual([[desktop.deviceId]])
  })

  it('stamps messages from a bound device with the person from the file', async () => {
    const { registry, desktop } = await registryWithDesktop()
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
})
