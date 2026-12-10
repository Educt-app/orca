// Educt fork: which requests from paired devices the audit records, and the few fields it keeps.
import {
  isOrcaSessionId,
  parseOrcaSessionAddress
} from '../../../shared/agent-session/identity/orca-session-address'
import {
  folderIdOfSelector,
  folderWorkspaceKey
} from '../../../shared/workspace/identity/workspace-scope'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import { eductUserOfPairedDevice } from '../users/educt-device-registry'
import type { EductAuditDetail } from './educt-audit-store'
import { eductAudit, eductAuditBot, eductAuditOn } from './educt-audit'
import { EDUCT_BOT_METHOD_PREFIXES, EDUCT_BOT_METHODS } from './educt-audit-bot-methods'
import { eductAuditTyped } from './educt-audit-typing'

/** Pushes (a fork sync too), pull requests and merges, opened terminals, and what a person tells an
 *  agent: a message, a queued one sent, an approval or an answer. From a person's own client. */
const OTHER_ACTIONS: ReadonlySet<string> = new Set([
  // The orca CLI's message to a chat and its launch of one with a prompt (`launchReplay` on a
  // host that replays a retried launch, as this one does).
  'agent.launch',
  'agent.launchReplay',
  'agent.send',
  'agentSession.continueInterrupted',
  'agentSession.conversationCommand',
  'agentSession.queuedMessageSend',
  'agentSession.queuedMessagesResume',
  'agentSession.queuedMessagesSendAll',
  'agentSession.respondToApproval',
  'agentSession.respondToQuestion',
  'agentSession.resumeUsageLimitContinue',
  'agentSession.rewind',
  'agentSession.send',
  'git.forkSync',
  'git.push',
  'git.taskFolderPushMember',
  'github.markPRDraft',
  'github.markPRReadyForReview',
  'github.mergePR',
  'github.setPRAutoMerge',
  'github.updatePRState',
  'gitlab.mergeMR',
  'gitlab.updateMRState',
  'hostedReview.create',
  'hostedReview.createStacked',
  'terminal.create',
  'terminal.createAgentSession',
  'terminal.ensureAgentSession',
  'terminal.split'
])

/** Ids, names and switches: never a key, a token, an environment or an update's whole object. */
const KEPT_FIELDS = [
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

/** What a person typed or ran, kept only where it is the action itself: a terminal command, a room
 *  post, a merge method. A message to a chat (`agentSession.send`) keeps none of its words. */
const TYPED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  // The agent preset launched, never its prompt.
  'agent.launch': ['agent'],
  'agent.launchReplay': ['agent'],
  // An approval's option is one of the agent's own choices; a question's may pack typed text, so a
  // question keeps only its `answers` option ids.
  'agentSession.respondToApproval': ['optionId'],
  // The command's name (`compact`, `clear`), never its free-text instructions.
  'agentSession.conversationCommand': ['command'],
  'bots.groups.send': ['text'],
  'git.taskFolderPushMember': ['memberRootPath'],
  'github.mergePR': ['method'],
  'github.setPRAutoMerge': ['method'],
  'gitlab.mergeMR': ['method'],
  'terminal.create': ['command'],
  // The agent preset opened, never the prompt it starts with.
  'terminal.createAgentSession': ['agent'],
  'terminal.ensureAgentSession': ['agent'],
  'terminal.send': ['text'],
  'terminal.split': ['command']
}

const MAX_TEXT = 200

