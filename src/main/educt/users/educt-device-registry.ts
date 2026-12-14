import type {
  AuthenticatedPrincipalBinding,
  DeviceEntry,
  DeviceKeyLookup
} from '../../runtime/rpc/server/pairing/device-entry'
import { loadEductClaudeAccounts } from '../accounts/educt-claude-accounts'
import { DeviceRegistry } from '../../runtime/rpc/server/pairing/device-registry'
import { setEductAdmission } from './educt-admission'
import { setEductAuditTarget } from '../audit/educt-audit'
import {
  eductParentsIn,
  eductUserOfDevice,
  type EductBotRules,
  type EductUser
} from './educt-users-file'
import { eductUsersLocation, type EductUsersLocation } from './educt-users-location'
import { EductUsersReader, type EductUsersRuntimeState } from './educt-users-reader'
import { loadEductChatOwners } from '../chats/educt-chat-owners'

let activeRegistry: EductDeviceRegistry | null = null

/** The pairing registry, where a paired device signs in only if educt-users.json names its person.
 *  Every sign-in and every request goes through these three checks, and push targets ask
 *  `eductAdmitsDevice`. When a reload takes a device's person away, `onRefused` gets its id so its
 *  open connections can be closed. Construction throws while the file is unusable, which the caller
 *  reports as an unavailable registry, so clients retry instead of treating themselves as revoked.
 *  Without the file it is upstream's registry, unless root's folder holds the users
 *  (educt-users-location.ts): there a missing file is unusable too. */
export class EductDeviceRegistry extends DeviceRegistry {
  private readonly users: EductUsersReader

  constructor(
    userDataPath: string,
    onRefused: (deviceIds: string[]) => void = () => {},
    location: EductUsersLocation = eductUsersLocation(userDataPath)
  ) {
    super(userDataPath)
    loadEductClaudeAccounts()
    this.users = new EductUsersReader(
      location.path,
      (state) => {
        const refused = this.listDevices()
          .filter((device) => !this.admittedIn(state, device))
          .map((device) => device.deviceId)
        if (refused.length > 0) {
          onRefused(refused)
        }
      },
      location.required
    )
  }

  /** Waits for a read of educt-users.json that sees every write made before the call. */
  refreshUsers(): Promise<void> {
    return this.users.refresh()
  }

  closeUsers(): void {
    this.users.close()
  }

  usersOn(): boolean {
    return this.users.current().kind === 'on'
  }

  /** The rules educt-users.json sets for a bot; none while users are off or for a bot it skips. */
  botRules(botId: string): EductBotRules | null {
    const state = this.users.current()
    return state.kind === 'on' ? (state.file.bots?.[botId] ?? null) : null
  }

  userOf(deviceId: string): EductUser | null {
    const state = this.users.current()
    return state.kind === 'on' ? eductUserOfDevice(state.file, deviceId, this.parentsOf) : null
  }

  /** A device id this registry does not hold is not its to refuse. */
  admitsDeviceId(deviceId: string): boolean {
    const device = this.listDevices().find((entry) => entry.deviceId === deviceId)
    return !device || this.admitted(device)
  }

  override validateToken(token: string): DeviceEntry | null {
    const device = super.validateToken(token)
    return device && this.admitted(device) ? device : null
  }

  // Refused, never unknown: a client erases its key on unknown.
  override lookupDeviceKey(deviceId: string): DeviceKeyLookup {
    const lookup = super.lookupDeviceKey(deviceId)
    return lookup.kind === 'found' && !this.admitted(lookup.device) ? { kind: 'refused' } : lookup
  }

  override resolveAuthenticatedPrincipal(
    principal: AuthenticatedPrincipalBinding
  ): DeviceEntry | null {
    const device = super.resolveAuthenticatedPrincipal(principal)
    return device && this.admitted(device) ? device : null
  }

  private admitted(device: DeviceEntry): boolean {
    return this.admittedIn(this.users.current(), device)
  }

  private admittedIn(state: EductUsersRuntimeState, device: DeviceEntry): boolean {
    return (
      state.kind === 'off' ||
      eductUserOfDevice(state.file, device.deviceId, this.parentsOf) !== null
    )
  }

  private readonly parentsOf = (deviceId: string): readonly (string | undefined)[] =>
    eductParentsIn(this.listDevices())(deviceId)
}

/** Pairing identity can load again in the same process: the registry it replaces stops watching
 *  first, so a failed replacement leaves no watcher and no stale answers behind. */
export function createEductDeviceRegistry(
  userDataPath: string,
  onRefused?: (deviceIds: string[]) => void,
  location?: EductUsersLocation
): EductDeviceRegistry {
  activeRegistry?.closeUsers()
  activeRegistry = null
  setEductAdmission(null)
  setEductAuditTarget(null)
  const registry = new EductDeviceRegistry(userDataPath, onRefused, location)
  activeRegistry = registry
  // The private chats' owners load with the people they belong to.
  loadEductChatOwners(userDataPath)
  setEductAdmission((deviceId) => registry.admitsDeviceId(deviceId))
  setEductAuditTarget({ userDataPath, usersOn: () => registry.usersOn() })
  return registry
}

/** Whether educt-users.json is on for the running server. */
export function eductUsersOnNow(): boolean {
  return activeRegistry?.usersOn() ?? false
}

/** The person behind a paired device on the running server, or null when users are off. */
export function eductUserOfPairedDevice(deviceId: string): EductUser | null {
  return activeRegistry?.userOf(deviceId) ?? null
}

/** The rules educt-users.json sets for a bot on the running server. */
export function eductBotRulesNow(botId: string): EductBotRules | null {
  return activeRegistry?.botRules(botId) ?? null
}
