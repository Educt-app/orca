#!/usr/bin/env node
// Educt fork: manage the people in educt-users.json on the server (see EDUCT.md).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fail, userDataPath } from './educt-user-data.mjs'
import {
  DEVICES_FILENAME,
  readUsers,
  requireServerFolder,
  systemUsersDir,
  usersFilePath,
  writeEductUsers
} from './educt-users-store.mjs'
import {
  EDUCT_ROLES,
  EDUCT_SYSTEM_USERS_DIR,
  eductBindingOf,
  eductParentsIn,
  eductUserOfDevice,
  eductUsersPath
} from '../../../src/main/educt/users/educt-users-file.ts'

const USAGE = `Uso: node config/scripts/educt/educt-users.mjs <comando> [--user-data <pasta>]

  list                          usuários, aparelhos de cada um e aparelhos sem usuário
  add <id> <nome> <papel>       cadastra um usuário (papel: ${EDUCT_ROLES.join(', ')})
  role <id> <papel>             troca o papel
  bind <deviceId> <id>          liga um aparelho pareado a um usuário
  unbind <deviceId>             desliga um aparelho
  remove <id>                   apaga o usuário e desliga os aparelhos dele

Pasta de dados: --user-data, ou ORCA_USER_DATA_PATH, ou a do orca-ide serve
(Linux: $XDG_CONFIG_HOME/orca ou ~/.config/orca).
Com a pasta ${EDUCT_SYSTEM_USERS_DIR}/<uid do servidor>, o arquivo de usuários fica nela:
rode com sudo e --user-data.`

function readDevices(dataPath) {
  const path = join(dataPath, DEVICES_FILENAME)
  if (!existsSync(path)) {
    return []
  }
  try {
    const rows = JSON.parse(readFileSync(path, 'utf8'))
    return Array.isArray(rows) ? rows : []
  } catch {
    return fail(`${path} está ilegível ou corrompido. Confira o arquivo antes de continuar.`)
  }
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
      `O servidor relê o arquivo assim que ele muda e fecha as conexões desses aparelhos. Para apagar o pareamento:\n${commands}`
    )
  }
}

function printDevice(device) {
  process.stdout.write(`    ${device.deviceId}  ${device.name ?? ''}  [${device.scope ?? ''}]\n`)
}

function list(dataPath) {
  const file = readUsers(dataPath)
  if (!file) {
    const path = usersFilePath(dataPath)
    process.stdout.write(
      systemUsersDir(dataPath)
        ? `Não existe ${path}: com a pasta ${dirname(path)}, o servidor não aceita nenhum aparelho até o arquivo existir.\n`
        : `Usuários desligados: não existe ${path}. Todo aparelho pareado age como dono.\n`
    )
    return
  }
  const devices = readDevices(dataPath)
  const parentsOf = eductParentsIn(devices)
  for (const user of file.users) {
    process.stdout.write(`${user.id}  ${user.name}  (${user.role})\n`)
    for (const device of devices) {
      if (eductUserOfDevice(file, device.deviceId, parentsOf)?.id === user.id) {
        printDevice(device)
      }
    }
  }
  const unbound = devices.filter((device) => !eductUserOfDevice(file, device.deviceId, parentsOf))
  // A refused device never records a sign-in, so lastSeenAt only tells who got in at some point.
  const seen = unbound.filter((device) => device.lastSeenAt > 0)
  const neverIn = unbound.filter((device) => !(device.lastSeenAt > 0))
  if (seen.length > 0) {
    process.stdout.write('Sem usuário, já entraram alguma vez (recusados agora):\n')
    seen.forEach(printDevice)
  }
  if (neverIn.length > 0) {
    process.stdout.write(
      'Sem usuário, nunca entraram (ofertas de pareamento não usadas ou aparelhos recusados):\n'
    )
    neverIn.forEach(printDevice)
  }
}

