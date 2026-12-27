// connection-manager.ts and commands.ts: which server gets a command, replies, refusals, the GO guard, toggles and
// steps. Drives the real module (dist/main.js) through its ModuleContext, against mock servers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import crypto from 'node:crypto'
import { sleep, waitFor } from './lib/wait.mjs'
import {
	startMock,
	startPair,
	startModule,
	waitOnline,
	view,
	commands,
	lastStatus,
	received,
	cleanup,
	PASSCODE,
} from './lib/core-harness.mjs'
import { makeGroup } from './lib/mock-server.mjs'
import { actionContext } from './lib/fake-context.mjs'

const pairConfig = (main, backup, extra = {}) => ({
	port: main.port,
	backupHost: '127.0.0.1',
	backupPort: backup.port,
	...extra,
})

const NO_ANSWER = 'OmninoSync did not answer within 5 s; check the show before pressing again'
const LOST = 'Connection lost before OmninoSync answered; check the show before pressing again'

/**
 * Moves this process's monotonic clock (performance.now, which the module measures every duration with) forward, as
 * minutes passing would, without the test waiting them out; `restore()` puts the real clock back.
 */
function monotonicClock() {
	const own = Object.getOwnPropertyDescriptor(performance, 'now')
	const real = performance.now.bind(performance)
	let offset = 0
	Object.defineProperty(performance, 'now', { value: () => real() + offset, configurable: true, writable: true })
	return {
		advance: (ms) => (offset += ms),
		restore: () => {
			if (own) Object.defineProperty(performance, 'now', own)
			else delete performance.now
		},
	}
}

// ------------------------------------------------------------------ routing

test('main not in control, backup in control → GO goes to the backup only', async () => {
	const { main, backup } = await startPair({ main: { inControl: false }, backup: { inControl: true } })
	const inst = await startModule(pairConfig(main, backup))
	try {
		const v = await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'backup' })
		assert.equal(v.conflict, false)
		await commands(inst).go('global', 'Global GO')
		assert.equal(received(backup, 'globalGo').length, 1)
		assert.equal(received(main, 'globalGo').length, 0)
		assert.equal(view(inst).lastResult.status, 'ok')
		assert.equal(lastStatus(inst).status, 'ok')
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('both in control: the higher controlEpoch gets GO and it is a conflict; equal epochs → main', async () => {
	{
		const { main, backup } = await startPair({
			main: { inControl: true, controlEpoch: 1766312000 },
			backup: { inControl: true, controlEpoch: 1766312500 },
		})
		const inst = await startModule(pairConfig(main, backup))
		try {
			const v = await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'backup' })
			assert.equal(v.conflict, true)
			await commands(inst).go('global', 'Global GO')
			assert.equal(received(backup, 'globalGo').length, 1)
			assert.equal(received(main, 'globalGo').length, 0)
			assert.deepEqual(lastStatus(inst), {
				...lastStatus(inst),
				status: 'unknown_warning',
				message: 'Two servers say they are in control',
			})
		} finally {
			await cleanup(inst, main, backup)
		}
	}
	{
		const { main, backup } = await startPair({
			main: { inControl: true, controlEpoch: 1766312000 },
			backup: { inControl: true, controlEpoch: 1766312000 },
		})
		const inst = await startModule(pairConfig(main, backup))
		try {
			const v = await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
			assert.equal(v.conflict, true)
			await commands(inst).go('global', 'Global GO')
			assert.equal(received(main, 'globalGo').length, 1)
			assert.equal(received(backup, 'globalGo').length, 0)
		} finally {
			await cleanup(inst, main, backup)
		}
	}
})

