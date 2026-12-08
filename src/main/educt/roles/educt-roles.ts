// Educt fork: what each role may do on the server, checked once per request at admission, for the
// paired devices bound in educt-users.json. An admin does everything. A member does everything but
// change the server's accounts, settings and pairing, and the credentials and outside sharing of its
// bots. A reader only looks. What a turn's own person decides (its approvals, its stop) is in
// educt-turn-gate.ts.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { TerminalStreamOpcode } from '../../../shared/terminal/stream/terminal-stream-protocol'
import type { RpcCallerIdentity } from '../../runtime/rpc/callers/rpc-caller-identity'
import type { RpcMethodPermission } from '../../runtime/rpc/callers/rpc-method-permission'
import { TEAMMATE_ACCOUNT_WIDE } from '../../bots/team-share/teammate-rules'
import { eductStampedUser } from '../audit/educt-audit-asker'
import { EDUCT_BOT_METHODS } from '../audit/educt-audit-bot-methods'
import { eductUserOfPairedDevice, eductUsersOnNow } from '../users/educt-device-registry'
import type { EductUser } from '../users/educt-users-file'
import { EDUCT_READER_METHODS } from './educt-reader-methods'

/** Accounts, settings, pairing, the host's own setup (updates, SSH, plugins, tunnels), skills and
 *  driving the server's desktop. */
const ADMIN_PERMISSIONS: ReadonlySet<RpcMethodPermission> = new Set([
  'accounts-admin',
  'settings-write',
  'pairing-admin',
  'host-admin',
  'skills-admin',
  'desktop-control'
])

/** The same reached with the plain `workspace` permission: the server's Orca Cloud and Google
 *  accounts, an agent account's sign-in, the browser's saved logins, project secrets, saved SSH
 *  targets, the host's MCP servers, releasing what auto-review refused; a bot's credentials (its
 *  tools' and Composio's sign-ins, its Google setup); and sharing a bot off this server (to phones,
 *  through Orca Cloud, by offer, or letting someone onto it). */
const ADMIN_METHODS: ReadonlySet<string> = new Set([
  ...TEAMMATE_ACCOUNT_WIDE,
  'agentSession.approveAutoReviewDenial',
  'agentSession.signInEnv',
  'botShare.provisionPhone',
  'botShare.revokePhone',
  'bots.access.decide',
  'bots.access.redeem',
  'bots.composio.cancelConnect',
  'bots.composio.connect',
  'bots.composio.declineKey',
  'bots.composio.disconnect',
  'bots.composio.setUpEvents',
  'bots.composio.setup',
  'bots.composio.startSetup',
  'bots.googleSetup.answer',
  'bots.googleSetup.importHostKey',
  'bots.googleSetup.start',
  'bots.googleSetup.write',
  'bots.offer.abandon',
  'bots.offer.answer',
  'bots.offer.create',
  'bots.offer.lookup',
  'bots.offer.reserve',
  'bots.offer.settle',
  'bots.share.prepare',
  'bots.share.publish',
  'bots.share.stop',
  'bots.teamShares.add',
  'bots.teamShares.remove',
  'bots.teamShares.resend',
  'bots.tools.connect',
  'bots.tools.finishSignIn',
  'bots.tools.setHostMcpServers',
  'bots.tools.signIn.cancel',
  'bots.tools.signIn.finish',
  'bots.tools.signIn.start',
  'browser.setCredentials',
  'google.finishSignIn',
  'google.signIn.cancel',
  'google.signIn.start',
  'google.signIn.wait',
  'orcaAccount.selectOrg',
  'orcaAccount.signIn.cancel',
  'orcaAccount.signIn.complete',
  'orcaAccount.signIn.start',
  'orcaAccount.signIn.wait',
  'orcaAccount.signOut',
  'project.deleteSecretBinding',
  'project.setSecretBinding',
  'ssh.addTarget',
  'ssh.removeTarget',
  'ssh.updateTarget',
  ...Object.entries(EDUCT_BOT_METHODS)
    .filter(([name, kind]) => name.startsWith('mcpServers.') && kind !== 'reads')
    .map(([name]) => name)
])

/** Stopping a worker, answering, deciding or typing for it, changing when it closes, or wiping all
 *  orchestration: whose request a worker serves is not known. */
