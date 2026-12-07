import { readFile, stat } from 'node:fs/promises'
import { parseEductUsers, type EductUsersState } from './educt-users-file'

const CHECK_INTERVAL_MS = 1000

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/** educt-users.json in memory, reloaded in the background at most once a second when a check asks,
 *  so a request never waits on the disk. Null until the first read lands. */
export class EductUsersReader {
  private readonly path: string
  private state: EductUsersState | null = null
  private stamp: string | null = null
  private checkedAt = Number.NEGATIVE_INFINITY
  private pending: Promise<void> | null = null

  constructor(path: string) {
    this.path = path
  }

  current(): EductUsersState | null {
    if (performance.now() - this.checkedAt >= CHECK_INTERVAL_MS) {
      void this.refresh()
    }
    return this.state
  }

  refresh(): Promise<void> {
    this.pending ??= this.reload().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  private async reload(): Promise<void> {
    this.checkedAt = performance.now()
    let stamp: string
    try {
      const info = await stat(this.path)
      stamp = `${info.ino}:${info.size}:${info.mtimeMs}`
    } catch (error) {
      this.stamp = null
      this.state = isMissingFile(error)
        ? { kind: 'off' }
        : { kind: 'invalid', reason: 'unreadable' }
      return
    }
    if (stamp === this.stamp && this.state) {
      return
    }
    let next: EductUsersState
    try {
      const parsed = parseEductUsers(await readFile(this.path, 'utf8'))
      next =
        typeof parsed === 'string'
          ? { kind: 'invalid', reason: parsed }
          : { kind: 'on', file: parsed }
    } catch {
      next = { kind: 'invalid', reason: 'unreadable' }
    }
    if (next.kind === 'invalid') {
      console.error(
        `[educt] ${this.path} is unusable (${next.reason}); every paired device is refused`
      )
    }
    this.stamp = stamp
    this.state = next
  }
}
