// Educt fork: which person each paired device belongs to, kept beside orca-devices.json.
// Erasable-only TypeScript with node: imports only: the admin script loads it through type stripping.
import { join } from 'node:path'

export const EDUCT_USERS_FILENAME = 'educt-users.json'

export type EductRole = 'admin' | 'member' | 'reader'
export type EductUser = { id: string; name: string; role: EductRole }
export type EductUsersFile = { users: EductUser[]; devices: Record<string, string> }

export const EDUCT_ROLES: readonly EductRole[] = ['admin', 'member', 'reader']
const USER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const MAX_NAME_LENGTH = 80

export function eductUsersPath(userDataPath: string): string {
  return join(userDataPath, EDUCT_USERS_FILENAME)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRole(value: unknown): value is EductRole {
  return EDUCT_ROLES.some((role) => role === value)
}

function parseUser(value: unknown, index: number): EductUser | string {
  if (!isRecord(value)) {
    return `users[${index}] is not an object`
  }
  const { id, name, role } = value
  if (typeof id !== 'string' || !USER_ID.test(id)) {
    return `users[${index}].id must match ${USER_ID.source}`
  }
  if (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_NAME_LENGTH) {
    return `users[${index}].name must have 1 to ${MAX_NAME_LENGTH} characters`
  }
  if (!isRole(role)) {
    return `users[${index}].role must be one of ${EDUCT_ROLES.join(', ')}`
  }
  return { id, name: name.trim(), role }
}

/** The parsed file, or why it cannot be used. */
export function parseEductUsers(raw: string): EductUsersFile | string {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return 'not valid JSON'
  }
  if (!isRecord(value) || !Array.isArray(value.users) || !isRecord(value.devices)) {
    return 'expected { "users": [...], "devices": {...} }'
  }
  const users: EductUser[] = []
  for (const [index, entry] of value.users.entries()) {
    const user = parseUser(entry, index)
    if (typeof user === 'string') {
      return user
    }
    if (users.some((existing) => existing.id === user.id)) {
      return `user "${user.id}" appears twice`
    }
    users.push(user)
  }
  const devices: Record<string, string> = {}
  for (const [deviceId, userId] of Object.entries(value.devices)) {
    if (typeof userId !== 'string' || !users.some((user) => user.id === userId)) {
      return `device "${deviceId}" points to an unknown user`
    }
    devices[deviceId] = userId
  }
  return { users, devices }
}

/** The fields of an orca-devices.json row that link it to the device it came from. */
export type EductDeviceLinks = {
  deviceId: string
  scope?: string
  parentDeviceId?: string
  forkedFrom?: string
  createdByDeviceId?: string
}

/** Links that keep a device the same pairing, as upstream's revoke cascade and typist read them: a key
 *  fork, a phone a desktop relays, and the server pairing a relayed phone mints for itself. A device
 *  minted from a desktop's terminal (`createdByDeviceId` of a non-relayed row) needs its own binding. */
export function eductParentsIn(
  devices: readonly EductDeviceLinks[]
): (deviceId: string) => readonly (string | undefined)[] {
  return (deviceId) => {
    const device = devices.find((entry) => entry.deviceId === deviceId)
    if (!device) {
      return []
    }
    const creator = devices.find((entry) => entry.deviceId === device.createdByDeviceId)
    const mintedByRelayedPhone = creator?.scope === 'mobile' && creator.parentDeviceId !== undefined
    return [
      device.parentDeviceId,
      device.forkedFrom,
      mintedByRelayedPhone ? device.createdByDeviceId : undefined
    ]
  }
}

/** The person a device answers for and the device that holds the binding: its own, or the nearest
 *  one it came from (`parentsOf` decides which links count). */
export function eductBindingOf(
  file: EductUsersFile,
  deviceId: string,
  parentsOf: (deviceId: string) => readonly (string | undefined)[]
): { user: EductUser; boundDeviceId: string } | null {
  const seen = new Set<string>()
  const queue = [deviceId]
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (seen.has(id)) {
      continue
    }
    seen.add(id)
    const userId = file.devices[id]
    if (userId !== undefined) {
      const user = file.users.find((candidate) => candidate.id === userId)
      return user ? { user, boundDeviceId: id } : null
    }
    for (const parent of parentsOf(id)) {
      if (parent !== undefined) {
        queue.push(parent)
      }
    }
  }
  return null
}

export function eductUserOfDevice(
  file: EductUsersFile,
  deviceId: string,
  parentsOf: (deviceId: string) => readonly (string | undefined)[]
): EductUser | null {
  return eductBindingOf(file, deviceId, parentsOf)?.user ?? null
}
