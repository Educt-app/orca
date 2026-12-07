type DeviceAdmission = (deviceId: string) => boolean

let admission: DeviceAdmission | null = null

/** Set by the running server's pairing registry; null while no registry is up. */
export function setEductAdmission(next: DeviceAdmission | null): void {
  admission = next
}

/** False only for a device that educt-users.json refuses on the running server. */
export function eductAdmitsDevice(deviceId: string): boolean {
  return admission?.(deviceId) ?? true
}
