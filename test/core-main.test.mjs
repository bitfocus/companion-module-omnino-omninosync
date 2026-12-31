// main.ts: the life of the module, its config, and the manifest and package files.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { MODULE_DIR, distUrl } from './lib/paths.mjs'
import { sleep, waitFor, activeResources } from './lib/wait.mjs'
import {
	OmninoSyncModule,
	startMock,
	startPair,
	startModule,
	waitOnline,
	view,
	commands,
	received,
	lastStatus,
	cleanup,
	PASSCODE,
} from './lib/core-harness.mjs'
import { upgradeScripts } from './lib/load-main.mjs'

const { normalizeConfig, connectionFieldsChanged, getConfigFields } = await import(distUrl('config.js'))

const upgrades = (mock) => mock.httpRequests.filter((r) => r.upgrade).length
const defs = (inst) => ({ ...inst.__calls })

/**
 * Steps this process's wall clock (Date.now) as an NTP step or a manual time change would; `restore()` undoes it.
 * Install it before the module is built: the module may keep a reference to Date.now.
 */
function wallClock() {
	const real = Date.now
	let offset = 0
	Date.now = () => real() + offset
	return {
		step: (ms) => (offset += ms),
		restore: () => (Date.now = real),
	}
}

test('saving with only goGuardMs (or another live setting) changed does not reconnect', async () => {
	const mock = await startMock()
	const config = { host: '127.0.0.1', port: mock.port, livenessSeconds: 5 }
	const inst = await startModule(config)
	try {
		await waitOnline(inst)
		const link = inst.manager.link('main')
		await inst.configUpdated({ ...config, goGuardMs: 400 }, { passcode: PASSCODE })
		await inst.configUpdated(
			{ ...config, goGuardMs: 400, livenessSeconds: 8, offlineText: 'LOST', cueListFollowStandby: false },
			{ passcode: PASSCODE },
		)
		await sleep(300)
		assert.equal(upgrades(mock), 1)
		assert.equal(inst.manager.link('main'), link, 'the same link')
		assert.equal(view(inst).online, true)
		assert.equal(view(inst).cfg.goGuardMs, 400, 'applied live')
		assert.equal(view(inst).cfg.offlineText, 'LOST')

		// a new page size rebuilds the definitions, still without reconnecting
		const before = defs(inst)
		await inst.configUpdated(
			{ ...config, goGuardMs: 400, livenessSeconds: 8, cueListPageSize: 4 },
			{ passcode: PASSCODE },
		)
		assert.equal(inst.__calls.setActionDefinitions, before.setActionDefinitions + 1)
		assert.equal(inst.__calls.setVariableDefinitions, before.setVariableDefinitions + 1)
		assert.equal(upgrades(mock), 1)

		// the passcode is a connection field
		await inst.configUpdated({ ...config }, { passcode: PASSCODE, backupPasscode: '' })
		await sleep(200)
		assert.equal(upgrades(mock), 1, 'an empty backup passcode with no backup changes nothing')
		await inst.configUpdated({ ...config }, { passcode: 'other' })
		await waitFor(() => upgrades(mock) === 2, { label: 'reconnect on a new passcode' })
	} finally {
		await cleanup(inst, mock)
	}
})

