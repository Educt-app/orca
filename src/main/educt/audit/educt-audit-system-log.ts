// Educt fork: a copy of each audit row in the system log, which the server's own user can read but
// not delete (EDUCT.md, Auditoria). On Linux one `systemd-cat` takes the rows on its stdin, one JSON
// line each, into journald. The database stays the main record: this copy is best effort.
import { spawnProcess } from '@orca/process-host'
import type { EductAuditEntry } from './educt-audit-store'

export const EDUCT_AUDIT_SYSTEM_LOG_ID = 'orca-educt-audit'
/** After `systemd-cat` fails to start, the next try waits this long; one that quits restarts at once. */
const RESTART_AFTER_MS = 60_000

type ErrorListener = (error: Error) => void

export type EductSystemLogger = {
  stdin: {
    write: (line: string) => boolean
    end: () => void
    on: (event: 'error', listener: ErrorListener) => unknown
  } | null
  on(event: 'error', listener: ErrorListener): unknown
  on(event: 'exit', listener: () => void): unknown
  unref: () => void
}

export type EductAuditSystemLogOptions = {
  platform?: NodeJS.Platform
  spawn?: () => EductSystemLogger
  now?: () => number
}

/** The row as journald keeps it: `journalctl -t orca-educt-audit -o cat`. */
export function eductAuditSystemLogLine(entry: EductAuditEntry): string {
  return JSON.stringify({
    at: new Date(entry.at).toISOString(),
    userId: entry.user?.id ?? null,
    userName: entry.user?.name ?? null,
    deviceId: entry.deviceId,
    botId: entry.bot?.id ?? null,
    botName: entry.bot?.name ?? null,
    sessionId: entry.sessionId,
    action: entry.action,
    detail: entry.detail
  })
}

function spawnSystemdCat(): EductSystemLogger {
  return spawnProcess({
    program: 'systemd-cat',
    args: [`--identifier=${EDUCT_AUDIT_SYSTEM_LOG_ID}`],
    stdio: ['pipe', 'ignore', 'ignore']
  })
}

export class EductAuditSystemLog {
  private readonly platform: NodeJS.Platform
  private readonly spawn: () => EductSystemLogger
  private readonly now: () => number
  private logger: EductSystemLogger | null = null
  private restartAt = 0
  private lastProblem: string | null = null

  constructor(options: EductAuditSystemLogOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.spawn = options.spawn ?? spawnSystemdCat
    this.now = options.now ?? Date.now
  }

  /** Off the Linux server, nothing. A row told while `systemd-cat` is down misses only this copy. */
  write(entry: EductAuditEntry): void {
    if (this.platform !== 'linux') {
      return
    }
    const logger = this.logger ?? this.start()
    logger?.stdin?.write(`${eductAuditSystemLogLine(entry)}\n`)
  }

  close(): void {
    const logger = this.logger
    this.logger = null
    logger?.stdin?.end()
  }

  private start(): EductSystemLogger | null {
    if (this.now() < this.restartAt) {
      return null
    }
    let logger: EductSystemLogger
    try {
      logger = this.spawn()
    } catch (error) {
      this.lose(null, `cannot start systemd-cat: ${String(error)}`, true)
      return null
    }
    // A missing program arrives as an error; a quit (killed, or journald restarting) as an exit.
    logger.on('error', (error) => this.lose(logger, `systemd-cat failed: ${String(error)}`, true))
    logger.on('exit', () => this.lose(logger, 'systemd-cat quit', false))
    logger.stdin?.on('error', (error) =>
      this.lose(logger, `systemd-cat input: ${String(error)}`, false)
    )
    logger.unref()
    this.logger = logger
    return logger
  }

  private lose(logger: EductSystemLogger | null, problem: string, wait: boolean): void {
    if (logger !== null && logger !== this.logger) {
      return
    }
    this.logger = null
    if (wait) {
      this.restartAt = this.now() + RESTART_AFTER_MS
    }
    if (problem !== this.lastProblem) {
      this.lastProblem = problem
      console.error(`[educt] audit copy to the system log stopped: ${problem}`)
    }
  }
}
