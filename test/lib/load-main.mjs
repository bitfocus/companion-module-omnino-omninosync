// Load the real dist/main.js (OmninoSyncModule) with '@companion-module/base' swapped for base-stub.mjs, for dist
// files only. Uses node:module registerHooks (in-thread resolve hook). Import this file only from test files that
// need main.js: node --test runs each file in its own process, so the swap does not leak into the direct tests.
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { DIST_DIR, distUrl } from './paths.mjs'

const DIST_PREFIX = pathToFileURL(DIST_DIR + '/').href
const STUB_URL = new URL('./base-stub.mjs', import.meta.url).href

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === '@companion-module/base' && context.parentURL?.startsWith(DIST_PREFIX)) {
			return { url: STUB_URL, format: 'module', shortCircuit: true }
		}
		return nextResolve(specifier, context)
	},
})

await import(distUrl('main.js'))
export const OmninoSyncModule = globalThis.__omninoModuleClass
export const upgradeScripts = globalThis.__omninoUpgradeScripts
if (typeof OmninoSyncModule !== 'function') throw new Error('dist/main.js did not call runEntrypoint with a class')
