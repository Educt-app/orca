// Educt fork: the Bots section's list drawn through the folders. Each row shows the index the
// section gets for it: its place among the entries in no folder, or -1 inside a folder (no drag).
import { defineFixture } from '../../component-fixtures/component-fixture'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { resetEductHostFolders, setEductHostFoldersForTest } from './bot-folder-catalog'
import { EductBotFolderRows, type EductFolderableEntry } from './bot-folder-rows'

type FixtureBot = EductFolderableEntry & { name: string }

const BOTS: FixtureBot[] = ['Atendimento', 'Financeiro', 'Produto', 'Pesquisa', 'Vault'].map(
  (name, index): FixtureBot => ({
    id: `bot:b${index}`,
    kind: 'bot',
    name,
    bot: { id: `b${index}`, hostId: LOCAL_EXECUTION_HOST_ID }
  })
)

/** Folder "Clientes" open with two bots, "Arquivo" folded with one, and two bots in no folder. */
function seed(withFolders: boolean): void {
  localStorage.setItem(
    'educt.botFolders.collapsed',
    JSON.stringify([`${LOCAL_EXECUTION_HOST_ID}/f2`])
  )
  resetEductHostFolders()
  setEductHostFoldersForTest(
    LOCAL_EXECUTION_HOST_ID,
    withFolders
      ? {
          machine: 'servidor',
          folders: [
            { id: 'f1', name: 'Clientes' },
            { id: 'f2', name: 'Arquivo' }
          ],
          places: { 'bot:b0': 'f1', 'bot:b1': 'f1', 'bot:b4': 'f2' }
        }
      : { machine: 'servidor', folders: [], places: {} }
  )
}

function List({ withFolders }: { withFolders: boolean }): React.JSX.Element {
  seed(withFolders)
  return (
    <div
      data-bot-sidebar-list=""
      className="bot-sidebar-scrollbar h-[320px] overflow-y-auto bg-background"
    >
      <EductBotFolderRows
        entries={BOTS}
        draggingId={null}
        revealId={undefined}
        renderEntry={(entry, index) => (
          <div
            data-bot-sidebar-entry={entry.id}
            className="flex h-9 items-center justify-between border-b border-border px-2 text-xs"
          >
            <span>{entry.name}</span>
            <span className="text-muted-foreground">índice {index}</span>
          </div>
        )}
      />
    </div>
  )
}

export const withFolders = defineFixture({ width: 320, render: () => <List withFolders /> })
export const noFolders = defineFixture({ width: 320, render: () => <List withFolders={false} /> })
