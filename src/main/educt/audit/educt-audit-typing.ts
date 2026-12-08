// Educt fork: who typed into which terminal, and when, from the keystrokes a terminal took (the
// desktop's binary stream, a phone's live mode, a raw `terminal.send`). One row per typing session: a
// person's first key in a terminal after a quiet spell. Never the text: a password typed at a prompt
// that doesn't echo comes in the same way; the commands themselves are in the terminal.
import { eductUserOfPairedDevice } from '../users/educt-device-registry'
import { eductAudit, eductAuditOn } from './educt-audit'

/** Typing in a terminal after this long without a key starts a new session. */
export const EDUCT_TYPING_QUIET_MS = 5 * 60_000
/** Sessions followed at once, across every device; the oldest goes past it. */
const MAX_SESSIONS = 1024

/** When each device last typed into each terminal. */
const lastTyped = new Map<string, number>()

// What a terminal sends back on its own, and the mouse and focus reports a view sends: cursor and
// status reports, device attributes, window and mode reports, focus in/out, the kitty keyboard
// protocol's flags reply, SGR and X10 mouse reports, and the string replies (OSC, DCS, SOS, PM, APC)
// up to BEL or ST, and the up and down arrows a phone's scroll gesture and a mouse wheel send. A
// modified F3 is byte-identical to a cursor report and is taken as one, as upstream does. Whatever is
// left of an input is keys a person pressed; a Return after a recalled command still counts.
const NOT_TYPING =
  // oxlint-disable-next-line no-control-regex -- terminal escape sequences are control characters.
  /\u001b[[O][AB]|\u001b\[[?>=]?[\d;]*\$?[RcntyIO]|\u001b\[\?[\d;]*u|\u001b\[<[\d;]*[Mm]|\u001b\[M[\s\S]{3}|\u001b[\]PX^_][\s\S]*?(?:\u0007|\u001b\\)/gu

/** Whether `text` holds a key a person pressed, not only replies and mouse or focus reports. */
export function eductIsTyping(text: string): boolean {
  return text.replace(NOT_TYPING, '') !== ''
}

/** An agent's keystrokes over a device's pairing are its own, apart from the person's; a device
 *  bound to someone else starts that person's own session. */
const keyOf = (deviceId: string, userId: string, terminal: string, agent: boolean): string =>
  `${deviceId}\u0000${userId}\u0000${agent ? 'agent' : 'person'}\u0000${terminal}`

/** Keys a paired device typed and the terminal took; the first after a quiet spell is recorded. */
export function eductAuditTyped(
  deviceId: string | undefined,
  terminal: string,
  text: string,
  agent = false,
  now = Date.now()
): void {
  if (!deviceId || !terminal || !eductAuditOn() || !eductIsTyping(text)) {
    return
  }
  const user = eductUserOfPairedDevice(deviceId)
  const key = keyOf(deviceId, user?.id ?? '', terminal, agent)
  const last = lastTyped.get(key)
  lastTyped.delete(key)
  lastTyped.set(key, now)
  if (lastTyped.size > MAX_SESSIONS) {
    const oldest = lastTyped.keys().next().value
    if (oldest !== undefined) {
      lastTyped.delete(oldest)
    }
  }
  if (last !== undefined && now - last < EDUCT_TYPING_QUIET_MS) {
    return
  }
  const written = eductAudit({
    at: now,
    user: user ? { id: user.id, name: user.name } : null,
    deviceId,
    bot: null,
    sessionId: null,
    action: 'terminal.typed',
    detail: agent ? { terminal, via: 'agent-cli' } : { terminal }
  })
  // Unwritten, the session isn't started: the next key tries again.
  if (!written) {
    lastTyped.delete(key)
  }
}

/** The binary stream's input, once its delivery says the terminal took it. */
export function eductAuditTypedDelivered(
  outcome: string,
  deviceId: string | undefined,
  terminal: string,
  text: string
): void {
  if (outcome === 'delivered') {
    eductAuditTyped(deviceId, terminal, text)
  }
}
