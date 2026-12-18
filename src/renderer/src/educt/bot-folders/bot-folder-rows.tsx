// Educt fork: the Bots section's rows with folders. Each host's folders come first, by name, each a
// header row followed (unless folded) by its bots and rooms in the section's order; the entries in
// no folder follow, and only they drag, in their own order. An entry the sidebar must reveal opens
// its folder.
import { useEductMeOn } from '../people/educt-me'
import React, { useMemo, type ReactNode } from 'react'
import { ChevronRight, Folder, FolderOpen, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  callEductFolders,
  eductFolderPlaceKey,
  toggleEductFolderCollapsed,
  useEductHostFolders,
  type EductBotFolder,
  type EductHostFolders
} from './bot-folder-catalog'
import { EductBotFolderDialogs, openEductFolderDialog } from './BotFolderDialogs'
import { BotSidebarVirtualRows } from '@/components/bots/BotSidebarVirtualRows'

type Owner = { id: string; hostId: ExecutionHostId }
/** A row of the Bots section as the folders need it. */
export type EductFolderableEntry = { id: string } & (
  | { kind: 'bot'; bot: Owner }
  | { kind: 'group'; group: Owner }
)

// No `kind`: upstream's list takes rows of kind 'bot' or 'group' (or none), so a header says what it
// is by `eductFolder`.
export type EductFolderHeaderRow = {
  kind?: undefined
  eductFolder: true
  id: string
  hostId: ExecutionHostId
  folder: EductBotFolder
  count: number
  open: boolean
}

function ownerOf(entry: EductFolderableEntry): Owner {
  return entry.kind === 'bot' ? entry.bot : entry.group
}

export function eductFolderEntryOf(entry: EductFolderableEntry) {
  return { kind: entry.kind, id: ownerOf(entry).id }
}

const byName = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true })

/** The entries in no folder, and every row with the folders, for `entries` in the section's order:
 *  each host's folders by name, each followed by its entries unless `folded` (and none of them is
 *  `revealId`), then the entries in no folder. */
export function eductFolderRows<E extends EductFolderableEntry>(
  entries: readonly E[],
  hosts: ReadonlyMap<ExecutionHostId, EductHostFolders>,
  folded: (folderKey: string) => boolean,
  revealId?: string | null
): { rootEntries: E[]; rows: (E | EductFolderHeaderRow)[] } {
  const blocks: { header: EductFolderHeaderRow; entries: E[] }[] = []
  const blockOf = new Map<string, (typeof blocks)[number]>()
  for (const hostId of new Set(entries.map((entry) => ownerOf(entry).hostId))) {
    const folders = hosts.get(hostId)?.folders ?? []
    for (const folder of [...folders].sort((a, b) => byName.compare(a.name, b.name))) {
      const id = `educt-folder:${hostId}/${folder.id}`
      const block = {
        header: { eductFolder: true as const, id, hostId, folder, count: 0, open: true },
        entries: []
      }
      blocks.push(block)
      blockOf.set(`${hostId}/${folder.id}`, block)
    }
  }
  const rootEntries: E[] = []
  for (const entry of entries) {
    const { hostId } = ownerOf(entry)
    const folderId = hosts.get(hostId)?.places[eductFolderPlaceKey(eductFolderEntryOf(entry))]
    const block = folderId ? blockOf.get(`${hostId}/${folderId}`) : undefined
    if (block) {
      block.entries.push(entry)
    } else {
      rootEntries.push(entry)
    }
  }
  const rows: (E | EductFolderHeaderRow)[] = []
  for (const block of blocks) {
    const key = `${block.header.hostId}/${block.header.folder.id}`
    const open = !folded(key) || block.entries.some((entry) => entry.id === revealId)
    rows.push({ ...block.header, count: block.entries.length, open })
    if (open) {
      rows.push(...block.entries)
    }
  }
  return { rootEntries, rows: [...rows, ...rootEntries] }
}

/** `eductFolderRows` for the Bots section, kept current, with how each row draws: a folder's
 *  header, an entry in a folder (indented, never dragged), or an entry in no folder. */
