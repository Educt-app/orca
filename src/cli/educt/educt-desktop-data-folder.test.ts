// Educt fork: the CLI the Educt build ships knows it by the app's executable, however the app's
// launcher starts it.
import { expect, it } from 'vitest'
import { eductDesktopDataFolder } from './educt-desktop-data-folder'

const ORCA_DEV = '/Applications/Orca Dev.app/Contents/MacOS/Orca Dev'
const ORCA = '/Applications/Orca.app/Contents/MacOS/Orca'
const AGENTS = (app: string) =>
  `/Applications/${app}/Contents/Helpers/Orca Agents.app/Contents/MacOS/Orca Agents`

it("names the Educt build's folder when its launcher names its executable, or the CLI runs as it", () => {
  expect(eductDesktopDataFolder([ORCA_DEV, AGENTS('Orca Dev.app')])).toBe('Orca Dev')
  expect(eductDesktopDataFolder([null, ORCA_DEV])).toBe('Orca Dev')
})

it('names none for the official app, or a CLI run from source', () => {
  expect(eductDesktopDataFolder([ORCA, AGENTS('Orca.app')])).toBeNull()
  expect(eductDesktopDataFolder([null, ORCA])).toBeNull()
  expect(eductDesktopDataFolder([null, '/usr/local/bin/node'])).toBeNull()
})
