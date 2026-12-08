// Educt fork: the server's data folder and error exit, shared by the admin scripts (see EDUCT.md).
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

export function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

// The same folder `orca-ide serve` hands its server (resolveLaunchUserDataPath).
function platformUserDataPath() {
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'orca')
  }
  if (process.platform === 'win32') {
    if (!process.env.APPDATA) {
      fail('APPDATA não está definido. Use --user-data.')
    }
    return join(process.env.APPDATA, 'orca')
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'orca')
}

export function userDataPath(args) {
  const index = args.indexOf('--user-data')
  if (index !== -1) {
    const value = args[index + 1]
    if (!value || value.startsWith('--')) {
      fail('--user-data precisa de uma pasta')
    }
    args.splice(index, 2)
    return resolve(value)
  }
  return process.env.ORCA_USER_DATA_PATH
    ? resolve(process.env.ORCA_USER_DATA_PATH)
    : platformUserDataPath()
}
