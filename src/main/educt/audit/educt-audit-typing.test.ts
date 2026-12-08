import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { ANA, eductServerWithAna, writeEductUsers } from '../users/educt-test-server.test-fixture'
import { eductAuditTerminalSend } from './educt-audit-requests'
import { setEductAuditTarget } from './educt-audit'
import { eductAuditPath } from './educt-audit-store'
import {
  EDUCT_TYPING_QUIET_MS,
  eductAuditTyped,
  eductAuditTypedDelivered
} from './educt-audit-typing'
import { eductAuditRows, resetEductAudit } from './educt-audit.test-fixture'

// 2030-01-01, a fixed clock for typing sessions.
const NOW = 1_893_456_000_000

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-audit-typing-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

describe('Educt audit of typing', () => {
  it('records who typed into which terminal, once per typing session, never the text', async () => {
    const { caller, deviceId } = await eductServerWithAna(dir)
    const typed = (terminal: string, text: string, at: number) =>
      eductAuditTyped(deviceId, terminal, text, false, at)
    typed('t1', 'sudo ls', NOW)
    // A password at a prompt that doesn't echo, in the same session: no new row, never its text.
    typed('t1', 'hunter2-secret\r', NOW + 60_000)
    // After a quiet spell, a new session.
    typed('t1', 'ls\r', NOW + 60_000 + EDUCT_TYPING_QUIET_MS)
    typed('t2', '\u001b[A\r', NOW)
    // Not typing: a terminal's own replies, mouse and focus reports.
    for (const reply of [
      '\u001b[12;3R',
      '\u001b[?1;2c',
      '\u001b]11;rgb:0000/0000/0000\u0007',
      '\u001bP>|xterm.js(5.5.0)\u001b\\',
      '\u001b[?1u',
      '\u001b[<0;10;5M',
      '\u001b[I'
    ]) {
      typed('t3', reply, NOW)
    }
    // Scrolling a phone or a mouse wheel sends up and down arrows alone: no session.
    typed('t8', '\u001b[A\u001b[A\u001bOB', NOW)
    // The kitty keyboard protocol's Ctrl-C is a key.
    typed('t4', '\u001b[99;5u', NOW)
    // `terminal.send` keystrokes: a terminal's reply never counts; an agent's keys are its own.
    eductAuditTerminalSend(
      caller,
      { terminal: 't5', text: '\u001b[1;1R', inputKind: 'query-reply' },
      true
    )
    eductAuditTerminalSend(caller, { terminal: 't5', enter: true }, true)
    eductAuditTerminalSend({ ...caller, agent: true }, { terminal: 't5', text: 'make' }, true)
    // The binary stream counts only what the terminal took.
    for (const outcome of ['rejected', 'paused', 'failed']) {
      eductAuditTypedDelivered(outcome, deviceId, 't6', 'ls\r')
    }
    eductAuditTypedDelivered('delivered', deviceId, 't7', 'ls\r')
    expect(
      eductAuditRows(dir).map(({ action, user_id, at, detail }) => ({
        action,
        user_id,
        at,
        detail: JSON.parse(String(detail))
      }))
    ).toEqual([
      { action: 'terminal.typed', user_id: 'ana', at: NOW, detail: { terminal: 't1' } },
      {
        action: 'terminal.typed',
        user_id: 'ana',
        at: NOW + 60_000 + EDUCT_TYPING_QUIET_MS,
        detail: { terminal: 't1' }
      },
      { action: 'terminal.typed', user_id: 'ana', at: NOW, detail: { terminal: 't2' } },
      { action: 'terminal.typed', user_id: 'ana', at: NOW, detail: { terminal: 't4' } },
      {
        action: 'terminal.typed',
        user_id: 'ana',
        at: expect.any(Number),
        detail: { terminal: 't5' }
      },
      {
        action: 'terminal.typed',
        user_id: 'ana',
        at: expect.any(Number),
        detail: { terminal: 't5', via: 'agent-cli' }
      },
      {
        action: 'terminal.typed',
        user_id: 'ana',
        at: expect.any(Number),
        detail: { terminal: 't7' }
      }
    ])
    expect(readFileSync(eductAuditPath(dir)).toString('latin1')).not.toContain('hunter2-secret')
  })

  it('starts a new session when the device is bound to someone else', async () => {
    const { registry, deviceId } = await eductServerWithAna(dir)
    eductAuditTyped(deviceId, 't1', 'ls', false, NOW)
    const bia = { id: 'bia', name: 'Bia', role: 'member' as const }
    writeEductUsers(dir, { users: [ANA, bia], devices: { [deviceId]: 'bia' } })
    await registry.refreshUsers()
    eductAuditTyped(deviceId, 't1', 'pwd', false, NOW + 60_000)
    expect(eductAuditRows(dir).map(({ user_id }) => user_id)).toEqual(['ana', 'bia'])
  })

  it('starts the session again when its first row could not be written', async () => {
    const { deviceId } = await eductServerWithAna(dir)
    setEductAuditTarget({ userDataPath: join(dir, 'missing', 'folder'), usersOn: () => true })
    eductAuditTyped(deviceId, 't1', 'ls', false, NOW)
    setEductAuditTarget({ userDataPath: dir, usersOn: () => true })
    eductAuditTyped(deviceId, 't1', '\r', false, NOW + 1000)
    expect(eductAuditRows(dir).map(({ at }) => at)).toEqual([NOW + 1000])
  })

  it('records nothing while users are off', async () => {
    const { deviceId } = await eductServerWithAna(dir, false)
    eductAuditTyped(deviceId, 't1', 'ls\r', false, NOW)
    expect(existsSync(eductAuditPath(dir))).toBe(false)
  })
})
