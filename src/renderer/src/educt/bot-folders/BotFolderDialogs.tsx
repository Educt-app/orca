// Educt fork: the one dialog that names a folder of the Bots section, new or renamed. The + menu, a
// row's "Move to folder" and a folder's own menu open it; it is mounted with the section's list
// (bot-folder-rows.tsx). While the list is not on screen nothing would show a request, so none is
// taken and the + menu offers no folder.
import React, { useEffect, useId, useState, useSyncExternalStore } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { EDUCT_FOLDER_NAME_MAX } from '../../../../shared/rpc-contract/educt-bot-folders-params'
import { callEductFolders, type EductBotFolder, type EductFolderEntry } from './bot-folder-catalog'

type FolderDialogRequest =
  | { mode: 'create'; hostId: ExecutionHostId; entries: EductFolderEntry[] }
  | { mode: 'rename'; hostId: ExecutionHostId; folder: EductBotFolder }

let request: { asked: FolderDialogRequest; opening: number } | null = null
let openings = 0
/** The dialogs mounted now. */
let shown = 0
const listeners = new Set<() => void>()

function setRequest(next: FolderDialogRequest | null): void {
  openings += 1
  request = next ? { asked: next, opening: openings } : null
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Asks for a new folder on `hostId` (with `entries` moved into it), or a folder's new name. */
export function openEductFolderDialog(next: FolderDialogRequest): void {
  if (shown > 0) {
    setRequest(next)
  }
}

/** Whether a folder dialog is mounted to show what `openEductFolderDialog` asks. */
export function useEductFolderDialogShown(): boolean {
  return useSyncExternalStore(subscribe, () => shown > 0)
}

export function EductBotFolderDialogs(): React.JSX.Element | null {
  useEffect(() => {
    shown += 1
    listeners.forEach((listener) => listener())
    return () => {
      shown -= 1
      // A request left open would come back by itself with the next list.
      setRequest(null)
    }
  }, [])
  const current = useSyncExternalStore(subscribe, () => request)
  // Keyed by the opening, so each one starts from its own name.
  return current ? (
    <FolderNameDialog key={current.opening} request={current.asked} opening={current.opening} />
  ) : null
}

/** Closes the dialog of `opening`, unless another one was opened since. */
function closeOpening(opening: number): void {
  if (request?.opening === opening) {
    setRequest(null)
  }
}

function FolderNameDialog({
  request: asked,
  opening
}: {
  request: FolderDialogRequest
  opening: number
}): React.JSX.Element {
  const t = useTranslate()
  const inputId = useId()
  const [name, setName] = useState(asked.mode === 'rename' ? asked.folder.name : '')
  const [saving, setSaving] = useState(false)
  const trimmed = name.trim()
  const creating = asked.mode === 'create'
  const save = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!trimmed || saving) {
      return
    }
    setSaving(true)
    const saved = creating
      ? await callEductFolders(asked.hostId, 'create', {
          name: trimmed,
          ...(asked.entries.length > 0 ? { entries: asked.entries } : {})
        })
      : await callEductFolders(asked.hostId, 'rename', { folderId: asked.folder.id, name: trimmed })
    if (saved) {
      closeOpening(opening)
    } else if (request?.opening === opening) {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : closeOpening(opening))}>
      <DialogContent className="max-w-sm sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {creating
              ? t('educt.botFolders.createTitle', 'New folder')
              : t('educt.botFolders.renameTitle', 'Rename folder')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'educt.botFolders.dialogDescription',
              'Folders organize the bots of this server for everyone paired with it.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => void save(event)}>
          <div className="space-y-1">
            <Label htmlFor={inputId} variant="dialog-muted">
              {t('educt.botFolders.nameLabel', 'Folder name')}
            </Label>
            <Input
              id={inputId}
              autoFocus
              value={name}
              maxLength={EDUCT_FOLDER_NAME_MAX}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setRequest(null)}>
              {t('educt.botFolders.cancel', 'Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!trimmed || saving}>
              {creating
                ? t('educt.botFolders.create', 'Create')
                : t('educt.botFolders.save', 'Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
