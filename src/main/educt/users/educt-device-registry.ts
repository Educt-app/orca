import type {
  AuthenticatedPrincipalBinding,
  DeviceEntry,
  DeviceKeyLookup
} from '../../runtime/rpc/server/pairing/device-entry'
import { DeviceRegistry } from '../../runtime/rpc/server/pairing/device-registry'
import {
  eductParentsIn,
  eductUserOfDevice,
  eductUsersPath,
  type EductUser
} from './educt-users-file'
import { EductUsersReader, type EductUsersRuntimeState } from './educt-users-reader'

let activeRegistry: EductDeviceRegistry | null = null

/** The pairing registry, where a paired device signs in only if educt-users.json names its person.
 *  Every sign-in and every request goes through these three checks. When a reload takes a device's
 *  person away, `onRefused` gets its id so its open connections can be closed. Construction throws
 *  while the file is unusable, which the caller reports as an unavailable registry, so clients
 *  retry instead of treating themselves as revoked. Without the file it is upstream's registry. */
export class EductDeviceRegistry extends DeviceRegistry {
  private readonly users: EductUsersReader

  constructor(userDataPath: string, onRefused: (deviceIds: string[]) => void = () => {}) {
    super(userDataPath)
    this.users = new EductUsersReader(eductUsersPath(userDataPath), (state) => {
      const refused = this.refusedIn(state)
      this.forgetPushOf(refused)
      if (refused.length > 0) {
        onRefused(refused)
      }
    })
    this.forgetPushOf(this.refusedIn(this.users.current()))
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

  private refusedIn(state: EductUsersRuntimeState): string[] {
    return this.listDevices()
      .filter((device) => !this.admittedIn(state, device))
      .map((device) => device.deviceId)
  }

  // Push targets come from the unfiltered device list: a refused phone keeps no registration, or it
  // would go on receiving agent notifications. It registers again when it signs in once more.
  private forgetPushOf(deviceIds: readonly string[]): void {
    for (const deviceId of deviceIds) {
      const device = this.listDevices().find((entry) => entry.deviceId === deviceId)
      if (device?.pushRegistration) {
        this.setPushRegistration(deviceId, null)
      }
    }
  }

  private readonly parentsOf = (deviceId: string): readonly (string | undefined)[] =>
    eductParentsIn(this.listDevices())(deviceId)
}

/** Pairing identity can load again in the same process: the registry it replaces stops watching. */
export function createEductDeviceRegistry(
  userDataPath: string,
  onRefused?: (deviceIds: string[]) => void
): EductDeviceRegistry {
  const registry = new EductDeviceRegistry(userDataPath, onRefused)
  activeRegistry?.closeUsers()
  activeRegistry = registry
  return registry
}

/** The person behind a paired device on the running server, or null when users are off. */
export function eductUserOfPairedDevice(deviceId: string): EductUser | null {
  return activeRegistry?.userOf(deviceId) ?? null
}
