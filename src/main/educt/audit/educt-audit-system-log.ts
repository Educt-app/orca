// Educt fork: a copy of each audit row on the server's error output (EDUCT.md, Auditoria). On the
// Linux server the service hands that output straight to journald: the server's own user can read the
// lines but cannot delete them, and has no process or file in between to stop or swap.
import type { EductAuditEntry } from './educt-audit-store'

/** Every copied row starts with this: `journalctl -u <service> -o cat | grep '^\[educt-audit\] '`. */
export const EDUCT_AUDIT_SYSTEM_LOG_PREFIX = '[educt-audit] '

export type EductAuditSystemLog = {
  /** Whether the copy went out; false off Linux, where nothing is copied. */
  write: (entry: EductAuditEntry) => boolean
}

export function eductAuditSystemLogLine(entry: EductAuditEntry): string {
  return `${EDUCT_AUDIT_SYSTEM_LOG_PREFIX}${JSON.stringify({
    at: new Date(entry.at).toISOString(),
    userId: entry.user?.id ?? null,
    userName: entry.user?.name ?? null,
    deviceId: entry.deviceId,
    botId: entry.bot?.id ?? null,
    botName: entry.bot?.name ?? null,
    sessionId: entry.sessionId,
    action: entry.action,
    detail: entry.detail,
    operation: entry.operation ?? null
  })}\n`
}

/** `platform` null turns the copy off: the test runner's default, as upstream's row cache does, so a
 *  test gets the same answers on every platform. */
export function eductAuditSystemLog(
  platform: NodeJS.Platform | null = process.env.VITEST ? null : process.platform,
  output: { write: (line: string) => unknown } = process.stderr
): EductAuditSystemLog {
  return {
    write: (entry) => {
      if (platform !== 'linux') {
        return false
      }
      try {
        output.write(eductAuditSystemLogLine(entry))
        return true
      } catch {
        return false
      }
    }
  }
}