const WORKER_CONTROL: ReadonlySet<string> = new Set([
  'orchestration.approvalAnswer',
  'orchestration.federationRelease',
  'orchestration.federationRetain',
  'orchestration.federationStop',
  'orchestration.gateResolve',
  'orchestration.peerRunCancel',
  'orchestration.reset',
  'orchestration.runStop',
  'orchestration.workerAbandon',
  'orchestration.workerAutoClose',
  'orchestration.workerDockStop',
  'orchestration.workerKeepOpen',
  'orchestration.workerRelease',
  'orchestration.workerRetain',
  'orchestration.workerStop',
  'orchestration.workerTerminalUserInput'
])

const ADMIN_ONLY =
  'Só um admin pode fazer isso neste servidor (contas, configurações e pareamento).'
const READER_ONLY = 'Seu papel neste servidor é leitor: você pode ver, não mudar.'
const WORKER_ONLY = 'Só um admin pode parar ou responder por um worker neste servidor.'
const NOW_ONLY =
  'Só um admin manda direto no turno em andamento (--now); sem --now a mensagem espera na fila.'

/** A view's frames that change a terminal: keys, and its size. */
const DRIVING_FRAMES: ReadonlySet<number> = new Set([
  TerminalStreamOpcode.Input,
  TerminalStreamOpcode.Resize,
  TerminalStreamOpcode.ClaimViewport
])

/** The paired device's person while users are on; null for a device bound to no one; undefined
 *  when the rules don't apply (users off, the server itself, a client that isn't a paired device). */
export function eductRoleUserOf(
  caller: RpcCallerIdentity | undefined
): EductUser | null | undefined {
  if (caller?.kind !== 'paired-device' || !eductUsersOnNow()) {
    return undefined
  }
  return eductUserOfPairedDevice(caller.deviceId)
}

/** Why the request is refused for the caller's role; null when it may go on. */
export function eductRoleRefusal(
  method: string,
  permission: RpcMethodPermission | undefined,
  caller: RpcCallerIdentity | undefined,
  params: unknown
): string | null {
  const user = eductRoleUserOf(caller)
  if (user === undefined || permission === 'device-self') {
    return null
  }
  if (user === null) {
    return 'Este aparelho não está ligado a um usuário neste servidor.'
  }
  if (user.role === 'admin') {
    return null
  }
  if ((permission && ADMIN_PERMISSIONS.has(permission)) || ADMIN_METHODS.has(method)) {
    return ADMIN_ONLY
  }
  if (user.role === 'reader' && !EDUCT_READER_METHODS.has(method)) {
    return READER_ONLY
  }
  if (WORKER_CONTROL.has(method)) {
    return WORKER_ONLY
  }
  // Which chat an `orca agent send` names is read later, inside the send; its --now joins whatever
  // turn runs there.
  const now = typeof params === 'object' && params !== null && 'now' in params && params.now
  return method === 'agent.send' && now === true ? NOW_ONLY : null
}

/** Whether a paired device may change a terminal: type into it, resize it, or start one by viewing
 *  it. Not a reader's. */
export function eductMayDriveTerminal(deviceId: string | undefined): boolean {
  if (!deviceId || !eductUsersOnNow()) {
    return true
  }
  const user = eductUserOfPairedDevice(deviceId)
  return user !== null && user.role !== 'reader'
}

/** A terminal view's frame the device may not send: keys or a size, from a reader. */
export function eductDropsTerminalFrame(opcode: number, deviceId: string | undefined): boolean {
  return DRIVING_FRAMES.has(opcode) && !eductMayDriveTerminal(deviceId)
}

type RunningWork = { working(): boolean; activeTurnOpener(): AgentJournalRenderItem | null }

/** For a person's send, asked as it is admitted: it joins the running turn only when that turn is one
 *  their own message opened. Otherwise it is marked to wait, which upstream's writer applies only if
 *  a turn runs when the send commits, so a turn that starts meanwhile never takes it either. */
export function eductQueueRule(caller: RpcCallerIdentity | undefined): {
  eductQueue?: (work: RunningWork | null | undefined) => boolean
} {
  const user = eductRoleUserOf(caller)
  if (!user) {
    return {}
  }
  return {
    eductQueue: (work) =>
      !(work?.working() === true && eductStampedUser(work.activeTurnOpener()) === user.id)
  }
}
