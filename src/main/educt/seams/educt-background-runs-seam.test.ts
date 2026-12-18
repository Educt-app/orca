// Educt fork: the bots' session wiring tells each turn's account choice which sessions are a bot's
// background runs, from upstream's own read-only check.
import { afterEach, expect, it } from 'vitest'
import { botStructuredSessionWiring } from '../../bots/bot-structured-session-wiring'
import { NO_BOT_CHAT_JOURNAL } from '../../bots/bot-turn-rows'
import { isEductBackgroundRun, setEductBackgroundRuns } from '../accounts/educt-background-runs'

type WiringDeps = Parameters<typeof botStructuredSessionWiring>[0]

// Only the parts the read-only check reads; the rest of the wiring is never called here.
function fake<T>(value: Partial<T>): T {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double for the members the read-only check never reaches.
  return value as T
}

afterEach(() => {
  setEductBackgroundRuns(() => false)
})

it('takes a look around and a memory tidy-up as background runs, and no other session', () => {
  const wiring = botStructuredSessionWiring({
    store: () => fake<ReturnType<WiringDeps['store']>>({ getBots: () => [], getRepos: () => [] }),
    bots: fake<WiringDeps['bots']>({}),
    chats: NO_BOT_CHAT_JOURNAL,
    work: fake<WiringDeps['work']>({}),
    lookAround: fake<WiringDeps['lookAround']>({
      botOfLook: (sessionId: string) => (sessionId === 'look' ? 'bot-1' : null),
      botOfTidyUp: (sessionId: string) => (sessionId === 'tidy' ? 'bot-1' : null)
    }),
    turnReplied: () => {}
  })
  expect(wiring.readOnlySession?.('look')).toBe('look-around')
  expect(wiring.readOnlySession?.('tidy')).toBe('reply-only')
  expect(isEductBackgroundRun('look')).toBe(true)
  expect(isEductBackgroundRun('tidy')).toBe(true)
  expect(isEductBackgroundRun('chat')).toBe(false)
})
