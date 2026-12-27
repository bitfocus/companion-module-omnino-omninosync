// Drives the real OmninoSyncModule (dist/main.js, with base-stub.mjs for Companion) against mock servers on
// 127.0.0.1. Import only from test files that need the whole module (load-main swaps the base package for dist/).
import { OmninoSyncModule } from './load-main.mjs'
import { MockControlAPIServer, cloneShow, defaultShow } from './mock-server.mjs'
import { waitFor } from './wait.mjs'

export { OmninoSyncModule }

export const PASSCODE = 'show-2026'

/** A started mock: v2 unless `api: 1`. `show` defaults to a fresh defaultShow(). */
export async function startMock({ api = 2, show = defaultShow(), ...rest } = {}) {
	const mock = new MockControlAPIServer({ api, show, passcode: PASSCODE, ...rest })
	await mock.start()
	return mock
}

/**
 * A main and a backup mock sharing one show's ids (the backup has synced the main). `mockOptions` go to both mocks
 * (e.g. `broadcastIntervalMs`).
 */
export async function startPair({ main = {}, backup = {}, api = 2, backupApi = api, mockOptions = {} } = {}) {
	const mainShow = defaultShow()
	Object.assign(mainShow, { role: 'main', inControl: true, controlEpoch: 1 }, main)
	const backupShow = cloneShow(mainShow)
	Object.assign(backupShow, { role: 'backup', inControl: false, controlEpoch: 0 }, backup)
	const m = await startMock({ api, show: mainShow, ...mockOptions })
	const b = await startMock({ api: backupApi, show: backupShow, ...mockOptions })
	return { main: m, backup: b }
}

/** A module instance connected per `config` (host defaults to 127.0.0.1). */
export async function startModule(config = {}, secrets = { passcode: PASSCODE }) {
	const inst = new OmninoSyncModule('test-connection')
	await inst.init({ host: '127.0.0.1', livenessSeconds: 5, ...config }, true, secrets)
	return inst
}

export const view = (inst) => inst.ctx.view()
export const commands = (inst) => inst.ctx.commands
export const lastStatus = (inst) => inst.__statuses.at(-1)

/** Waits until every configured link is online (and, if given, `predicate(view)` holds). */
export async function waitOnline(inst, { links = 1, predicate = () => true, timeout = 4000 } = {}) {
	await waitFor(
		() => {
			const v = view(inst)
			return v.links.filter((l) => l.online).length >= links && v.online && predicate(v)
		},
		{ timeout, label: 'links online' },
	)
	return view(inst)
}

/** Commands of one type that reached a mock (pings excluded). */
export const received = (mock, type) => mock.commandsReceived().filter((m) => type === undefined || m.type === type)

export async function cleanup(inst, ...mocks) {
	await inst?.destroy()
	for (const m of mocks) await m?.stop()
}
