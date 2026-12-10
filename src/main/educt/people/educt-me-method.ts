// Educt fork: the calling device's person (null for no one), so the Educt app can tell "yours" apart.
import { defineMethod } from '../../runtime/rpc/core'
import { EDUCT_MARKS_PREFIX } from '../items/educt-item-marks'
import { eductRoleUserOf } from '../roles/educt-roles'

export const EDUCT_ME_METHOD = defineMethod({
  name: 'bots.educt.me',
  permission: 'workspace',
  share: 'not-shared',
  params: null,
  handler: async (_params, context) => {
    const user = eductRoleUserOf(context.caller)
    return {
      me: user
        ? {
            id: user.id,
            name: user.name,
            role: user.role,
            // The key the person's item marks and authorship go under (educt-item-marks.ts).
            accountId: `${EDUCT_MARKS_PREFIX}${user.id}`
          }
        : null
    }
  }
})
