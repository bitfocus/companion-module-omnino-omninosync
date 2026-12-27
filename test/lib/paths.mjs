// Where the module under test lives: two levels up from this file (test/lib/ → the module). No absolute path, so
// the tests run on any machine and in Bitfocus CI. Nothing here writes to the repo.
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const MODULE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const DIST_DIR = `${MODULE_DIR}/dist`

export const distUrl = (file) => pathToFileURL(`${DIST_DIR}/${file}`).href

// The ws package from the module's own node_modules, the same copy dist/ uses.
const requireFromModule = createRequire(`${MODULE_DIR}/package.json`)
export const WS = requireFromModule('ws')
export const WebSocketServer = WS.WebSocketServer
export const WebSocket = WS.WebSocket
