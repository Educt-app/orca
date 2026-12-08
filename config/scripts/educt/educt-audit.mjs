#!/usr/bin/env node
// Educt fork: read the audit log the server writes to educt-audit.sqlite (see EDUCT.md).
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { fail, userDataPath } from './educt-user-data.mjs'

const AUDIT_FILENAME = 'educt-audit.sqlite'
const DEFAULT_LIMIT = 50

const USAGE = `Uso: node config/scripts/educt/educt-audit.mjs [opções] [--user-data <pasta>]

  --user <id>          só as ações desse usuário
  --bot <id ou nome>   só as ações desse bot
  --session <id>       as ações desse chat e os pushes de workers a quem ele passou trabalho
                       (o id do chat aparece em cada linha e não muda com /clear)
  --action <prefixo>   só as ações que começam assim (git.push, agent., bots.groups.)
  --since <AAAA-MM-DD> a partir desse dia (hora local)
  --limit <n>          quantas linhas, das mais novas (padrão ${DEFAULT_LIMIT})
  --json               uma linha JSON por ação, para outro programa ler

O servidor guarda 365 dias: as linhas mais antigas saem na primeira ação gravada depois que ele
sobe e de novo a cada 24 horas.
Pasta de dados: --user-data, ou ORCA_USER_DATA_PATH, ou a do orca-ide serve.`

function takeOption(args, name) {
  const index = args.indexOf(name)
  if (index === -1) {
    return undefined
  }
  const value = args[index + 1]
  if (!value || value.startsWith('--')) {
    fail(`${name} precisa de um valor`)
  }
  args.splice(index, 2)
  return value
}

function takeFlag(args, name) {
  const index = args.indexOf(name)
  if (index === -1) {
    return false
  }
  args.splice(index, 1)
  return true
}

function sinceOf(value) {
  if (value === undefined) {
    return null
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const [year, month, day] = match ? match.slice(1).map(Number) : []
  const date = match ? new Date(year, month - 1, day) : null
  // A day that doesn't exist (2026-02-30) rolls over to another; refuse it.
  if (
    !date ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    fail('--since precisa de uma data AAAA-MM-DD que exista')
  }
  return date.getTime()
}

function limitOf(value) {
  if (value === undefined) {
    return DEFAULT_LIMIT
  }
  const limit = Number(value)
  if (!Number.isInteger(limit) || limit < 1) {
    fail('--limit precisa de um número inteiro maior que zero')
  }
  return limit
}

const pad = (value) => String(value).padStart(2, '0')

function localTime(at) {
  const date = new Date(at)
  const offset = -date.getTimezoneOffset()
  const sign = offset < 0 ? '-' : '+'
  const zone = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${zone}`
}

function query(db, filters) {
  const where = []
  const values = []
  if (filters.user) {
    where.push('user_id = ?')
    values.push(filters.user)
  }
  if (filters.bot) {
    where.push('(bot_id = ? OR bot_name = ?)')
    values.push(filters.bot, filters.bot)
  }
  if (filters.session) {
    // The chat's own rows and the pushes of work it handed to a worker.
    where.push("(session_id = ? OR json_extract(detail, '$.fromChat') = ?)")
    values.push(filters.session, filters.session)
  }
  if (filters.action) {
    where.push("action LIKE ? ESCAPE '\\'")
    values.push(`${filters.action.replace(/[\\%_]/g, (char) => `\\${char}`)}%`)
  }
  if (filters.since !== null) {
    where.push('at >= ?')
    values.push(filters.since)
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  const rows = db
    .prepare(`SELECT * FROM audit ${clause} ORDER BY at DESC, id DESC LIMIT ?`)
    .all(...values, filters.limit)
  return rows.toReversed()
}

function printRows(rows, asJson) {
  if (asJson) {
    for (const row of rows) {
      process.stdout.write(
        `${JSON.stringify({ ...row, detail: row.detail ? JSON.parse(row.detail) : null })}\n`
      )
    }
    return
  }
  if (rows.length === 0) {
    process.stdout.write('Nenhuma ação registrada com esses filtros.\n')
    return
  }
  for (const row of rows) {
    const who = row.user_id ? `${row.user_name} (${row.user_id})` : 'sem usuário'
    const bot = row.bot_id ? ` · bot ${row.bot_name ?? row.bot_id}` : ''
    const chat = row.session_id ? ` · chat ${row.session_id}` : ''
    const detail = row.detail ? ` ${row.detail}` : ''
    process.stdout.write(`${localTime(row.at)}  ${who}${bot}${chat}  ${row.action}${detail}\n`)
  }
}

// Read-only: the query never writes, and SQLite makes the WAL's -shm itself when a clean stop removed it.
function openAudit(path) {
  let db
  try {
    db = new DatabaseSync(path, { readOnly: true })
    db.prepare('SELECT 1 FROM audit LIMIT 1').get()
    return db
  } catch (error) {
    db?.close()
    return fail(`Não consegui ler ${path}: ${error.message}`)
  }
}

function main() {
  const args = process.argv.slice(2)
  if (takeFlag(args, '--help') || takeFlag(args, '-h')) {
    process.stdout.write(`${USAGE}\n`)
    return
  }
  const dataPath = userDataPath(args)
  const filters = {
    user: takeOption(args, '--user'),
    bot: takeOption(args, '--bot'),
    session: takeOption(args, '--session'),
    action: takeOption(args, '--action'),
    since: sinceOf(takeOption(args, '--since')),
    limit: limitOf(takeOption(args, '--limit'))
  }
  const asJson = takeFlag(args, '--json')
  if (args.length > 0) {
    fail(`Não reconheço: ${args.join(' ')}\n\n${USAGE}`)
  }
  const path = join(dataPath, AUDIT_FILENAME)
  if (!existsSync(path)) {
    fail(
      `Não existe ${path}. O servidor cria o arquivo na primeira ação registrada, e só com usuários ligados.`
    )
  }
  // Opening it leaves its -wal and -shm owned by whoever ran this: another user (sudo) would lock the
  // server out of its own database.
  if (typeof process.getuid === 'function' && statSync(path).uid !== process.getuid()) {
    fail(`Rode como o usuário dono de ${path} (o do servidor), sem sudo.`)
  }
  const db = openAudit(path)
  try {
    printRows(query(db, filters), asJson)
  } catch (error) {
    fail(`Não consegui ler ${path}: ${error.message}`)
  } finally {
    db.close()
  }
}

main()
