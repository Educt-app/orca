// Educt fork: which person each paired device belongs to, kept beside orca-devices.json.
// Erasable-only TypeScript with node: imports only: the admin script loads it through type stripping.
import { join } from 'node:path'

export const EDUCT_USERS_FILENAME = 'educt-users.json'
/** Root's folder for the users on a shared server, out of reach of the server's own user. It holds a
 *  folder per uid a server runs as: while `<this>/<uid>` exists, that server reads educt-users.json
 *  from it and the data folder's copy does not count. Other users' Orca on the machine (tests, a
 *  smoke run) keep their own. */
export const EDUCT_SYSTEM_USERS_DIR = '/etc/orca-educt'

export type EductRole = 'admin' | 'member' | 'reader'
export type EductUser = { id: string; name: string; role: EductRole }
/** A person's reach on one bot: none hides it, read only shows it, talk uses it (as their role lets). */
export type EductBotLevel = 'none' | 'read' | 'talk'
/** Who answers a bot's approvals and questions and stops its turns: who asked, any member, an admin. */
export type EductBotApproval = 'requester' | 'member' | 'admin'
/** A message sent while another person's turn runs: waits in the queue, or joins the turn. */
export type EductBotBusy = 'queue' | 'steer'
export type EductBotRules = {
  access?: Record<string, EductBotLevel>
  /** The level of everyone `access` doesn't name; `talk` when absent. */
  others?: EductBotLevel
  approval?: EductBotApproval
  busy?: EductBotBusy
}
export type EductUsersFile = {
  users: EductUser[]
  devices: Record<string, string>
  bots?: Record<string, EductBotRules>
}

export const EDUCT_ROLES: readonly EductRole[] = ['admin', 'member', 'reader']
export const EDUCT_BOT_LEVELS: readonly EductBotLevel[] = ['none', 'read', 'talk']
export const EDUCT_BOT_APPROVALS: readonly EductBotApproval[] = ['requester', 'member', 'admin']
export const EDUCT_BOT_BUSY: readonly EductBotBusy[] = ['queue', 'steer']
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

function oneOf<T extends string>(choices: readonly T[], value: unknown): value is T {
  return choices.some((choice) => choice === value)
}

/** One bot's rules, or why they cannot be used. */
function parseBotRules(
  botId: string,
  value: unknown,
  users: readonly EductUser[]
): EductBotRules | string {
  const at = `bots["${botId}"]`
  if (!isRecord(value)) {
    return `${at} is not an object`
  }
  const { access, others, approval, busy } = value
  const rules: EductBotRules = {}
  if (access !== undefined) {
    if (!isRecord(access)) {
      return `${at}.access is not an object`
    }
    rules.access = {}
    for (const [userId, level] of Object.entries(access)) {
      if (!users.some((user) => user.id === userId)) {
        return `${at}.access names an unknown user "${userId}"`
      }
      if (!oneOf(EDUCT_BOT_LEVELS, level)) {
        return `${at}.access["${userId}"] must be one of ${EDUCT_BOT_LEVELS.join(', ')}`
      }
      rules.access[userId] = level
    }
  }
  if (others !== undefined && !oneOf(EDUCT_BOT_LEVELS, others)) {
    return `${at}.others must be one of ${EDUCT_BOT_LEVELS.join(', ')}`
  }
  if (approval !== undefined && !oneOf(EDUCT_BOT_APPROVALS, approval)) {
    return `${at}.approval must be one of ${EDUCT_BOT_APPROVALS.join(', ')}`
  }
  if (busy !== undefined && !oneOf(EDUCT_BOT_BUSY, busy)) {
    return `${at}.busy must be one of ${EDUCT_BOT_BUSY.join(', ')}`
  }
  return {
    ...rules,
    ...(others === undefined ? {} : { others }),
    ...(approval === undefined ? {} : { approval }),
    ...(busy === undefined ? {} : { busy })
  }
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
  if (value.bots === undefined) {
    return { users, devices }
  }
  if (!isRecord(value.bots)) {
    return '"bots" is not an object'
  }
  const bots: Record<string, EductBotRules> = {}
  for (const [botId, entry] of Object.entries(value.bots)) {
    const rules = parseBotRules(botId, entry, users)
    if (typeof rules === 'string') {
      return rules
    }
    bots[botId] = rules
  }
  return { users, devices, bots }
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