test('a save that changes only the backup keeps the main link: still online, no reconnect, the GO in flight answered', async () => {
	const { main, backup } = await startPair()
	main.replyHook = (m) => (m.type === 'globalGo' ? { delayMs: 300 } : undefined)
	const config = { host: '127.0.0.1', port: main.port, livenessSeconds: 5 }
	const withBackup = { ...config, backupHost: '127.0.0.1', backupPort: backup.port }
	const inst = await startModule(config)
	try {
		await waitOnline(inst)
		const mainLink = inst.manager.link('main')
		const pending = commands(inst).go('global', 'Global GO')
		await waitFor(() => received(main, 'globalGo').length === 1, { label: 'the GO on the wire' })
		await inst.configUpdated(withBackup, { passcode: PASSCODE })
		assert.equal(view(inst).online, true, 'online right after the save')
		await pending
		assert.equal(view(inst).lastResult.status, 'ok', view(inst).lastResult.message)
		assert.equal(inst.manager.link('main'), mainLink, 'the same main link')
		await waitOnline(inst, { links: 2 })
		assert.equal(upgrades(main), 1)
		assert.equal(upgrades(backup), 1)

		// only the backup's passcode changes: only the backup link is rebuilt
		backup.passcode = 'backup-only'
		const backupLink = inst.manager.link('backup')
		await inst.configUpdated(withBackup, { passcode: PASSCODE, backupPasscode: 'backup-only' })
		await waitOnline(inst, { links: 2, predicate: () => upgrades(backup) === 2 })
		assert.notEqual(inst.manager.link('backup'), backupLink)
		assert.equal(inst.manager.link('main'), mainLink)
		assert.equal(upgrades(main), 1)

		// only the main's passcode changes: the backup link (with its own passcode) is kept
		main.passcode = 'main-new'
		const keptBackup = inst.manager.link('backup')
		await inst.configUpdated(withBackup, { passcode: 'main-new', backupPasscode: 'backup-only' })
		await waitOnline(inst, { links: 2, predicate: () => upgrades(main) === 2 })
		assert.equal(inst.manager.link('backup'), keptBackup)
		assert.equal(upgrades(backup), 2)

		// removing the backup keeps the main
		const keptMain = inst.manager.link('main')
		await inst.configUpdated(config, { passcode: 'main-new' })
		assert.equal(inst.manager.link('backup'), null)
		assert.equal(inst.manager.link('main'), keptMain)
		assert.equal(view(inst).online, true)
		await waitFor(() => backup.authenticatedClientCount === 0, { label: 'the backup link closed' })
		assert.equal(upgrades(main), 2)
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('saving the config again, even unchanged, retries a link a passcode refusal stopped; a healthy link is kept', async () => {
	const { main, backup } = await startPair()
	backup.passcode = 'the-backup-passcode'
	const config = {
		host: '127.0.0.1',
		port: main.port,
		backupHost: '127.0.0.1',
		backupPort: backup.port,
		livenessSeconds: 5,
	}
	const inst = await startModule(config)
	try {
		await waitFor(() => inst.manager.link('backup').status === 'passcode refused', { label: 'backup refused' })
		await waitOnline(inst)
		const mainLink = inst.manager.link('main')
		// the backup's passcode is set back in its Dashboard; the operator saves the connection as it is
		backup.passcode = PASSCODE
		await inst.configUpdated({ ...config }, { passcode: PASSCODE })
		await waitOnline(inst, { links: 2 })
		assert.equal(lastStatus(inst).status, 'ok')
		assert.equal(inst.manager.link('main'), mainLink, 'the healthy main link is kept')
		assert.equal(upgrades(main), 1)
		assert.equal(upgrades(backup), 2)

		// the main refuses (its passcode was changed and set back in its Dashboard): Save retries it
		main.pushAuthFailed()
		await waitFor(() => lastStatus(inst)?.status === 'authentication_failure', { label: 'main refused' })
		const backupLink = inst.manager.link('backup')
		await inst.configUpdated({ ...config }, { passcode: PASSCODE })
		await waitFor(() => lastStatus(inst)?.status === 'ok', { label: 'main back' })
		assert.equal(upgrades(main), 2)
		assert.equal(inst.manager.link('backup'), backupLink, 'the healthy backup link is kept')
		assert.equal(upgrades(backup), 2)

		// nothing refused: a save reconnects nothing
		await inst.configUpdated({ ...config }, { passcode: PASSCODE })
		await sleep(200)
		assert.deepEqual([upgrades(main), upgrades(backup)], [2, 2])
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('a refused passcode opens no socket until the config is saved; a link replaced or dropped closes its socket', async () => {
	const { main, backup } = await startPair()
	const other = await startMock()
	main.passcode = 'a-new-passcode'
	const config = {
		host: '127.0.0.1',
		port: main.port,
		backupHost: '127.0.0.1',
		backupPort: backup.port,
		livenessSeconds: 5,
	}
	const inst = await startModule(config)
	try {
		// Refused at the first authenticate: the socket is closed, and none is opened again by itself (the first
		// retry of a lost connection comes after 1 s)
		await waitFor(() => inst.manager.link('main').status === 'passcode refused', { label: 'main refused' })
		await waitOnline(inst)
		await sleep(1600)
		assert.equal(upgrades(main), 1)
		await waitFor(() => main.clients.size === 0, { label: 'the refused socket closed' })

		// Refused while connected (the passcode was changed in the Dashboard): the same
		backup.pushAuthFailed()
		await waitFor(() => inst.manager.link('backup').status === 'passcode refused', { label: 'backup refused' })
		await sleep(1600)
		assert.equal(upgrades(backup), 1)
		await waitFor(() => backup.clients.size === 0, { label: 'the refused socket closed' })

		// Saving the connection opens one socket per refused link, and each authenticates
		main.passcode = PASSCODE
		await inst.configUpdated({ ...config }, { passcode: PASSCODE })
		await waitOnline(inst, { links: 2 })
		assert.deepEqual([upgrades(main), upgrades(backup)], [2, 2])
		assert.deepEqual([main.clients.size, backup.clients.size], [1, 1])
		assert.deepEqual([main.authenticatedClientCount, backup.authenticatedClientCount], [1, 1])

		// The backup replaced by another server: the old socket closes, the new one authenticates
		await inst.configUpdated({ ...config, backupPort: other.port }, { passcode: PASSCODE })
		await waitFor(() => backup.clients.size === 0, { label: 'the replaced socket closed' })
		await waitFor(() => other.authenticatedClientCount === 1, { label: 'the new backup' })

		// The backup taken out of the config: its socket closes; nothing else is opened
		await inst.configUpdated({ ...config, backupHost: '' }, { passcode: PASSCODE })
		await waitFor(() => other.clients.size === 0, { label: 'the dropped socket closed' })
		await sleep(1600)
		assert.deepEqual([upgrades(main), upgrades(backup), upgrades(other)], [2, 2, 1])
		assert.deepEqual([main.clients.size, main.authenticatedClientCount], [1, 1])
	} finally {
		await cleanup(inst, main, backup, other)
	}
})

test('an empty passcode is BadConfig "Enter the passcode": no link is built and nothing reaches the server', async () => {
	const mock = await startMock()
	const config = { host: '127.0.0.1', port: mock.port, livenessSeconds: 5 }
	const inst = await startModule(config, { passcode: '' })
	try {
		await sleep(300)
		assert.deepEqual([lastStatus(inst).status, lastStatus(inst).message], ['bad_config', 'Enter the passcode'])
		assert.equal(mock.httpRequests.length, 0, 'nothing sent to the server')
		assert.deepEqual(view(inst).links, [])
		assert.equal(view(inst).configured, false)
		assert.equal(inst.__values.connection_status, 'not configured')

		// a backup passcode alone changes nothing
		await inst.configUpdated(
			{ ...config, backupHost: '127.0.0.1', backupPort: mock.port },
			{ passcode: '', backupPasscode: PASSCODE },
		)
		await sleep(300)
		assert.equal(mock.httpRequests.length, 0)
		assert.equal(lastStatus(inst).message, 'Enter the passcode')

		// entering the passcode connects; clearing it again closes the link
		await inst.configUpdated(config, { passcode: PASSCODE })
		await waitFor(() => lastStatus(inst)?.status === 'ok', { label: 'connected' })
		await inst.configUpdated(config, { passcode: '' })
		assert.deepEqual([lastStatus(inst).status, lastStatus(inst).message], ['bad_config', 'Enter the passcode'])
		assert.deepEqual(view(inst).links, [])
		await waitFor(() => mock.authenticatedClientCount === 0, { label: 'the link closed' })
		assert.equal(upgrades(mock), 1)
	} finally {
		await cleanup(inst, mock)
	}
})

test('a state of the non-routed link that changes nothing shown, or a recorded result, does not re-check every feedback', async () => {
	const { main, backup } = await startPair({ mockOptions: { broadcastIntervalMs: 600000 } })
	const inst = await startModule({
		port: main.port,
		backupHost: '127.0.0.1',
		backupPort: backup.port,
		livenessSeconds: 30,
	})
	const full = () => inst.__feedbackChecks.filter((ids) => ids.length === 0).length
	try {
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
		await sleep(100)
		const backupLink = inst.manager.link('backup')
		const before = full()
		const seen = backupLink.state
		for (let i = 0; i < 5; i++) backup.broadcastState()
		await waitFor(() => backupLink.state !== seen, { label: 'backup states seen' })
		await sleep(100)
		assert.equal(full(), before, 'no full re-check for the standby backup states')

		// a state of the routed link re-checks everything
		main.broadcastState()
		await waitFor(() => full() > before, { label: 'routed state' })

		// a recorded result: the variables, and the Last Command Refused feedback only
		const fullBefore = full()
		const checks = inst.__feedbackChecks.length
		commands(inst).refuse('Cue Stack GO', 'Choose a cue stack')
		assert.equal(inst.__values.last_result, 'Choose a cue stack')
		assert.equal(inst.__values.last_result_status, 'refused')
		assert.deepEqual(inst.__feedbackChecks.slice(checks), [['last_command_refused']])
		assert.equal(full(), fullBefore)

		// a change of the backup link's own status still re-checks everything
		backup.refuseConnections = true
		backup.dropAllClients()
		await waitFor(() => !backupLink.online, { label: 'backup offline' })
		assert.ok(full() > fullBefore)
		assert.equal(inst.__values.backup_link_status, 'offline')
	} finally {
		await cleanup(inst, main, backup)
	}
})

// ------------------------------------------------------------------ clocks: a system clock step changes no duration

test('a backward step of the system clock never blocks a GO (the GO guard uses a monotonic clock)', async () => {
	const mock = await startMock()
	const clock = wallClock()
	const inst = await startModule({ port: mock.port, goGuardMs: 500, livenessSeconds: 30 })
	try {
		await waitOnline(inst)
		const stage = mock.show.stacks[0]
		await commands(inst).go({ stack: stage.id }, 'Cue Stack GO (Main Stage)')
		await sleep(600) // outside the 500 ms window
		clock.step(-120000) // the host clock is stepped back 2 minutes
		await commands(inst).go({ stack: stage.id }, 'Cue Stack GO (Main Stage)')
		assert.equal(view(inst).lastResult.status, 'ok', view(inst).lastResult.message)
		await sleep(600)
		await commands(inst).go('global', 'Global GO')
		assert.equal(view(inst).lastResult.status, 'ok', view(inst).lastResult.message)
		assert.equal(received(mock, 'stackGo').length, 2)
		assert.equal(received(mock, 'globalGo').length, 1)
		// the guard itself still works
		await commands(inst).go('global', 'Global GO')
		assert.equal(view(inst).lastResult.message, 'GO ignored: pressed again within 500 ms')
	} finally {
		await cleanup(inst, mock)
		clock.restore()
	}
})

test('a forward step of the system clock does not drop the link (liveness uses a monotonic clock)', async () => {
	const mock = await startMock()
	const clock = wallClock()
	const inst = await startModule({ port: mock.port, livenessSeconds: 5 })
	try {
		await waitOnline(inst)
		const link = inst.manager.link('main')
		mock.sendStates = false // 2 s without a state is well inside the 5 s allowed
		clock.step(60000)
		await sleep(2200) // two watchdog ticks
		assert.equal(link.online, true)
		assert.ok(!inst.__logs.some((l) => /No state from the server/.test(l.message)))
		assert.equal(upgrades(mock), 1)
		mock.sendStates = true
	} finally {
		await cleanup(inst, mock)
		clock.restore()
	}
})

test('a backward step of the system clock does not stretch the 3 s cue-list page hold (monotonic clock)', async () => {
	const clock = wallClock()
	const inst = await startModule({ host: '', cueListPageSize: 4 })
	const stack = (standby) => ({
		id: 'S1',
		name: 'S1',
		standbyIndex: standby,
		cueCount: 10,
		cues: Array.from({ length: 10 }, (_, i) => ({ id: `C${i + 1}`, position: i + 1, name: `Cue ${i + 1}` })),
	})
	try {
		const ui = inst.ctx.ui
		assert.equal(ui.cuePageStart(stack(1)), 0)
		ui.notePagePress('S1')
		clock.step(-120000)
		await sleep(3100)
		assert.equal(ui.cuePageStart(stack(5)), 4, 'the hold is over: the page follows standby')
	} finally {
		await cleanup(inst)
		clock.restore()
	}
})

test('a step of the system clock neither keeps Last Command Refused lit nor ends it early (its window is on the monotonic clock)', async () => {
	const clock = wallClock()
	const inst = await startModule({ host: '' })
	const refused = (seconds) =>
		inst.__defs.feedbacks.last_command_refused.callback({
			id: 'f',
			controlId: 'c',
			feedbackId: 'last_command_refused',
			options: { seconds, warnings: false },
		})
	try {
		// A GO with no server: "not sent", which lights the feedback for `seconds`
		await commands(inst).go('global', 'Global GO')
		assert.equal(view(inst).lastResult.status, 'not sent')
		assert.equal(refused(1), true)
		// The host clock is stepped back an hour: the 1 s is still up after 1 s, not after an hour
		clock.step(-3600000)
		await sleep(1100)
		assert.equal(refused(1), false, 'a backward step keeps it lit')

		// The host clock is stepped forward a minute right after a refusal: it stays lit for its 3 s
		await commands(inst).go('global', 'Global GO')
		clock.step(60000)
		assert.equal(refused(3), true, 'a forward step ends it early')
		await sleep(1100)
		assert.equal(refused(3), true)
		assert.equal(refused(1), false)
	} finally {
		await cleanup(inst)
		clock.restore()
	}
})

test('a host with spaces is trimmed', async () => {
	assert.equal(normalizeConfig({ host: '  10.0.0.5 \t' }).host, '10.0.0.5')
	assert.equal(normalizeConfig({ backupHost: ' 10.0.0.6 ' }).backupHost, '10.0.0.6')
	const a = normalizeConfig({ host: '10.0.0.5' })
	assert.equal(connectionFieldsChanged(a, {}, normalizeConfig({ host: ' 10.0.0.5 ' }), {}), false)
	const mock = await startMock()
	const inst = await startModule({ host: '  127.0.0.1  ', port: mock.port })
	try {
		await waitOnline(inst)
		assert.equal(view(inst).cfg.host, '127.0.0.1')
		assert.equal(lastStatus(inst).status, 'ok')
	} finally {
		await cleanup(inst, mock)
	}
})

test('the settings form: the backup address is a host name or empty, and a port has the same limits there as in the module', () => {
	const field = (id) => getConfigFields().find((f) => f.id === id)
	// As Companion checks a text field: an empty one too, against '/.../'
	const accepts = (id, value) => {
		const [, body, flags] = /^\/(.*)\/(.*)$/.exec(field(id).regex)
		return new RegExp(body, flags).test(value)
	}
	for (const id of ['host', 'backupHost']) {
		for (const good of ['10.0.0.6', 'backup.local', 'mac-studio'])
			assert.equal(accepts(id, good), true, `${id} ${good}`)
		for (const bad of ['10.0.0,6', '10.0.0.6:8001', 'ws://10.0.0.6', 'backup mac', ' ']) {
			assert.equal(accepts(id, bad), false, `${id} ${bad}`)
		}
	}
	assert.equal(accepts('host', ''), false)
	assert.equal(accepts('backupHost', ''), true, 'the form can be saved without a backup server')
	for (const id of ['port', 'backupPort']) {
		const { min, max } = field(id)
		assert.deepEqual([min, max], [1024, 65535])
		assert.equal(normalizeConfig({ [id]: 1 })[id], min)
		assert.equal(normalizeConfig({ [id]: 99999 })[id], max)
	}
})

test('structureKey: definitions are rebuilt on a rename, not on a countdown tick; cuesKey: actions, feedbacks and presets on a cue rename', async () => {
	const mock = await startMock()
	mock.startCue('Main Stage', 1) // a countdown that ticks every state
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		await sleep(150)
		const settled = defs(inst)
		await sleep(2300) // two or three states, each with a new videoTimeRemaining
		const remaining = view(inst).state.stacks[0].videoTimeRemaining
		assert.ok(remaining !== null && remaining < 95.5)
		assert.deepEqual(defs(inst).setActionDefinitions, settled.setActionDefinitions)
		assert.equal(inst.__calls.setFeedbackDefinitions, settled.setFeedbackDefinitions)
		assert.equal(inst.__calls.setVariableDefinitions, settled.setVariableDefinitions)
		assert.equal(inst.__calls.setPresetDefinitions, settled.setPresetDefinitions)
		assert.ok(inst.__calls.setVariableValues >= settled.setVariableValues)

		mock.show.stacks[1].name = 'Foyer West'
		mock.broadcastState()
		await waitFor(() => view(inst).state.stacks[1].name === 'Foyer West', { label: 'rename seen' })
		assert.equal(inst.__calls.setActionDefinitions, settled.setActionDefinitions + 1)
		assert.equal(inst.__calls.setFeedbackDefinitions, settled.setFeedbackDefinitions + 1)
		assert.equal(inst.__calls.setVariableDefinitions, settled.setVariableDefinitions + 1)
		assert.equal(inst.__calls.setPresetDefinitions, settled.setPresetDefinitions + 1)

		mock.show.stacks[2].cues[0].name = 'Lyrics 1 (new)'
		mock.broadcastState()
		await waitFor(() => view(inst).state.stacks[2].cues[0].name === 'Lyrics 1 (new)', { label: 'cue rename seen' })
		assert.equal(inst.__calls.setActionDefinitions, settled.setActionDefinitions + 2)
		assert.equal(inst.__calls.setPresetDefinitions, settled.setPresetDefinitions + 2)
		assert.equal(inst.__calls.setFeedbackDefinitions, settled.setFeedbackDefinitions + 2)
		assert.equal(
			inst.__calls.setVariableDefinitions,
			settled.setVariableDefinitions + 1,
			'no variable is named by a cue',
		)
	} finally {
		await cleanup(inst, mock)
	}
})

test('a cue added, renamed or moved while connected is in the cue pickers of the actions and of the feedbacks; an unchanged cue list sends no definitions', async () => {
	const mock = await startMock({ broadcastIntervalMs: 600000 })
	const inst = await startModule({ port: mock.port, livenessSeconds: 30 })
	const sent = () =>
		['setActionDefinitions', 'setFeedbackDefinitions', 'setPresetDefinitions'].map((call) => inst.__calls[call])
	const pickers = () => {
		const choices = (definition) => definition.options.find((o) => o.id === 'cue').choices
		const { actions, feedbacks } = inst.__defs
		return {
			stack_go_cue: choices(actions.stack_go_cue),
			stack_standby_cue: choices(actions.stack_standby_cue),
			cue_state: choices(feedbacks.cue_state),
			cue_label: choices(feedbacks.cue_label),
		}
	}
	/** Changes the show, and checks that one state brought it to every picker. */
	const change = async (what, id, label, edit) => {
		const before = sent()
		edit(mock.show.stacks[0])
		mock.broadcastState()
		await waitFor(() => pickers().stack_go_cue.some((c) => c.id === id && c.label === label), { label: what })
		for (const [name, choices] of Object.entries(pickers())) {
			assert.deepEqual(choices, pickers().stack_go_cue, `${what}: ${name}`)
		}
		assert.deepEqual(
			sent(),
			before.map((n) => n + 1),
			`${what}: each kind of definition is sent once`,
		)
	}
	try {
		await waitOnline(inst)
		const stack = mock.show.stacks[0]
		const added = 'CC000000-0000-4000-8000-000000000001'
		const row = stack.cues.length + 1
		await change('added', added, `${stack.name} · Q${row}: Late addition`, (s) =>
			s.cues.push({ id: added, position: row, name: 'Late addition', type: 'image' }),
		)
		await change('renamed', added, `${stack.name} · Q${row}: Encore`, (s) => (s.cues.at(-1).name = 'Encore'))
		await change('moved', added, `${stack.name} · Q1: Encore`, (s) => {
			s.cues.unshift(s.cues.pop())
			s.cues.forEach((c, i) => (c.position = i + 1))
		})

		// The same cue list again, and a cue put on standby: nothing to send
		const settled = sent()
		const seen = view(inst).state
		mock.broadcastState()
		await waitFor(() => view(inst).state !== seen, { label: 'the same show again' })
		await commands(inst).standby({ stack: stack.id }, 3, 'Cue Stack Set Standby')
		mock.broadcastState()
		await waitFor(() => view(inst).state.stacks[0].standbyIndex === 3, { label: 'standby moved' })
		assert.deepEqual(sent(), settled)
	} finally {
		await cleanup(inst, mock)
	}
})

test('status: BadConfig without a host; Ok when connected; ConnectionFailure when the server is unreachable', async () => {
	const bare = await startModule({ host: '' })
	try {
		assert.deepEqual(
			[lastStatus(bare).status, lastStatus(bare).message],
			['bad_config', 'Enter the server IP, port and passcode'],
		)
		assert.equal(view(bare).configured, false)
		assert.equal(bare.__calls.setActionDefinitions, 1, 'definitions set once at init')
		assert.equal(bare.__calls.setPresetDefinitions, 1)
	} finally {
		await cleanup(bare)
	}
	const mock = await startMock()
	mock.refuseConnections = true
	const inst = await startModule({ port: mock.port })
	try {
		await waitFor(() => lastStatus(inst)?.status === 'connection_failure', { label: 'connection failure' })
		assert.equal(view(inst).online, false)
		assert.ok(view(inst).offlineSince !== null)
		mock.refuseConnections = false
		await waitFor(() => lastStatus(inst)?.status === 'ok', { timeout: 4000, label: 'ok' })
		assert.equal(view(inst).offlineSince, null)
		assert.ok(view(inst).lastStateAt !== null)
	} finally {
		await cleanup(inst, mock)
	}
})

test('destroy terminates the links and clears every timer', async () => {
	const mock = await startMock()
	const baseline = activeResources().Timeout ?? 0
	const inst = await startModule({ port: mock.port })
	await waitOnline(inst)
	await inst.destroy()
	await waitFor(() => mock.authenticatedClientCount === 0, { label: 'server saw the close' })
	await sleep(50)
	assert.equal(activeResources().Timeout ?? 0, baseline, JSON.stringify(activeResources()))
	await mock.stop()
})

test('manifest: id omnino-omninosync, no earlier ids, readable name different from the id', async () => {
	const manifest = JSON.parse(await readFile(`${MODULE_DIR}/companion/manifest.json`, 'utf8'))
	assert.equal(manifest.id, 'omnino-omninosync')
	assert.equal(manifest.name, 'Omnino OmninoSync')
	assert.notEqual(manifest.name, manifest.id)
	assert.equal(manifest.shortname, 'omninosync')
	assert.deepEqual(manifest.legacyIds, [], 'nothing was distributed under another id; the build tool requires the list')
	assert.equal(manifest.version, '0.0.0', 'the build writes the version of package.json')
	assert.equal(manifest.repository, 'git+https://github.com/bitfocus/companion-module-omnino-omninosync.git')
	assert.equal(manifest.bugs, 'https://github.com/bitfocus/companion-module-omnino-omninosync/issues')
	assert.deepEqual(manifest.maintainers, [{ name: 'Omnino', email: 'support@omnino.com' }])
	assert.equal(
		manifest.description,
		"Control OmninoSync from Bitfocus Companion: fire and follow cues, watch countdowns, run screens' volume, brightness and blackout, and see server and screen health on Stream Deck.",
	)
	const pkg = JSON.parse(await readFile(`${MODULE_DIR}/package.json`, 'utf8'))
	assert.equal(pkg.name, 'companion-module-omnino-omninosync')
	assert.equal(pkg.version, '1.0.2')
	assert.equal(pkg.homepage, 'https://omninosync.com')
	assert.equal(pkg.repository.url, manifest.repository)
	assert.equal(pkg.bugs.url, manifest.bugs)
	assert.equal(pkg.scripts.test, 'run build && node --test --test-concurrency=1 "test/*.test.mjs"')
})

test('the module starts with the list of upgrade scripts in src/upgrades.ts, empty for the first release', async () => {
	const { UpgradeScripts } = await import(distUrl('upgrades.js'))
	assert.deepEqual(UpgradeScripts, [])
	assert.equal(upgradeScripts, UpgradeScripts)
	assert.equal(typeof OmninoSyncModule, 'function')
})
