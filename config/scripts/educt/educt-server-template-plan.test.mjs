import { describe, expect, it } from 'vitest'
import {
  EDUCT_PHONE_PAGE_ARTIFACT,
  eductServerTemplatePlan
} from './educt-server-template-plan.mjs'

const ALL = [
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64-glibc',
  'linux-x64-glibc',
  'win32-arm64',
  'win32-x64'
]
const COMPAT = ['linux-x64-glibc217']
const WINDOWS = ['orcad-windows-process-tree', 'orcad-windows-cli-launcher']
const NOT_MAC = ALL.filter((target) => !target.startsWith('darwin-'))
const LANES = {
  'orcad-prebuild-macos-15': ['darwin-arm64'],
  'orcad-prebuild-macos-15-intel': ['darwin-x64'],
  'orcad-prebuild-glibc-ubuntu-24.04-arm': ['linux-arm64-glibc'],
  'orcad-prebuild-glibc-ubuntu-22.04': ['linux-x64-glibc'],
  'orcad-prebuild-glibc217': ['linux-x64-glibc217'],
  'orcad-prebuild-windows-11-arm': ['win32-arm64'],
  'orcad-prebuild-windows-2022': ['win32-x64']
}

function lane(name, conclusion = 'success', runner = 7) {
  return { name, status: 'completed', conclusion, runner_id: runner }
}

function without(lanes, ...names) {
  return Object.fromEntries(Object.entries(lanes).filter(([name]) => !names.includes(name)))
}

function plan(overrides = {}) {
  return eductServerTemplatePlan({
    jobs: [
      lane('lanes / changes', 'skipped', 0),
      lane('lanes / persistence (ubuntu-22.04)'),
      lane('lanes / persistence (windows-2022)'),
      lane('lanes / persistence (macos-15)'),
      lane('lanes / persistence (macos-15-intel)'),
      lane('lanes / desktop_template'),
      { name: 'template', status: 'in_progress', conclusion: null, runner_id: 9 }
    ],
    artifacts: [EDUCT_PHONE_PAGE_ARTIFACT, ...WINDOWS],
    lanes: LANES,
    allTargets: ALL,
    compatTargets: COMPAT,
    windowsArtifacts: WINDOWS,
    ownJob: 'template',
    ...overrides
  })
}

/** A run whose two macOS lanes ended as given; upstream's own assembler then fails. */
function macLanes(arm, intel = lane('lanes / persistence (macos-15-intel)')) {
  return [
    lane('lanes / persistence (ubuntu-22.04)'),
    arm,
    intel,
    lane('lanes / desktop_template', 'failure')
  ]
}

const NO_MACHINE_ARM = lane('lanes / persistence (macos-15)', 'cancelled', 0)
const NO_MACHINE_INTEL = lane('lanes / persistence (macos-15-intel)', 'cancelled', 0)
const NO_MAC_FILES = without(LANES, 'orcad-prebuild-macos-15', 'orcad-prebuild-macos-15-intel')

describe('eductServerTemplatePlan', () => {
  it('puts every platform in when every lane passed', () => {
    expect(plan()).toEqual({
      targets: ALL,
      compat: COMPAT,
      missing: [],
      notBuilt: [],
      stale: [],
      problems: []
    })
  })

  it('leaves macOS out when no machine was handed to its lanes', () => {
    const result = plan({ jobs: macLanes(NO_MACHINE_ARM, NO_MACHINE_INTEL), lanes: NO_MAC_FILES })
    expect(result.problems).toEqual([])
    expect(result.targets).toEqual(NOT_MAC)
    expect(result.compat).toEqual(COMPAT)
    expect(result.missing).toEqual(['darwin-arm64', 'darwin-x64'])
    expect(result.notBuilt).toEqual([
      'lanes / persistence (macos-15)',
      'lanes / persistence (macos-15-intel)'
    ])
  })

  it('keeps the macOS that built and drops the files an earlier attempt left of the other', () => {
    // Every artifact is there, but this time the arm64 lane got no machine: its files are old.
    const result = plan({ jobs: macLanes(NO_MACHINE_ARM) })
    expect(result.problems).toEqual([])
    expect(result.stale).toEqual(['orcad-prebuild-macos-15'])
    expect(result.targets).toEqual(ALL.filter((target) => target !== 'darwin-arm64'))
    expect(result.missing).toEqual(['darwin-arm64'])
  })

  it('refuses a macOS lane cancelled after it got a machine', () => {
    const jobs = macLanes(lane('lanes / persistence (macos-15)', 'cancelled', 42))
    expect(plan({ jobs, lanes: NO_MAC_FILES }).problems).toContain(
      'lanes / persistence (macos-15) ended cancelled'
    )
  })

  it('refuses when a lane failed, on macOS too, even with its files there', () => {
    expect(
      plan({ jobs: macLanes(lane('lanes / persistence (macos-15)', 'failure')) }).problems
    ).toEqual(['lanes / persistence (macos-15) ended failure'])
    const jobs = [lane('lanes / linux_musl (ubuntu-22.04)', 'timed_out')]
    expect(plan({ jobs }).problems).toEqual(['lanes / linux_musl (ubuntu-22.04) ended timed_out'])
  })

  it('refuses a lane without a machine that is not macOS', () => {
    const jobs = [lane('lanes / persistence (windows-2022)', 'cancelled', 0)]
    expect(plan({ jobs }).problems).toEqual(['lanes / persistence (windows-2022) ended cancelled'])
  })

  it('refuses while a lane has not finished', () => {
    const jobs = [{ name: 'lanes / persistence (macos-15)', status: 'queued', conclusion: null }]
    expect(plan({ jobs }).problems).toEqual(['lanes / persistence (macos-15) has not finished'])
  })

  it('refuses a platform missing with every lane passed, macOS too', () => {
    expect(plan({ lanes: without(LANES, 'orcad-prebuild-windows-2022') }).problems).toEqual([
      'no win32-x64 files'
    ])
    expect(plan({ lanes: without(LANES, 'orcad-prebuild-glibc217') }).problems).toEqual([
      'no linux-x64-glibc217 files'
    ])
    expect(plan({ lanes: NO_MAC_FILES }).problems).toEqual([
      'no darwin-arm64 files',
      'no darwin-x64 files'
    ])
  })

  it('refuses a run that holds no platform files', () => {
    expect(plan({ lanes: {} }).problems).toContain(
      'the run holds no platform files (orcad-prebuild-*)'
    )
  })

  it('refuses when the phone page expired', () => {
    expect(plan({ artifacts: WINDOWS }).problems).toEqual([
      'orcad-mobile-web-bundle is gone (upstream keeps it one day): build the platforms again'
    ])
  })

  it('refuses Windows platforms without their addons', () => {
    const artifacts = [EDUCT_PHONE_PAGE_ARTIFACT, 'orcad-windows-process-tree']
    expect(plan({ artifacts }).problems).toEqual([
      'the Windows platforms need orcad-windows-cli-launcher'
    ])
  })
})
