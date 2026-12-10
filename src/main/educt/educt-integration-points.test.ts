// Educt fork: every upstream file EDUCT.md lists as an integration point still calls the fork, so a
// sync that drops a call (a conflict resolved upstream's way, a function upstream moved) fails here.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', '..', '..')

/** Files whose fork lines name no `educt` symbol: what marks the fork in each. */
const MARKERS: Readonly<Record<string, RegExp>> = {
  'src/main/runtime/rpc/callers/teammate-method-classes.json': /"bots\.folders\./
}

type IntegrationPoint = { files: string[]; symbols: string[] }

/** The rows of EDUCT.md's integration table: the files of each row (a bare name is in the folder of
 *  the path before it) and the fork's symbols its "what changes" names. */
function integrationPoints(): IntegrationPoint[] {
  const guide = readFileSync(join(ROOT, 'EDUCT.md'), 'utf8')
  const table = guide.slice(guide.indexOf('| Arquivo do upstream')).split('\n\n')[0]
  return table
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((row) => {
      const [, files = '', change = ''] = row.split('|')
      let folder = ''
      return {
        files: [...files.matchAll(/`([^`]+)`/g)].map(([, name]) => {
          if (name.includes('/')) {
            folder = dirname(name)
            return name
          }
          return join(folder, name)
        }),
        symbols: [...change.matchAll(/`([A-Za-z_]\w*)`/g)]
          .map(([, name]) => name)
          .filter((name) => /educt/i.test(name))
      }
    })
}

/** A file's text without its imports: an import left behind is not a call. */
function codeOf(file: string): string {
  return readFileSync(join(ROOT, file), 'utf8').replace(
    /^import\b[\s\S]*?\bfrom\s+['"][^'"]+['"];?$/gm,
    ''
  )
}

describe('Educt integration points', () => {
  it('reads the table in EDUCT.md', () => {
    expect(integrationPoints().length).toBeGreaterThan(30)
  })

  it('keeps each listed file calling the fork, and each symbol a row names in its files', () => {
    const missing: string[] = []
    for (const { files, symbols } of integrationPoints()) {
      const code = new Map(files.map((file) => [file, codeOf(file)]))
      for (const [file, text] of code) {
        const marker = MARKERS[file] ?? /educt/i
        const calls = marker.test(text)
        if (!calls) {
          missing.push(file)
        }
      }
      for (const symbol of symbols) {
        if (![...code.values()].some((text) => text.includes(symbol))) {
          missing.push(`${symbol} (${files.join(', ')})`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})
