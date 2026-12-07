import type {
  AuthenticatedPrincipalBinding,
  DeviceEntry,
  DeviceKeyLookup
} from '../../runtime/rpc/server/pairing/device-entry'
import { DeviceRegistry } from '../../runtime/rpc/server/pairing/device-registry'
import {
  eductUserOfDevice,
  eductUsersPath,
  type EductUser,
  type EductUsersState
} from './educt-users-file'
import { EductUsersReader } from './educt-users-reader'

type Admission = 'admitted' | 'refused' | 'unavailable'

let activeRegistry: EductDeviceRegistry | null = null

/** The pairing registry, where a paired device signs in only if educt-users.json names its person.
 *  Every sign-in and every request goes through these three checks. When a reload takes a device's
 *  person away, `onRefused` gets its id so its open connections can be closed. Without the file at
 *  start it is upstream's registry unchanged. */
export class EductDeviceRegistry extends DeviceRegistry {
  private readonly users: EductUsersReader

  constructor(userDataPath: string, onRefused: (deviceIds: string[]) => void = () => {}) {
    super(userDataPath)
    this.users = new EductUsersReader(eductUsersPath(userDataPath), (state) => {
      const refused = this.listDevices()
        .filter((device) => this.admissionIn(state, device) === 'refused')
        .map((device) => device.deviceId)
      if (refused.length > 0) {
        onRefused(refused)
      }
    })
  }

  /** Waits for a read of educt-users.json that sees every write made before the call. */
  refreshUsers(): Promise<void> {
    return this.users.refresh()
  }

  closeUsers(): void {
    this.users.close()
  }

  userOf(deviceId: string): EductUser | null {
    const state = this.users.current()
    return state.kind === 'on' ? eductUserOfDevice(state.file, deviceId, this.parentsOf) : null
  }

  override validateToken(token: string): DeviceEntry | null {
    const device = super.validateToken(token)
    return device && this.admission(device) === 'admitted' ? device : null
  }

  // Unavailable while the file could not be read at start, so the client retries; refused, never
  // unknown, when it names no person: a client erases its key on unknown.
  override lookupDeviceKey(deviceId: string): DeviceKeyLookup {
    const lookup = super.lookupDeviceKey(deviceId)
    if (lookup.kind !== 'found') {
      return lookup
    }
    const admission = this.admission(lookup.device)
    return admission === 'admitted' ? lookup : { kind: admission }
  }

  override resolveAuthenticatedPrincipal(
    principal: AuthenticatedPrincipalBinding
  ): DeviceEntry | null {
    const device = super.resolveAuthenticatedPrincipal(principal)
    return device && this.admission(device) === 'admitted' ? device : null
  }

  private admission(device: DeviceEntry): Admission {
    return this.admissionIn(this.users.current(), device)
  }

  private admissionIn(state: EductUsersState, device: DeviceEntry): Admission {
    if (state.kind === 'off') {
      return 'admitted'
    }
    if (state.kind === 'invalid') {
      return state.reason === 'unreadable' ? 'unavailable' : 'refused'
    }
    return eductUserOfDevice(state.file, device.deviceId, this.parentsOf) ? 'admitted' : 'refused'
  }

  // Only what upstream treats as the same pairing: a key fork and a relayed phone. A device minted
  // from another one's terminal (createdByDeviceId) needs its own binding.
  private readonly parentsOf = (deviceId: string): readonly (string | undefined)[] => {
    const device = this.listDevices().find((entry) => entry.deviceId === deviceId)
    return device ? [device.parentDeviceId, device.forkedFrom] : []
  }
}

/** Pairing identity can load again in the same process: the registry it replaces stops watching. */
export function createEductDeviceRegistry(
  userDataPath: string,
  onRefused?: (deviceIds: string[]) => void
): EductDeviceRegistry {
  activeRegistry?.closeUsers()
  const registry = new EductDeviceRegistry(userDataPath, onRefused)
  activeRegistry = registry
  return registry
}

/** The person behind a paired device on the running server, or null when users are off. */
export function eductUserOfPairedDevice(deviceId: string): EductUser | null {
  return activeRegistry?.userOf(deviceId) ?? null
}
