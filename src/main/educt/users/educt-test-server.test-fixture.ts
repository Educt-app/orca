// A test server's pairing registry with Ana bound to one paired desktop, or no educt-users.json.
import { renameSync, writeFileSync } from 'node:fs'
import { createEductDeviceRegistry } from './educt-device-registry'
import { eductUsersPath, type EductUsersFile } from './educt-users-file'

export const ANA = { id: 'ana', name: 'Ana', role: 'member' as const }

export function writeEductUsers(dir: string, contents: EductUsersFile): void {
  const path = eductUsersPath(dir)
  writeFileSync(`${path}.tmp`, JSON.stringify(contents))
  renameSync(`${path}.tmp`, path)
}

/** A desktop paired on a server in `dir`; with `usersOn`, educt-users.json binds it to Ana. */
export async function eductServerWithAna(dir: string, usersOn = true) {
  const registry = createEductDeviceRegistry(dir)
  const desktop = registry.addDevice('Desktop', 'runtime')
  if (usersOn) {
    writeEductUsers(dir, { users: [ANA], devices: { [desktop.deviceId]: 'ana' } })
    await registry.refreshUsers()
  }
  const deviceId = desktop.deviceId
  return { registry, deviceId, caller: { kind: 'paired-device' as const, deviceId } }
}
