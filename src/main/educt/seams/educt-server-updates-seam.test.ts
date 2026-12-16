// Educt fork: the server never installs upstream's Orca over the fork's (EDUCT.md, Sincronizar com o
// upstream). orcad's remote updater downloads from stablyai/orca. Since v1.4.311 upstream loads it
// when a supervised Linux server starts; the fork's start keeps it from loading (educt-server-updates.ts),
// and the desktop's updater is off in Orca Dev. When a sync wires either one, or imports orcad's
// updater, in a new place, the first test fails: block it in the fork, or point it at the fork's
// releases, before merging. It reads the clone with git grep, as the fork is synced in a clone.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { configureOrcadRemoteUpdaterForLaunch } from '../../orcad/updates/orcad-remote-updater-eligibility'
import { eductServerUpdaterLaunch } from '../server/educt-server-updates'

const ROOT = join(import.meta.dirname, '..', '..', '..', '..')

/** orcad's updater, its own parts included: whatever lives in its folder. */
const UPDATER_FOLDER = 'src/main/orcad/updates/'

const WIRED = [
  // The shared registry where an updater plugs in.
  'src/main/runtime/hosts/management/remote-server-updater.ts',
  // The desktop's, which Orca Dev turns off (eductUpstreamUpdaterRuns).
  'src/main/startup/main-process-preflight.ts',
  // The server's own start, where the fork keeps the updater from loading (the test below).
  'src/main/orcad/serve-startup/orcad-command-startup.ts'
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

  it('loads no updater at the start of a server upstream would update', async () => {
    // What upstream's start serves: a supervised Linux x64 server installed from the base tarball,
    // over a data folder it can write to.
    const dir = mkdtempSync(join(tmpdir(), 'educt-server-updates-'))
    try {
      mkdirSync(join(dir, 'server', 'bin'), { recursive: true })
      mkdirSync(join(dir, 'data'))
      writeFileSync(
        join(dir, 'server', 'VERSION'),
        'orca 1.4.311\norcad 1.4.311\ntarget linux-x64-glibc\nnode 24.0.0\n'
      )
      writeFileSync(join(dir, 'server', 'bin', 'orca-ide'), '')
      const loaded = await configureOrcadRemoteUpdaterForLaunch(
        // As the server's start passes its launch (orcad-command-startup.ts).
        eductServerUpdaterLaunch({
          platform: 'linux',
          arch: 'x64',
          supervisorOwned: true,
          supervised: true,
          managed: false,
          appImage: false
        }),
        {
          userDataPath: join(dir, 'data'),
          installRoot: join(dir, 'server', 'app'),
          getShutdownTrigger: () => null
        }
      )
      expect(loaded).toBe(false)
    } finally {
      removeTreeSync(dir)
    }
  })
})
