import { watch, type FSWatcher } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { parseEductUsers, type EductUsersState } from './educt-users-file'

const CHECK_INTERVAL_MS = 1000

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/** educt-users.json in memory, so a request never waits on the disk. It reloads when its folder
 *  reports a change to the file and, as a fallback, at most once a second when a check asks. Null
 *  until the first read lands. */
export class EductUsersReader {
  private readonly path: string
  private readonly onChange: (state: EductUsersState) => void
  private state: EductUsersState | null = null
  private stamp: string | null = null
  private checkedAt = Number.NEGATIVE_INFINITY
  private pending: Promise<void> | null = null
  private watcher: FSWatcher | null = null

  constructor(path: string, onChange: (state: EductUsersState) => void) {
    this.path = path
    this.onChange = onChange
  }

  current(): EductUsersState | null {
    if (performance.now() - this.checkedAt >= CHECK_INTERVAL_MS) {
      void this.refresh()
    }
    return this.state
  }

  /** Starts a read that begins after any read in flight, so it sees every write made before the call. */
  refresh(): Promise<void> {
    this.watchFolder()
    const run = (this.pending ?? Promise.resolve()).then(() => this.reload())
    const tracked = run.finally(() => {
      if (this.pending === tracked) {
        this.pending = null
      }
    })
    this.pending = tracked
    return tracked
  }

  private watchFolder(): void {
    if (this.watcher) {
      return
    }
    const name = basename(this.path)
    try {
      this.watcher = watch(dirname(this.path), (_event, file) => {
        if (file === null || file === name) {
          void this.refresh()
        }
      })
      this.watcher.on('error', () => {
        this.watcher?.close()
        this.watcher = null
      })
      this.watcher.unref()
    } catch {
      // The once-a-second check still runs without a watcher.
      this.watcher = null
    }
  }

  private async reload(): Promise<void> {
    this.checkedAt = performance.now()
    let stamp: string
    let next: EductUsersState
    try {
      const info = await stat(this.path)
      stamp = `${info.ino}:${info.size}:${info.mtimeMs}`
    } catch (error) {
      this.publish(
        null,
        isMissingFile(error) ? { kind: 'off' } : { kind: 'invalid', reason: 'unreadable' }
      )
      return
    }
    if (stamp === this.stamp && this.state) {
      return
    }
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
    this.publish(stamp, next)
  }

  private publish(stamp: string | null, next: EductUsersState): void {
    const changed = JSON.stringify(next) !== JSON.stringify(this.state)
    this.stamp = stamp
    this.state = next
    if (changed) {
      this.onChange(next)
    }
  }
}
