import { describe, expect, it } from 'vitest'
import { eductSyncDue } from './educt-upstream-sync-check.mjs'

const check = (tagName, forkVersion, extra = {}) =>
  eductSyncDue({
    release: { tagName, isPrerelease: false },
    forkVersion,
    openHeads: [],
    releasePulls: 0,
    ...extra
  })

describe('eductSyncDue', () => {
  it('is due for a stable release newer than the fork', () => {
    expect(check('v1.4.312', '1.4.311')).toEqual({
      due: true,
      reason: 'sincronizar a v1.4.312 (fork na v1.4.311)'
    })
    expect(check('v1.5.0', '1.4.311').due).toBe(true)
    expect(check('v2.0.0', '1.99.99').due).toBe(true)
  })

  it('is not due when the fork is on that release, or past it', () => {
    expect(check('v1.4.311', '1.4.311').due).toBe(false)
    expect(check('v1.4.310', '1.4.311').due).toBe(false)
    expect(check('v1.3.999', '1.4.0').due).toBe(false)
  })

  it('is not due for a pre-release', () => {
    const release = { tagName: 'v1.4.312', isPrerelease: true }
    const due = eductSyncDue({ release, forkVersion: '1.4.311', openHeads: [], releasePulls: 0 })
    expect(due).toEqual({
      due: false,
      reason: 'v1.4.312 é pré-release'
    })
  })

  it("is not due while any sync pull request is open, this release's or an earlier one's", () => {
    expect(check('v1.4.312', '1.4.311', { openHeads: ['felipe/x', 'sync/v1.4.312'] })).toEqual({
      due: false,
      reason: 'o PR de sync/v1.4.312 está aberto: mergeie ou feche antes'
    })
    // Yesterday's sync still waits to be read: today's release does not pile a second one on it.
    expect(check('v1.4.313', '1.4.311', { openHeads: ['sync/v1.4.312'] }).due).toBe(false)
    expect(check('v1.4.312', '1.4.311', { openHeads: ['felipe/x'] }).due).toBe(true)
  })

  it('is not due for a release whose sync was closed without merging', () => {
    expect(check('v1.4.312', '1.4.311', { releasePulls: 1 })).toEqual({
      due: false,
      reason: 'a v1.4.312 já teve PR de sincronização, fechado sem merge'
    })
  })

  it('is not due for a version it cannot read', () => {
    expect(check('android-v0.0.78', '1.4.311').due).toBe(false)
    expect(check('v1.4.312', '1.4.311-educt.202612111514').due).toBe(false)
  })
})
