import { chmodSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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

  it('refuses everyone when the server starts with an invalid file', () => {
    writeUsers('{ "users": [')
    const registry = createEductDeviceRegistry(dir)
    const { desktop } = pairDesktop(registry)
    expect(registry.validateToken(desktop.token)).toBeNull()
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'answers unavailable, not refused, when the file cannot be read at start',
    () => {
      writeUsers(users({}))
      chmodSync(eductUsersPath(dir), 0o000)
      const registry = createEductDeviceRegistry(dir)
      const { desktop } = pairDesktop(registry)
      const keyed = registry.forkDeviceKey(desktop.deviceId, KEY, 'Browser')
      expect(registry.lookupDeviceKey(keyed.deviceId)).toEqual({ kind: 'unavailable' })
      chmodSync(eductUsersPath(dir), 0o600)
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
})
