#!/usr/bin/env node
// Educt fork: manage the people in educt-users.json on the server (see EDUCT.md).
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import {
  EDUCT_ROLES,
  eductUserOfDevice,
  eductUsersPath,
  parseEductUsers
} from '../../../src/main/educt/users/educt-users-file.ts'

const DEVICES_FILENAME = 'orca-devices.json'

const USAGE = `Uso: node config/scripts/educt/educt-users.mjs <comando> [--user-data <pasta>]

  list                          usuários, aparelhos de cada um e aparelhos sem usuário
  add <id> <nome> <papel>       cadastra um usuário (papel: ${EDUCT_ROLES.join(', ')})
  role <id> <papel>             troca o papel
  bind <deviceId> <id>          liga um aparelho pareado a um usuário
  unbind <deviceId>             desliga um aparelho
  remove <id>                   apaga o usuário e desliga os aparelhos dele

Pasta de dados: --user-data, ou ORCA_USER_DATA, ou $XDG_DATA_HOME/Orca, ou ~/.orca.`

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

function userDataPath(args) {
  const index = args.indexOf('--user-data')
  if (index !== -1) {
    const value = args[index + 1]
    if (!value) {
      fail('--user-data precisa de uma pasta')
    }
    args.splice(index, 2)
    return value
  }
  if (process.env.ORCA_USER_DATA) {
    return process.env.ORCA_USER_DATA
  }
  return process.env.XDG_DATA_HOME
    ? join(process.env.XDG_DATA_HOME, 'Orca')
    : join(homedir(), '.orca')
}

function readDevices(dataPath) {
  const path = join(dataPath, DEVICES_FILENAME)
  if (!existsSync(path)) {
    return []
  }
  const rows = JSON.parse(readFileSync(path, 'utf8'))
  return Array.isArray(rows) ? rows : []
}

function readUsers(dataPath) {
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

// Atomic and owner-only: the server may read the file at any moment.
function writeEductUsers(dataPath, file) {
  const path = eductUsersPath(dataPath)
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  renameSync(temporary, path)
}

function requireRole(role) {
  if (!EDUCT_ROLES.includes(role)) {
    fail(`Papel inválido: ${role}. Use ${EDUCT_ROLES.join(', ')}.`)
  }
}

function requireUser(file, id) {
  if (!file?.users.some((user) => user.id === id)) {
    fail(`Usuário não cadastrado: ${id}`)
  }
}

function revokeHint(deviceIds) {
  if (deviceIds.length > 0) {
    const commands = deviceIds.map((deviceId) => `  orca-ide pair revoke ${deviceId}\n`).join('')
    process.stdout.write(
      `O servidor relê o arquivo no máximo a cada 1 segundo e recusa o aparelho a partir daí. Para fechar a conexão na hora:\n${commands}`
    )
  }
}

function list(dataPath) {
  const file = readUsers(dataPath)
  if (!file) {
    process.stdout.write(
      `Usuários desligados: não existe ${eductUsersPath(dataPath)}. Todo aparelho pareado age como dono.\n`
    )
    return
  }
  const devices = readDevices(dataPath)
  const parentsOf = (deviceId) => {
    const row = devices.find((device) => device.deviceId === deviceId)
    return row ? [row.parentDeviceId, row.forkedFrom, row.createdByDeviceId] : []
  }
  for (const user of file.users) {
    process.stdout.write(`${user.id}  ${user.name}  (${user.role})\n`)
    for (const device of devices) {
      if (eductUserOfDevice(file, device.deviceId, parentsOf)?.id === user.id) {
        process.stdout.write(
          `    ${device.deviceId}  ${device.name ?? ''}  [${device.scope ?? ''}]\n`
        )
      }
    }
  }
  const unbound = devices.filter((device) => !eductUserOfDevice(file, device.deviceId, parentsOf))
  if (unbound.length > 0) {
    process.stdout.write('Aparelhos sem usuário (recusados):\n')
    for (const device of unbound) {
      process.stdout.write(
        `    ${device.deviceId}  ${device.name ?? ''}  [${device.scope ?? ''}]\n`
      )
    }
  }
}

function main() {
  const args = process.argv.slice(2)
  const dataPath = userDataPath(args)
  const [command, ...rest] = args
  if (command === 'list') {
    list(dataPath)
    return
  }
  const file = readUsers(dataPath)
  if (command === 'add') {
    const [id, name, role] = rest
    if (!id || !name || !role) {
      fail(USAGE)
    }
    requireRole(role)
    const next = file ?? { users: [], devices: {} }
    if (next.users.some((user) => user.id === id)) {
      fail(`Usuário já cadastrado: ${id}`)
    }
    next.users.push({ id, name, role })
    writeEductUsers(dataPath, next)
    if (!file) {
      process.stdout.write(
        'Arquivo criado: a partir de agora todo aparelho pareado sem usuário é recusado.\n'
      )
    }
    process.stdout.write(`Cadastrado: ${id}\n`)
    return
  }
  if (command === 'role') {
    const [id, role] = rest
    requireRole(role)
    requireUser(file, id)
    file.users = file.users.map((user) => (user.id === id ? { ...user, role } : user))
    writeEductUsers(dataPath, file)
    process.stdout.write(`${id} agora é ${role}\n`)
    return
  }
  if (command === 'bind') {
    const [deviceId, id] = rest
    requireUser(file, id)
    if (!readDevices(dataPath).some((device) => device.deviceId === deviceId)) {
      fail(`Aparelho não encontrado em ${DEVICES_FILENAME}: ${deviceId}`)
    }
    file.devices[deviceId] = id
    writeEductUsers(dataPath, file)
    process.stdout.write(`${deviceId} ligado a ${id}\n`)
    return
  }
  if (command === 'unbind') {
    const [deviceId] = rest
    if (!file || file.devices[deviceId] === undefined) {
      fail(`Aparelho sem vínculo: ${deviceId}`)
    }
    delete file.devices[deviceId]
    writeEductUsers(dataPath, file)
    process.stdout.write(`${deviceId} desligado\n`)
    revokeHint([deviceId])
    return
  }
  if (command === 'remove') {
    const [id] = rest
    requireUser(file, id)
    const deviceIds = Object.keys(file.devices).filter((deviceId) => file.devices[deviceId] === id)
    file.users = file.users.filter((user) => user.id !== id)
    for (const deviceId of deviceIds) {
      delete file.devices[deviceId]
    }
    writeEductUsers(dataPath, file)
    process.stdout.write(`Removido: ${id}\n`)
    revokeHint(deviceIds)
    return
  }
  fail(USAGE)
}

main()
