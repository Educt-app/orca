import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import {
  createOrcaSessionId,
  formatOrcaSessionAddress
} from '../../../shared/agent-session/identity/orca-session-address'
import { BOT_RPC_METHODS } from '../../runtime/rpc/methods/bot-rpc-methods'
import { eductServerWithAna } from '../users/educt-test-server.test-fixture'
import { setEductAuditBots, setEductAuditTarget } from './educt-audit'
import { EDUCT_BOT_METHODS } from './educt-audit-bot-methods'
import {
  eductAuditedCheckpoint,
  eductAuditRequest,
  eductAuditTerminalSend
} from './educt-audit-requests'
import { EductAuditStore, eductAuditPath } from './educt-audit-store'
import { eductAuditRows, resetEductAudit } from './educt-audit.test-fixture'

const BOT = { id: 'b1', name: 'Revisor' }
const DAY = 86_400_000
// 2030-01-01, a fixed clock for the retention cut.
const NOW = 1_893_456_000_000

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'educt-audit-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setEductAuditBots({
    name: (botId) => (botId === BOT.id ? BOT.name : null),
    ofSession: (sessionId) => (sessionId === 'chat-1' ? BOT : null),
    ofWorkspace: (workspaceKey) => (workspaceKey === 'folder:home-1' ? BOT : null)
  })
})

afterEach(() => {
  resetEductAudit()
  vi.restoreAllMocks()
  removeTreeSync(dir)
})

