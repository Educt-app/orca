// Educt fork: read and write educt-users.json for the admin scripts (see EDUCT.md).
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { fail } from './educt-user-data.mjs'
import { eductUsersPath, parseEductUsers } from '../../../src/main/educt/users/educt-users-file.ts'

export const DEVICES_FILENAME = 'orca-devices.json'

export function readUsers(dataPath) {
  const path = eductUsersPath(dataPath)
  if (!existsSync(path)) {
    return null
  }
  const parsed = parseEductUsers(readFileSync(path, 'utf8'))
  if (typeof parsed === 'string') {
    fail(`${path} está inválido (${parsed}). Corrija o arquivo à mão.`)
  }
  return parsed
}

// Checked with the server's own parser first: a file it rejects would refuse every device.
// Atomic and owner-only: the server may read the file at any moment.
export function writeEductUsers(dataPath, file) {
  const invalid = parseEductUsers(JSON.stringify(file))
  if (typeof invalid === 'string') {
    fail(`Nada foi gravado: ${invalid}.`)
  }
  const path = eductUsersPath(dataPath)
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  renameSync(temporary, path)
}

// The server must be able to read what this writes: run as the user who owns its folder.
export function requireServerFolder(dataPath) {
  const devicesPath = join(dataPath, DEVICES_FILENAME)
  if (!existsSync(devicesPath)) {
    fail(
      `${dataPath} não tem ${DEVICES_FILENAME}: não é a pasta de dados de um servidor do Orca. Use --user-data.`
    )
  }
  const owner = statSync(devicesPath).uid
  if (typeof process.getuid === 'function' && process.getuid() !== owner) {
    fail(
      `Rode como o usuário dono do servidor (uid ${owner}), sem sudo: o servidor precisa ler o arquivo que este comando grava.`
    )
  }
}
