// Educt fork: a bot's background runs (a look around, a memory tidy-up), which Orca opens with no
// person. The bots' session wiring tells the fork which sessions they are; each turn's account
// choice reads it.

let backgroundRun: (sessionId: string) => boolean = () => false

export function setEductBackgroundRuns(isBackgroundRun: (sessionId: string) => boolean): void {
  backgroundRun = isBackgroundRun
}

export function isEductBackgroundRun(sessionId: string): boolean {
  return backgroundRun(sessionId)
}
