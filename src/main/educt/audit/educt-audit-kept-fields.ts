// Educt fork: the fields of a request the audit keeps (educt-audit-requests.ts).

/** Ids, names and switches: never a key, a token, an environment or an update's whole object. */
export const EDUCT_AUDIT_KEPT_FIELDS = [
  'id',
  'name',
  'botId',
  'hookId',
  'messageId',
  'itemId',
  'groupId',
  'threadId',
  'chatId',
  'newChatId',
  'sessionId',
  'terminal',
  'worktree',
  'repo',
  'owner',
  'number',
  'base',
  'head',
  'title',
  'draft',
  'publish',
  'forceWithLease',
  'prNumber',
  'iid',
  'state',
  'enabled',
  'deleteFolder',
  'restoreFiles',
  'takeOver'
] as const
