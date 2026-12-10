// Educt fork: the methods the fork adds to the bots' RPC methods (bot-rpc-methods.ts).
import { EDUCT_BOT_FOLDER_METHODS } from './folders/educt-bot-folder-methods'
import { EDUCT_ME_METHOD } from './people/educt-me-method'

export const EDUCT_RPC_METHODS = [...EDUCT_BOT_FOLDER_METHODS, EDUCT_ME_METHOD]
