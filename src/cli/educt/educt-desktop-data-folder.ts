// Educt fork: the Educt desktop app ("Orca Dev") keeps its data in a folder named after it, as
// Electron names an app's folder, so the CLI it ships reaches that app and not the official Orca.
import { basename, dirname, join } from 'node:path'
import { EDUCT_DESKTOP_NAME } from '../../shared/educt/educt-desktop-name'
import { getPackagedElectronExecutable } from '../runtime/app-launch/packaged-cli-interpreter'

/** The data folder name of the packaged app this CLI runs from: "Orca Dev" for the Educt build,
 *  null for any other. The app's launcher names its executable, or the CLI runs as it. */
export function eductDesktopDataFolder(
  executables: readonly (string | null)[] = [getPackagedElectronExecutable(), process.execPath]
): string | null {
  return executables.some((path) => path !== null && basename(path) === EDUCT_DESKTOP_NAME)
    ? EDUCT_DESKTOP_NAME
    : null
}

/** The profile the server service counts as the default one, from the app's own default folder: for
 *  the Educt build's, the official Orca's folder next to it, so Orca Dev's server installs under a
 *  name of its own instead of replacing the official app's. */
export function eductServeDefaultUserDataPath(platformDefault: string): string {
  return basename(platformDefault) === EDUCT_DESKTOP_NAME
    ? join(dirname(platformDefault), 'orca')
    : platformDefault
}
