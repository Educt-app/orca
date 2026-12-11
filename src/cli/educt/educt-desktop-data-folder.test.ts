// Educt fork: the CLI the Educt build ships knows it by the app's executable, however the app's
// launcher starts it, and its server service runs that app's own launcher.
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { removeTreeSync } from '../../shared/file-write/windows-transient-lock-removal'
import {
  eductDesktopDataFolder,
  eductDesktopExecutable,
  eductServeServiceCommand
} from './educt-desktop-data-folder'

const ORCA_DEV = '/Applications/Orca Dev.app/Contents/MacOS/Orca Dev'
const ORCA = '/Applications/Orca.app/Contents/MacOS/Orca'
const AGENTS = (app: string) =>
  `/Applications/${app}/Contents/Helpers/Orca Agents.app/Contents/MacOS/Orca Agents`
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-desktop-'))
})

afterEach(() => {
  removeTreeSync(dir)
})

it('knows the Educt build when its launcher names its executable, or the CLI runs as it', () => {
  expect(eductDesktopExecutable([ORCA_DEV, AGENTS('Orca Dev.app')])).toBe(ORCA_DEV)
  expect(eductDesktopExecutable([null, ORCA_DEV])).toBe(ORCA_DEV)
  expect(eductDesktopDataFolder(ORCA_DEV)).toBe('Orca Dev')
})

it('knows no Educt build in the official app, or a CLI run from source', () => {
  expect(eductDesktopExecutable([ORCA, AGENTS('Orca.app')])).toBeNull()
  expect(eductDesktopExecutable([null, ORCA])).toBeNull()
  expect(eductDesktopExecutable([null, '/usr/local/bin/node'])).toBeNull()
  expect(eductDesktopDataFolder(null)).toBeNull()
})

it("runs Orca Dev's server service on its own launcher, unless a command is given", () => {
  const contents = join(dir, 'Applications', 'Orca Dev.app', 'Contents')
  const executable = join(contents, 'MacOS', 'Orca Dev')
  const launcher = join(contents, 'Resources', 'bin', 'orca')
  mkdirSync(join(contents, 'Resources', 'bin'), { recursive: true })
  writeFileSync(launcher, '#!/bin/sh\n')
  chmodSync(launcher, 0o755)
  const command = (explicit: string | null, platform: NodeJS.Platform, exe: string | null) =>
    eductServeServiceCommand(explicit, platform, exe, dir)
  expect(command(null, 'darwin', executable)).toBe(launcher)
  expect(command('/usr/local/bin/orca', 'darwin', executable)).toBeNull()
  expect(command(null, 'darwin', null)).toBeNull()
  expect(command(null, 'linux', executable)).toBeNull()
})

it('refuses an Orca Dev outside Applications, or one whose launcher is missing', () => {
  const command = (app: string) => () =>
    eductServeServiceCommand(null, 'darwin', `${app}/Contents/MacOS/Orca Dev`, dir)
  for (const app of [
    '/Volumes/Orca Dev/Orca Dev.app',
    '/private/var/folders/x/T/AppTranslocation/y/d/Orca Dev.app',
    join(dir, 'orca-fork', 'dist', 'mac', 'Orca Dev.app')
  ]) {
    expect(command(app)).toThrow('passe --command')
  }
  expect(command(join(dir, 'Applications', 'Orca Dev.app'))).toThrow('Instale o Orca Dev de novo')
})