describe('Educt audit of requests', () => {
  it('writes nothing, and creates no database, while users are off', async () => {
    const { caller } = await eductServerWithAna(dir, false)
    eductAuditRequest('bots.update', caller, { botId: BOT.id })
    expect(existsSync(eductAuditPath(dir))).toBe(false)
  })

  it("records a bound device's changes with its person, and never a key, a token or an environment", async () => {
    const { caller } = await eductServerWithAna(dir)
    eductAuditRequest('bots.update', caller, { botId: BOT.id, updates: { name: 'x' } })
    eductAuditRequest('bots.composio.setKey', caller, { botId: BOT.id, key: 'sk-secret-1' })
    eductAuditRequest('terminal.create', caller, {
      worktree: 'w1',
      command: 'npm test',
      env: { TOKEN: 'tok-secret-2' }
    })
    eductAuditTerminalSend(caller, { terminal: 't1', text: 'git status', enter: true }, true)
    // Refused by the terminal (input locked): not recorded.
    eductAuditTerminalSend(caller, { terminal: 't1', text: 'make', enter: true }, false)
    // An agent prompt the terminal took before its observation failed: recorded, answered as taken.
    const taken = { send: { accepted: true } }
    expect(
      eductAuditedCheckpoint(caller, { terminal: 't1', text: 'revisa', agentPrompt: true }, taken)
    ).toBe(taken)
    eductAuditRequest('git.push', caller, {
      worktree: 'w1',
      forceWithLease: true,
      pushTarget: {
        remoteName: 'origin',
        branchName: 'feat',
        remoteUrl: 'https://tok-secret-3@github.com/educt/app.git'
      }
    })
    eductAuditRequest('agentSession.send', caller, {
      envelope: { sessionId: 'chat-1', clientOperationId: 'op' },
      text: 'a mensagem fica no chat'
    })
    // Not recorded: reads (one a client polls), a single keystroke, the server's own window.
    eductAuditRequest('bots.list', caller, {})
    eductAuditRequest('bots.chatTree', caller, { botId: BOT.id })
    eductAuditRequest('bots.update', { kind: 'desktop' }, { botId: BOT.id })

    expect(
      eductAuditRows(dir).map(({ action, user_id, bot_name, session_id, detail }) => ({
        action,
        user_id,
        bot_name,
        session_id,
        detail: JSON.parse(String(detail))
      }))
    ).toEqual([
      {
        action: 'bots.update',
        user_id: 'ana',
        bot_name: 'Revisor',
        session_id: null,
        detail: { botId: 'b1' }
      },
      {
        action: 'bots.composio.setKey',
        user_id: 'ana',
        bot_name: 'Revisor',
        session_id: null,
        detail: { botId: 'b1' }
      },
      {
        action: 'terminal.create',
        user_id: 'ana',
        bot_name: null,
        session_id: null,
        detail: { worktree: 'w1', command: 'npm test' }
      },
      {
        action: 'terminal.send',
        user_id: 'ana',
        bot_name: null,
        session_id: null,
        detail: { terminal: 't1', text: 'git status' }
      },
      {
        action: 'terminal.send',
        user_id: 'ana',
        bot_name: null,
        session_id: null,
        detail: { terminal: 't1', text: 'revisa' }
      },
      {
        action: 'git.push',
        user_id: 'ana',
        bot_name: null,
        session_id: null,
        detail: { worktree: 'w1', forceWithLease: true, remote: 'origin', branch: 'feat' }
      },
      {
        action: 'agentSession.send',
        user_id: 'ana',
        bot_name: 'Revisor',
        session_id: 'chat-1',
        detail: {}
      }
    ])
    const stored = readFileSync(eductAuditPath(dir)).toString('latin1')
    for (const secret of [
      'sk-secret-1',
      'tok-secret-2',
      'tok-secret-3',
      'a mensagem fica no chat'
    ]) {
      expect(stored).not.toContain(secret)
    }
  })

  it('records approvals, webhook secrets and MCP changes once each, and skips their reads', async () => {
    const { caller } = await eductServerWithAna(dir)
    const send = { envelope: { sessionId: 'chat-1', clientOperationId: 'op-1' } }
    eductAuditRequest('agentSession.send', caller, send)
    // A client's retry of the same send after a lost reply, even after the server restarted.
    eductAuditRequest('agentSession.send', caller, send)
    setEductAuditTarget({ userDataPath: dir, usersOn: () => true })
    eductAuditRequest('agentSession.send', caller, send)
    eductAuditRequest('agentSession.respondToQuestion', caller, {
      envelope: { sessionId: 'chat-1', clientOperationId: 'op-3' },
      itemId: 'ask-1',
      answers: [
        { questionId: 'q1', optionIds: ['yes'] },
        { questionId: 'q2', optionIds: [], other: 'texto livre' }
      ]
    })
    const agentSession = {
      clientOperationId: 'ts-1',
      worktree: 'w1',
      agent: 'codex',
      prompt: 'o prompt'
    }
    eductAuditRequest('terminal.createAgentSession', caller, agentSession)
    eductAuditRequest('terminal.createAgentSession', caller, agentSession)
    eductAuditRequest('gitlab.updateMRState', caller, { repo: 'r1', iid: 12, state: 'close' })
    eductAuditRequest('agentSession.respondToApproval', caller, {
      envelope: { sessionId: 'chat-1', clientOperationId: 'op-2' },
      itemId: 'tool-1',
      optionId: 'allow',
      feedback: 'pode rodar'
    })
    eductAuditRequest('webhooks.secret', caller, { hookId: 'h1' })
    eductAuditRequest('webhooks.list', caller, { botId: BOT.id })
    eductAuditRequest('mcpServers.add', caller, { name: 'linear', env: { TOKEN: 'tok-secret-4' } })
    eductAuditRequest('mcpServers.list', caller, {})
    // An older client packs a typed answer into the option id: never kept.
    eductAuditRequest('agentSession.respondToQuestion', caller, {
      envelope: { sessionId: 'chat-1', clientOperationId: 'op-4' },
      itemId: 'ask-2',
      optionId: 'q1:minha%20senha'
    })
    // A new chat's first message is recorded like a send; a chat opened empty is not.
    const created = { envelope: { sessionId: 'chat-2', clientOperationId: 'op-5' } }
    eductAuditRequest('agentSession.create', caller, {
      ...created,
      worktree: 'folder:home-1',
      firstMessage: { text: 'deploy' }
    })
    // A pull request closed from a project's table is recorded; a title change is not.
    const pullRequest = { owner: 'educt', repo: 'app', number: 42 }
    eductAuditRequest('github.project.updatePullRequestBySlug', caller, {
      ...pullRequest,
      updates: { state: 'closed' }
    })
    eductAuditRequest('github.project.updatePullRequestBySlug', caller, {
      ...pullRequest,
      updates: { title: 'x' }
    })
    eductAuditRequest('agentSession.create', caller, {
      envelope: { sessionId: 'chat-3', clientOperationId: 'op-6' }
    })
    // A merge request marked ready is recorded; a title change is not.
    eductAuditRequest('gitlab.updateMR', caller, { iid: 7, updates: { readyForReview: true } })
    eductAuditRequest('gitlab.updateMR', caller, { iid: 7, updates: { title: 'x' } })
    eductAuditRequest('git.forkSync', caller, {
      repoId: 'r1',
      expectedUpstream: { owner: 'up', repo: 'app' }
    })
    // The CLI's message to a chat, from an agent or a person at that computer: never its words.
    eductAuditRequest('agent.send', { ...caller, agent: true }, { id: 'chat-1', text: 'faz push' })
    // A launch from the CLI, retried with the same operation id: one row, never its prompt.
    const launch = { agent: 'codex', operationId: 'launch-1', prompt: 'o prompt do launch' }
    eductAuditRequest('agent.launchReplay', { ...caller, agent: true }, launch)
    eductAuditRequest('agent.launchReplay', { ...caller, agent: true }, launch)
    // `enter` that isn't `true` writes no Return: keystrokes, not a command sent whole.
    eductAuditTerminalSend(caller, { terminal: 't9', text: 'rm -rf build', enter: 1 }, true)
    expect(
      eductAuditRows(dir).map(({ action, session_id, detail }) => ({
        action,
        session_id,
        detail: JSON.parse(String(detail))
      }))
    ).toEqual([
      { action: 'agentSession.send', session_id: 'chat-1', detail: {} },
      {
        action: 'agentSession.respondToQuestion',
        session_id: 'chat-1',
        detail: { itemId: 'ask-1', answers: 'q1:yes' }
      },
      {
        action: 'terminal.createAgentSession',
        session_id: null,
        detail: { worktree: 'w1', agent: 'codex' }
      },
      {
        action: 'gitlab.updateMRState',
        session_id: null,
        detail: { repo: 'r1', iid: 12, state: 'close' }
      },
      {
        action: 'agentSession.respondToApproval',
        session_id: 'chat-1',
        detail: { itemId: 'tool-1', optionId: 'allow' }
      },
      { action: 'webhooks.secret', session_id: null, detail: { hookId: 'h1' } },
      { action: 'mcpServers.add', session_id: null, detail: { name: 'linear' } },
      {
        action: 'agentSession.respondToQuestion',
        session_id: 'chat-1',
        detail: { itemId: 'ask-2' }
      },
      {
        action: 'agentSession.create',
        session_id: 'chat-2',
        detail: { worktree: 'folder:home-1' }
      },
      {
        action: 'github.project.updatePullRequestBySlug',
        session_id: null,
        detail: { owner: 'educt', repo: 'app', number: 42, state: 'closed' }
      },
      { action: 'gitlab.updateMR', session_id: null, detail: { iid: 7, readyForReview: true } },
      { action: 'git.forkSync', session_id: null, detail: { upstream: 'up/app' } },
      { action: 'agent.send', session_id: null, detail: { id: 'chat-1', via: 'agent-cli' } },
      {
        action: 'agent.launchReplay',
        session_id: null,
        detail: { agent: 'codex', via: 'agent-cli' }
      },
      { action: 'terminal.typed', session_id: null, detail: { terminal: 't9' } }
    ])
    // The new chat's bot, by the home it opens in: the chat doesn't exist yet.
    expect(
      eductAuditRows(dir).find(({ action }) => action === 'agentSession.create')?.bot_name
    ).toBe('Revisor')
    const stored = readFileSync(eductAuditPath(dir)).toString('latin1')
    expect(stored).not.toContain('minha%20senha')
    expect(stored).not.toContain('rm -rf build')
    expect(stored).not.toContain('faz push')
    expect(stored).not.toContain('o prompt do launch')
  })

  it('records the retry of a request whose first row could not be written', async () => {
    const { caller } = await eductServerWithAna(dir)
    const send = { envelope: { sessionId: 'chat-1', clientOperationId: 'op-1' } }
    setEductAuditTarget({ userDataPath: join(dir, 'missing', 'folder'), usersOn: () => true })
    eductAuditRequest('agentSession.send', caller, send)
    setEductAuditTarget({ userDataPath: dir, usersOn: () => true })
    eductAuditRequest('agentSession.send', caller, send)
    eductAuditRequest('agentSession.send', caller, send)
    expect(eductAuditRows(dir).map(({ action }) => action)).toEqual(['agentSession.send'])
  })

  it('records another request under a reused operation id, and the chat a CLI send names', async () => {
    const { caller } = await eductServerWithAna(dir)
    eductAuditRequest('terminal.create', caller, {
      worktree: 'a',
      clientMutationId: 'x',
      command: 'ls'
    })
    eductAuditRequest('terminal.create', caller, {
      worktree: 'b',
      clientMutationId: 'x',
      command: 'id'
    })
    const chat = createOrcaSessionId(() => '11111111-1111-4111-8111-111111111111')
    eductAuditRequest('agent.send', caller, { id: formatOrcaSessionAddress(chat), text: 'oi' })
    expect(
      eductAuditRows(dir).map(({ session_id, detail }) => [session_id, String(detail)])
    ).toEqual([
      [null, '{"worktree":"a","command":"ls"}'],
      [null, '{"worktree":"b","command":"id"}'],
      [chat, `{"id":"${formatOrcaSessionAddress(chat)}"}`]
    ])
  })

  it('drops rows past the retention when it opens and once a day after', () => {
    const path = eductAuditPath(dir)
    const entry = {
      user: null,
      deviceId: null,
      bot: null,
      sessionId: null,
      action: 'git.push',
      detail: null
    }
    const first = EductAuditStore.open(path, NOW)
    first.append({ ...entry, at: NOW - 366 * DAY })
    first.append({ ...entry, at: NOW - 364 * DAY })
    first.close()
    const store = EductAuditStore.open(path, NOW)
    expect(eductAuditRows(dir).map(({ at }) => at)).toEqual([NOW - 364 * DAY])
    // Two days on, the first row of the day cuts again: the one kept above is now past 365 days.
    store.append({ ...entry, at: NOW + 2 * DAY })
    store.close()
    expect(eductAuditRows(dir).map(({ at }) => at)).toEqual([NOW + 2 * DAY])
  })

  it("knows what each method upstream registers with the bots does, so a sync can't skip one", () => {
    const unknown = BOT_RPC_METHODS.map(({ name }) => name).filter(
      (name) => EDUCT_BOT_METHODS[name] === undefined
    )
    expect(unknown).toEqual([])
  })
})
