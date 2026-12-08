// The audit database a test server in `dir` wrote, and the audit's state put back between tests.
import SyncDatabase from '../../sqlite/sync-database'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { setEductAuditBots, setEductAuditTarget } from './educt-audit'
import { eductAuditPath } from './educt-audit-store'
import { setEductRoomPosts } from '../rooms/educt-room-store'

export function eductAuditRows(dir: string): Record<string, unknown>[] {
  const db = new SyncDatabase(eductAuditPath(dir))
  try {
    return db.prepare('SELECT * FROM audit ORDER BY id').all()
  } finally {
    db.close()
  }
}

export function resetEductAudit(): void {
  setEductAuditTarget(null)
  setEductAuditBots(null)
  setEductRoomPosts(null)
  setStructuredAgentSessionHost(null)
}
