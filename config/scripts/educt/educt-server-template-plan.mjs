// Educt fork: decides what the server template of a run is put together from. Upstream's workflow
// compiles and tests the server on each platform, one job (a "lane") per platform, and fails as a
// whole when any is missing; GitHub often hands this repository no macOS machine. The plan keeps
// the platforms that built and refuses everything else that went wrong: a lane that failed or has
// not finished, or files the template cannot do without. Run by
// .github/workflows/educt-server-template.yml:
//   node config/scripts/educt/educt-server-template-plan.mjs --jobs <json> --artifacts <json> \
//     --prebuilds <dir> --own-job <name> [--root <checkout of the commit being built>]
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The platform a WSL host runs: without it the template is no use to a Windows desktop. */
export const EDUCT_REQUIRED_TARGET = 'linux-x64-glibc'
/** The page a paired phone opens. Every platform's server carries it, and upstream keeps it a day. */
export const EDUCT_PHONE_PAGE_ARTIFACT = 'orcad-mobile-web-bundle'

/** Upstream's own job that puts the template together: it fails whenever a lane is missing. */
function isUpstreamAssembler(name) {
  return name === 'desktop_template' || name.endsWith(' / desktop_template')
}

/** A lane no machine was handed to. Only macOS is forgiven: it is the one GitHub runs short of. */
function wasNotBuilt(lane) {
  return lane.conclusion === 'cancelled' && /macos/i.test(lane.name)
}

/**
 * What to build from a run's lanes. `jobs` are the run's jobs ({name, status, conclusion}),
 * `artifacts` the names it still holds, `slots` the platforms whose compiled files were collected.
 * `problems` empty means go: `targets` are the platforms to put in, `missing` the ones left out.
 */
export function eductServerTemplatePlan({
  jobs,
  artifacts,
  slots,
  allTargets,
  compatTargets,
  windowsArtifacts,
  ownJob
}) {
  const lanes = jobs.filter((job) => job.name !== ownJob && !isUpstreamAssembler(job.name))
  const problems = []
  const notBuilt = []
  for (const lane of lanes) {
    if (lane.status !== 'completed') {
      problems.push(`${lane.name} has not finished`)
    } else if (wasNotBuilt(lane)) {
      notBuilt.push(lane.name)
    } else if (lane.conclusion !== 'success' && lane.conclusion !== 'skipped') {
      // A platform that built can still have failed its tests: its files are not to be shipped.
      problems.push(`${lane.name} ended ${lane.conclusion}`)
    }
  }
  const targets = allTargets.filter((target) => slots.includes(target))
  if (!targets.includes(EDUCT_REQUIRED_TARGET)) {
    problems.push(`no ${EDUCT_REQUIRED_TARGET} files, which WSL needs`)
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
  const compat = compatTargets.filter((target) => slots.includes(target))
  const missing = [...allTargets, ...compatTargets].filter((target) => !slots.includes(target))
  return { targets, compat, missing, notBuilt, problems }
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

async function main() {
  // The platforms are those of the code being built, which may be an earlier commit than this script's.
  const root = resolve(argument('--root', resolve(import.meta.dirname, '../../..')))
  const { ORCAD_TEMPLATE_TARGETS, COMPAT_SERVER_TARGETS } = await import(
    pathToFileURL(resolve(root, 'src/shared/node-runtime/node-runtime-pin.ts')).href
  )
  const manifest = JSON.parse(
    readFileSync(resolve(argument('--prebuilds'), 'manifest.json'), 'utf8')
  )
  const plan = eductServerTemplatePlan({
    jobs: JSON.parse(readFileSync(argument('--jobs'), 'utf8')),
    artifacts: JSON.parse(readFileSync(argument('--artifacts'), 'utf8')),
    slots: Object.keys(manifest.slots ?? {}),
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
        `windows=${plan.targets.some((target) => target.startsWith('win32-'))}\n`
    )
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main()
}
