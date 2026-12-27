// link.ts: one connection to one server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { distUrl } from './lib/paths.mjs'
import { MockControlAPIServer } from './lib/mock-server.mjs'
import { sleep, waitFor, activeResources } from './lib/wait.mjs'
import { startModule, lastStatus, cleanup, PASSCODE } from './lib/core-harness.mjs'

const { Link } = await import(distUrl('link.js'))

const LIVENESS = 3
const MARGIN = 800 // less than the 1 s between two backoff steps, and room for a busy machine

async function startMock(opts = {}) {
	const mock = new MockControlAPIServer({ api: 2, passcode: PASSCODE, ...opts })
	await mock.start()
	return mock
}

function makeLink(port, { passcode = PASSCODE, host = '127.0.0.1', liveness = LIVENESS } = {}) {
	const logs = []
	const changes = []
	let states = 0
	const link = new Link(
		{ role: 'main', host, port, passcode, livenessSeconds: () => liveness },
		{
			log: (level, message) => logs.push({ level, message, at: Date.now() }),
			changed: (l) => changes.push({ status: l.status, online: l.online, at: Date.now() }),
			state: () => states++,
			lateReply: () => {},
		},
	)
	link.start()
	return {
		link,
		logs,
		changes,
		get states() {
			return states
		},
	}
}

const upgrades = (mock) => mock.httpRequests.filter((r) => r.upgrade)

/** A port nothing listens on. */
async function closedPort() {
	const server = net.createServer()
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
	const { port } = server.address()
	await new Promise((resolve) => server.close(resolve))
	return port
}

/** Records uncaught exceptions while `fn` runs, and a little after. */
async function catchingUncaught(fn, settleMs = 300) {
	const errors = []
	const onError = (e) => errors.push(e)
	process.on('uncaughtException', onError)
	try {
		await fn()
		await sleep(settleMs)
	} finally {
		process.off('uncaughtException', onError)
	}
	return errors
}

test('auth timeout: no authSuccess/authFailed within 5 s → terminate and retry', async () => {
	const mock = await startMock()
	mock.ignoreAuthenticate = true
	const t = makeLink(mock.port)
	try {
		await waitFor(() => upgrades(mock).length >= 2, { timeout: 8000, label: 'a second connection' })
		const [first, second] = upgrades(mock)
		const gap = second.at - first.at
		// 5 s for the passcode, then the first backoff step (1 s)
		assert.ok(gap >= 5900 && gap <= 6000 + 1000, `retried after ${gap} ms`)
		assert.equal(t.link.online, false)
		assert.ok(t.changes.some((c) => c.status === 'offline'))
		assert.match(t.link.statusMessage + t.logs.map((l) => l.message).join('\n'), /No answer to the passcode within 5 s/)
	} finally {
		t.link.destroy()
		await mock.stop()
	}
})

test('liveness: the server stops sending anything → offline and reconnecting within livenessSeconds + 1', async () => {
	const mock = await startMock()
	const t = makeLink(mock.port)
	try {
		await waitFor(() => t.link.online, { label: 'online' })
		await sleep(1200)
		const stoppedAt = Date.now()
		mock.silent = true
		await waitFor(() => !t.link.online, { timeout: (LIVENESS + 2) * 1000, label: 'offline' })
		const offlineAfter = Date.now() - stoppedAt
		assert.ok(offlineAfter <= (LIVENESS + 1) * 1000 + MARGIN, `offline after ${offlineAfter} ms`)
		mock.silent = false
		await waitFor(() => upgrades(mock).length >= 2, { timeout: 3000, label: 'reconnect' })
		const reconnectAfter = upgrades(mock)[1].at - stoppedAt
		// the socket is dropped within livenessSeconds + 1, and the first backoff step is 1 s
		assert.ok(reconnectAfter <= (LIVENESS + 2) * 1000 + MARGIN, `reconnected after ${reconnectAfter} ms`)
		await waitFor(() => t.link.online, { label: 'online again' })
	} finally {
		t.link.destroy()
		await mock.stop()
	}
})

