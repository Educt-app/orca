// Educt fork: the folder entries of the Bots section's menus. A bot's or a room's right-click menu
// moves it to a folder of its host, into a new one, or out of its folder; the + menu makes a folder
// on a host that has folders (naming the host when there are several).
import React, { useMemo } from 'react'
import { Check, Folder, FolderMinus, FolderPlus } from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  callEductFolders,
  eductFolderPlaceKey,
  useEductHostFolders,
  type EductFolderEntry
} from './bot-folder-catalog'
import { openEductFolderDialog, useEductFolderDialogShown } from './BotFolderDialogs'

const byName = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true })

/** "Move to folder" for one bot or room; nothing on a host without folders. */
export function EductMoveToFolderMenu({
  hostId,
  entry,
  disabled = false
}: {
  hostId: ExecutionHostId
  entry: EductFolderEntry
  /** The host is offline, as the menu's other host actions are. */
  disabled?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  // A new folder needs the dialog, which lives with the section's list: this menu also opens from
  // the folded section's strip and from search results, where there is none.
  const dialogShown = useEductFolderDialogShown()
  const host = useEductHostFolders([hostId]).hosts.get(hostId)
  if (!host) {
    return null
  }
  const current = host.places[eductFolderPlaceKey(entry)]
  const move = (folderId: string | null): void => {
    void callEductFolders(hostId, 'move', { entries: [entry], folderId })
  }
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={disabled}>
        <Folder className="size-3.5" />
        {t('educt.botFolders.moveTo', 'Move to folder')}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-48">
        {[...host.folders]
          .sort((a, b) => byName.compare(a.name, b.name))
          .map((folder) => (
            <ContextMenuItem
              key={folder.id}
              disabled={folder.id === current}
              onSelect={() => move(folder.id)}
            >
              {folder.id === current ? (
                <Check className="size-3.5" />
              ) : (
                <Folder className="size-3.5" />
              )}
              <span className="min-w-0 truncate">{folder.name}</span>
            </ContextMenuItem>
          ))}
        {host.folders.length > 0 ? <ContextMenuSeparator /> : null}
        <ContextMenuItem
          disabled={!dialogShown}
          onSelect={() => openEductFolderDialog({ mode: 'create', hostId, entries: [entry] })}
        >
          <FolderPlus className="size-3.5" />
          {t('educt.botFolders.newFolderMenu', 'New folder…')}
        </ContextMenuItem>
        {current ? (
          <ContextMenuItem onSelect={() => move(null)}>
            <FolderMinus className="size-3.5" />
            {t('educt.botFolders.removeFrom', 'Remove from folder')}
          </ContextMenuItem>
        ) : null}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** "New folder" in the + menu, on each host listing bots or rooms that has folders. */
export function EductNewFolderMenuItem({
  rowClassName
}: {
  rowClassName: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const bots = useBots()
  const groups = useBotGroups()
  const hostIds = useMemo(
    () => [...new Set([...bots, ...groups].map((owner) => owner.hostId))],
    [bots, groups]
  )
  const { hosts } = useEductHostFolders(hostIds)
  const able = hostIds.flatMap((hostId) => {
    const host = hosts.get(hostId)
    return host ? [{ hostId, machine: host.machine }] : []
  })
  const dialogShown = useEductFolderDialogShown()
  const label = t('educt.botFolders.newFolder', 'New folder')
  const create = (hostId: ExecutionHostId): void =>
    openEductFolderDialog({ mode: 'create', hostId, entries: [] })
  const only = able.length === 1 ? able[0] : undefined
  // The dialog lives with the section's list: with no list on screen, there is no folder to offer.
  if (!dialogShown) {
    return null
  }
  if (only) {
    return (
      <DropdownMenuItem onSelect={() => create(only.hostId)}>
        <span className={rowClassName}>
          <FolderPlus className="size-3.5" />
          {label}
        </span>
      </DropdownMenuItem>
    )
  }
  if (able.length === 0) {
    return null
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className={rowClassName}>
          <FolderPlus className="size-3.5" />
          {label}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {able.map(({ hostId, machine }) => (
          <DropdownMenuItem key={hostId} onSelect={() => create(hostId)}>
            {t('educt.botFolders.newFolderOn', 'On {{machine}}', { machine: machine || hostId })}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
