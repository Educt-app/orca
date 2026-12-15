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

function lane(name, conclusion = 'success', status = 'completed') {
  return { name, status, conclusion }
}

function plan(overrides = {}) {
  return eductServerTemplatePlan({
    jobs: [
      lane('lanes / changes', 'skipped'),
      lane('lanes / persistence (ubuntu-22.04)'),
      lane('lanes / persistence (windows-2022)'),
      lane('lanes / persistence (macos-15)'),
      lane('lanes / linux_glibc_floor (ubuntu-22.04)'),
      lane('lanes / desktop_template'),
      lane('template', null, 'in_progress')
    ],
    artifacts: [EDUCT_PHONE_PAGE_ARTIFACT, ...WINDOWS],
    slots: [...ALL, ...COMPAT],
    allTargets: ALL,
    compatTargets: COMPAT,
    windowsArtifacts: WINDOWS,
    ownJob: 'template',
    ...overrides
  })
}

function withLane(name, conclusion, status = 'completed') {
  return [
    lane('lanes / persistence (ubuntu-22.04)'),
    lane(name, conclusion, status),
    lane('lanes / desktop_template', 'failure'),
    lane('template', null, 'in_progress')
  ]
}

describe('eductServerTemplatePlan', () => {
  it('puts every platform in when every lane passed', () => {
    expect(plan()).toEqual({
      targets: ALL,
      compat: COMPAT,
      missing: [],
      notBuilt: [],
      problems: []
    })
  })

  it('leaves macOS out when no machine was handed to its lanes', () => {
    const result = plan({
      jobs: withLane('lanes / persistence (macos-15-intel)', 'cancelled'),
      slots: [...NOT_MAC, ...COMPAT]
    })
    expect(result.problems).toEqual([])
    expect(result.targets).toEqual(NOT_MAC)
    expect(result.missing).toEqual(['darwin-arm64', 'darwin-x64'])
    expect(result.notBuilt).toEqual(['lanes / persistence (macos-15-intel)'])
  })

  it('refuses when a lane failed, on macOS too, even with its files there', () => {
    expect(plan({ jobs: withLane('lanes / persistence (macos-15)', 'failure') }).problems).toEqual([
      'lanes / persistence (macos-15) ended failure'
    ])
    expect(
      plan({ jobs: withLane('lanes / linux_musl (ubuntu-22.04)', 'timed_out') }).problems
    ).toEqual(['lanes / linux_musl (ubuntu-22.04) ended timed_out'])
  })

  it('refuses a cancelled lane that is not macOS', () => {
    expect(
      plan({ jobs: withLane('lanes / persistence (windows-2022)', 'cancelled') }).problems
    ).toEqual(['lanes / persistence (windows-2022) ended cancelled'])
  })

  it('refuses while a lane has not finished', () => {
    expect(
      plan({ jobs: withLane('lanes / persistence (macos-15)', null, 'queued') }).problems
    ).toEqual(['lanes / persistence (macos-15) has not finished'])
  })

  it('reads the lanes of a run that upstream started by itself, without a prefix', () => {
    const result = plan({
      jobs: [lane('persistence (ubuntu-22.04)'), lane('desktop_template', 'failure')]
    })
    expect(result.problems).toEqual([])
  })

  it('refuses without the Linux x64 files', () => {
    const slots = ALL.filter((target) => target !== 'linux-x64-glibc')
    expect(plan({ slots }).problems).toEqual(['no linux-x64-glibc files, which WSL needs'])
  })

  it('refuses when the phone page expired', () => {
    expect(plan({ artifacts: WINDOWS }).problems).toEqual([
      'orcad-mobile-web-bundle is gone (upstream keeps it one day): build the platforms again'
    ])
  })

  it('refuses Windows platforms without their addons, and needs none without Windows', () => {
    expect(
      plan({ artifacts: [EDUCT_PHONE_PAGE_ARTIFACT, 'orcad-windows-process-tree'] }).problems
    ).toEqual(['the Windows platforms need orcad-windows-cli-launcher'])
    const linuxOnly = plan({
      artifacts: [EDUCT_PHONE_PAGE_ARTIFACT],
      slots: ['linux-x64-glibc']
    })
    expect(linuxOnly.problems).toEqual([])
    expect(linuxOnly.targets).toEqual(['linux-x64-glibc'])
  })

  it('names the compatibility platform as missing when its files are not there', () => {
    const result = plan({ slots: ALL })
    expect(result.compat).toEqual([])
    expect(result.missing).toEqual(COMPAT)
  })
})