test('two v1 servers → main, no conflict', async () => {
	const { main, backup } = await startPair({ api: 1 })
	const inst = await startModule(pairConfig(main, backup))
	try {
		const v = await waitOnline(inst, { links: 2 })
		assert.equal(v.controlling, 'main')
		assert.equal(v.conflict, false)
		await commands(inst).go('global', 'Global GO')
		assert.equal(received(main, 'globalGo').length, 1)
		assert.equal(received(backup, 'globalGo').length, 0)
		assert.equal(lastStatus(inst).status, 'ok')
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('a v1 server counts as in control', async () => {
	const { main, backup } = await startPair({ main: { inControl: false }, backupApi: 1 })
	const inst = await startModule(pairConfig(main, backup))
	try {
		const v = await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'backup' })
		assert.equal(v.conflict, false)
		assert.equal(v.links.find((l) => l.role === 'backup').inControl, null, 'v1: unknown')
		await commands(inst).go('global', 'Global GO')
		assert.equal(received(backup, 'globalGo').length, 1)
		assert.equal(received(main, 'globalGo').length, 0)
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('Select goes to both servers; the routed link reports', async () => {
	const { main, backup } = await startPair()
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 2 })
		const stack = main.show.stacks[1]
		await commands(inst).select(stack.id, 'Select Cue Stack (Foyer)')
		for (const mock of [main, backup]) {
			const sel = await waitFor(() => received(mock, 'selectStack')[0], { label: 'selectStack' })
			assert.equal(sel.stackId, stack.id)
			assert.equal(sel.stack, stack.name)
		}
		assert.equal(view(inst).lastResult.message, 'Selected stack: Foyer')
	} finally {
		await cleanup(inst, main, backup)
	}
})

// ------------------------------------------------------------------ mirroring focus and lock

test('mirroring: a Dashboard focus change and lock on the main reach the backup within 1 s', async () => {
	const { main, backup } = await startPair()
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
		const stack = main.show.stacks[1]
		Object.assign(main.show.control, { focusedStack: stack.name, focusedStackId: stack.id })
		let changedAt = Date.now()
		main.broadcastState() // a state only: no command was sent
		const sel = await waitFor(() => received(backup, 'selectStack')[0], {
			timeout: 1000,
			label: 'selectStack on the backup',
		})
		assert.ok(Date.now() - changedAt <= 1000)
		assert.equal(sel.stackId, stack.id)
		assert.equal(sel.stack, 'Foyer')
		assert.equal(received(backup, 'lockTransport').length, 0)
		assert.equal(received(main, 'selectStack').length, 0, 'never sent to the routed link')

		await sleep(3100) // one mirror per link every 3 s
		const locked = main.show.stacks[2]
		Object.assign(main.show.control, { lockedStack: locked.name, lockedStackId: locked.id })
		changedAt = Date.now()
		main.broadcastState()
		const lock = await waitFor(() => received(backup, 'lockTransport')[0], {
			timeout: 1000,
			label: 'lockTransport on the backup',
		})
		assert.ok(Date.now() - changedAt <= 1000)
		assert.equal(lock.stackId, locked.id)
		assert.equal(lock.stack, 'Stage Left')
		assert.equal(received(backup, 'selectStack').length, 1, 'the focus was already the same')
		assert.equal(view(inst).lastResult, null, 'mirroring is not a last result')
		await waitFor(() => backup.show.control.lockedStackId === locked.id, { label: 'backup locked' })
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('mirroring: a refused mirror is not resent within 3 s', async () => {
	const { main, backup } = await startPair()
	backup.replyHook = (m) =>
		m.type === 'selectStack'
			? { result: { success: false, message: `Stack not found: ${m.stack}`, code: 'stackNotFound' } }
			: undefined
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 2 })
		const stack = main.show.stacks[1]
		Object.assign(main.show.control, { focusedStack: stack.name, focusedStackId: stack.id })
		main.broadcastState()
		await waitFor(() => received(backup, 'selectStack').length === 1, { timeout: 1000, label: 'first mirror' })
		const firstAt = Date.now()
		await sleep(2600) // states keep arriving every second
		assert.equal(received(backup, 'selectStack').length, 1, 'not resent within 3 s')
		await waitFor(() => received(backup, 'selectStack').length === 2, { timeout: 2000, label: 'resent after 3 s' })
		assert.ok(Date.now() - firstAt >= 2900)
		const warnings = inst.__logs.filter((l) => l.level === 'warn' && /refused selectStack/.test(l.message))
		assert.equal(warnings.length, 1, 'the refusal is warned once a minute')
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('failover: the backup gets the main focus it lacks once, when commands switch to it, before any command', async () => {
	const { main, backup } = await startPair()
	// the backup has not synced the focus: it refuses the mirror
	backup.replyHook = (m) =>
		m.type === 'selectStack'
			? { result: { success: false, message: 'Stack not found', code: 'stackNotFound' } }
			: undefined
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
		const stack = main.show.stacks[2]
		Object.assign(main.show.control, { focusedStack: stack.name, focusedStackId: stack.id })
		main.broadcastState()
		await waitFor(() => view(inst).state.transport.selectedStackId === stack.id, { label: 'main focus seen' })
		await waitFor(() => received(backup, 'selectStack').length >= 1, { label: 'mirror refused' })
		assert.equal(backup.show.control.focusedStackId, null)
		const refused = received(backup, 'selectStack').length

		// the main goes away: commands switch to the (standby) backup, which gets the main's focus at once
		backup.replyHook = null
		main.refuseConnections = true
		main.dropAllClients()
		await waitFor(() => backup.show.control.focusedStackId === stack.id, { label: 'focus put on the backup' })
		const copied = received(backup, 'selectStack').slice(refused)
		assert.equal(copied.length, 1)
		assert.equal(copied[0].stackId, stack.id)
		assert.equal(copied[0].stack, stack.name)
		assert.equal(view(inst).lastResult, null, 'not a last result')

		// the backup takes control; Focus GO fires the stack the operator was looking at
		backup.show.inControl = true
		backup.show.controlEpoch = 5
		backup.broadcastState()
		await waitFor(() => view(inst).online && view(inst).controlling === 'backup', {
			timeout: 4000,
			label: 'backup routed',
		})
		const before = backup.commandsReceived().length
		await commands(inst).go('focus', 'Focus GO')
		assert.deepEqual(
			backup
				.commandsReceived()
				.slice(before)
				.map((m) => m.type),
			['focusGo'],
		)
		assert.equal(view(inst).lastResult.status, 'ok', view(inst).lastResult.message)
		assert.match(view(inst).lastResult.message, /on Stage Left/)
		// only once
		await commands(inst).go('focus', 'Focus GO')
		assert.equal(received(backup, 'selectStack').length, refused + 1)
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('failover: a focus chosen on the server in control after the switch wins (Volume, then Focus GO, leave it)', async () => {
	const { main, backup } = await startPair()
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
		const [, foyer, stageLeft] = main.show.stacks
		Object.assign(main.show.control, { focusedStack: foyer.name, focusedStackId: foyer.id })
		main.broadcastState()
		await waitFor(() => backup.show.control.focusedStackId === foyer.id, { label: 'mirrored to the backup' })
		const mirrored = received(backup, 'selectStack').length

		// the main dies; the operator takes control in the backup's Dashboard and picks Stage Left there
		main.refuseConnections = true
		main.dropAllClients()
		backup.show.inControl = true
		backup.show.controlEpoch = 5
		backup.broadcastState()
		await waitFor(() => view(inst).online && view(inst).controlling === 'backup', {
			timeout: 4000,
			label: 'backup routed',
		})
		Object.assign(backup.show.control, { focusedStack: stageLeft.name, focusedStackId: stageLeft.id })
		backup.broadcastState()
		await waitFor(() => view(inst).state.transport.selectedStackId === stageLeft.id, { label: 'Stage Left seen' })
		await waitFor(() => inst.__values.focused_stack === 'Stage Left', { label: 'focused_stack' })

		// an unrelated show command never puts the old focus back
		let before = backup.commandsReceived().length
		await commands(inst).setLevel('volume', 'all', 0.5, null, 'Screens: Set Volume (All screens)')
		assert.deepEqual(
			backup
				.commandsReceived()
				.slice(before)
				.map((m) => m.type),
			['setVolume'],
		)
		assert.equal(backup.show.control.focusedStackId, stageLeft.id)

		// Focus GO fires the stack the buttons show
		before = backup.commandsReceived().length
		await commands(inst).go('focus', 'Focus GO')
		assert.deepEqual(
			backup
				.commandsReceived()
				.slice(before)
				.map((m) => m.type),
			['focusGo'],
		)
		assert.equal(view(inst).lastResult.message, "GO 'Lyrics 1' on Stage Left")
		assert.equal(received(backup, 'selectStack').length, mirrored, 'the old focus was never sent again')
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('planned handover: a focus chosen on the backup after it took control wins; Focus GO sends only focusGo', async () => {
	const { main, backup } = await startPair()
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
		const [, foyer, stageLeft] = main.show.stacks
		Object.assign(main.show.control, { focusedStack: foyer.name, focusedStackId: foyer.id })
		main.broadcastState()
		await waitFor(() => backup.show.control.focusedStackId === foyer.id, { label: 'mirrored to the backup' })

		// the backup takes control and the main yields; both stay online
		backup.show.inControl = true
		backup.show.controlEpoch = 5
		main.show.inControl = false
		backup.broadcastState()
		main.broadcastState()
		await waitFor(() => view(inst).controlling === 'backup', { timeout: 4000, label: 'backup routed' })
		Object.assign(backup.show.control, { focusedStack: stageLeft.name, focusedStackId: stageLeft.id })
		backup.broadcastState()
		await waitFor(() => view(inst).state.transport.selectedStackId === stageLeft.id, { label: 'Stage Left seen' })
		await waitFor(() => main.show.control.focusedStackId === stageLeft.id, {
			timeout: 5000,
			label: 'Stage Left mirrored to the main',
		})

		const before = backup.commandsReceived().length
		await commands(inst).go('focus', 'Focus GO')
		assert.deepEqual(
			backup
				.commandsReceived()
				.slice(before)
				.map((m) => m.type),
			['focusGo'],
		)
		assert.equal(view(inst).lastResult.message, "GO 'Lyrics 1' on Stage Left")
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('the log says each time where commands go: the primary restarts, then the backup takes the show', async () => {
	const { main, backup } = await startPair()
	const inst = await startModule(pairConfig(main, backup))
	const said = () => inst.__logs.filter((l) => l.message.startsWith('Commands go to ')).map((l) => l.message)
	try {
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
		const atStart = said().length // one, when the backup was the first to connect
		main.refuseConnections = true
		main.dropAllClients()
		await waitFor(() => view(inst).online && view(inst).controlling === null, { label: 'the standby backup routed' })
		main.refuseConnections = false
		await waitFor(() => view(inst).controlling === 'main', { timeout: 8000, label: 'the primary back' })
		Object.assign(backup.show, { inControl: true, controlEpoch: main.show.controlEpoch + 5 })
		backup.broadcastState()
		await waitFor(() => view(inst).controlling === 'backup', { label: 'the backup in control' })
		assert.deepEqual(said().slice(atStart), [
			'Commands go to the backup server (not in control)',
			'Commands go to the primary server (in control)',
			'Commands go to the backup server (in control)',
		])
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('no failover push at startup: a standby backup that connected first never overwrites the main focus', async () => {
	const { main, backup } = await startPair()
	main.refuseConnections = true
	const foyer = backup.show.stacks[1]
	Object.assign(backup.show.control, { focusedStack: foyer.name, focusedStackId: foyer.id })
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 1, predicate: (v) => v.links.find((l) => l.role === 'backup')?.online })
		assert.equal(view(inst).controlling, null, 'only the standby backup is online')
		main.refuseConnections = false
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main', timeout: 5000 })
		await commands(inst).go('focus', 'Focus GO')
		assert.deepEqual(
			received(main).map((m) => m.type),
			['focusGo'],
		)
		// and the main's (empty) focus is the reference from now on: nothing to copy, as no focus cannot be sent
		assert.equal(received(backup, 'selectStack').length, 0)
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('failover after a long gap: cut off from both servers for minutes, the stack picked on the backup meanwhile stands', async () => {
	const { main, backup } = await startPair()
	const clock = monotonicClock()
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
		const [, foyer, stageLeft] = main.show.stacks
		Object.assign(main.show.control, { focusedStack: foyer.name, focusedStackId: foyer.id })
		main.broadcastState()
		await waitFor(() => backup.show.control.focusedStackId === foyer.id, { label: 'mirrored to the backup' })
		const mirrored = received(backup, 'selectStack').length

		// Companion's network drops (both links); the main dies for good meanwhile
		main.refuseConnections = true
		backup.refuseConnections = true
		main.dropAllClients()
		backup.dropAllClients()
		await waitFor(() => !view(inst).online, { label: 'offline' })
		// minutes later: the operator has taken control in the backup's Dashboard and picked Stage Left there
		clock.advance(10 * 60 * 1000)
		backup.show.inControl = true
		backup.show.controlEpoch = 5
		Object.assign(backup.show.control, { focusedStack: stageLeft.name, focusedStackId: stageLeft.id })
		// Companion's network comes back: only the backup answers
		backup.refuseConnections = false
		await waitFor(() => view(inst).online && view(inst).controlling === 'backup', {
			timeout: 8000,
			label: 'backup routed',
		})
		await sleep(300)
		assert.deepEqual(received(backup, 'selectStack').slice(mirrored), [], 'the old focus is not pushed')
		assert.equal(backup.show.control.focusedStackId, stageLeft.id, "the operator's choice on the backup stands")
		assert.equal(inst.__values.focused_stack, 'Stage Left')

		// Focus GO fires the stack the backup's Dashboard and the buttons show
		const before = backup.commandsReceived().length
		await commands(inst).go('focus', 'Focus GO')
		assert.deepEqual(
			backup
				.commandsReceived()
				.slice(before)
				.map((m) => m.type),
			['focusGo'],
		)
		assert.equal(view(inst).lastResult.message, "GO 'Lyrics 1' on Stage Left")
	} finally {
		await cleanup(inst, main, backup)
		clock.restore()
	}
})

test('failover after a config save: a backup added after the main died gets no focus pushed; its own stands', async () => {
	const { main, backup } = await startPair()
	const config = { host: '127.0.0.1', port: main.port, livenessSeconds: 5 }
	const inst = await startModule(config)
	try {
		await waitOnline(inst, { links: 1, predicate: (v) => v.controlling === 'main' })
		const [, foyer, stageLeft] = main.show.stacks
		Object.assign(main.show.control, { focusedStack: foyer.name, focusedStackId: foyer.id })
		main.broadcastState()
		await waitFor(() => view(inst).state.transport.selectedStackId === foyer.id, { label: 'Foyer seen' })
		// the main dies; no backup is configured yet: OFFLINE
		main.refuseConnections = true
		main.dropAllClients()
		await waitFor(() => !view(inst).online, { label: 'offline' })
		// the operator takes control in the backup's Dashboard and picks Stage Left there, then adds the backup
		backup.show.inControl = true
		backup.show.controlEpoch = 5
		Object.assign(backup.show.control, { focusedStack: stageLeft.name, focusedStackId: stageLeft.id })
		await inst.configUpdated({ ...config, backupHost: '127.0.0.1', backupPort: backup.port }, { passcode: PASSCODE })
		await waitFor(() => view(inst).online && view(inst).controlling === 'backup', {
			timeout: 6000,
			label: 'backup routed',
		})
		await sleep(300)
		assert.deepEqual(received(backup, 'selectStack'), [], 'the old focus is not pushed')
		assert.equal(backup.show.control.focusedStackId, stageLeft.id)
		assert.equal(inst.__values.focused_stack, 'Stage Left')
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('main passcode refused, backup online: AuthenticationFailure naming the main', async () => {
	const { main, backup } = await startPair({ main: { inControl: true }, backup: { inControl: false } })
	main.passcode = 'a-new-passcode'
	const inst = await startModule(pairConfig(main, backup), { passcode: PASSCODE, backupPasscode: '' })
	try {
		await waitOnline(inst, { links: 1 })
		await waitFor(() => lastStatus(inst)?.status === 'authentication_failure', { label: 'auth failure' })
		assert.equal(lastStatus(inst).message, 'Primary server refused the passcode; commands go to the backup')
		const links = view(inst).links
		assert.equal(links.find((l) => l.role === 'main').status, 'passcode refused')
		assert.equal(links.find((l) => l.role === 'backup').status, 'connected')
		// the standby backup refuses with notInControl: the passcode is named, not Take Control
		await commands(inst).go('global', 'Global GO')
		const r = view(inst).lastResult
		assert.equal(r.status, 'refused')
		assert.equal(r.code, 'notInControl')
		assert.match(r.message, / \(the primary server refused the passcode\)$/)
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('main passcode refused: main_link_status reads "passcode refused"', async () => {
	const { main, backup } = await startPair()
	main.passcode = 'a-new-passcode'
	const inst = await startModule(pairConfig(main, backup))
	try {
		await waitOnline(inst, { links: 1 })
		await waitFor(() => inst.__values.main_link_status === 'passcode refused', { label: 'main_link_status' })
		assert.equal(inst.__values.backup_link_status, 'connected')
	} finally {
		await cleanup(inst, main, backup)
	}
})

// ------------------------------------------------------------------ replies

test('requestId correlation: replies out of order reach their own command', async () => {
	const mock = await startMock()
	mock.replyHook = (m) => (m.type === 'stackGo' && m.stack === 'Main Stage' ? { delayMs: 300 } : undefined)
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const [stage, foyer] = mock.show.stacks
		const slow = commands(inst).go({ stack: stage.id }, 'Cue Stack GO (Main Stage)')
		const fast = commands(inst).go({ stack: foyer.id }, 'Cue Stack GO (Foyer)')
		await fast
		assert.equal(view(inst).lastResult.command, 'Cue Stack GO (Foyer)')
		assert.equal(view(inst).lastResult.message, "GO 'Sponsor reel' on Foyer")
		await slow
		assert.equal(view(inst).lastResult.command, 'Cue Stack GO (Main Stage)')
		assert.equal(view(inst).lastResult.message, "GO 'Walk-in loop' on Main Stage")
		const sent = received(mock, 'stackGo')
		assert.deepEqual(
			sent.map((m) => m.requestId),
			sent.map((m) => m.requestId).filter((id) => /^\d+$/.test(id)),
		)
		assert.deepEqual(
			sent.map((m) => [m.stackId, m.stack]),
			[
				[stage.id, stage.name],
				[foyer.id, foyer.name],
			],
		)
	} finally {
		await cleanup(inst, mock)
	}
})

test('FIFO fallback: an older server answers without requestId, matched in order', async () => {
	const mock = await startMock({ api: 1 })
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const [stage, foyer] = mock.show.stacks
		// both replies come back in one read, so each command's own log line shows what it was matched with
		await Promise.all([
			commands(inst).next({ stack: stage.id }, 'Next (Main Stage)'),
			commands(inst).next({ stack: foyer.id }, 'Next (Foyer)'),
			commands(inst).previous({ stack: stage.id }, 'Previous (Main Stage)'),
		])
		const lines = inst.__logs
			.filter((l) => l.level === 'info' && /^(Next|Previous) \(/.test(l.message))
			.map((l) => l.message)
		assert.deepEqual(
			lines,
			[
				'Next (Main Stage): NEXT - standby moved to Walk-in loop',
				'Next (Foyer): NEXT - standby moved to Sponsor reel',
				'Previous (Main Stage): Beginning of cue list',
			].slice(0, 2),
		)
		assert.equal(view(inst).lastResult.command, 'Previous (Main Stage)')
		assert.equal(view(inst).lastResult.message, 'Beginning of cue list')
		assert.equal(view(inst).lastResult.status, 'refused')
		assert.equal(mock.exchanges.find((e) => e.decoded?.type === 'stackNext').reply.requestId, undefined)
	} finally {
		await cleanup(inst, mock)
	}
})

test('FIFO after a timeout: the late reply goes to the timed-out command, never to the newer one', async () => {
	const mock = await startMock({ api: 1 })
	// an older server answers in order: the GO's late reply comes before the Next's
	mock.replyHook = (m) => {
		if (m.type === 'globalGo') return { delayMs: 5600 }
		if (m.type === 'globalNext') return { delayMs: 800 }
		return undefined
	}
	const inst = await startModule({ port: mock.port, livenessSeconds: 10 })
	try {
		await waitOnline(inst)
		await commands(inst).go('global', 'Global GO')
		assert.equal(view(inst).lastResult.status, 'no answer')
		await commands(inst).next('global', 'Global Next')
		const lines = inst.__logs.map((l) => l.message)
		assert.ok(
			lines.some((m) => /answered "Global GO" after it timed out: OK: GO executed on 3 stack/.test(m)),
			lines.join('\n'),
		)
		assert.ok(
			lines.some((m) => /^Global Next: NEXT - standby moved on \d stack\(s\)$/.test(m)),
			lines.join('\n'),
		)
		assert.ok(!lines.some((m) => /^Global Next: GO/.test(m)), 'the GO reply was not pinned on the Next')
		assert.equal(view(inst).lastResult.command, 'Global Next')
		assert.equal(view(inst).lastResult.status, 'ok')
	} finally {
		await cleanup(inst, mock)
	}
})

test('a 5 s silence → no answer', async () => {
	const mock = await startMock()
	mock.replyHook = (m) => (m.type === 'globalGo' ? { drop: true } : undefined)
	const inst = await startModule({ port: mock.port, livenessSeconds: 10 })
	try {
		await waitOnline(inst)
		const t0 = Date.now()
		await commands(inst).go('global', 'Global GO')
		const took = Date.now() - t0
		assert.ok(took >= 4900 && took <= 6000, `${took} ms`)
		assert.equal(view(inst).lastResult.status, 'no answer')
		assert.equal(view(inst).lastResult.message, NO_ANSWER)
		assert.equal(received(mock, 'globalGo').length, 1)
	} finally {
		await cleanup(inst, mock)
	}
})

test('disconnect with a request pending → no answer (not "not sent")', async () => {
	const mock = await startMock()
	mock.replyHook = (m) => (m.type === 'globalGo' ? { drop: true } : undefined)
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const pending = commands(inst).go('global', 'Global GO')
		await waitFor(() => received(mock, 'globalGo').length === 1, { label: 'written' })
		mock.dropAllClients()
		await pending
		assert.equal(view(inst).lastResult.status, 'no answer')
		assert.equal(view(inst).lastResult.message, LOST)
	} finally {
		await cleanup(inst, mock)
	}
})

test('a reply after its timeout replaces the last result only if it is still the latest', async () => {
	const mock = await startMock()
	let delayNext = true
	mock.replyHook = (m) => {
		if (m.type === 'globalGo' && delayNext) {
			delayNext = false
			return { delayMs: 5700 }
		}
		return undefined
	}
	const inst = await startModule({ port: mock.port, livenessSeconds: 10 })
	try {
		await waitOnline(inst)
		// still the latest: the late reply replaces "no answer"
		await commands(inst).go('global', 'Global GO')
		assert.equal(view(inst).lastResult.status, 'no answer')
		await waitFor(() => view(inst).lastResult.status === 'ok', { timeout: 1500, label: 'late reply recorded' })
		assert.equal(view(inst).lastResult.command, 'Global GO')
		assert.match(view(inst).lastResult.message, /GO executed on/)
		assert.ok(inst.__logs.some((l) => l.level === 'info' && /answered "Global GO" after it timed out/.test(l.message)))

		// not the latest: another command was recorded meanwhile
		delayNext = true
		await commands(inst).go('global', 'Global GO')
		assert.equal(view(inst).lastResult.status, 'no answer')
		await commands(inst).next('global', 'Global Next')
		assert.equal(view(inst).lastResult.command, 'Global Next')
		await sleep(1200) // the late GO reply arrives
		assert.ok(inst.__logs.filter((l) => /answered "Global GO" after it timed out/.test(l.message)).length === 2)
		assert.equal(view(inst).lastResult.command, 'Global Next')
	} finally {
		await cleanup(inst, mock)
	}
})

test('no online link → not sent, nothing written', async () => {
	const mock = await startMock()
	mock.refuseConnections = true
	const inst = await startModule({ port: mock.port })
	try {
		await waitFor(() => inst.manager.link('main').status === 'offline', { label: 'offline' })
		await commands(inst).go('global', 'Global GO')
		const r = view(inst).lastResult
		assert.equal(r.status, 'not sent')
		assert.equal(r.message, 'Not connected to OmninoSync; nothing was sent')
		assert.ok(
			inst.__logs.some(
				(l) =>
					l.level === 'warn' && l.message === 'Global GO: Not connected to OmninoSync; nothing was sent (not sent)',
			),
		)
		assert.equal(mock.exchanges.length, 0)
	} finally {
		await cleanup(inst, mock)
	}
	// not configured at all
	const bare = await startModule({ host: '' })
	try {
		await commands(bare).stop('global', 'Global STOP')
		assert.equal(view(bare).lastResult.status, 'not sent')
	} finally {
		await cleanup(bare)
	}
})

// ------------------------------------------------------------------ local refusals

test('not supported: stackStandby against a v1 server, nothing sent', async () => {
	const mock = await startMock({ api: 1 })
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const before = mock.commandsReceived().length
		await commands(inst).standby({ stack: mock.show.stacks[0].id }, 2, 'Cue Stack Set Standby (Main Stage)')
		await commands(inst).fireCue(mock.show.stacks[0].cues[1].id, 'Cue Stack Go Cue')
		const r = view(inst).lastResult
		assert.equal(r.status, 'not supported')
		assert.equal(
			r.message,
			'"Cue Stack Go Cue" needs a newer OmninoSync server (this one is 1.0.63). Update OmninoSync.',
		)
		await sleep(100)
		assert.equal(mock.commandsReceived().length, before)
		assert.ok(
			inst.__logs.some(
				(l) =>
					l.level === 'warn' &&
					l.message.startsWith(
						'Cue Stack Set Standby (Main Stage): "Cue Stack Set Standby (Main Stage)" needs a newer',
					),
			),
		)
	} finally {
		await cleanup(inst, mock)
	}
})

test('a stale stack, group, module or cue UUID → refused locally, nothing sent; a stored name is sent by name', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const before = mock.commandsReceived().length
		const gone = crypto.randomUUID().toUpperCase()
		await commands(inst).go({ stack: gone }, 'Cue Stack GO')
		assert.deepEqual(
			[view(inst).lastResult.status, view(inst).lastResult.message],
			['refused', 'That cue stack is no longer in the show'],
		)
		await commands(inst).setLevel('volume', gone, 0.5, 1, 'Screens: Set Volume')
		assert.equal(view(inst).lastResult.message, 'That screen group is no longer in the show')
		await commands(inst).moduleSet(gone, 'enable', 'Module Enable')
		assert.equal(view(inst).lastResult.message, 'That module is no longer in the show')
		await commands(inst).fireCue(gone, 'Cue Stack Go Cue')
		assert.equal(view(inst).lastResult.message, 'That cue is no longer in the show')
		await sleep(100)
		assert.equal(mock.commandsReceived().length, before)
		// a stored name the state does not know goes by name, and the server answers
		await commands(inst).go({ stack: 'Old Stack' }, 'Cue Stack GO')
		const sent = received(mock, 'stackGo').at(-1)
		assert.equal(sent.stack, 'Old Stack')
		assert.equal(sent.stackId, null)
		assert.equal(view(inst).lastResult.code, 'stackNotFound')
		// a stored name the state knows is sent with its id
		await commands(inst).go({ stack: 'Foyer' }, 'Cue Stack GO')
		assert.equal(received(mock, 'stackGo').at(-1).stackId, mock.show.stacks[1].id)
	} finally {
		await cleanup(inst, mock)
	}
})

test('on an older server the reason is what it cannot do, whether or not it has the target: nothing it does not list is called gone', async () => {
	const mock = await startMock({ api: 1 })
	const inst = await startModule({ port: mock.port })
	const NEWER = 'needs a newer OmninoSync server (this one is 1.0.63). Update OmninoSync.'
	const last = () => [view(inst).lastResult.status, view(inst).lastResult.message]
	try {
		await waitOnline(inst)
		const before = mock.commandsReceived().length
		const c = commands(inst)
		const id = crypto.randomUUID().toUpperCase()
		for (const target of [id, 'Tables', 'all']) {
			for (const [what, run] of Object.entries({
				'Set Volume': async (label) => c.setLevel('volume', target, 0.5, 1, label),
				'Set Brightness': async (label) => c.setLevel('brightness', target, 0.5, 1, label),
				'Volume Up': async (label) => c.stepLevel('volume', target, 0.1, 0, label),
				'Brightness Up': async (label) => c.stepLevel('brightness', target, 0.1, 0, label),
				Mute: async (label) => c.mute(target, 'on', label),
				'Mute (toggle)': async (label) => c.mute(target, 'toggle', label),
				Blackout: async (label) => c.blackout(target, 2, label),
				Identify: async (label) => c.identify(target, 'on', label),
				'Identify (toggle)': async (label) => c.identify(target, 'toggle', label),
			})) {
				await run(what)
				assert.deepEqual(last(), ['not supported', `"${what}" ${NEWER}`], `${what}, ${target}`)
			}
		}
		// The same for a stack or a cue it does not have (another event), where it lacks the function
		for (const [what, run] of Object.entries({
			'Set Standby': async (label) => c.standby({ stack: id }, 1, label),
			'Reset to Top': async (label) => c.reset({ stack: id }, label),
			'Pause/Resume': async (label) => c.togglePause({ stack: id }, label),
			'Go Cue': async (label) => c.fireCue(id, label),
			'Set Standby Cue': async (label) => c.standbyCue(id, label),
		})) {
			await run(what)
			assert.deepEqual(last(), ['not supported', `"${what}" ${NEWER}`], what)
		}
		// What it can do, and lists: gone
		await c.go({ stack: id }, 'GO')
		assert.deepEqual(last(), ['refused', 'That cue stack is no longer in the show'])
		await c.moduleSet(id, 'enable', 'Module Enable')
		assert.deepEqual(last(), ['refused', 'That module is no longer in the show'])
		c.unsupported('Cue List Slot 1')
		assert.deepEqual(last(), ['not supported', `"Cue List Slot 1" ${NEWER}`])
		// A server that does not say which modules it has
		mock.stateTransform = (state) => ({ ...state, modules: undefined })
		mock.broadcastState()
		await waitFor(() => !view(inst).state.modulesKnown, { label: 'no modules section' })
		for (const mode of ['enable', 'disable', 'toggle']) {
			await c.moduleSet(id, mode, 'Module')
			assert.deepEqual(last(), ['not supported', `"Module" ${NEWER}`], mode)
		}
		await sleep(100)
		assert.equal(mock.commandsReceived().length, before, 'nothing was sent')
	} finally {
		await cleanup(inst, mock)
	}
})

test('the Operator Menu toggle with no event active says so: the server is not too old', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		mock.show.activeEvent = false
		mock.broadcastState()
		await waitFor(() => view(inst).state.operatorMenu === null, { label: 'no event' })
		await commands(inst).setOperatorMenu('toggle', 'keep', 'Screens: Operator Menu')
		assert.deepEqual(
			[view(inst).lastResult.status, view(inst).lastResult.message],
			['refused', 'No event is active, so there is nothing to toggle'],
		)
		assert.equal(received(mock, 'setOperatorMenu').length, 0)
	} finally {
		await cleanup(inst, mock)
	}
})

// ------------------------------------------------------------------ GO guard

test('GO guard 500 ms: repeats and global/stack crossings are dropped, two different stacks are not', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port, goGuardMs: 500 })
	const c = () => commands(inst)
	const fired = () =>
		received(mock).filter((m) => ['stackGo', 'globalGo', 'stackFire', 'globalFire', 'focusGo'].includes(m.type))
	try {
		await waitOnline(inst)
		const [a, b] = mock.show.stacks
		const DROPPED = 'GO ignored: pressed again within 500 ms'

		await c().go({ stack: a.id }, 'GO A')
		await c().go({ stack: a.id }, 'GO A')
		assert.equal(fired().length, 1, 'second Stack GO dropped')
		assert.deepEqual([view(inst).lastResult.status, view(inst).lastResult.message], ['refused', DROPPED])

		await sleep(600)
		await c().go('global', 'Global GO')
		await c().go({ stack: a.id }, 'GO A')
		assert.deepEqual(
			fired()
				.slice(1)
				.map((m) => m.type),
			['globalGo'],
			'Global GO then Stack GO A: dropped',
		)

		await sleep(600)
		await c().go({ stack: a.id }, 'GO A')
		await c().go('global', 'Global GO')
		assert.deepEqual(
			fired()
				.slice(2)
				.map((m) => m.type),
			['stackGo'],
			'Stack GO A then Global GO: dropped',
		)

		await sleep(600)
		await c().go({ stack: a.id }, 'GO A')
		await c().go({ stack: b.id }, 'GO B')
		assert.deepEqual(
			fired()
				.slice(3)
				.map((m) => [m.type, m.stack]),
			[
				['stackGo', a.name],
				['stackGo', b.name],
			],
			'Stack GO A then Stack GO B: both sent',
		)

		await sleep(600)
		const cue = mock.show.stacks[2].cues[1]
		await c().fireCue(cue.id, 'Go Cue')
		await c().fireCue(cue.id, 'Go Cue')
		assert.deepEqual(
			fired()
				.slice(5)
				.map((m) => [m.type, m.cueId]),
			[['stackFire', cue.id]],
			'fireCue twice: second dropped',
		)
		assert.equal(view(inst).lastResult.message, DROPPED)

		await sleep(600)
		await c().go({ stack: a.id }, 'GO A')
		await c().stop({ stack: a.id }, 'STOP A')
		assert.equal(received(mock, 'stackStop').length, 1, 'STOP is never guarded')
	} finally {
		await cleanup(inst, mock)
	}
})

// ------------------------------------------------------------------ equal names on an older server

test('a server that takes names only: nothing is sent for one of two stacks or modules of the same name', async () => {
	const mock = await startMock({ api: 1 })
	const [a, b, other] = mock.show.stacks
	b.name = a.name
	const [first, second] = mock.show.modules
	second.name = first.name
	second.usable = true
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const c = () => commands(inst)
		const last = () => view(inst).lastResult
		const count = () => received(mock).length
		const refused = async (press, what, kind) => {
			const before = count()
			await press()
			assert.equal(count(), before, `${what}: nothing is sent`)
			assert.equal(last().status, 'refused', what)
			assert.match(last().message, new RegExp(`^More than one ${kind} is called '`), what)
			assert.match(last().message, /Rename one of them/, what)
		}
		for (const [what, ref] of [
			['by the first id', a.id],
			['by the second id', b.id],
			['by the name', a.name],
		]) {
			await refused(() => c().go({ stack: ref }, 'GO'), `GO ${what}`, 'cue stack')
			await refused(() => c().stop({ stack: ref }, 'STOP'), `STOP ${what}`, 'cue stack')
			await refused(() => c().next({ stack: ref }, 'NEXT'), `NEXT ${what}`, 'cue stack')
			await refused(() => c().fire({ stack: ref }, 2, 'Go Cue Number'), `Go Cue Number ${what}`, 'cue stack')
			await refused(() => c().select(ref, 'Select'), `Select ${what}`, 'cue stack')
			await refused(() => c().lock(ref, 'Lock'), `Lock ${what}`, 'cue stack')
		}
		for (const ref of [first.id, second.id, first.name]) {
			for (const mode of ['enable', 'disable']) {
				await refused(() => c().moduleSet(ref, mode, 'Module'), `${mode} ${ref}`, 'module')
			}
		}

		// The stack in focus is known to such a server by its name too
		mock.show.control.focusedStack = b.name
		mock.show.control.focusedStackId = b.id
		mock.broadcastState()
		await waitFor(() => view(inst).state.transport.selectedStack === b.name)
		await refused(() => c().go('focus', 'Focus GO'), 'Focus GO', 'cue stack')
		await refused(() => c().stop('focus', 'Focus STOP'), 'Focus STOP', 'cue stack')

		// A name of its own, and the whole show, are sent as ever; the refused GOs have not started the GO guard
		await c().go({ stack: other.id }, 'GO')
		assert.equal(received(mock, 'stackGo').at(-1).stack, other.name)
		await c().stop('global', 'STOP ALL')
		assert.equal(received(mock, 'globalStop').length, 1)

		// Once they have a name each, the same button works
		b.name = 'Ballroom'
		mock.broadcastState()
		await waitFor(() => view(inst).state.stacks.some((s) => s.name === 'Ballroom'))
		await c().stop({ stack: b.id }, 'STOP')
		assert.equal(received(mock, 'stackStop').at(-1).stack, 'Ballroom')
	} finally {
		await cleanup(inst, mock)
	}
})

test('a server that takes ids: stacks and modules of the same name each get their own command', async () => {
	const mock = await startMock()
	const [a, b] = mock.show.stacks
	b.name = a.name
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		await commands(inst).stop({ stack: b.id }, 'STOP')
		await commands(inst).stop({ stack: a.id }, 'STOP')
		assert.deepEqual(
			received(mock, 'stackStop').map((m) => m.stackId),
			[b.id, a.id],
		)
	} finally {
		await cleanup(inst, mock)
	}
})

// ------------------------------------------------------------------ toggles

test('pause toggles: v1 → not supported; global with one paused and one playing → pause; stopped → refused locally', async () => {
	const v1 = await startMock({ api: 1 })
	const old = await startModule({ port: v1.port })
	try {
		await waitOnline(old)
		v1.startCue('Main Stage', 1)
		await commands(old).togglePause('global', 'Global Pause/Resume')
		assert.equal(view(old).lastResult.status, 'not supported')
		assert.equal(received(v1, 'globalPause').length + received(v1, 'globalResume').length, 0)
	} finally {
		await cleanup(old, v1)
	}

	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		mock.startCue('Main Stage', 1)
		mock.startCue('Foyer', 0)
		mock.show.stacks[1].paused = true
		mock.broadcastState()
		await waitFor(
			() =>
				view(inst)
					.state.stacks.map((s) => s.playbackState)
					.join() === 'playing,paused,stopped',
			{ label: 'one playing, one paused' },
		)
		await commands(inst).togglePause('global', 'Global Pause/Resume')
		assert.deepEqual(
			received(mock)
				.filter((m) => /^global(Pause|Resume)$/.test(m.type))
				.map((m) => m.type),
			['globalPause'],
		)

		const stageLeft = mock.show.stacks[2]
		const before = mock.commandsReceived().length
		await commands(inst).togglePause({ stack: stageLeft.id }, 'Cue Stack Pause/Resume (Stage Left)')
		assert.deepEqual(
			[view(inst).lastResult.status, view(inst).lastResult.message],
			['refused', "Nothing of 'Stage Left' is playing"],
		)
		await sleep(100)
		assert.equal(mock.commandsReceived().length, before)

		// Two stacks of one name: the reply says which one, as the button does
		mock.show.stacks[2].name = 'Foyer'
		mock.broadcastState()
		await waitFor(() => view(inst).state.stacks[2].name === 'Foyer', { label: 'renamed' })
		await commands(inst).togglePause({ stack: stageLeft.id }, 'Cue Stack Pause/Resume')
		assert.equal(view(inst).lastResult.message, `Nothing of '${view(inst).state.stacks[2].label}' is playing`)
		assert.match(view(inst).state.stacks[2].label, /^Foyer \([0-9a-f]{6}\)$/)

		// paused → resume
		await waitFor(() => view(inst).state.stacks[0].playbackState === 'paused', { label: 'paused' })
		await commands(inst).togglePause({ stack: mock.show.stacks[0].id }, 'Cue Stack Pause/Resume (Main Stage)')
		assert.equal(received(mock).at(-1).type, 'stackResume')
	} finally {
		await cleanup(inst, mock)
	}
})

test('other toggles follow the routed state: mute, identify, module, auto-distribute, operator menu', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const [tables, stage] = mock.show.groups
		tables.muted = true
		mock.broadcastState()
		await waitFor(() => view(inst).state.groups[0]?.muted === true, { label: 'muted seen' })
		await commands(inst).mute('all', 'toggle', 'Mute All')
		assert.equal(received(mock, 'setMute').at(-1).enabled, true, 'not every group is muted → mute')
		await waitFor(() => view(inst).state.groups.every((g) => g.muted), { label: 'all muted' })
		await commands(inst).mute('all', 'toggle', 'Mute All')
		assert.equal(received(mock, 'setMute').at(-1).enabled, false, 'every group muted → unmute')
		assert.equal(received(mock, 'setMute').at(-1).groupId, 'all')

		await commands(inst).identify(stage.id, 'toggle', 'Identify Stage')
		assert.deepEqual(
			[received(mock, 'identify').at(-1).enabled, received(mock, 'identify').at(-1).group],
			[true, 'Stage'],
		)

		const polling = mock.show.modules[0]
		await commands(inst).moduleSet(polling.id, 'toggle', 'Module Enable/Disable')
		assert.deepEqual(
			[received(mock).at(-1).type, received(mock).at(-1).moduleId, received(mock).at(-1).module],
			['moduleDisable', polling.id, 'Polling'],
		)
		await commands(inst).setAutoDistribute('toggle', 'Set Auto-Distribute')
		assert.equal(received(mock, 'setAutoDistribute').at(-1).enabled, true)
		await commands(inst).setOperatorMenu('toggle', 'on', 'Screens: Operator Menu')
		assert.deepEqual(
			[received(mock, 'setOperatorMenu').at(-1).enabled, received(mock, 'setOperatorMenu').at(-1).passcodeProtected],
			[true, true],
		)
		await commands(inst).setOperatorMenu('off', 'keep', 'Screens: Operator Menu')
		assert.equal(received(mock, 'setOperatorMenu').at(-1).passcodeProtected, null)
	} finally {
		await cleanup(inst, mock)
	}
})

test('Identify All toggle follows screens.identifying, as its feedback does: only ungrouped screens identifying → off', async () => {
	const mock = await startMock()
	mock.show.ungrouped = { screens: 3, connected: 3, identifying: 3 }
	const inst = await startModule({ port: mock.port })
	const lit = () => inst.__defs.feedbacks.screens_identifying.callback({ options: { group: 'all' } })
	try {
		await waitOnline(inst, { predicate: (v) => v.state.screens?.identifying === 3 })
		assert.ok(
			view(inst).state.groups.every((g) => g.identifying === 0),
			'no group identifying',
		)
		assert.equal(lit(), true, 'the Identify All button is lit')
		await commands(inst).identify('all', 'toggle', 'Screens: Identify (All screens)')
		const off = received(mock, 'identify').at(-1)
		assert.deepEqual([off.groupId, off.enabled], ['all', false], 'a lit toggle turns identify off')
		await waitFor(() => view(inst).state.screens.identifying === 0, { label: 'identify off seen' })
		assert.equal(lit(), false)
		await commands(inst).identify('all', 'toggle', 'Screens: Identify (All screens)')
		assert.equal(received(mock, 'identify').at(-1).enabled, true, 'an unlit toggle turns identify on')
		await waitFor(() => view(inst).state.screens.identifying === 11, { label: 'every screen identifying' })
		assert.equal(lit(), true)
	} finally {
		await cleanup(inst, mock)
	}
})

/** Holds Mute All (the volume_mute action on All screens, as toggle) once, and waits for the state it caused. */
async function pressMuteAll(inst, mock) {
	const from = mock.stateBroadcasts
	await inst.__defs.actions.volume_mute.callback(
		{ id: 'a', actionId: 'volume_mute', controlId: 'c', options: { group: 'all', mode: 'toggle' } },
		actionContext(),
	)
	await waitFor(() => mock.stateBroadcasts > from, { label: 'state after the mute' })
	await sleep(100)
}
const muteAllLit = (inst) =>
	inst.__defs.feedbacks.group_muted.callback({
		id: 'f',
		controlId: 'c',
		feedbackId: 'group_muted',
		type: 'boolean',
		options: { group: 'all' },
	})

test('Mute All reads screens.allMuted: a group with no screens never stops it unmuting, and the key lights', async () => {
	const mock = await startMock()
	// The server leaves a group with no screens and no level known unmuted (nothing to put back)
	mock.show.groups.push(makeGroup('Spare', { displayOrder: 2, screens: 0, connected: 0 }))
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst, { predicate: (v) => v.state.groups.length === 3 })
		const lit = []
		for (let i = 0; i < 3; i++) {
			await pressMuteAll(inst, mock)
			lit.push(muteAllLit(inst))
		}
		assert.deepEqual(
			received(mock, 'setMute').map((m) => [m.groupId, m.enabled]),
			[
				['all', true],
				['all', false],
				['all', true],
			],
			'mute, unmute, mute',
		)
		assert.deepEqual(lit, [true, false, true])
		assert.equal(mock.show.groups.find((g) => g.name === 'Spare').muted, false, 'Spare was never muted')
	} finally {
		await cleanup(inst, mock)
	}
})

