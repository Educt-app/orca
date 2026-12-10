import { describe, expect, it, vi } from 'vitest'

// The app as packaged, set per test; it renames itself "Orca" once ready, as upstream's does.
const app = { isPackaged: true, getName: () => 'Orca', getVersion: () => '1.4.295-educt.1' }
vi.mock('electron', () => ({ app, dialog: {}, net: {}, shell: {} }))

const {
  EDUCT_DESKTOP_NAME,
  eductReleaseOf,
  eductReleaseToTell,
  eductUpstreamUpdaterRuns,
  isEductDesktop
} = await import('./educt-desktop-updates')

const RELEASE = 'https://github.com/Educt-app/orca/releases/tag/v1.4.295-educt.202612101200'
const ORCA_DEV = `/Applications/${EDUCT_DESKTOP_NAME}.app/Contents/MacOS/${EDUCT_DESKTOP_NAME}`

describe('Educt desktop updates', () => {
  it('knows the Educt build by its executable, whatever name the app takes once ready', () => {
    expect(isEductDesktop(ORCA_DEV)).toBe(true)
    expect(isEductDesktop('/Applications/Orca.app/Contents/MacOS/Orca')).toBe(false)
    app.isPackaged = false
    expect(isEductDesktop(ORCA_DEV)).toBe(false)
    app.isPackaged = true
    // This process is no Educt build: upstream's updater runs.
    expect(eductUpstreamUpdaterRuns()).toBe(true)
  })

  it("reads the fork's newest release, and nothing from anywhere else", () => {
    expect(eductReleaseOf({ tag_name: 'v1.4.295-educt.202612101200', html_url: RELEASE })).toEqual({
      version: '1.4.295-educt.202612101200',
      url: RELEASE
    })
    const official = 'https://github.com/stablyai/orca/releases/tag/v1.5.0'
    expect(eductReleaseOf({ tag_name: 'v1.5.0', html_url: official })).toBeNull()
    expect([eductReleaseOf(null), eductReleaseOf({ html_url: RELEASE })]).toEqual([null, null])
  })

  it('tells of a newer release once, and of none older or the same', () => {
    const newer = { version: '1.4.295-educt.202612101200', url: RELEASE }
    expect(eductReleaseToTell(newer, '1.4.295-educt.202612091200', null)).toBe(newer)
    expect(eductReleaseToTell(newer, '1.4.295-educt.202612101200', null)).toBeNull()
    expect(eductReleaseToTell(newer, '1.4.295-educt.202612111200', null)).toBeNull()
    expect(eductReleaseToTell(newer, '1.4.295-educt.202612091200', newer.version)).toBeNull()
    // An upstream base moved on counts as newer, whatever the stamp.
    const moved = { ...newer, version: '1.4.296-educt.202601010000' }
    expect(eductReleaseToTell(moved, newer.version, newer.version)).toBe(moved)
  })
})