/** `workspace`: the home a new chat opens in (`folder:<id>`), for its bot before the chat exists. */
export type EductAuditedRequest = {
  detail: EductAuditDetail
  sessionId: string | null
  workspace: string | null
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

function kept(value: unknown): string | number | boolean | null {
  if (typeof value === 'string') {
    const text = value.replace(/\s+/gu, ' ').trim()
    return text ? text.slice(0, MAX_TEXT) : null
  }
  return typeof value === 'number' || typeof value === 'boolean' ? value : null
}

/** A command sent whole (words with Enter, an agent prompt, a launch), never keystrokes, a bare
 *  Return or a terminal's reply. */
function sendsCommand(params: Record<string, unknown>): boolean {
  if (params.inputKind === 'query-reply') {
    return false
  }
  const words = typeof params.text === 'string' && params.text.trim() !== ''
  // Return only for `enter: true`, as the terminal writes it.
  return (
    (params.enter === true && words) ||
    params.agentPrompt === true ||
    Boolean(params.resolvedLaunchDraft)
  )
}

function isAudited(method: string, fields: Record<string, unknown>): boolean {
  if (method === 'terminal.send') {
    return sendsCommand(fields)
  }
  // A new chat started with a person's first message; its words stay in the chat.
  if (method === 'agentSession.create') {
    return fields.firstMessage !== undefined
  }
  // A GitLab merge request marked ready for review.
  if (method === 'gitlab.updateMR') {
    return record(fields.updates).readyForReview === true
  }
  // A GitHub pull request closed or reopened from a project's table.
  if (method === 'github.project.updatePullRequestBySlug') {
    return record(fields.updates).state !== undefined
  }
  const kind = EDUCT_BOT_METHODS[method]
  if (kind !== undefined) {
    return kind !== 'reads'
  }
  return (
    OTHER_ACTIONS.has(method) ||
    EDUCT_BOT_METHOD_PREFIXES.some((prefix) => method.startsWith(prefix))
  )
}

/** Where a push went and which pull request merged, from the objects that carry them; a remote's URL
 *  never, since it may hold a token. */
function nestedFields(fields: Record<string, unknown>): EductAuditDetail {
  const target = record(fields.pushTarget)
  const pr = record(fields.prRepo)
  const detail: EductAuditDetail = {}
  const remote = kept(target.remoteName)
  const branch = kept(target.branchName)
  if (remote !== null) {
    detail.remote = remote
  }
  if (branch !== null) {
    detail.branch = branch
  }
  if (typeof pr.owner === 'string' && typeof pr.repo === 'string') {
    detail.prRepo = `${pr.owner}/${pr.repo}`
  }
  const updates = record(fields.updates)
  const state = kept(updates.state)
  if (state !== null) {
    detail.state = state
  }
  if (updates.readyForReview === true) {
    detail.readyForReview = true
  }
  const upstream = record(fields.expectedUpstream)
  if (typeof upstream.owner === 'string' && typeof upstream.repo === 'string') {
    detail.upstream = `${upstream.owner}/${upstream.repo}`
  }
  // A launch sent to a terminal runs its draft's text.
  const launch = kept(record(fields.resolvedLaunchDraft).text)
  if (launch !== null) {
    detail.command = launch
  }
  // Each question's picked options (`q1:yes|q2:a,b`); what was typed in "other" stays out.
  const answers = Array.isArray(fields.answers)
    ? fields.answers.flatMap((answer) => {
        const { questionId, optionIds } = record(answer)
        const picked = Array.isArray(optionIds)
          ? optionIds.filter((id) => typeof id === 'string')
          : []
        return typeof questionId === 'string' && picked.length > 0
          ? [`${questionId}:${picked.join(',')}`]
          : []
      })
    : []
  const answered = kept(answers.join('|'))
  if (answered !== null) {
    detail.answers = answered
  }
  return detail
}

/** What makes a request one action however often the client sends it: its operation id, by device.
 *  Null for a request without one. */
function operationOf(
  deviceId: string,
  method: string,
  fields: Record<string, unknown>
): string | null {
  const operation =
    kept(record(fields.envelope).clientOperationId) ??
    kept(fields.clientOperationId) ??
    kept(fields.clientMutationId) ??
    (method === 'bots.groups.send' ? kept(fields.messageId) : null) ??
    // A retried launch replays its first answer under the same operation id.
    (method === 'agent.launchReplay' ? kept(fields.operationId) : null)
  return operation === null ? null : `${deviceId}:${String(operation)}`
}

/** The chat an `orca agent send --id` names, spelled as an address or a bare session id; null for a
 *  terminal's handle. */
function chatOfAgentId(id: unknown): string | null {
  if (typeof id !== 'string') {
    return null
  }
  return parseOrcaSessionAddress(id) ?? (isOrcaSessionId(id) ? id : null)
}

/** The fields kept for an audited request; null when it isn't one. */
export function eductAuditedRequest(method: string, params: unknown): EductAuditedRequest | null {
  const fields = record(params)
  if (!isAudited(method, fields)) {
    return null
  }
  const detail: EductAuditDetail = {}
  for (const name of [...KEPT_FIELDS, ...(TYPED_FIELDS[method] ?? [])]) {
    const value = kept(fields[name])
    if (value !== null) {
      detail[name] = value
    }
  }
  const sessionId =
    kept(record(fields.envelope).sessionId) ??
    kept(fields.sessionId) ??
    (method === 'agent.send' ? chatOfAgentId(fields.id) : null)
  const selector = method === 'agentSession.create' ? fields.worktree : undefined
  const folderId = typeof selector === 'string' ? folderIdOfSelector(selector) : undefined
  return {
    detail: { ...detail, ...nestedFields(fields) },
    sessionId: typeof sessionId === 'string' ? sessionId : null,
    workspace: folderId ? folderWorkspaceKey(folderId) : null
  }
}

function write(
  method: string,
  caller: Extract<RpcCallerIdentity, { kind: 'paired-device' }>,
  { detail, sessionId, workspace }: EductAuditedRequest,
  operation: string | null = null
): boolean {
  const user = eductUserOfPairedDevice(caller.deviceId)
  return eductAudit({
    // With what the row records: another request under a reused id is another row.
    ...(operation
      ? { operation: `${operation}:${sessionId ?? ''}:${JSON.stringify(detail)}` }
      : {}),
    user: user ? { id: user.id, name: user.name } : null,
    deviceId: caller.deviceId,
    bot: eductAuditBot(
      typeof detail.botId === 'string' ? detail.botId : null,
      sessionId,
      workspace
    ),
    sessionId,
    action: method,
    // The orca CLI an agent runs with this device's pairing, on that person's computer.
    detail: caller.agent ? { ...detail, via: 'agent-cli' } : detail
  })
}

/** Records a paired device's request at admission: who asked, not whether it then succeeded.
 *  `terminal.send` is recorded by `eductAuditTerminalSend`, once the terminal took it. */
export function eductAuditRequest(
  method: string,
  caller: RpcCallerIdentity | undefined,
  params: unknown
): void {
  if (method === 'terminal.send' || caller?.kind !== 'paired-device' || !eductAuditOn()) {
    return
  }
  const audited = eductAuditedRequest(method, params)
  // A client's retry of the same operation, even after the server restarted, is one row.
  if (audited) {
    write(method, caller, audited, operationOf(caller.deviceId, method, record(params)))
  }
}

/** A `terminal.send` the terminal took (a retried one answers from its receipt and never gets here):
 *  a whole command with its text, or keystrokes, counted per typing session without them. */
export function eductAuditTerminalSend(
  caller: RpcCallerIdentity | undefined,
  params: unknown,
  accepted: boolean
): void {
  if (!accepted || caller?.kind !== 'paired-device' || !eductAuditOn()) {
    return
  }
  const fields = record(params)
  const terminal = typeof fields.terminal === 'string' ? fields.terminal : ''
  const agent = caller.agent === true
  if (!sendsCommand(fields)) {
    // The keys as the terminal writes them: the text, then Return, then Ctrl-C.
    if (fields.inputKind !== 'query-reply') {
      const text = typeof fields.text === 'string' ? fields.text : ''
      const keys = `${text}${fields.enter === true ? '\r' : ''}${fields.interrupt === true ? '\u0003' : ''}`
      eductAuditTyped(caller.deviceId, terminal, keys, agent)
    }
    return
  }
  const audited = eductAuditedRequest('terminal.send', params)
  if (audited) {
    write('terminal.send', caller, audited)
  }
}

/** An agent prompt the terminal took before its observation failed: recorded, then answered as is. */
export function eductAuditedCheckpoint<T>(
  caller: RpcCallerIdentity | undefined,
  params: unknown,
  checkpoint: T
): T {
  eductAuditTerminalSend(caller, params, true)
  return checkpoint
}
