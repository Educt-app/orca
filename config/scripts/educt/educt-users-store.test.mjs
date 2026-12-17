import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterEach, expect, it, vi } from 'vitest'
import { openSystemUsersDir, usersFilePath, writeEductUsers } from './educt-users-store.mjs'

const FILE = { users: [{ id: 'ana', name: 'Ana', role: 'member' }], devices: {} }
let dir
let umask

afterEach(() => {
  if (umask !== undefined) {
    process.umask(umask)
  }
  if (dir) {
    rmSync(dir, { recursive: true, force: true })
  }
})

it.skipIf(process.platform === 'win32')(
  "writes the users file with its own mode whatever the caller's umask",
  () => {
    dir = mkdtempSync(join(tmpdir(), 'educt-users-store-'))
    // A strict umask that would leave even the owner without write access.
    umask = process.umask(0o277)
    writeEductUsers(dir, FILE, null)
    expect(statSync(usersFilePath(dir, null)).mode & 0o777).toBe(0o600)
  }
)

it.skipIf(process.platform === 'win32')(
  "opens root's users folder and the one above it to the server when a strict umask closed them",
  () => {
    dir = mkdtempSync(join(tmpdir(), 'educt-users-store-'))
    const parent = join(dir, 'orca-educt')
    const own = join(parent, '990')
    mkdirSync(own, { recursive: true })
    chmodSync(parent, 0o700)
    chmodSync(own, 0o750)
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    openSystemUsersDir(own)
    expect(statSync(parent).mode & 0o777).toBe(0o755)
    expect(statSync(own).mode & 0o777).toBe(0o755)
    vi.restoreAllMocks()
  }
)
