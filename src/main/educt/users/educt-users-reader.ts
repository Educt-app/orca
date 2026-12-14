import { readFileSync, statSync, unwatchFile, watch, watchFile, type Stats } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { parseEductUsers, type EductUsersFile } from './educt-users-file'

const CHECK_INTERVAL_MS = 1000

/** Off: the server started without the file and keeps upstream's single owner. */
export type EductUsersRuntimeState = { kind: 'off' } | { kind: 'on'; file: EductUsersFile }

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

// ctime too: a chmod or chown that fixes an unreadable file must trigger a new read.
function stampOf(info: Stats): string {
  return `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
}

/** educt-users.json in memory. Read once when the server starts, so no device signs in before it is
 *  known; a file that is there but unusable then throws, and pairing stays unavailable until it is
 *  fixed and the server restarts. A `required` file (root's) throws when missing, too. After that it reloads when its folder reports a change (or, without
 *  a folder watch, when a once-a-second poll sees one) and only ever applies a valid file: an invalid
 *  edit, a missing file or a failed read keeps the last valid one. */
export class EductUsersReader {
  private readonly path: string
  private readonly required: boolean
  private readonly onChange: (state: EductUsersRuntimeState) => void
  private state: EductUsersRuntimeState
  private stamp: string | null = null
  private checkedAt: number
  private pending: Promise<void> | null = null
  private stopWatching: (() => void) | null = null
  private lastProblem: string | null = null

  constructor(path: string, onChange: (state: EductUsersRuntimeState) => void, required = false) {
    this.path = path
    this.required = required
    this.onChange = onChange
    this.state = this.readAtStartup()
    this.checkedAt = performance.now()
    this.watchForChanges()
  }

  current(): EductUsersRuntimeState {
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
        this.report(`failed to reload: ${String(error)}`)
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
    this.stopWatching?.()
    this.stopWatching = null
  }

  private readAtStartup(): EductUsersRuntimeState {
    let raw: string
    try {
      const info = statSync(this.path)
      raw = readFileSync(this.path, 'utf8')
      this.stamp = stampOf(info)
    } catch (error) {
      if (isMissingFile(error) && !this.required) {
        return { kind: 'off' }
      }
      throw new Error(`cannot read ${this.path}: ${String(error)}`, { cause: error })
    }
    const parsed = parseEductUsers(raw)
    if (typeof parsed === 'string') {
      throw new Error(`${this.path} is invalid: ${parsed}`)
    }
    return { kind: 'on', file: parsed }
  }

  private watchForChanges(): void {
    const name = basename(this.path)
    try {
      const watcher = watch(dirname(this.path), (_event, file) => {
        if (file === null || file === name) {
          void this.refresh()
        }
      })
      watcher.on('error', () => {
        watcher.close()
        this.pollForChanges()
      })
      watcher.unref()
      this.stopWatching = () => watcher.close()
    } catch {
      this.pollForChanges()
    }
  }

  private pollForChanges(): void {
    const listener = (): void => {
      void this.refresh()
    }
    watchFile(this.path, { interval: CHECK_INTERVAL_MS, persistent: false }, listener)
    this.stopWatching = () => unwatchFile(this.path, listener)
  }

  private async reload(): Promise<void> {
    let info: Stats
    try {
      info = await stat(this.path)
    } catch (error) {
      if (this.stamp !== null || !isMissingFile(error)) {
        this.report(isMissingFile(error) ? 'the file is missing' : `cannot stat: ${String(error)}`)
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
      this.report(`cannot read: ${String(error)}`)
      return
    }
    this.stamp = stamp
    if (typeof parsed === 'string') {
      this.report(`invalid: ${parsed}`)
      return
    }
    this.lastProblem = null
    this.apply({ kind: 'on', file: parsed })
  }

  // Logged once per distinct problem: a check that keeps failing does not repeat it.
  private report(problem: string): void {
    if (problem === this.lastProblem) {
      return
    }
    this.lastProblem = problem
    const keeping =
      this.state.kind === 'on'
        ? 'keeping the last valid version'
        : 'users stay off until a valid file is saved'
    console.error(`[educt] ${this.path}: ${problem}; ${keeping}`)
  }

  private apply(next: EductUsersRuntimeState): void {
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