test('liveness: pongs but no state → offline within livenessSeconds + 1 (a pong keeps nothing alive)', async () => {
	const mock = await startMock()
	const t = makeLink(mock.port)
	try {
		await waitFor(() => t.link.online, { label: 'online' })
		await sleep(1200)
		const stoppedAt = Date.now()
		mock.sendStates = false
		await waitFor(() => !t.link.online, { timeout: (LIVENESS + 2) * 1000, label: 'offline' })
		const offlineAfter = Date.now() - stoppedAt
		assert.ok(offlineAfter <= (LIVENESS + 1) * 1000 + MARGIN, `offline after ${offlineAfter} ms`)
		// the server did answer the link's pings meanwhile (every 2 s)
		const pongs = mock.exchanges.filter(
			(e) => e.decoded?.type === 'ping' && e.reply?.type === 'pong' && e.at >= stoppedAt,
		)
		assert.ok(pongs.length >= 1, 'pings were answered')
		assert.ok(t.logs.some((l) => /No state from the server for 3 s/.test(l.message)))
	} finally {
		t.link.destroy()
		await mock.stop()
	}
})

test('liveness: only invalid states → offline within livenessSeconds + 1; the warning is logged once per reason', async () => {
	const mock = await startMock()
	const t = makeLink(mock.port)
	try {
		await waitFor(() => t.link.online, { label: 'online' })
		await sleep(1200)
		const stoppedAt = Date.now()
		mock.stateTransform = () => ({ type: 'stateUpdate', stacks: 'not a list' })
		await sleep(100) // a frame already on the wire
		const good = t.link.state
		await waitFor(() => !t.link.online, { timeout: (LIVENESS + 2) * 1000, label: 'offline' })
		const offlineAfter = Date.now() - stoppedAt
		assert.ok(offlineAfter <= (LIVENESS + 1) * 1000 + MARGIN, `offline after ${offlineAfter} ms`)
		assert.equal(t.link.state, good, 'the last good state is kept')
		// it reconnects, and the server goes on sending invalid states: still one warning for that reason
		await waitFor(() => upgrades(mock).length >= 2, { timeout: 3000, label: 'reconnect' })
		await sleep(1500)
		const warnings = t.logs.filter((l) => l.level === 'warn' && /no list of cue stacks/.test(l.message))
		assert.equal(warnings.length, 1, warnings.map((w) => w.message).join('\n'))
	} finally {
		t.link.destroy()
		await mock.stop()
	}
})

test('rateLimited → retry after retryAfter + 1 s, ConnectionFailure meanwhile', async () => {
	const mock = await startMock()
	mock.authFailedOverride = {
		message: 'Too many wrong passcodes from 127.0.0.1. Try again in 1 s.',
		code: 'rateLimited',
		retryAfter: 1,
	}
	const t = makeLink(mock.port)
	try {
		await waitFor(() => t.link.status === 'offline', { label: 'rate limited' })
		assert.equal(t.link.statusMessage, 'Too many wrong passcodes; retrying in 2 s')
		assert.equal(t.link.authFailure, null)
		mock.authFailedOverride = null
		await waitFor(() => t.link.online, { timeout: 4000, label: 'online after the wait' })
		const [first, second] = upgrades(mock)
		const gap = second.at - first.at
		assert.ok(gap >= 1900 && gap <= 2000 + MARGIN, `retried after ${gap} ms`)
	} finally {
		t.link.destroy()
		await mock.stop()
	}
})

test('invalidPasscode → AuthenticationFailure and no retry', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port }, { passcode: 'wrong' })
	try {
		await waitFor(() => lastStatus(inst)?.status === 'authentication_failure', { label: 'auth failure' })
		assert.equal(lastStatus(inst).message, 'Primary server refused the passcode')
		const link = inst.manager.link('main')
		assert.equal(link.status, 'passcode refused')
		assert.equal(link.authFailure.code, 'invalidPasscode')
		await sleep(2500)
		assert.equal(upgrades(mock).length, 1, 'no second attempt')
		assert.equal(lastStatus(inst).status, 'authentication_failure')
		assert.ok(inst.__logs.some((l) => l.level === 'error' && /refused the passcode: Invalid passcode/.test(l.message)))
	} finally {
		await cleanup(inst, mock)
	}
})

