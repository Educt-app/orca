// Educt fork: decides what the server template of a run is put together from. Upstream's workflow
// compiles and tests the server on each platform, one job (a "lane") per platform, and fails as a
// whole when any is missing; GitHub often hands this repository no macOS machine. The plan leaves
// macOS out when that happens and refuses everything else that went wrong: a lane that failed or
// has not finished, or a platform whose files are not there. Run by
// .github/workflows/educt-server-template.yml:
//   node config/scripts/educt/educt-server-template-plan.mjs --jobs <json> --artifacts <json> \
//     --lanes <dir> --own-job <name> [--root <checkout of the commit being built>]
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The page a paired phone opens. Every platform's server carries it, and upstream keeps it a day. */
export const EDUCT_PHONE_PAGE_ARTIFACT = 'orcad-mobile-web-bundle'

/** Upstream's own job that puts the template together: it fails whenever a lane is missing. */
function isUpstreamAssembler(name) {
  return name.endsWith('desktop_template')
}

/** A macOS lane no machine was handed to: cancelled while it waited, so it never got a runner. One
 *  that got a machine and was cancelled later (its time ran out, say) did not build either, but
 *  that is a failure to look at. */
function hadNoMachine(lane) {
  return lane.conclusion === 'cancelled' && !lane.runner_id && /macos/i.test(lane.name)
}

/** "persistence (macos-15-intel)" builds on "macos-15-intel", and its files are the artifact whose
 *  name ends in that. */
function machineOf(laneName) {
  return laneName.match(/\(([^()]+)\)$/)?.[1] ?? null
}

/**
 * What to build from a run's lanes. `jobs` are the run's jobs ({name, status, conclusion,
 * runner_id}), `artifacts` the names it still holds, `lanes` the platforms ("slots") each
 * collected artifact of compiled files holds. `problems` empty means go: `targets` are the
 * platforms to put in, `missing` the ones left out, `stale` the collected artifacts to leave out.
 */
export function eductServerTemplatePlan({
  jobs,
  artifacts,
  lanes,
  allTargets,
  compatTargets,
  windowsArtifacts,
  ownJob
}) {
  const problems = []
  const notBuilt = []
  for (const lane of jobs.filter((job) => job.name !== ownJob && !isUpstreamAssembler(job.name))) {
    if (lane.status !== 'completed') {
      problems.push(`${lane.name} has not finished`)
    } else if (hadNoMachine(lane)) {
      notBuilt.push(lane.name)
    } else if (lane.conclusion !== 'success' && lane.conclusion !== 'skipped') {
      // A platform that built can still have failed its tests: its files are not to be shipped.
      problems.push(`${lane.name} ended ${lane.conclusion}`)
    }
  }
  // Files of a lane that got no machine this time are an earlier attempt's, of who knows what run.
  const machines = notBuilt.map(machineOf).filter((machine) => machine !== null)
  const stale = Object.keys(lanes).filter((name) =>
    machines.some((machine) => name.endsWith(`-${machine}`))
  )
  const slots = Object.entries(lanes)
    .filter(([name]) => !stale.includes(name))
    .flatMap(([, held]) => held)
  if (Object.keys(lanes).length === 0) {
    problems.push('the run holds no platform files (orcad-prebuild-*)')
  }
  const targets = allTargets.filter((target) => slots.includes(target))
  const compat = compatTargets.filter((target) => slots.includes(target))
  const missing = [...allTargets, ...compatTargets].filter((target) => !slots.includes(target))
  for (const target of missing) {
    // Only macOS may be left out, and only when a macOS lane got no machine.
    if (!(target.startsWith('darwin-') && notBuilt.length > 0)) {
      problems.push(`no ${target} files`)
    }
  }
  if (!artifacts.includes(EDUCT_PHONE_PAGE_ARTIFACT)) {
    problems.push(
      `${EDUCT_PHONE_PAGE_ARTIFACT} is gone (upstream keeps it one day): build the platforms again`
    )
  }
  if (targets.some((target) => target.startsWith('win32-'))) {
    const absent = windowsArtifacts.filter((name) => !artifacts.includes(name))
    if (absent.length > 0) {
      problems.push(`the Windows platforms need ${absent.join(', ')}`)
    }
  }
  return { targets, compat, missing, notBuilt, stale, problems }
}

function argument(name, fallback) {
  const index = process.argv.indexOf(name)
  const value = index === -1 ? fallback : process.argv[index + 1]
  if (!value) {
    throw new Error(`${name} is required`)
  }
  return value
}

/** The Windows addons upstream's assembly collects: two always, two while their build scripts exist. */
function windowsArtifactNames(root) {
  const optional = [
    ['orcad-windows-security', 'build-windows-security-addon.mjs'],
    ['orcad-windows-registry', 'build-windows-registry-addon.mjs']
  ]
  return [
    'orcad-windows-process-tree',
    'orcad-windows-cli-launcher',
    ...optional
      .filter(([, script]) =>
        existsSync(resolve(root, 'config/scripts/native-build/windows', script))
      )
      .map(([name]) => name)
  ]
}

/** The platforms each collected artifact holds, by the artifact's folder name. */
function collectedLanes(dir) {
  const folders = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    : []
  return Object.fromEntries(
    folders.map((folder) => {
      const manifest = JSON.parse(readFileSync(join(dir, folder.name, 'manifest.json'), 'utf8'))
      return [folder.name, Object.keys(manifest.slots ?? {})]
    })
  )
}

async function main() {
  // The platforms are those of the code being built, which may be an earlier commit than this script's.
  const root = resolve(argument('--root', resolve(import.meta.dirname, '../../..')))
  const { ORCAD_TEMPLATE_TARGETS, COMPAT_SERVER_TARGETS } = await import(
    pathToFileURL(resolve(root, 'src/shared/node-runtime/node-runtime-pin.ts')).href
  )
  const plan = eductServerTemplatePlan({
    jobs: JSON.parse(readFileSync(argument('--jobs'), 'utf8')),
    artifacts: JSON.parse(readFileSync(argument('--artifacts'), 'utf8')),
    lanes: collectedLanes(argument('--lanes')),
    allTargets: [...ORCAD_TEMPLATE_TARGETS],
    compatTargets: [...COMPAT_SERVER_TARGETS],
    windowsArtifacts: windowsArtifactNames(root),
    ownJob: argument('--own-job')
  })
  if (plan.problems.length > 0) {
    for (const problem of plan.problems) {
      console.log(`::error::${problem}`)
    }
    process.exitCode = 1
    return
  }
  const lines = [
    `Platforms in it: ${[...plan.targets, ...plan.compat].join(', ')}`,
    `Platforms missing: ${plan.missing.join(', ') || 'none'}`,
    ...(plan.notBuilt.length > 0 ? [`No machine for: ${plan.notBuilt.join(', ')}`] : [])
  ]
  console.log(lines.join('\n'))
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n\n')}\n\n`)
  }
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `targets=${plan.targets.join(',')}\ncompat=${plan.compat.join(',')}\n` +
        `windows=${plan.targets.some((target) => target.startsWith('win32-'))}\n` +
        `stale=${plan.stale.join(',')}\n`
    )
  }
}

// realpath: a caller may reach this file through a link, and import.meta.filename never has one.
if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  await main()
}
