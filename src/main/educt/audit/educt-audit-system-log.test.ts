import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { eductAudit, setEductAuditTarget } from './educt-audit'
import type { EductAuditEntry } from './educt-audit-store'
import { EDUCT_AUDIT_SYSTEM_LOG_PREFIX, eductAuditSystemLog } from './educt-audit-system-log'

const ROW: EductAuditEntry = {
  at: 1_800_000_000_000,
  user: { id: 'ana', name: 'Ana' },
  deviceId: 'device-1',
  bot: { id: 'bot-1', name: 'Educt Task' },
  sessionId: 'chat-1',
  action: 'agentSession.send',
  detail: { chars: 12 },
  operation: 'request-1'
}

function captured(platform: NodeJS.Platform | null) {
  const lines: string[] = []
  const log = eductAuditSystemLog(platform, { write: (line: string) => lines.push(line) })
  return { log, lines }
}

describe('Educt audit copy to the system log', () => {
  it('writes each row as one prefixed JSON line on Linux', () => {
    const { log, lines } = captured('linux')
    expect(log.write(ROW)).toBe(true)
    expect(log.write({ ...ROW, user: null, detail: null, operation: undefined })).toBe(true)
    expect(lines.every((line) => line.startsWith(EDUCT_AUDIT_SYSTEM_LOG_PREFIX))).toBe(true)
    expect(lines.every((line) => line.endsWith('}\n') && !line.slice(0, -1).includes('\n'))).toBe(
      true
    )
    expect(
      lines.map((line) => JSON.parse(line.slice(EDUCT_AUDIT_SYSTEM_LOG_PREFIX.length)))
    ).toEqual([
      {
        at: '2027-01-15T08:00:00.000Z',
        userId: 'ana',
        userName: 'Ana',
        deviceId: 'device-1',
        botId: 'bot-1',
        botName: 'Educt Task',
        sessionId: 'chat-1',
        action: 'agentSession.send',
        detail: { chars: 12 },
        operation: 'request-1'
      },
      expect.objectContaining({ userId: null, detail: null, operation: null })
    ])
  })

  it('copies nothing off Linux, nor under the test runner', () => {
    for (const platform of ['darwin', 'win32', null] as const) {
      const { log, lines } = captured(platform)
      expect(log.write(ROW)).toBe(false)
      expect(lines).toEqual([])
    }
  })

  it('says the copy did not go out when the output throws', () => {
    const log = eductAuditSystemLog('linux', {
      write: () => {
        throw new Error('EPIPE')
      }
    })
    expect(log.write(ROW)).toBe(false)
  })
})

describe('Educt audit rows and the system log', () => {
  let dir: string
  let lines: string[]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'educt-audit-system-log-'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    setEductAuditTarget(null)
    vi.restoreAllMocks()
    removeTreeSync(dir)
  })

  function auditTo(userDataPath: string, platform: NodeJS.Platform | null, usersOn = true): void {
    const copy = captured(platform)
    lines = copy.lines
    setEductAuditTarget({ userDataPath, usersOn: () => usersOn, systemLog: copy.log })
  }

  // A file where the data folder should be: the database cannot open.
  function brokenDataFolder(): string {
    const notAFolder = join(dir, 'not-a-folder')
    writeFileSync(notAFolder, '')
    return notAFolder
  }

  it('copies a new row once, and not the same operation told again', () => {
    auditTo(dir, 'linux')
    expect(eductAudit(ROW)).toBe(true)
    expect(eductAudit(ROW)).toBe(true)
    expect(lines).toHaveLength(1)
  })

  it('counts a row the database lost as recorded once journald has it, so callers do not repeat it', () => {
    auditTo(brokenDataFolder(), 'linux')
    expect(eductAudit(ROW)).toBe(true)
    expect(lines).toHaveLength(1)
  })

  it('leaves a row the database lost unrecorded off Linux, so callers try again', () => {
    auditTo(brokenDataFolder(), 'darwin')
    expect(eductAudit(ROW)).toBe(false)
    expect(lines).toHaveLength(0)
  })

  it('copies nothing while users are off', () => {
    auditTo(dir, 'linux', false)
    expect(eductAudit(ROW)).toBe(false)
    expect(lines).toHaveLength(0)
  })
})
