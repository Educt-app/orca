// Educt fork: the upstream CLI code that reads the app's own data folder follows the Educt build's:
// its commands reach the Orca Dev app, and opening it reuses the running app instead of starting a
// second one on a "different" profile.
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { getMacOpenArgs } from '../runtime/launch'
import { resolveLaunchUserDataPath } from '../runtime/profile/launch-user-data-path'
import { getDefaultUserDataPath, getPlatformUserDataPath } from '../runtime/profile/metadata'
import { installServeService, readServeServiceStatus } from '../server/serve-service'
import { eductDesktopDataFolder, eductServeServiceCommand } from './educt-desktop-data-folder'

vi.mock('./educt-desktop-data-folder', async (original) => ({
  ...(await original<object>()),
  eductDesktopDataFolder: vi.fn(() => null),
  eductServeServiceCommand: vi.fn(() => null)
}))

const HOME = '/Users/ana'
const SUPPORT = join(HOME, 'Library', 'Application Support')
const ORCA_DEV_DATA = join(SUPPORT, 'Orca Dev')

afterEach(() => {
  vi.unstubAllEnvs()
  vi.mocked(eductDesktopDataFolder).mockReturnValue(null)
  vi.mocked(eductServeServiceCommand).mockReturnValue(null)
})

it("reaches the Orca Dev app's own folder from the CLI it ships", () => {
  vi.mocked(eductDesktopDataFolder).mockReturnValue('Orca Dev')
  vi.stubEnv('ORCA_USER_DATA_PATH', '')
  expect(getPlatformUserDataPath('darwin', HOME)).toBe(ORCA_DEV_DATA)
  expect(getDefaultUserDataPath('darwin', HOME)).toBe(ORCA_DEV_DATA)
})

// `orca open` reads the platform's default from process.platform; the Educt build is Mac-only.
it.runIf(process.platform === 'darwin')(
  'opens the running Orca Dev on its own folder, without a second instance',
  () => {
    vi.mocked(eductDesktopDataFolder).mockReturnValue('Orca Dev')
    vi.stubEnv('ORCA_USER_DATA_PATH', '')
    // The folder `orca open` launches on and then waits for, as launchOrcaApp resolves it.
    const folder = resolveLaunchUserDataPath({})
    expect(folder.endsWith(join('Application Support', 'Orca Dev'))).toBe(true)
    const args = getMacOpenArgs('/Applications/Orca Dev.app', folder)
    expect(args).not.toContain('-n')
    expect(args.some((arg) => arg.startsWith('--user-data-dir='))).toBe(false)
  }
)

// The service reads the user's home and the platform's default folder, as `orca serve service` does.
it.runIf(process.platform === 'darwin')(
  "installs Orca Dev's server service under a name of its own, next to the official app's",
  async () => {
    vi.stubEnv('HOME', HOME)
    vi.stubEnv('ORCA_USER_DATA_PATH', '')
    const service = async () =>
      (
        await readServeServiceStatus({
          platform: 'darwin',
          env: {},
          homeDir: HOME,
          uid: 501,
          run: async () => ({ code: 113, out: '' })
        })
      ).name
    expect(await service()).toBe('com.stablyai.orca.serve')
    vi.mocked(eductDesktopDataFolder).mockReturnValue('Orca Dev')
    expect(await service()).toMatch(/^com\.stablyai\.orca\.serve\.[0-9a-f]{8}$/)
  }
)

it.runIf(process.platform === 'darwin')(
  "runs Orca Dev's server service on the launcher Orca Dev names, not the first `orca` on PATH",
  async () => {
    vi.stubEnv('HOME', HOME)
    vi.stubEnv('ORCA_USER_DATA_PATH', '')
    const launcher = '/Applications/Orca Dev.app/Contents/Resources/bin/orca'
    vi.mocked(eductDesktopDataFolder).mockReturnValue('Orca Dev')
    vi.mocked(eductServeServiceCommand).mockReturnValue(launcher)
    const installed = await installServeService(
      { command: null, dryRun: true },
      {
        platform: 'darwin',
        env: { PATH: '/usr/bin' },
        homeDir: HOME,
        uid: 501,
        run: async () => ({ code: 0, out: '' })
      }
    )
    expect(eductServeServiceCommand).toHaveBeenCalledWith(null, 'darwin')
    expect(JSON.stringify(installed)).toContain(launcher)
  }
)

it("leaves the official app's folder, and an explicit one, as they were", () => {
  vi.stubEnv('ORCA_USER_DATA_PATH', '')
  expect(getPlatformUserDataPath('darwin', HOME)).toBe(join(SUPPORT, 'orca'))
  vi.mocked(eductDesktopDataFolder).mockReturnValue('Orca Dev')
  vi.stubEnv('ORCA_USER_DATA_PATH', '/tmp/profile')
  expect(getDefaultUserDataPath('darwin', HOME)).toBe('/tmp/profile')
})
