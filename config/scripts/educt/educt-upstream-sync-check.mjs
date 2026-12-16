// Educt fork: tells the daily sync automation whether there is anything to sync. It is the
// automation's precheck (EDUCT.md, "Bot de sincronização"): exit 0 runs the bot, anything else
// skips the run without waking it. There is work when upstream's latest release is stable and newer
// than the version the fork is on, no sync pull request is open (one waiting to be read holds the
// next), and that release never had one (closed unmerged, it was turned down: the bot waits for
// the release after it). It reads GitHub only, so the state of the clone doesn't matter:
//   node config/scripts/educt/educt-upstream-sync-check.mjs
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'

const FORK = 'Educt-app/orca'
const UPSTREAM = 'stablyai/orca'

function parts(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)
  return match ? match.slice(1).map(Number) : null
}

function compare(left, right) {
  const at = left.findIndex((part, index) => part !== right[index])
  return at === -1 ? 0 : left[at] - right[at]
}

/** Whether `release` (upstream's latest: `{ tagName, isPrerelease }`) is to be synced into a fork
 *  on `forkVersion` (its package.json). `openHeads` are the open pull requests' head branches;
 *  `releasePulls` counts the pull requests that release's sync branch ever had, in any state. */
export function eductSyncDue({ release, forkVersion, openHeads, releasePulls }) {
  const next = parts(release.tagName)
  const current = parts(forkVersion)
  if (!next || !current) {
    return { due: false, reason: `versão ilegível: ${release.tagName} / ${forkVersion}` }
  }
  if (release.isPrerelease) {
    return { due: false, reason: `${release.tagName} é pré-release` }
  }
  if (compare(next, current) <= 0) {
    return {
      due: false,
      reason: `o fork já está na v${forkVersion}; upstream em ${release.tagName}`
    }
  }
  const waiting = openHeads.find((head) => head.startsWith('sync/'))
  if (waiting) {
    return { due: false, reason: `o PR de ${waiting} está aberto: mergeie ou feche antes` }
  }
  if (releasePulls > 0) {
    return {
      due: false,
      reason: `a ${release.tagName} já teve PR de sincronização, fechado sem merge`
    }
  }
  return { due: true, reason: `sincronizar a ${release.tagName} (fork na v${forkVersion})` }
}

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8' })
}

function main() {
  const release = JSON.parse(
    gh(['release', 'view', '--repo', UPSTREAM, '--json', 'tagName,isPrerelease'])
  )
  const packageJson = Buffer.from(
    gh(['api', `repos/${FORK}/contents/package.json?ref=educt`, '--jq', '.content']),
    'base64'
  ).toString('utf8')
  const pulls = (...filter) =>
    JSON.parse(
      gh(['pr', 'list', '--repo', FORK, '--limit', '100', '--json', 'headRefName', ...filter])
    )
  const { due, reason } = eductSyncDue({
    release,
    forkVersion: JSON.parse(packageJson).version,
    openHeads: pulls('--state', 'open').map((pull) => pull.headRefName),
    releasePulls: pulls('--state', 'all', '--head', `sync/${release.tagName}`).length
  })
  console.log(reason)
  process.exitCode = due ? 0 : 1
}

if (!import.meta.filename) {
  // An older Node would skip the check below and report work without having looked.
  console.log('esta checagem precisa do Node 24')
  process.exitCode = 2
} else if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  try {
    main()
  } catch (error) {
    // GitHub out of reach: no run today, rather than a sync started on a guess.
    console.log(`não deu para conferir: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 2
  }
}