test('Mute All in an event with no groups: the toggle mutes, then unmutes, the screens in no group; the key lights', async () => {
	const mock = await startMock()
	mock.show.groups = []
	mock.show.ungrouped = { screens: 3, connected: 3, identifying: 0 }
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst, { predicate: (v) => v.state.screens?.ungrouped === 3 })
		assert.equal(muteAllLit(inst), false)
		await pressMuteAll(inst, mock)
		assert.equal(muteAllLit(inst), true)
		await pressMuteAll(inst, mock)
		assert.equal(muteAllLit(inst), false)
		assert.deepEqual(
			received(mock, 'setMute').map((m) => [m.groupId, m.enabled]),
			[
				['all', true],
				['all', false],
			],
		)
	} finally {
		await cleanup(inst, mock)
	}
})

test('Mute All against a server that does not send screens.allMuted: groups with no screens are left out', async () => {
	const mock = await startMock()
	mock.show.groups.push(makeGroup('Spare', { displayOrder: 2, screens: 0, connected: 0 }))
	mock.stateTransform = (state) => {
		if (state.screens) delete state.screens.allMuted
		return state
	}
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst, { predicate: (v) => v.state.groups.length === 3 })
		assert.equal(view(inst).state.screens.allMuted, undefined)
		const lit = []
		for (let i = 0; i < 2; i++) {
			await pressMuteAll(inst, mock)
			lit.push(muteAllLit(inst))
		}
		assert.deepEqual(
			received(mock, 'setMute').map((m) => m.enabled),
			[true, false],
		)
		assert.deepEqual(lit, [true, false])
	} finally {
		await cleanup(inst, mock)
	}
})