export function useEductBotFolderRows<E extends EductFolderableEntry>(
  entries: readonly E[],
  revealId?: string | null
): {
  rootEntries: E[]
  rows: (E | EductFolderHeaderRow)[]
  render: <Rest extends unknown[]>(
    draw: (entry: E, index: number, ...rest: Rest) => ReactNode
  ) => (row: E | EductFolderHeaderRow, listIndex: number, ...rest: Rest) => ReactNode
} {
  const hostIds = [...new Set(entries.map((entry) => ownerOf(entry).hostId))]
  const { hosts, collapsed } = useEductHostFolders(hostIds)
  useEductMeOn(hostIds)
  const { rootEntries, rows } = eductFolderRows(
    entries,
    hosts,
    (key) => collapsed.has(key),
    revealId
  )
  const rootIndex = new Map(rootEntries.map((entry, index) => [entry.id, index]))
  // What the list passes after the index (its loading placeholder, the preview's ref) goes on to the entry.
  const render =
    <Rest extends unknown[]>(draw: (entry: E, index: number, ...rest: Rest) => ReactNode) =>
    (row: E | EductFolderHeaderRow, _listIndex: number, ...rest: Rest): ReactNode => {
      if ('eductFolder' in row) {
        return <EductFolderHeader row={row} />
      }
      const index = rootIndex.get(row.id)
      // An entry in a folder sits under its header and keeps its place: it doesn't drag.
      return index === undefined ? (
        <div className="pl-3">{draw(row, -1, ...rest)}</div>
      ) : (
        draw(row, index, ...rest)
      )
    }
  return { rootEntries, rows, render }
}

/** The entries in no folder: the only ones the section's drag reorders. */
export function useEductRootEntries<E extends EductFolderableEntry>(entries: readonly E[]): E[] {
  const hostIds = [...new Set(entries.map((entry) => ownerOf(entry).hostId))]
  const { hosts } = useEductHostFolders(hostIds)
  return useMemo(() => eductFolderRows(entries, hosts, () => false).rootEntries, [entries, hosts])
}

/** The entries on screen, in the order the folders draw them: each folder's (unless folded), then
 *  the ones in no folder. A range picked with Shift covers what is seen between its two ends, never
 *  a bot of a folded folder. */
export function useEductDrawnEntries<E extends EductFolderableEntry>(
  entries: readonly E[]
): readonly E[] {
  const hostIds = [...new Set(entries.map((entry) => ownerOf(entry).hostId))]
  const { hosts, collapsed } = useEductHostFolders(hostIds)
  return useMemo(
    () =>
      eductFolderRows(entries, hosts, (key) => collapsed.has(key)).rows.filter(
        (row): row is E => !('eductFolder' in row)
      ),
    [entries, hosts, collapsed]
  )
}

/** Upstream's list of the Bots section, drawn over the folders' rows, with the folders' dialogs. It
 *  takes the list's own props, so the section only swaps the component: its file is at upstream's
 *  line limit. */
export function EductBotFolderRows<E extends EductFolderableEntry>({
  entries,
  renderEntry,
  ...list
}: React.ComponentProps<typeof BotSidebarVirtualRows<E>>): React.JSX.Element {
  const folderRows = useEductBotFolderRows(entries, list.revealId)
  return (
    <>
      <BotSidebarVirtualRows
        {...list}
        entries={folderRows.rows}
        renderEntry={folderRows.render(renderEntry)}
      />
      <EductBotFolderDialogs />
    </>
  )
}

function EductFolderHeader({ row }: { row: EductFolderHeaderRow }): React.JSX.Element {
  const t = useTranslate()
  const key = `${row.hostId}/${row.folder.id}`
  const toggleLabel = row.open
    ? t('educt.botFolders.collapse', 'Collapse {{name}}', { name: row.folder.name })
    : t('educt.botFolders.expand', 'Expand {{name}}', { name: row.folder.name })
  const rename = (): void =>
    openEductFolderDialog({ mode: 'rename', hostId: row.hostId, folder: row.folder })
  const remove = (): void => {
    void callEductFolders(row.hostId, 'delete', { folderId: row.folder.id })
  }
  const renameLabel = t('educt.botFolders.rename', 'Rename folder…')
  const deleteLabel = t('educt.botFolders.delete', 'Delete folder')
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          data-educt-bot-folder={row.folder.id}
          className="group/folder worktree-sidebar-card-hover flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted-foreground"
        >
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={row.open}
            aria-label={toggleLabel}
            onClick={() => toggleEductFolderCollapsed(key)}
          >
            <ChevronRight
              className={cn('size-3 shrink-0 transition-transform', row.open && 'rotate-90')}
            />
            {row.open ? (
              <FolderOpen className="size-3.5 shrink-0" />
            ) : (
              <Folder className="size-3.5 shrink-0" />
            )}
            <span className="min-w-0 truncate font-medium text-foreground">{row.folder.name}</span>
            <span className="shrink-0 tabular-nums">{row.count}</span>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('educt.botFolders.options', 'Folder options')}
                className="flex size-5 shrink-0 items-center justify-center rounded opacity-0 hover:bg-accent group-hover/folder:opacity-100 focus-visible:opacity-100"
              >
                <MoreHorizontal className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="bottom" align="end">
              <DropdownMenuItem onSelect={rename}>
                <Pencil className="size-3.5" />
                {renameLabel}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={remove}>
                <Trash2 className="size-3.5" />
                {deleteLabel}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem onSelect={rename}>
          <Pencil className="size-3.5" />
          {renameLabel}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={remove}>
          <Trash2 className="size-3.5" />
          {deleteLabel}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
