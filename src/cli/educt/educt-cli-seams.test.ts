// Educt fork: the upstream CLI code that reads the app's own data folder follows the Educt build's:
// its commands reach the Orca Dev app, and opening it reuses the running app instead of starting a
// second one on a "different" profile.
import { afterEach, expect, it, vi } from 'vitest'
import { getMacOpenArgs } from '../runtime/launch'
import { resolveLaunchUserDataPath } from '../runtime/profile/launch-user-data-path'
import { getDefaultUserDataPath, getPlatformUserDataPath } from '../runtime/profile/metadata'
import { eductDesktopDataFolder } from './educt-desktop-data-folder'

vi.mock('./educt-desktop-data-folder', () => ({ eductDesktopDataFolder: vi.fn(() => null) }))

const HOME = '/Users/ana'
const ORCA_DEV_DATA = '/Users/ana/Library/Application Support/Orca Dev'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.mocked(eductDesktopDataFolder).mockReturnValue(null)
})

it("reaches the Orca Dev app's own folder from the CLI it ships", () => {
  vi.mocked(eductDesktopDataFolder).mockReturnValue('Orca Dev')
  vi.stubEnv('ORCA_USER_DATA_PATH', '')
  expect(getPlatformUserDataPath('darwin', HOME)).toBe(ORCA_DEV_DATA)
  expect(getDefaultUserDataPath('darwin', HOME)).toBe(ORCA_DEV_DATA)
})

it('opens the running Orca Dev on its own folder, without a second instance', () => {
  vi.mocked(eductDesktopDataFolder).mockReturnValue('Orca Dev')
  // The folder `orca open` launches on and then waits for, as launchOrcaApp resolves it.
  const args = getMacOpenArgs('/Applications/Orca Dev.app', resolveLaunchUserDataPath({}))
  expect(resolveLaunchUserDataPath({})).toBe(getPlatformUserDataPath())
  expect(args).not.toContain('-n')
  expect(args.some((arg) => arg.startsWith('--user-data-dir='))).toBe(false)
})

it("leaves the official app's folder, and an explicit one, as they were", () => {
  vi.stubEnv('ORCA_USER_DATA_PATH', '')
  expect(getPlatformUserDataPath('darwin', HOME)).toBe(
    '/Users/ana/Library/Application Support/orca'
  )
  vi.mocked(eductDesktopDataFolder).mockReturnValue('Orca Dev')
  vi.stubEnv('ORCA_USER_DATA_PATH', '/tmp/profile')
  expect(getDefaultUserDataPath('darwin', HOME)).toBe('/tmp/profile')
})