test('passcodeChanged (pushed while connected) → AuthenticationFailure, no retry', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitFor(() => lastStatus(inst)?.status === 'ok', { label: 'connected' })
		mock.pushAuthFailed()
		await waitFor(() => lastStatus(inst)?.status === 'authentication_failure', { label: 'auth failure' })
		assert.equal(inst.manager.link('main').authFailure.code, 'passcodeChanged')
		assert.equal(inst.ctx.view().online, false)
		await sleep(2000)
		assert.equal(upgrades(mock).length, 1, 'no reconnect until the config changes')
	} finally {
		await cleanup(inst, mock)
	}
})

test('backoff 1, 2, 5 s, reset by authSuccess', async () => {
	const mock = await startMock()
	mock.refuseConnections = true
	const t = makeLink(mock.port)
	try {
		await waitFor(() => upgrades(mock).length >= 3, { timeout: 5000, label: 'three attempts' })
		mock.refuseConnections = false // the fourth attempt, 5 s later, gets in
		await waitFor(() => t.link.online, { timeout: 7000, label: 'online' })
		const at = upgrades(mock).map((u) => u.at)
		const gaps = [at[1] - at[0], at[2] - at[1], at[3] - at[2]]
		for (const [i, expected] of [1000, 2000, 5000].entries()) {
			assert.ok(gaps[i] >= expected - 100 && gaps[i] <= expected + MARGIN, `gap ${i + 1}: ${gaps[i]} ms`)
		}
		// authSuccess reset the backoff: after a drop the next attempt is 1 s later
		const droppedAt = Date.now()
		mock.dropAllClients()
		await waitFor(() => upgrades(mock).length >= 5, { timeout: 3000, label: 'reconnect after drop' })
		const gap = upgrades(mock)[4].at - droppedAt
		assert.ok(gap >= 900 && gap <= 1000 + MARGIN, `reconnected ${gap} ms after the drop`)
	} finally {
		t.link.destroy()
		await mock.stop()
	}
})

test('destroy while connecting to a port that is not listening: no throw, no unhandled error, no timers left', async () => {
	const port = await closedPort()
	const before = activeResources().Timeout ?? 0
	const errors = await catchingUncaught(async () => {
		const t = makeLink(port)
		assert.doesNotThrow(() => t.link.destroy()) // still CONNECTING
		const t2 = makeLink(port)
		await sleep(30)
		assert.doesNotThrow(() => t2.link.destroy())
		const t3 = makeLink(port)
		await waitFor(() => t3.link.status === 'offline', { label: 'refused' }) // waiting to retry
		assert.doesNotThrow(() => t3.link.destroy())
	})
	assert.deepEqual(errors, [])
	assert.equal(activeResources().Timeout ?? 0, before, JSON.stringify(activeResources()))
})

test('destroy while the handshake is pending (an address that never answers): no throw, no unhandled error, no timers left', async () => {
	const sockets = []
	const server = net.createServer((socket) => sockets.push(socket)) // accepts, never answers the upgrade
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
	const before = activeResources().Timeout ?? 0
	try {
		const errors = await catchingUncaught(async () => {
			const t = makeLink(server.address().port)
			await waitFor(() => sockets.length === 1, { label: 'TCP accepted' })
			await sleep(200) // the HTTP upgrade request is out, no answer
			assert.equal(t.link.status, 'connecting')
			assert.doesNotThrow(() => t.link.destroy())
		})
		assert.deepEqual(errors, [])
		assert.equal(activeResources().Timeout ?? 0, before, JSON.stringify(activeResources()))
	} finally {
		for (const s of sockets) s.destroy()
		await new Promise((resolve) => server.close(resolve))
	}
})

test('terminate on destroy leaves no timers: the process exits by itself', async () => {
	const mock = await startMock()
	const child = spawn(
		process.execPath,
		[fileURLToPath(new URL('./lib/link-exit-child.mjs', import.meta.url)), String(mock.port), PASSCODE],
		{ stdio: ['ignore', 'pipe', 'inherit'] },
	)
	let output = ''
	child.stdout.on('data', (d) => (output += d))
	try {
		const code = await new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`the child did not exit; output: ${output}`)), 8000)
			child.on('exit', (c) => {
				clearTimeout(timer)
				resolve(c)
			})
		})
		assert.equal(code, 0)
		assert.match(output, /destroyed/)
	} finally {
		child.kill()
		await mock.stop()
	}
})
