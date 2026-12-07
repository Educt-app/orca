import { readFileSync, statSync, watch, type FSWatcher, type Stats } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { parseEductUsers, type EductUsersState } from './educt-users-file'

const CHECK_INTERVAL_MS = 1000

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

// ctime too: a chmod or chown that fixes an unreadable file must trigger a new read.
function stampOf(info: Stats): string {
  return `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
}

/** educt-users.json in memory. Read once when the server starts, so no device signs in before it is
 *  known; after that it reloads in the background when the folder reports a change and, as a
 *  fallback, at most once a second when a check asks. A later reload only ever applies a valid file:
 *  an invalid edit, a missing file or a failed read keeps the last valid one. Users go off only by
 *  starting without the file. */
export class EductUsersReader {
  private readonly path: string
  private readonly onChange: (state: EductUsersState) => void
  private state: EductUsersState
  private stamp: string | null = null
  private checkedAt: number
  private pending: Promise<void> | null = null
  private watcher: FSWatcher | null = null

  constructor(path: string, onChange: (state: EductUsersState) => void) {
    this.path = path
    this.onChange = onChange
    this.state = this.readAtStartup()
    this.checkedAt = performance.now()
    this.watchFolder()
  }

  current(): EductUsersState {
    if (!this.pending && performance.now() - this.checkedAt >= CHECK_INTERVAL_MS) {
      void this.refresh()
    }
    return this.state
  }

  /** Starts a read that begins after any read in flight, so it sees every write made before the call. */
  refresh(): Promise<void> {
    this.checkedAt = performance.now()
    const run = (this.pending ?? Promise.resolve()).then(() => this.reload())
    const tracked = run
      .catch((error: unknown) => {
        console.error(`[educt] failed to reload ${this.path}:`, error)
      })
      .finally(() => {
        if (this.pending === tracked) {
          this.pending = null
        }
      })
    this.pending = tracked
    return tracked
  }

  close(): void {
    this.watcher?.close()
    this.watcher = null
  }

  private readAtStartup(): EductUsersState {
    try {
      const info = statSync(this.path)
      const parsed = parseEductUsers(readFileSync(this.path, 'utf8'))
      this.stamp = stampOf(info)
      if (typeof parsed === 'string') {
        console.error(`[educt] ${this.path} is invalid (${parsed}); every paired device is refused`)
        return { kind: 'invalid', reason: parsed }
      }
      return { kind: 'on', file: parsed }
    } catch (error) {
      if (isMissingFile(error)) {
        return { kind: 'off' }
      }
      console.error(`[educt] cannot read ${this.path}; every paired device is refused:`, error)
      return { kind: 'invalid', reason: 'unreadable' }
    }
  }

  private watchFolder(): void {
    const name = basename(this.path)
    try {
      this.watcher = watch(dirname(this.path), (_event, file) => {
        if (file === null || file === name) {
          void this.refresh()
        }
      })
      this.watcher.on('error', () => this.close())
      this.watcher.unref()
    } catch {
      // The once-a-second check still runs without a watcher.
      this.watcher = null
    }
  }

  private async reload(): Promise<void> {
    let info: Stats
    try {
      info = await stat(this.path)
    } catch (error) {
      if (this.stamp !== null && this.state.kind !== 'off') {
        console.error(
          `[educt] ${this.path} is ${isMissingFile(error) ? 'missing' : 'unreadable'}; keeping the last valid version until it is back or the server restarts`
        )
      }
      this.stamp = null
      return
    }
    const stamp = stampOf(info)
    if (stamp === this.stamp) {
      return
    }
    let parsed: ReturnType<typeof parseEductUsers>
    try {
      parsed = parseEductUsers(await readFile(this.path, 'utf8'))
    } catch (error) {
      // No stamp kept: the next check reads it again.
      console.error(`[educt] cannot read ${this.path}; keeping the last valid version:`, error)
      return
    }
    this.stamp = stamp
    if (typeof parsed === 'string') {
      console.error(`[educt] ${this.path} is invalid (${parsed}); keeping the last valid version`)
      return
    }
    this.apply({ kind: 'on', file: parsed })
  }

  private apply(next: EductUsersState): void {
    if (JSON.stringify(next) === JSON.stringify(this.state)) {
      return
    }
    this.state = next
    try {
      this.onChange(next)
    } catch (error) {
      console.error('[educt] failed to apply a change to the users:', error)
    }
  }
}
