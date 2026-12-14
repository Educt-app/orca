import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { eductAudit, setEductAuditTarget } from './educt-audit'
import type { EductAuditEntry } from './educt-audit-store'
import { EductAuditSystemLog, type EductSystemLogger } from './educt-audit-system-log'

// A stand-in for systemd-cat: what it was told, and a way to make it fail or quit.
function fakeLogger() {
  const lines: string[] = []
  const listeners = new Map<string, ((error: Error) => void)[]>()
  let ended = false
  const logger: EductSystemLogger = {
    stdin: {
      write: (line) => {
        lines.push(line)
        return true
      },
      end: () => {
        ended = true
      },
      on: () => {}
    },
    on: (event: string, listener: (error: Error) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener])
    },
    unref: () => {}
  }
  return {
    logger,
    lines,
    ended: () => ended,
    emit: (event: 'error' | 'exit') => {
      for (const listener of listeners.get(event) ?? []) {
        listener(new Error('spawn systemd-cat ENOENT'))
      }
    }
  }
}

const ROW: EductAuditEntry = {
  at: 1_800_000_000_000,
  user: { id: 'ana', name: 'Ana' },
  deviceId: 'device-1',
  bot: { id: 'bot-1', name: 'Educt Task' },
  sessionId: 'chat-1',
  action: 'agentSession.send',
  detail: { chars: 12 }
}

let now = 0
let error: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  now = 0
  error = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

function systemLog(spawned: ReturnType<typeof fakeLogger>[], platform: NodeJS.Platform = 'linux') {
  return new EductAuditSystemLog({
    platform,
    now: () => now,
    spawn: () => {
      const next = fakeLogger()
      spawned.push(next)
      return next.logger
    }
  })
}

describe('Educt audit copy to the system log', () => {
  it('writes nothing off Linux', () => {
    const spawned: ReturnType<typeof fakeLogger>[] = []
    systemLog(spawned, 'darwin').write(ROW)
    expect(spawned).toHaveLength(0)
  })

  it('sends each row as one JSON line to a single systemd-cat', () => {
    const spawned: ReturnType<typeof fakeLogger>[] = []
    const log = systemLog(spawned)
    log.write(ROW)
    log.write({ ...ROW, action: 'bots.update', user: null, detail: null })
    expect(spawned).toHaveLength(1)
    expect(spawned[0].lines.map((line) => JSON.parse(line))).toEqual([
      {
        at: '2027-01-15T08:00:00.000Z',
        userId: 'ana',
        userName: 'Ana',
        deviceId: 'device-1',
        botId: 'bot-1',
        botName: 'Educt Task',
        sessionId: 'chat-1',
        action: 'agentSession.send',
        detail: { chars: 12 }
      },
      expect.objectContaining({ action: 'bots.update', userId: null, detail: null })
    ])
    expect(spawned[0].lines.every((line) => line.endsWith('}\n'))).toBe(true)
  })

  it('starts a new systemd-cat at once when the last one quits, as a kill would', () => {
    const spawned: ReturnType<typeof fakeLogger>[] = []
    const log = systemLog(spawned)
    log.write(ROW)
    spawned[0].emit('exit')
    log.write(ROW)
    expect(spawned).toHaveLength(2)
    expect(spawned[1].lines).toHaveLength(1)
  })

  it('waits a minute after systemd-cat fails to start, and says so once', () => {
    const spawned: ReturnType<typeof fakeLogger>[] = []
    const log = systemLog(spawned)
    log.write(ROW)
    spawned[0].emit('error')
    now = 59_999
    log.write(ROW)
    expect(spawned).toHaveLength(1)
    now = 60_000
    log.write(ROW)
    spawned[1].emit('error')
    expect(spawned).toHaveLength(2)
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('ends the input on close, and a late quit of that one leaves the next alone', () => {
    const spawned: ReturnType<typeof fakeLogger>[] = []
    const log = systemLog(spawned)
    log.write(ROW)
    log.close()
    expect(spawned[0].ended()).toBe(true)
    log.write(ROW)
    spawned[0].emit('exit')
    log.write(ROW)
    expect(spawned).toHaveLength(2)
    expect(spawned[1].lines).toHaveLength(2)
  })
})

describe('Educt audit rows and the system log', () => {
  let dir: string
  const copied: EductAuditEntry[] = []

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'educt-audit-system-log-'))
    copied.length = 0
  })

  afterEach(() => {
    setEductAuditTarget(null)
    removeTreeSync(dir)
  })

  it('copies a new row once, and not the same operation told again', () => {
    setEductAuditTarget({
      userDataPath: dir,
      usersOn: () => true,
      systemLog: { write: (row) => copied.push(row) }
    })
    const row = { ...ROW, operation: 'request-1' }
    expect(eductAudit(row)).toBe(true)
    expect(eductAudit(row)).toBe(true)
    expect(copied).toHaveLength(1)
  })

  it('still copies the row when the database cannot be written', () => {
    // A file where the data folder should be: the database cannot open.
    const notAFolder = join(dir, 'not-a-folder')
    writeFileSync(notAFolder, '')
    setEductAuditTarget({
      userDataPath: notAFolder,
      usersOn: () => true,
      systemLog: { write: (row) => copied.push(row) }
    })
    expect(eductAudit(ROW)).toBe(false)
    expect(eductAudit(ROW)).toBe(false)
    expect(copied).toHaveLength(2)
  })

  it('copies nothing while users are off', () => {
    setEductAuditTarget({
      userDataPath: dir,
      usersOn: () => false,
      systemLog: { write: (row) => copied.push(row) }
    })
    expect(eductAudit(ROW)).toBe(false)
    expect(copied).toHaveLength(0)
  })
})
