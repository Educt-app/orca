// Educt fork: each person's own "seen" mark and Activity marks on a bot's items, kept where upstream
// keeps a teammate's (`itemsSeenBy`, `itemActivityMarksBy` and `itemsClearedBy` on the bot) under
// `educt:<user id>`,
// and each person as the author of what they do on an item, so the others see it as new. The bot
// list each person gets carries their own marks in the owner's fields, as a teammate's copy does.
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductRoleUserOf } from '../roles/educt-roles'

export const EDUCT_MARKS_PREFIX = 'educt:'

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** The person a call on a bot's items is, as upstream names a teammate; null for the server's own
 *  window, a device with no person, or users off. */
export function eductItemsPersonOf({
  caller
}: {
  caller?: RpcCallerIdentity
}): { accountId: string; name: string } | null {
  const user = eductRoleUserOf(caller)
  return user ? { accountId: `${EDUCT_MARKS_PREFIX}${user.id}`, name: user.name } : null
}

/** A bot with `accountId`'s own marks in place of the owner's, and no one else's. */
function withOwnMarks(entry: unknown, accountId: string): Record<string, unknown> {
  const {
    itemsSeen: _ownersSeen,
    itemsCleared: _ownersCleared,
    itemsSeenBy,
    itemActivityMarksBy,
    itemsClearedBy,
    ...bot
  } = fieldsOf(entry)
  const seen = fieldsOf(itemsSeenBy)[accountId]
  const cleared = fieldsOf(itemsClearedBy)[accountId]
  return {
    ...bot,
    ...(typeof seen === 'number' ? { itemsSeen: seen } : {}),
    ...(typeof cleared === 'number' ? { itemsCleared: cleared } : {}),
    // An empty map, as upstream's: this host keeps item marks.
    itemActivityMarks: fieldsOf(itemActivityMarksBy)[accountId] ?? {}
  }
}

/** An answer carrying bots' records (`bots` of the list, `bot` of a create or an update) with the caller's own
 *  marks in place of the owner's, and no one else's. */
export function eductBotsWithOwnMarks(
  caller: RpcCallerIdentity | undefined,
  result: unknown
): unknown {
  const person = eductItemsPersonOf({ caller })
  const fields = fieldsOf(result)
  if (!person || (!Array.isArray(fields.bots) && !('bot' in fields))) {
    return result
  }
  return {
    ...fields,
    ...(Array.isArray(fields.bots)
      ? { bots: fields.bots.map((bot: unknown) => withOwnMarks(bot, person.accountId)) }
      : {}),
    ...('bot' in fields ? { bot: withOwnMarks(fields.bot, person.accountId) } : {})
  }
}