// ------------------------------------------------------------------ steps

test('stepLevel ×3 within 100 ms → one stepVolume with the summed delta', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const tables = mock.show.groups[0]
		const c = commands(inst)
		await Promise.all([
			c.stepLevel('volume', tables.id, 0.05, null, 'Screens: Volume Up/Down'),
			c.stepLevel('volume', tables.id, 0.05, null, 'Screens: Volume Up/Down'),
			c.stepLevel('volume', tables.id, 0.05, null, 'Screens: Volume Up/Down'),
		])
		const steps = received(mock, 'stepVolume')
		assert.equal(steps.length, 1)
		assert.equal(steps[0].delta, 0.15)
		assert.equal(steps[0].groupId, tables.id)
		assert.equal(steps[0].group, 'Tables')
		assert.equal(steps[0].fade, null)
		// clamped to -1..1, and brightness is its own queue
		await Promise.all([
			c.stepLevel('volume', 'all', -0.8, 0.5, 'Down'),
			c.stepLevel('volume', 'all', -0.8, 0.5, 'Down'),
			c.stepLevel('brightness', 'all', 0.1, null, 'Up'),
		])
		assert.deepEqual(received(mock, 'stepVolume').at(-1).delta, -1)
		assert.equal(received(mock, 'stepVolume').at(-1).fade, 0.5)
		assert.equal(received(mock, 'stepBrightness').length, 1)
	} finally {
		await cleanup(inst, mock)
	}
})
