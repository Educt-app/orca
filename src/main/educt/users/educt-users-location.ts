// Educt fork: which educt-users.json the server reads (EDUCT.md, Usuários).
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { EDUCT_SYSTEM_USERS_DIR, EDUCT_USERS_FILENAME, eductUsersPath } from './educt-users-file'

/** `required`: a missing file refuses every device instead of turning users off. */
export type EductUsersLocation = { path: string; required: boolean }

/** Root's folder for a server that runs as `uid`; none on Windows. */
export function eductSystemUsersDir(
  platform: NodeJS.Platform = process.platform,
  uid: number | null = process.getuid?.() ?? null
): string | null {
  return platform === 'win32' || uid === null ? null : join(EDUCT_SYSTEM_USERS_DIR, String(uid))
}

/** Root's file while its folder exists, else the data folder's. Checked once, when the server starts;
 *  never under the test runner, so a test on the server's machine keeps its own folder. */
export function eductUsersLocation(
  userDataPath: string,
  systemDir: string | null = process.env.VITEST ? null : eductSystemUsersDir()
): EductUsersLocation {
  if (systemDir !== null && folderExists(systemDir)) {
    return { path: join(systemDir, EDUCT_USERS_FILENAME), required: true }
  }
  return { path: eductUsersPath(userDataPath), required: false }
}

// Only a missing folder falls back: one the server cannot look at throws, and pairing stays
// unavailable until it is fixed.
function folderExists(dir: string): boolean {
  try {
    statSync(dir)
    return true
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw new Error(`cannot check ${dir}: ${String(error)}`, { cause: error })
  }
}
