// Educt fork: read and write educt-users.json for the admin scripts (see EDUCT.md).
import {
  chmodSync,
  chownSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fail } from './educt-user-data.mjs'
import {
  EDUCT_SYSTEM_USERS_DIR,
  EDUCT_USERS_FILENAME,
  eductUsersPath,
  parseEductUsers
} from '../../../src/main/educt/users/educt-users-file.ts'

export const DEVICES_FILENAME = 'orca-devices.json'

// The server's rule (educt-users-location.ts): root's folder for the uid that owns the server's data
// folder, while it exists; else the data folder.
export function systemUsersDir(dataPath) {
  const devicesPath = join(dataPath, DEVICES_FILENAME)
  if (process.platform === 'win32' || !existsSync(devicesPath)) {
    return null
  }
  const dir = join(EDUCT_SYSTEM_USERS_DIR, String(statSync(devicesPath).uid))
  try {
    statSync(dir)
    return dir
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return null
    }
    return fail(`Não deu para conferir ${dir} (${error?.code ?? error}). Rode com sudo.`)
  }
}

export function usersFilePath(dataPath, systemDir = systemUsersDir(dataPath)) {
  return systemDir ? join(systemDir, EDUCT_USERS_FILENAME) : eductUsersPath(dataPath)
}

// Which file the command uses. The server picks its own when it starts: until it restarts, one that
// started before root's folder may still read the data folder's copy.
export function printUsersFile(dataPath) {
  process.stdout.write(`Arquivo de usuários: ${usersFilePath(dataPath)}\n`)
  const stale = eductUsersPath(dataPath)
  if (systemUsersDir(dataPath) && existsSync(stale)) {
    process.stdout.write(
      `Atenção: ${stale} ainda existe. Um servidor que subiu antes da pasta do root ainda lê esse arquivo, e as mudanças daqui só valem depois de reiniciar. Apague esse arquivo e reinicie o servidor.\n`
    )
  }
}

export function readUsers(dataPath, systemDir = systemUsersDir(dataPath)) {
  const path = usersFilePath(dataPath, systemDir)
  if (!existsSync(path)) {
    return null
  }
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    fail(`Não deu para ler ${path} (${error?.code ?? error}).${systemDir ? ' Rode com sudo.' : ''}`)
  }
  const parsed = parseEductUsers(raw)
  if (typeof parsed === 'string') {
    fail(`${path} está inválido (${parsed}). Corrija o arquivo à mão.`)
  }
  return parsed
}

// Root's folder and the one above it, opened to the server (755) if a strict umask made them owner-only:
// the server reads them as another user, and a folder it cannot look into stops pairing.
export function openSystemUsersDir(systemDir) {
  for (const dir of [dirname(systemDir), systemDir]) {
    const mode = statSync(dir).mode & 0o7777
    if ((mode & 0o055) !== 0o055) {
      chmodSync(dir, mode | 0o055)
      process.stdout.write(
        `${dir} estava fechada para o servidor: ficou com a permissão 755. Um servidor que subiu com ela fechada não consegue parear ninguém: reinicie o servidor.\n`
      )
    }
  }
}

// Checked with the server's own parser first: a file it rejects would refuse every device.
// Atomic, since the server may read the file at any moment. In the data folder it is owner-only; in
// root's folder it is root's, and the server reads it through its own group. The mode is set after the
// write: the write's own mode passes through the caller's umask, and with a strict one (077) the server
// could not read root's copy and would keep the last one it read.
export function writeEductUsers(dataPath, file, systemDir = systemUsersDir(dataPath)) {
  const invalid = parseEductUsers(JSON.stringify(file))
  if (typeof invalid === 'string') {
    fail(`Nada foi gravado: ${invalid}.`)
  }
  const path = usersFilePath(dataPath, systemDir)
  const temporary = `${path}.${process.pid}.tmp`
  const mode = systemDir ? 0o640 : 0o600
  if (systemDir) {
    openSystemUsersDir(systemDir)
  }
  writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`, { mode })
  try {
    chmodSync(temporary, mode)
    if (systemDir) {
      chownSync(temporary, 0, statSync(join(dataPath, DEVICES_FILENAME)).gid)
    }
    renameSync(temporary, path)
  } catch (error) {
    rmSync(temporary, { force: true })
    fail(`Nada foi gravado em ${path} (${error?.code ?? error}).`)
  }
}

// The server must be able to read what this writes: run as the user who owns its folder, or as root
// when the users live in root's folder.
export function requireServerFolder(dataPath, systemDir = systemUsersDir(dataPath)) {
  const devicesPath = join(dataPath, DEVICES_FILENAME)
  if (!existsSync(devicesPath)) {
    fail(
      `${dataPath} não tem ${DEVICES_FILENAME}: não é a pasta de dados de um servidor do Orca. Use --user-data.`
    )
  }
  if (systemDir) {
    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      fail(
        `Os usuários ficam em ${systemDir}, que é do root: rode com sudo, com --user-data <pasta de dados do servidor>.`
      )
    }
    return
  }
  const owner = statSync(devicesPath).uid
  if (typeof process.getuid === 'function' && process.getuid() !== owner) {
    fail(
      `Rode como o usuário dono do servidor (uid ${owner}), sem sudo: o servidor precisa ler o arquivo que este comando grava.`
    )
  }
}
