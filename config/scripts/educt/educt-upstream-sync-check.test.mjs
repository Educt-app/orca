import { describe, expect, it } from 'vitest'
import { eductSyncDue } from './educt-upstream-sync-check.mjs'

const check = (tagName, forkVersion, extra = {}) =>
  eductSyncDue({ release: { tagName, isPrerelease: false }, forkVersion, openHeads: [], ...extra })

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
    expect(eductSyncDue({ release, forkVersion: '1.4.311', openHeads: [] })).toEqual({
      due: false,
      reason: 'v1.4.312 é pré-release'
    })
  })

  it('is not due while a sync pull request for that release is open', () => {
    expect(check('v1.4.312', '1.4.311', { openHeads: ['felipe/x', 'sync/v1.4.312'] }).due).toBe(
      false
    )
    // Another release's sync does not hold this one.
    expect(check('v1.4.312', '1.4.311', { openHeads: ['sync/v1.4.311'] }).due).toBe(true)
  })

  it('is not due for a version it cannot read', () => {
    expect(check('android-v0.0.78', '1.4.311').due).toBe(false)
    expect(check('v1.4.312', '1.4.311-educt.202612111514').due).toBe(false)
  })
})