function unbind(dataPath, file, deviceId) {
  if (file && file.devices[deviceId] === undefined) {
    const binding = eductBindingOf(file, deviceId, eductParentsIn(readDevices(dataPath)))
    if (binding) {
      const { user, boundDeviceId } = binding
      fail(
        `${deviceId} herda o usuário ${user.id} do aparelho ${boundDeviceId}. Desligue ${boundDeviceId} ou apague o pareamento com: orca-ide pair revoke ${deviceId}`
      )
    }
  }
  if (!file || file.devices[deviceId] === undefined) {
    fail(`Aparelho sem vínculo: ${deviceId}`)
  }
  delete file.devices[deviceId]
  const still = eductBindingOf(file, deviceId, eductParentsIn(readDevices(dataPath)))
  if (still) {
    fail(
      `Nada foi gravado: sem o vínculo próprio, ${deviceId} continuaria entrando como ${still.user.id} pelo aparelho ${still.boundDeviceId}. Desligue ${still.boundDeviceId} ou apague o pareamento com: orca-ide pair revoke ${deviceId}`
    )
  }
  writeEductUsers(dataPath, file)
  process.stdout.write(`${deviceId} desligado\n`)
  revokeHint([deviceId])
}

// The server picks its file when it starts: until it restarts, it may still read the data folder's.
function warnStaleCopy(dataPath) {
  const stale = eductUsersPath(dataPath)
  if (systemUsersDir(dataPath) && existsSync(stale)) {
    process.stdout.write(
      `Atenção: ${stale} ainda existe. Um servidor que subiu antes da pasta do root ainda lê esse arquivo, e as mudanças daqui só valem depois de reiniciar. Apague esse arquivo e reinicie o servidor.\n`
    )
  }
}

function main() {
  const args = process.argv.slice(2)
  const dataPath = userDataPath(args)
  const [command, ...rest] = args
  process.stdout.write(
    `Pasta de dados: ${dataPath}\nArquivo de usuários: ${usersFilePath(dataPath)}\n`
  )
  warnStaleCopy(dataPath)
  if (command === 'list') {
    list(dataPath)
    return
  }
  if (!['add', 'role', 'bind', 'unbind', 'remove'].includes(command)) {
    fail(USAGE)
  }
  requireServerFolder(dataPath)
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
    next.users.push({ id, name: name.trim(), role })
    writeEductUsers(dataPath, next)
    if (!file) {
      process.stdout.write(
        'Arquivo criado: a partir de agora todo aparelho pareado sem usuário é recusado.\n'
      )
      if (systemUsersDir(dataPath)) {
        process.stdout.write(
          'Reinicie o servidor: ele só passa a usar este arquivo ao subir de novo.\n'
        )
      }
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
    const current = eductBindingOf(file, deviceId, eductParentsIn(readDevices(dataPath)))
    if (current?.boundDeviceId === deviceId && current.user.id === id) {
      process.stdout.write(`${deviceId} já estava ligado a ${id}\n`)
      return
    }
    if (current && current.user.id !== id) {
      const how =
        current.boundDeviceId === deviceId
          ? 'já está ligado a'
          : `herda, do aparelho ${current.boundDeviceId}, o usuário`
      fail(
        `${deviceId} ${how} ${current.user.id}. Desfaça esse vínculo antes. Para cada pessoa, gere uma oferta nova com: orca-ide pair --rotate --json`
      )
    }
    file.devices[deviceId] = id
    writeEductUsers(dataPath, file)
    process.stdout.write(`${deviceId} ligado a ${id}\n`)
    return
  }
  if (command === 'unbind') {
    unbind(dataPath, file, rest[0])
    return
  }
  const [id] = rest
  requireUser(file, id)
  const deviceIds = Object.keys(file.devices).filter((deviceId) => file.devices[deviceId] === id)
  file.users = file.users.filter((user) => user.id !== id)
  for (const deviceId of deviceIds) {
    delete file.devices[deviceId]
  }
  // The person leaves each bot's access list too (educt-bots.mjs).
  for (const rules of Object.values(file.bots ?? {})) {
    delete rules.access?.[id]
  }
  const parentsOf = eductParentsIn(readDevices(dataPath))
  const stillIn = deviceIds
    .map((deviceId) => ({ deviceId, binding: eductBindingOf(file, deviceId, parentsOf) }))
    .filter(({ binding }) => binding)
  if (stillIn.length > 0) {
    const lines = stillIn.map(
      ({ deviceId, binding }) =>
        `  ${deviceId} continuaria entrando como ${binding.user.id} pelo aparelho ${binding.boundDeviceId}`
    )
    fail(
      `Nada foi gravado:\n${lines.join('\n')}\nDesfaça esses vínculos antes ou apague os pareamentos com orca-ide pair revoke.`
    )
  }
  writeEductUsers(dataPath, file)
  process.stdout.write(`Removido: ${id}\n`)
  revokeHint(deviceIds)
}

main()
