// Educt fork: upstream's send admission, on a real chat host, with the fork's `eductQueue` answer. A
// person's send the fork marks to wait goes to the queue though upstream would steer it into the
// running turn; one it lets through steers into the turn, as upstream does.
import { afterEach, describe, expect, it } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionMessagePayload } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { StructuredSendHostParams } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-send-admission'
import {
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_THREAD as THREAD,
  hostTestMessage,
  hostTestOperationId
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'

type EductQueue = NonNullable<StructuredSendHostParams['eductQueue']>

let rig: QueuedMessageTestRig | undefined

afterEach(async () => {
  await rig?.dispose()
  rig = undefined
})

/** A chat whose agent runs turn `turn-1`, opened by the rig's first send. */
async function chatWithRunningTurn(): Promise<QueuedMessageTestRig> {
  const current = (rig = await createQueuedMessageTestRig({ agent: 'claude' }))
  const first = await current.workingSend()
  await current.settleAccepted(first, 'turn-1')
  current
    .providerEvents()
    .appendItem(
      { provider: 'claude', sessionId: THREAD, uuid: 'turn-1' },
      { kind: 'turn', turnId: 'turn-1', state: 'running' },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  await current.host.flushStreamedEvents(SESSION)
  return current
}

/** A person's send with no delivery asked for, which upstream steers into a running turn. */
async function personSends(current: QueuedMessageTestRig, text: string, eductQueue: EductQueue) {
  const body = hostTestMessage(text)
  const clientOperationId = hostTestOperationId()
  const fields = { body: agentSessionMessagePayload(body) }
  const reply = await current.host.send(QUEUED_RIG_CALLER, {
    envelope: current.envelope(fields, 'agentSession.send', clientOperationId),
    body,
    userSend: true,
    eductQueue
  })
  return { clientOperationId, reply }
}

describe('Educt seam: send admission', () => {
  it('queues a send the fork marks to wait, though upstream would steer it into the turn', async () => {
    const current = await chatWithRunningTurn()
    const before = current.dispatch.mock.calls.length
    const asked: boolean[] = []
    const { clientOperationId, reply } = await personSends(current, 'depois', (work) => {
      asked.push(work?.working() === true)
      return true
    })

    expect(reply).toMatchObject({ ok: true, value: { queued: { state: 'waiting' } } })
    // The fork is asked with the chat's work as the admission reads it: a turn running.
    expect(asked).toEqual([true])
    expect(await current.journal().queuedMessages.get(clientOperationId)).toMatchObject({
      deliveryMode: 'queue'
    })
    expect(await current.drafts()).toEqual([{ messageId: clientOperationId, state: 'waiting' }])
    expect(current.dispatch.mock.calls).toHaveLength(before)
  })

  it('steers a send the fork lets through into the running turn, as upstream does', async () => {
    const current = await chatWithRunningTurn()
    const before = current.dispatch.mock.calls.length
    const { reply } = await personSends(current, 'agora', () => false)

    expect(reply).toMatchObject({ ok: true })
    await eventually(() => expect(current.dispatch.mock.calls).toHaveLength(before + 1))
    expect(await current.drafts()).toEqual([])
  })
})
