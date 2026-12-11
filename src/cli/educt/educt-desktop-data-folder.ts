// Educt fork: the Educt desktop app ("Orca Dev") keeps its data in a folder named after it, as
// Electron names an app's folder, so the CLI it ships reaches that app and not the official Orca.
import { accessSync, constants } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { EDUCT_DESKTOP_NAME } from '../../shared/educt/educt-desktop-name'
import { getPackagedElectronExecutable } from '../runtime/app-launch/packaged-cli-interpreter'
import { RuntimeClientError } from '../runtime/connection/types'

/** The Educt build's executable when this CLI runs from it, null otherwise. The app's launcher
 *  names its executable, or the CLI runs as it. */
export function eductDesktopExecutable(
  executables: readonly (string | null)[] = [getPackagedElectronExecutable(), process.execPath]
): string | null {
  return executables.find((path) => path !== null && basename(path) === EDUCT_DESKTOP_NAME) ?? null
}

/** The data folder name of the packaged app this CLI runs from: "Orca Dev" for the Educt build,
 *  null for any other. */
export function eductDesktopDataFolder(executable = eductDesktopExecutable()): string | null {
  return executable ? EDUCT_DESKTOP_NAME : null
}

/** The profile the server service counts as the default one, from the app's own default folder: for
 *  the Educt build's, the official Orca's folder next to it, so Orca Dev's server installs under a
 *  name of its own instead of replacing the official app's. */
export function eductServeDefaultUserDataPath(platformDefault: string): string {
  return basename(platformDefault) === EDUCT_DESKTOP_NAME
    ? join(dirname(platformDefault), 'orca')
    : platformDefault
}

/** The command Orca Dev's server service runs when none is given: Orca Dev's own launcher
 *  (Contents/Resources/bin/orca), not the first `orca` on PATH, which may be the official app's.
 *  Refused when that launcher is missing or would not outlive this run (an app opened from its
 *  .dmg or moved aside by macOS). Null leaves it to upstream. */
export function eductServeServiceCommand(
  explicit: string | null | undefined,
  platform: NodeJS.Platform,
  executable = eductDesktopExecutable()
): string | null {
  if (explicit || platform !== 'darwin' || !executable) {
    return null
  }
  const launcher = join(dirname(dirname(executable)), 'Resources', 'bin', 'orca')
  if (launcher.startsWith('/Volumes/') || launcher.includes('/AppTranslocation/')) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Instale o Orca Dev em Aplicativos e rode o comando de lá: o serviço precisa de um caminho que continue existindo.'
    )
  }
  try {
    accessSync(launcher, constants.X_OK)
  } catch {
    throw new RuntimeClientError(
      'cli_not_found',
      `O lançador do Orca Dev não está em ${launcher}. Instale o Orca Dev de novo, ou passe --command com o caminho do comando.`
    )
  }
  return launcher
}
