// Educt fork: every method the fork names (role tables, turn rules, the audit map, the lists it
// filters, the answers it rewrites) is one upstream registers, so a method upstream renames or
// removes can't leave a fork rule that never applies.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ALL_RPC_METHODS } from '../runtime/rpc/methods/rpc-method-registry'
import { LAZY_INTEGRATION_RPC_METHOD_GROUPS } from '../runtime/rpc/methods/lazy-integration-rpc-method-groups'

/** Names of the audit's own actions, not methods. */
const AUDIT_ACTIONS: ReadonlySet<string> = new Set(['agent.pr', 'agent.push', 'terminal.typed'])

it('names only methods upstream registers', async () => {
  const registered = new Set<string>(ALL_RPC_METHODS.map(({ name }) => name))
  for (const group of LAZY_INTEGRATION_RPC_METHOD_GROUPS) {
    for (const { name } of await group.load()) {
      registered.add(name)
    }
  }
  const namespaces = new Set([...registered].map((name) => name.split('.')[0]))
  const strays = new Set<string>()
  const files = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' }).filter(
    (file) => file.endsWith('.ts') && !file.endsWith('.test.ts')
  )
  for (const file of files) {
    const source = readFileSync(join(import.meta.dirname, file), 'utf8')
    for (const [, name] of source.matchAll(
      /['"]([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*)+)['"]/g
    )) {
      if (namespaces.has(name.split('.')[0]) && !registered.has(name) && !AUDIT_ACTIONS.has(name)) {
        strays.add(`${name} (${file})`)
      }
    }
  }
  expect([...strays]).toEqual([])
})
