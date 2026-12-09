// Educt fork: the params of the Bots section's folder methods (bots.folders.*), which the server
// and the desktop app share.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** The longest folder name kept. */
export const EDUCT_FOLDER_NAME_MAX = 60

const Entry = lazyZodSchema(() =>
  z.object({ kind: z.enum(['bot', 'group']), id: z.string().min(1) })
)
const Name = lazyZodSchema(() =>
  z
    .string()
    .min(1)
    .max(EDUCT_FOLDER_NAME_MAX * 2)
)
const FolderId = lazyZodSchema(() => z.string().min(1))

export const EductBotFolderCreate = lazyZodSchema(() =>
  z.object({ name: Name, entries: z.array(Entry).max(500).optional() })
)
export const EductBotFolderRename = lazyZodSchema(() =>
  z.object({ folderId: FolderId, name: Name })
)
export const EductBotFolderDelete = lazyZodSchema(() => z.object({ folderId: FolderId }))
export const EductBotFolderMove = lazyZodSchema(() =>
  z.object({ entries: z.array(Entry).min(1).max(500), folderId: FolderId.nullable() })
)
