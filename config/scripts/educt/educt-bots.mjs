#!/usr/bin/env node
// Educt fork: each bot's rules in educt-users.json on the server: who reaches it, who decides for its
// turns, and where a message sent during another person's turn goes (see EDUCT.md).
import process from 'node:process'
import { fail, userDataPath } from './educt-user-data.mjs'
import {
  printUsersFile,
  readUsers,
  requireServerFolder,
  writeEductUsers
} from './educt-users-store.mjs'
import {
  EDUCT_BOT_APPROVALS,
  EDUCT_BOT_BUSY,
  EDUCT_BOT_LEVELS
} from '../../../src/main/educt/users/educt-users-file.ts'

const USAGE = `Uso: node config/scripts/educt/educt-bots.mjs <comando> [--user-data <pasta>]

  list                             as regras de cada bot
  access <botId> <id> <nível>      o acesso de uma pessoa ao bot (${EDUCT_BOT_LEVELS.join(', ')});
                                   "padrao" tira a pessoa da lista
  others <botId> <nível>           o acesso de quem não está na lista (sem regra: talk)
  approval <botId> <política>      quem aprova, responde e para o turno em andamento
                                   (${EDUCT_BOT_APPROVALS.join(', ')}; sem regra: requester)
  busy <botId> <política>          mensagem durante o turno de outra pessoa
                                   (${EDUCT_BOT_BUSY.join(', ')}; sem regra: queue)
  reset <botId>                    apaga as regras do bot

O id do bot sai de "orca bots list --json", rodado no servidor. Admin sempre alcança todo bot;
leitor nunca conversa, mesmo com talk. Com a pasta /etc/orca-educt/<uid do servidor>, as regras
ficam no arquivo de usuários dela: rode com sudo e --user-data.`

function requireChoice(choices, value, what) {
  if (!choices.includes(value)) {
    fail(`${what} deve ser ${choices.join(', ')}.`)
  }
  return value
}

function describeRules(rules) {
  const access = Object.entries(rules.access ?? {}).map(([id, level]) => `${id}=${level}`)
  return [
    `  acesso: ${access.length > 0 ? access.join(' ') : '(ninguém listado)'}; demais: ${rules.others ?? 'talk'}`,
    `  aprovação: ${rules.approval ?? 'requester'}; durante turno de outra pessoa: ${rules.busy ?? 'queue'}`
  ].join('\n')
}

function main() {
  const args = process.argv.slice(2)
  const dataPath = userDataPath(args)
  const [command, botId, ...rest] = args
  if (!command || command === '--help') {
    process.stdout.write(`${USAGE}\n`)
    return
  }
  printUsersFile(dataPath)
  requireServerFolder(dataPath)
  const file = readUsers(dataPath)
  if (!file) {
    fail('Os usuários estão desligados: cadastre as pessoas antes, com educt-users.mjs add.')
  }
  const bots = file.bots ?? {}
  if (command === 'list') {
    const entries = Object.entries(bots)
    process.stdout.write(
      entries.length === 0
        ? 'Nenhum bot com regra: todos seguem o papel de cada pessoa.\n'
        : `${entries.map(([id, rules]) => `${id}\n${describeRules(rules)}`).join('\n')}\n`
    )
    return
  }
  if (!botId) {
    fail(USAGE)
  }
  const rules = { ...bots[botId] }
  if (command === 'access') {
    const [userId, level] = rest
    if (!file.users.some((user) => user.id === userId)) {
      fail(`Usuário não encontrado: ${userId ?? ''}`)
    }
    const access = { ...rules.access }
    if (level === 'padrao') {
      delete access[userId]
    } else {
      access[userId] = requireChoice(EDUCT_BOT_LEVELS, level, 'O nível')
    }
    rules.access = access
  } else if (command === 'others') {
    rules.others = requireChoice(EDUCT_BOT_LEVELS, rest[0], 'O nível')
  } else if (command === 'approval') {
    rules.approval = requireChoice(EDUCT_BOT_APPROVALS, rest[0], 'A política')
  } else if (command === 'busy') {
    rules.busy = requireChoice(EDUCT_BOT_BUSY, rest[0], 'A política')
  } else if (command !== 'reset') {
    fail(USAGE)
  }
  const next = { ...bots }
  if (command === 'reset') {
    delete next[botId]
  } else {
    next[botId] = rules
  }
  writeEductUsers(dataPath, { ...file, bots: next })
  process.stdout.write(
    command === 'reset'
      ? `Regras de ${botId} apagadas.\n`
      : `${botId}\n${describeRules(rules)}\nO servidor relê o arquivo assim que ele muda.\n`
  )
}

main()
