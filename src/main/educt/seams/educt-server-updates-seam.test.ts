// Educt fork: the server never installs upstream's Orca over the fork's (EDUCT.md, Sincronizar com o
// upstream). orcad's remote updater downloads from stablyai/orca, and in v1.4.304 only upstream's test
// harness loads it; the desktop's updater is off in Orca Dev. When a sync wires either one, or imports
// orcad's updater, in a new place, this fails: block it in the fork, or point it at the fork's
// releases, before merging. It reads the clone with git grep, as the fork is synced in a clone.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', '..', '..', '..')

/** orcad's updater, its own parts included: whatever lives in its folder. */
const UPDATER_FOLDER = 'src/main/orcad/updates/'

const WIRED = [
  // The shared registry where an updater plugs in.
  'src/main/runtime/hosts/management/remote-server-updater.ts',
  // The desktop's, which Orca Dev turns off (eductUpstreamUpdaterRuns).
  'src/main/startup/main-process-preflight.ts'
]

const PATTERN = [
  'configureRemoteServerUpdater',
  'configureOrcadRemoteUpdater',
  `orcad-(remote-updater|release)[-a-z]*(\\.[cm]?[jt]s)?['"]`
].join('|')

describe('Educt server updates', () => {
  it("leaves orcad's remote updater out of the running server", () => {
    const files = execFileSync('git', ['grep', '-l', '-E', PATTERN, '--', 'src'], {
      cwd: ROOT,
      encoding: 'utf8'
    })
      .split('\n')
      .filter(
        (file) => file !== '' && !/\.test\.tsx?$/.test(file) && !file.startsWith(UPDATER_FOLDER)
      )
    expect(files.sort()).toEqual([...WIRED].sort())
  })
})
