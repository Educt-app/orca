import type {
  AuthenticatedPrincipalBinding,
  DeviceEntry,
  DeviceKeyLookup
} from '../../runtime/rpc/server/pairing/device-entry'
import { DeviceRegistry } from '../../runtime/rpc/server/pairing/device-registry'
import { eductUserOfDevice, eductUsersPath, type EductUser } from './educt-users-file'
import { EductUsersReader } from './educt-users-reader'

let activeRegistry: EductDeviceRegistry | null = null

/** The pairing registry, where a paired device signs in only if educt-users.json names its person.
 *  Every sign-in and every request goes through these three checks, so a removed binding refuses the
 *  device within a second. Without the file it is upstream's registry unchanged. */
export class EductDeviceRegistry extends DeviceRegistry {
  private readonly users: EductUsersReader

  constructor(userDataPath: string) {
    super(userDataPath)
    this.users = new EductUsersReader(eductUsersPath(userDataPath))
    void this.users.refresh()
  }

  /** Waits for the background read of educt-users.json. */
  refreshUsers(): Promise<void> {
    return this.users.refresh()
  }

  userOf(deviceId: string): EductUser | null {
    const state = this.users.current()
    return state?.kind === 'on' ? eductUserOfDevice(state.file, deviceId, this.parentsOf) : null
  }

  override validateToken(token: string): DeviceEntry | null {
    const device = super.validateToken(token)
    return device && this.admits(device) ? device : null
  }

  // Refused, never unknown: a client erases its key on unknown.
  override lookupDeviceKey(deviceId: string): DeviceKeyLookup {
    const lookup = super.lookupDeviceKey(deviceId)
    return lookup.kind === 'found' && !this.admits(lookup.device) ? { kind: 'refused' } : lookup
  }

  override resolveAuthenticatedPrincipal(
    principal: AuthenticatedPrincipalBinding
  ): DeviceEntry | null {
    const device = super.resolveAuthenticatedPrincipal(principal)
    return device && this.admits(device) ? device : null
  }

  // Before the first read lands nobody is admitted: refusing is the safe side.
  private admits(device: DeviceEntry): boolean {
    const state = this.users.current()
    if (state?.kind === 'off') {
      return true
    }
    return (
      state?.kind === 'on' &&
      eductUserOfDevice(state.file, device.deviceId, this.parentsOf) !== null
    )
  }

  private readonly parentsOf = (deviceId: string): readonly (string | undefined)[] => {
    const device = this.listDevices().find((entry) => entry.deviceId === deviceId)
    return device ? [device.parentDeviceId, device.forkedFrom, device.createdByDeviceId] : []
  }
}

export function createEductDeviceRegistry(userDataPath: string): EductDeviceRegistry {
  const registry = new EductDeviceRegistry(userDataPath)
  activeRegistry = registry
  return registry
}

/** The person behind a paired device on the running server, or null when users are off. */
export function eductUserOfPairedDevice(deviceId: string): EductUser | null {
  return activeRegistry?.userOf(deviceId) ?? null
}
