// Educt fork: how the Educt desktop app ("Orca Dev") updates. It isn't signed by Apple, and macOS
// installs an update only over a signed app, so upstream's updater stays off in it, as for an
// unpackaged build; it would also fetch the official Orca. Instead, it asks the fork's releases
// (Educt-app/orca) for a newer version when it opens and, at most every few hours, when it gets
// focus; once per version, it says so in a dialog whose button opens the download page. Any other
// build keeps upstream's updater.
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, dialog, net, shell } from 'electron'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { EDUCT_DESKTOP_NAME } from '../../../shared/educt/educt-desktop-name'

export const EDUCT_RELEASES_API = 'https://api.github.com/repos/Educt-app/orca/releases/latest'
/** The Educt build's name and executable (`config/scripts/educt/build-educt-mac.mjs`). */
export { EDUCT_DESKTOP_NAME }
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
const TOLD_FILE = 'educt-release-notice.json'

/** Whether this is the Educt build, by its executable: the app renames itself "Orca" once ready. */
export function isEductDesktop(execPath: string = process.execPath): boolean {
  return app.isPackaged && basename(execPath) === EDUCT_DESKTOP_NAME
}

/** Whether upstream's updater runs here: everywhere but the Educt build (see above). */
export function eductUpstreamUpdaterRuns(): boolean {
  return !isEductDesktop()
}

export type EductRelease = { version: string; url: string }

/** The newest release the fork published, from GitHub's answer; null for anything else. */
export function eductReleaseOf(answer: unknown): EductRelease | null {
  const fields: Record<string, unknown> =
    typeof answer === 'object' && answer !== null ? { ...answer } : {}
  const tag = typeof fields.tag_name === 'string' ? fields.tag_name : ''
  const url = typeof fields.html_url === 'string' ? fields.html_url : ''
  const version = tag.replace(/^v/, '')
  return version && url.startsWith('https://github.com/Educt-app/orca/') ? { version, url } : null
}

/** The release to tell about: newer than `current` and not the one last told. */
export function eductReleaseToTell(
  release: EductRelease | null,
  current: string,
  lastTold: string | null
): EductRelease | null {
  if (!release || release.version === lastTold) {
    return null
  }
  return compareAppVersions(release.version, current) > 0 ? release : null
}

function toldPath(): string {
  return join(app.getPath('userData'), TOLD_FILE)
}

async function lastTold(): Promise<string | null> {
  try {
    const saved: unknown = JSON.parse(await readFile(toldPath(), 'utf8'))
    return typeof saved === 'object' && saved !== null && 'version' in saved
      ? String(saved.version)
      : null
  } catch {
    return null
  }
}

async function checkOnce(): Promise<void> {
  const response = await net.fetch(EDUCT_RELEASES_API, {
    headers: { accept: 'application/vnd.github+json' }
  })
  if (!response.ok) {
    return
  }
  const release = eductReleaseToTell(
    eductReleaseOf(await response.json()),
    app.getVersion(),
    await lastTold()
  )
  if (!release) {
    return
  }
  // Told once per version, across launches; a later version is told again.
  await writeFile(toldPath(), `${JSON.stringify({ version: release.version })}\n`)
  // A dialog, not a notification: macOS may refuse notifications to an unsigned app.
  const { response: choice } = await dialog.showMessageBox({
    type: 'info',
    title: EDUCT_DESKTOP_NAME,
    message: `Nova versão do ${EDUCT_DESKTOP_NAME}: ${release.version}`,
    detail: `Você está na ${app.getVersion()}. Baixe o .dmg no GitHub da Educt e instale por cima da atual.`,
    buttons: ['Baixar', 'Depois'],
    defaultId: 0,
    cancelId: 1
  })
  if (choice === 0) {
    await shell.openExternal(release.url)
  }
}

let watching = false

/** Starts the release check in the Educt build's window app; a failed check waits for the next. */
export function eductWatchReleases(): void {
  if (watching || !isEductDesktop() || process.argv.includes('--serve')) {
    return
  }
  watching = true
  let checkedAt = 0
  // When it opens, then on focus at most every few hours: nothing runs while no one uses it.
  const check = (): void => {
    if (Date.now() - checkedAt < CHECK_EVERY_MS) {
      return
    }
    checkedAt = Date.now()
    checkOnce().catch((error: unknown) =>
      console.warn('[educt] checking the Educt releases failed:', error)
    )
  }
  check()
  app.on('browser-window-focus', check)
}
