// Educt fork: packages the Educt desktop app, "Orca Dev", for Intel Macs, unsigned, as a .dmg in
// `dist/`. Upstream's build steps run as they are; only the app's name, bundle id, version and
// file name differ, given to electron-builder on the command line, so it lives beside the official
// Orca with its own data. Run from the fork's folder: node config/scripts/educt/build-educt-mac.mjs
// (--skip-build packages what the last full run built, under its version). The version is the
// upstream one with `-educt.<date and time>`, which the app compares to the fork's releases to tell
// of new ones. The app's executable is "Orca Dev", which is how it knows it is the Educt build.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Kept in step with EDUCT_DESKTOP_NAME in src/shared/educt/educt-desktop-name.ts. */
export const EDUCT_DESKTOP_NAME = 'Orca Dev'
const APP_ID = 'app.educt.orca'
// The version of what the last full run built, for --skip-build to package it under.
const BUILT_VERSION_FILE = resolve('out', 'educt-desktop-version.txt')
// electron-builder's unpacked app beside the .dmg. macOS indexes it and may open it in place of the
// installed app, and a build rewrites it under a running one.
const UNPACKED_APP_DIR = resolve('dist', 'mac')

/** The processes running from the unpacked app the build is about to rewrite (or delete): the app,
 *  or its terminal service, which keeps running after the app quits. */
export function unpackedAppProcesses() {
  const app = `${UNPACKED_APP_DIR}/${EDUCT_DESKTOP_NAME}.app/`
  return execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter((match) => match?.[2].startsWith(app))
    .map((match) => match[1])
}

/** The Educt version for `base` (package.json) built at `when`: base-educt.YYYYMMDDHHMM. */
export function eductBuildVersion(base, when) {
  if (!/^\d+\.\d+\.\d+$/.test(base)) {
    throw new Error(`Upstream version is not plain semver: ${base}`)
  }
  const stamp = [
    when.getUTCFullYear(),
    when.getUTCMonth() + 1,
    when.getUTCDate(),
    when.getUTCHours(),
    when.getUTCMinutes()
  ]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0'))
    .join('')
  return `${base}-educt.${stamp}`
}

function pnpm(args, env = process.env) {
  // Pinned as package.json does; no global pnpm needed.
  execFileSync('npx', ['--yes', 'pnpm@12.18.0', ...args], { stdio: 'inherit', env })
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  if (process.platform !== 'darwin') {
    throw new Error('The Educt desktop build is for macOS.')
  }
  const running = unpackedAppProcesses()
  if (running.length > 0) {
    throw new Error(
      `Processes run from ${UNPACKED_APP_DIR}, which the build rewrites: ${running.join(' ')}. ` +
        `Quit every ${EDUCT_DESKTOP_NAME}, the one in Applications too (it may use this copy's terminal service), ` +
        `and run the build again. The terminal service keeps running after the app quits: if the build still ` +
        `refuses, end the processes it lists with \`kill\`, which closes the terminals open in ${EDUCT_DESKTOP_NAME}.`
    )
  }
  // Gone before the build's minutes, so nothing opens the stale copy meanwhile.
  rmSync(UNPACKED_APP_DIR, { recursive: true, force: true })
  const skipBuild = process.argv.includes('--skip-build')
  let version
  let commit
  if (skipBuild) {
    // What was built keeps its own version and commit: a new stamp would claim code it lacks.
    if (!existsSync(BUILT_VERSION_FILE)) {
      throw new Error('Nothing built yet: run without --skip-build first.')
    }
    ;[version, commit] = readFileSync(BUILT_VERSION_FILE, 'utf8').trim().split(' ')
  } else {
    const base = JSON.parse(readFileSync(resolve('package.json'), 'utf8')).version
    version = eductBuildVersion(base, new Date())
    commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim()
  }
  console.log(`[educt] ${EDUCT_DESKTOP_NAME} ${version} (${commit})`)
  if (!skipBuild) {
    pnpm(['run', 'build:desktop'])
    pnpm(['run', 'build:native'])
    writeFileSync(BUILT_VERSION_FILE, `${version} ${commit}\n`)
  }
  pnpm(['run', 'ensure:electron-runtime'])
  try {
    packageApp(version, commit)
  } finally {
    // The .dmg is what ships; the loose copy would only be opened by mistake.
    removeUnpackedApp()
  }
}

/** Deletes the loose copy, unless something runs from it (or that can't be told): then it is kept,
 *  and the warning says how to end what runs from it. */
function removeUnpackedApp() {
  let left
  try {
    left = unpackedAppProcesses()
  } catch (error) {
    console.warn(
      `[educt] ${UNPACKED_APP_DIR} kept: could not list processes (${error instanceof Error ? error.message : String(error)}). Delete it by hand.`
    )
    return
  }
  if (left.length > 0) {
    console.warn(
      `[educt] ${UNPACKED_APP_DIR} kept: processes ${left.join(' ')} run from it. Quit every ${EDUCT_DESKTOP_NAME}, ` +
        `end what is left with \`kill\` (it closes the terminals open in ${EDUCT_DESKTOP_NAME}), then delete the folder.`
    )
    return
  }
  rmSync(UNPACKED_APP_DIR, { recursive: true, force: true })
}

/** The .dmg, from what the build left in out/. */
function packageApp(version, commit) {
  pnpm(
    [
      'exec',
      'electron-builder',
      '--config',
      'config/electron-builder.config.cjs',
      '--mac',
      'dmg',
      '--x64',
      '--publish',
      'never',
      `-c.productName=${EDUCT_DESKTOP_NAME}`,
      // The name Electron starts under: the app's data folder, single-instance lock and Keychain
      // entry are its own, not the official Orca's (whose package.json says "orca").
      `-c.extraMetadata.productName=${EDUCT_DESKTOP_NAME}`,
      `-c.appId=${APP_ID}`,
      '-c.dmg.artifactName=orca-dev-macos-${arch}.${ext}'
    ],
    {
      ...process.env,
      // No Developer ID: the app ships unsigned, opened once with right-click › Open.
      CSC_IDENTITY_AUTO_DISCOVERY: 'false',
      ORCA_BUILD_COMMIT: commit,
      ORCA_LOCAL_BUILD_VERSION: version
    }
  )
}
