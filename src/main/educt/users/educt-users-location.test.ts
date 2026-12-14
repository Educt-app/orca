import { chmodSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { createEductDeviceRegistry } from './educt-device-registry'
import {
  EDUCT_SYSTEM_USERS_DIR,
  EDUCT_USERS_FILENAME,
  eductUsersPath,
  type EductUsersFile
} from './educt-users-file'
import { eductSystemUsersDir, eductUsersLocation } from './educt-users-location'

const ANA = { id: 'ana', name: 'Ana', role: 'member' as const }

let dir: string
let dataDir: string
let systemDir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-users-location-'))
  dataDir = join(dir, 'data')
  systemDir = join(dir, 'etc-orca-educt')
  mkdirSync(dataDir)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

// Rename, as the admin script does: the reader notices a new file even within the same millisecond.
function write(path: string, contents: EductUsersFile): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(contents))
  renameSync(`${path}.tmp`, path)
}

describe('Educt users location', () => {
  it("looks for root's folder of the server's own uid, on every platform but Windows", () => {
    expect(eductSystemUsersDir('linux', 1001)).toBe(join(EDUCT_SYSTEM_USERS_DIR, '1001'))
    expect(eductSystemUsersDir('darwin', 501)).toBe(join(EDUCT_SYSTEM_USERS_DIR, '501'))
    expect(eductSystemUsersDir('win32', 1001)).toBeNull()
    expect(eductSystemUsersDir('linux', null)).toBeNull()
  })

  it("reads the data folder while root's folder is missing", () => {
    const dataFile = { path: eductUsersPath(dataDir), required: false }
    expect(eductUsersLocation(dataDir, systemDir)).toEqual(dataFile)
    expect(eductUsersLocation(dataDir, null)).toEqual(dataFile)
  })

  it("reads root's folder once it exists, where the file is required", () => {
    mkdirSync(systemDir)
    expect(eductUsersLocation(dataDir, systemDir)).toEqual({
      path: join(systemDir, EDUCT_USERS_FILENAME),
      required: true
    })
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    "does not fall back to the data folder when it cannot look at root's folder",
    () => {
      const locked = join(dir, 'locked')
      mkdirSync(join(locked, 'etc-orca-educt'), { recursive: true })
      chmodSync(locked, 0o000)
      try {
        expect(() => eductUsersLocation(dataDir, join(locked, 'etc-orca-educt'))).toThrow(
          /cannot check/
        )
      } finally {
        chmodSync(locked, 0o700)
      }
    }
  )

  it("ignores the data folder's copy while root's folder holds the users", async () => {
    mkdirSync(systemDir)
    const location = eductUsersLocation(dataDir, systemDir)
    write(location.path, { users: [ANA], devices: {} })
    const registry = createEductDeviceRegistry(dataDir, undefined, location)
    const desktop = registry.addDevice('Desktop', 'runtime')
    registry.updateLastSeen(desktop.deviceId)

    // Whoever has a terminal on the server can write the data folder: that copy never counts.
    write(eductUsersPath(dataDir), { users: [ANA], devices: { [desktop.deviceId]: 'ana' } })
    await registry.refreshUsers()
    expect(registry.validateToken(desktop.token)).toBeNull()

    write(location.path, { users: [ANA], devices: { [desktop.deviceId]: 'ana' } })
    await registry.refreshUsers()
    expect(registry.validateToken(desktop.token)?.deviceId).toBe(desktop.deviceId)
  })

  // Throwing makes pairing report device_registry_unavailable instead of letting every device in.
  it("does not start pairing when root's folder has no users file", () => {
    mkdirSync(systemDir)
    write(eductUsersPath(dataDir), { users: [ANA], devices: {} })
    expect(() =>
      createEductDeviceRegistry(dataDir, undefined, eductUsersLocation(dataDir, systemDir))
    ).toThrow(/cannot read/)
  })
})
