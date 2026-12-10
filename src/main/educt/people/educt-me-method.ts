// Educt fork: who the calling device is among the server's users, so the Educt app tells a person's
// own messages, posts and actions from other people's. The server's own window, a device bound to
// no one and a server with users off are no one (null): the app then shows things as upstream does.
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
