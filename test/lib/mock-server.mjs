// A mock of the OmninoSync Control API (ws://<ip>:<port>/control) for the module's tests. It answers as a server does:
// the handshake, the replies and their messages, and the state. The show behind it is a simple one: enough for these
// tests, not a model of a server. Binds 127.0.0.1 on an ephemeral port only.
//
// `api: 1` (the default) is an older server: no request ids, no reply codes, stacks found by name, and only the version 1
// commands and state. `api: 2` is a current one: authSuccess with commands and capabilities, authFailed codes, requestId
// echoed with command, code and warning on every reply, the full state (control fields, focus ids, cue ids, groups,
// screens, distribution, operatorMenu), items found by id first, and the version 2 commands. Test hooks: sendStates,
// answerPings, stateTransform, replyHook, authFailedOverride, handshakeCommands, pushAuthFailed(), commandsReceived().
import http from 'node:http'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { WebSocketServer } from './paths.mjs'

// Every "type" a version 1 server knows. Anything else fails to decode.
export const MESSAGE_TYPES = [
	'authenticate',
	'globalGo',
	'globalStop',
	'globalPause',
	'globalResume',
	'globalNext',
	'globalPrevious',
	'globalFire',
	'stackGo',
	'stackStop',
	'stackPause',
	'stackResume',
	'stackNext',
	'stackPrevious',
	'stackFire',
	'focusGo',
	'focusStop',
	'focusPause',
	'focusResume',
	'focusNext',
	'focusPrevious',
	'focusFire',
	'lockTransport',
	'unlockTransport',
	'selectStack',
	'moduleEnable',
	'moduleDisable',
	'setGlobalBuffer',
	'setAutoDistribute',
	'ping',
	'pong',
	'authSuccess',
	'authFailed',
	'stateUpdate',
	'error',
	'commandResult',
]

// The command types version 2 adds.
export const V2_COMMAND_TYPES = [
	'stackStandby',
	'focusStandby',
	'stackReset',
	'focusReset',
	'setVolume',
	'setBrightness',
	'stepVolume',
	'stepBrightness',
	'setMute',
	'blackout',
	'identify',
	'setOperatorMenu',
]
export const MESSAGE_TYPES_V2 = [...MESSAGE_TYPES, ...V2_COMMAND_TYPES]

// The types that are not commands: authSuccess does not list them.
const NOT_COMMANDS = new Set([
	'authenticate',
	'ping',
	'pong',
	'authSuccess',
	'authFailed',
	'stateUpdate',
	'error',
	'commandResult',
])
export const V2_COMMANDS = MESSAGE_TYPES_V2.filter((t) => !NOT_COMMANDS.has(t))
export const V2_CAPABILITIES = [
	'requestId',
	'unsupportedReply',
	'stackId',
	'cueId',
	'standby',
	'reset',
	'pausedState',
	'countdownTotals',
	'control',
	'systemSettings',
	'moduleId',
	'levels',
	'blackout',
	'identify',
	'screens',
	'distribution',
	'operatorMenu',
	'focusPersisted',
]

// The fields of a message and the types a server accepts for them.
const OPTIONAL_FIELDS = {
	passcode: 'string',
	stack: 'string',
	position: 'int',
	module: 'string',
	ms: 'int',
	enabled: 'bool',
}
// The fields version 2 adds.
const OPTIONAL_FIELDS_V2 = {
	...OPTIONAL_FIELDS,
	requestId: 'string',
	stackId: 'string',
	cueId: 'string',
	moduleId: 'string',
	groupId: 'string',
	group: 'string',
	level: 'double',
	delta: 'double',
	fade: 'double',
	passcodeProtected: 'bool',
}

const INT64_MAX = 9223372036854775807

/**
 * A received message, or null when a server could not read it. A server does not convert types: a number is not a string,
 * 2.5 is not a whole number, 1 is not a boolean. Unknown keys are ignored; a JSON null is the same as no key.
 */
export function decodeIncoming(text, api = 1) {
	let obj
	try {
		obj = JSON.parse(text)
	} catch {
		return null
	}
	if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return null
	const types = api >= 2 ? MESSAGE_TYPES_V2 : MESSAGE_TYPES
	if (typeof obj.type !== 'string' || !types.includes(obj.type)) return null
	const msg = { type: obj.type }
	for (const [key, kind] of Object.entries(api >= 2 ? OPTIONAL_FIELDS_V2 : OPTIONAL_FIELDS)) {
		const v = obj[key]
		if (v === undefined || v === null) {
			msg[key] = null
			continue
		}
		if (kind === 'string' && typeof v !== 'string') return null
		if (kind === 'int' && !(typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= INT64_MAX)) return null
		if (kind === 'double' && typeof v !== 'number') return null
		if (kind === 'bool' && typeof v !== 'boolean') return null
		msg[key] = v
	}
	return msg
}

/**
 * JSON as a server writes it: a key without a value is left out (JSON.stringify drops undefined the same way), and "/"
 * is escaped as "\/". "/" only ever appears inside JSON strings, so a global replace is safe.
 */
function serverJSON(value) {
	return JSON.stringify(value).replace(/\//g, '\\/')
}

const CONTENT_REPLACING_TYPES = new Set(['playback', 'image', 'colour', 'stop', 'pause', 'fadeToIdle'])

export function makeStack(name, cues, extra = {}) {
	return {
		id: crypto.randomUUID().toUpperCase(),
		name,
		cues: cues.map((c) => ({
			id: crypto.randomUUID().toUpperCase(),
			name: c.name,
			type: c.type ?? 'playback',
			duration: c.duration === undefined ? 30 : c.duration,
			loop: !!c.loop,
			broken: !!c.broken,
		})),
		standbyIndex: null,
		currentCueIndex: null,
		sessions: new Map(), // cueId -> { startTime(ms), duration(s)|null, cueType, isLoop }
		...extra,
	}
}

export function makeModule(name, opts = {}) {
	return {
		id: crypto.randomUUID().toUpperCase(),
		name,
		enabled: opts.enabled ?? false,
		usable: opts.usable ?? true, // false: outside the licence
		requiredLicence: opts.requiredLicence ?? 'Example',
	}
}

/** A screen group (v2 `groups[]`). */
export function makeGroup(name, opts = {}) {
	return {
		id: crypto.randomUUID().toUpperCase(),
		name,
		displayOrder: opts.displayOrder ?? 0,
		volume: opts.volume ?? null,
		brightness: opts.brightness ?? null,
		muted: opts.muted ?? false,
		screens: opts.screens ?? 4,
		connected: opts.connected ?? 4,
		identifying: opts.identifying ?? 0,
		blackout: opts.blackout ?? false,
	}
}

/** A show with three stacks of different lengths and a few modules. */
export function defaultShow() {
	return {
		activeEvent: true,
		role: 'standalone', // 'main' | 'backup' | 'standalone'
		inControl: true,
		controlEpoch: 0, // v2 system.controlEpoch
		stacks: [
			makeStack('Main Stage', [
				{ name: 'Walk-in loop', loop: true, duration: 20 },
				{ name: 'Opening VT', duration: 95.5 },
				{ name: 'Hold', type: 'wait', duration: 10 },
				{ name: 'Awards sting', duration: 12 },
			]),
			makeStack('Foyer', [
				{ name: 'Sponsor reel', duration: 60 },
				{ name: 'Logo still', type: 'image', duration: null },
			]),
			makeStack('Stage Left', [
				{ name: 'Lyrics 1', duration: 200 },
				{ name: 'Lyrics 2', duration: 180 },
				{ name: 'Lyrics 3', duration: 210 },
			]),
		],
		modules: [makeModule('Polling', { enabled: true }), makeModule('Locked Module', { usable: false })],
		groups: [makeGroup('Tables', { displayOrder: 0 }), makeGroup('Stage', { displayOrder: 1 })], // v2 only
		operatorMenu: { enabled: false, passcodeProtected: false }, // v2 only
		licensesAvailable: 50,
		connectedDevices: 12,
		serverVersion: '1.0.63',
		control: { focusedStack: null, focusedStackId: null, lockedStack: null, lockedStackId: null },
		globalCueBuffer: 2.0,
		autoDistribute: false,
	}
}

/**
 * The show's screens in no group: `show.ungrouped` ({ screens, connected, identifying, muted }), none when absent.
 * `muted`: the connected ones are under a Companion mute (Mute All mutes them; Unmute All, or a level set or step on
 * All screens, ends it).
 */
function ungroupedOf(show) {
	const u = show.ungrouped ?? {}
	return {
		screens: u.screens ?? 0,
		connected: u.connected ?? 0,
		identifying: u.identifying ?? 0,
		muted: u.muted === true,
	}
}

/** A copy of a show with the same stack, cue, module and group ids (a backup that has synced the main's show). */
export function cloneShow(show) {
	const copy = structuredClone({ ...show, stacks: show.stacks.map((s) => ({ ...s, sessions: [] })) })
	copy.stacks = copy.stacks.map((s) => ({ ...s, sessions: new Map() }))
	return copy
}

class EndOfList extends Error {
	constructor() {
		super('End of the cue stack: there is no cue after this one.')
		this.name = 'EndOfList'
	}
}

class Refusal extends Error {
	constructor(message, code) {
		super(message)
		this.code = code
	}
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class MockControlAPIServer extends EventEmitter {
	constructor({ passcode = 'show-2026', show = defaultShow(), broadcastIntervalMs = 1000, api = 1 } = {}) {
		super()
		this.api = api
		this.passcode = passcode
		this.show = show
		this.broadcastIntervalMs = broadcastIntervalMs // a server sends its state once a second
		this.clients = new Map()
		this.exchanges = [] // { clientId, text, authenticated, decoded, reply }
		this.sentLog = [] // { clientId, text }
		this.upgrades = 0
		this.refuseConnections = false
		this.silent = false // stop sending anything (half-open server)
		// Leave authenticate frames unanswered: the module must time out and try again
		this.ignoreAuthenticate = false
		this.broadcastTimer = null
		this.stateBroadcasts = 0
		this.httpRequests = []
		// Test hooks
		this.sendStates = true // false: no stateUpdate frames (pings are still answered)
		this.answerPings = true
		this.stateTransform = null // (state) => object | string: what is sent instead of the state
		this.replyHook = null // (message) => undefined | { drop: true } | { delayMs } | { result: {success, message, code?, warning?} }
		this.authFailedOverride = null // { message, code, retryAfter }: the answer to every authenticate
		this.handshakeCommands = true // v2: put `commands` in authSuccess
	}

	// ---------------------------------------------------------------- lifecycle
	async start() {
		this.wss = new WebSocketServer({ noServer: true, autoPong: false, perMessageDeflate: false, clientTracking: false })
		this.http = http.createServer((req, res) => {
			// Anything that isn't a GET /control upgrade gets 404 with an empty body
			this.httpRequests.push({ method: req.method, url: req.url, upgrade: false, at: Date.now() })
			res.writeHead(404, { 'Content-Length': '0' })
			res.end()
		})
		this.http.on('upgrade', (req, socket, head) => {
			this.httpRequests.push({ method: req.method, url: req.url, upgrade: true, at: Date.now() })
			if (this.refuseConnections) {
				socket.destroy()
				return
			}
			// Only an exact "/control" upgrades (a query string does not match)
			if (req.method !== 'GET' || req.url !== '/control') {
				socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n')
				return
			}
			this.wss.handleUpgrade(req, socket, head, (ws) => this.#onConnection(ws, req))
		})
		await new Promise((resolve) => this.http.listen(this.port ?? 0, '127.0.0.1', resolve))
		this.port = this.http.address().port
		return this.port
	}

	async stop() {
		this.#stopPeriodic()
		for (const c of this.clients.values()) c.ws.terminate()
		this.clients.clear()
		await new Promise((resolve) => this.http.close(() => resolve()))
		this.http.closeAllConnections?.()
	}

	/** As a server that stops: the client sockets are closed without a WebSocket close frame. */
	dropAllClients() {
		for (const c of this.clients.values()) c.ws.terminate()
	}

	// ---------------------------------------------------------------- connections
	#onConnection(ws, req) {
		this.upgrades++
		const client = { id: crypto.randomUUID(), ws, isAuthenticated: false, remote: req.socket.remotePort }
		this.clients.set(client.id, client)
		ws.on('message', (data, isBinary) => {
			if (isBinary) return // only text frames are read
			this.#handleMessage(client, data.toString('utf8'))
		})
		ws.on('close', () => this.#handleDisconnect(client))
		ws.on('error', () => {})
		this.emit('connection', client)
	}

	#handleDisconnect(client) {
		this.clients.delete(client.id)
		this.#updatePeriodic()
		this.emit('disconnect', client)
	}

	// ---------------------------------------------------------------- messages
	#handleMessage(client, text) {
		const exchange = {
			clientId: client.id,
			text,
			authenticated: client.isAuthenticated,
			decoded: null,
			reply: null,
			at: Date.now(),
		}
		this.exchanges.push(exchange)
		if (this.ignoreAuthenticate && !client.isAuthenticated) return
		const message = decodeIncoming(text, this.api)
		exchange.decoded = message
		if (!message) {
			this.#replyUndecodable(exchange, client, text)
			this.emit('exchange', exchange)
			return
		}
		if (message.type === 'ping') {
			if (this.answerPings) this.#reply(exchange, client, { type: 'pong' })
			this.emit('exchange', exchange)
			return
		}
		if (!client.isAuthenticated) {
			if (message.type === 'authenticate') {
				this.#handleAuthentication(exchange, client, message.passcode)
			} else {
				this.#reply(exchange, client, {
					type: 'error',
					message: 'Authentication required',
					...(this.api >= 2 ? { code: 'authRequired', requestId: message.requestId ?? undefined } : {}),
				})
			}
			this.emit('exchange', exchange)
			return
		}
		if (!this.show) {
			this.#reply(exchange, client, { type: 'error', message: 'Server not available' })
			this.emit('exchange', exchange)
			return
		}
		const hook = this.replyHook?.(message, exchange)
		if (hook?.drop) {
			this.emit('exchange', exchange)
			return
		}
		const result = hook?.result ?? this.route(message)
		const reply =
			this.api >= 2
				? {
						type: 'commandResult',
						success: result.success,
						message: result.message ?? undefined,
						command: message.type,
						requestId: message.requestId ?? undefined,
						code: result.code ?? undefined,
						warning: result.warning ?? undefined,
					}
				: { type: 'commandResult', success: result.success, message: result.message ?? undefined }
		const answer = () => {
			this.#reply(exchange, client, reply)
			// v1: the state follows a successful command; v2: every command.
			if (result.success || this.api >= 2) this.broadcastState()
			this.emit('exchange', exchange)
		}
		if (hook?.delayMs) setTimeout(answer, hook.delayMs)
		else answer()
	}

	/** v1: one `Invalid message format` for anything. v2: the reply names what could be read of the message. */
	#replyUndecodable(exchange, client, text) {
		if (this.api < 2) {
			this.#reply(exchange, client, { type: 'error', message: 'Invalid message format' })
			return
		}
		let envelope = null
		try {
			const obj = JSON.parse(text)
			if (obj && typeof obj === 'object' && !Array.isArray(obj)) envelope = obj
		} catch {
			// not JSON
		}
		const type = typeof envelope?.type === 'string' ? envelope.type : null
		const requestId = typeof envelope?.requestId === 'string' ? envelope.requestId : undefined
		if (type === null) {
			this.#reply(exchange, client, { type: 'error', message: 'Invalid message format', code: 'badMessage' })
		} else if (!client.isAuthenticated) {
			this.#reply(exchange, client, {
				type: 'error',
				message: 'Authentication required',
				code: 'authRequired',
				requestId,
			})
		} else if (!MESSAGE_TYPES_V2.includes(type)) {
			this.#reply(exchange, client, {
				type: 'commandResult',
				success: false,
				command: type,
				requestId,
				code: 'unsupported',
				message: `This OmninoSync server (${this.show.serverVersion}) doesn't support '${type}'. Update OmninoSync.`,
			})
		} else {
			this.#reply(exchange, client, {
				type: 'commandResult',
				success: false,
				command: type,
				requestId,
				code: 'badMessage',
				message: 'Invalid message format',
			})
		}
	}

	#handleAuthentication(exchange, client, passcode) {
		const v2 = this.api >= 2
		if (this.authFailedOverride) {
			this.#reply(exchange, client, { type: 'authFailed', ...this.authFailedOverride })
			this.#closeAfterFlush(client)
			return
		}
		if (passcode === null || passcode === undefined) {
			this.#reply(exchange, client, {
				type: 'authFailed',
				message: 'Passcode required',
				...(v2 ? { code: 'missingPasscode' } : {}),
			})
			this.#closeAfterFlush(client)
			return
		}
		const a = crypto.createHash('sha256').update(passcode, 'utf8').digest()
		const b = crypto.createHash('sha256').update(this.passcode, 'utf8').digest()
		if (crypto.timingSafeEqual(a, b)) {
			client.isAuthenticated = true
			this.#reply(
				exchange,
				client,
				v2
					? {
							type: 'authSuccess',
							apiVersion: 2,
							serverVersion: this.show.serverVersion,
							role: this.show.role === 'backup' ? 'backup' : 'main',
							commands: this.handshakeCommands ? V2_COMMANDS : undefined,
							capabilities: V2_CAPABILITIES,
						}
					: { type: 'authSuccess' },
			)
			this.#sendState(client, this.getCurrentState())
			this.#updatePeriodic()
		} else {
			this.#reply(exchange, client, {
				type: 'authFailed',
				message: 'Invalid passcode',
				...(v2 ? { code: 'invalidPasscode' } : {}),
			})
			this.#closeAfterFlush(client)
		}
	}

	/** The passcode was changed in the Dashboard: every client gets authFailed passcodeChanged and is closed. */
	pushAuthFailed(
		obj = {
			message: 'The Companion passcode was changed in the OmninoSync Dashboard. Enter the new passcode.',
			code: 'passcodeChanged',
		},
	) {
		for (const c of this.clients.values()) {
			this.#send(c, { type: 'authFailed', ...obj })
			this.#closeAfterFlush(c)
		}
	}

	// The socket is closed after the last message, without a WebSocket close frame.
	#closeAfterFlush(client) {
		client.ws._socket?.end()
		setTimeout(() => client.ws.terminate(), 20)
	}

	#reply(exchange, client, obj) {
		exchange.reply = obj
		this.#send(client, obj)
	}

	#send(client, obj) {
		if (this.silent) return
		const text = typeof obj === 'string' ? obj : serverJSON(obj)
		this.sentLog.push({ clientId: client.id, text })
		if (client.ws.readyState === 1) client.ws.send(text)
	}

	#sendState(client, state) {
		if (!this.sendStates) return
		this.#send(client, this.stateTransform ? this.stateTransform(state) : state)
	}

	/** Send arbitrary text to every authenticated client (for malformed-message tests). */
	pushRaw(text, { binary = false } = {}) {
		for (const c of this.clients.values()) {
			if (c.isAuthenticated && c.ws.readyState === 1) c.ws.send(binary ? Buffer.from(text) : text, { binary })
		}
	}

	/** The commands received from authenticated clients (no pings), decoded, oldest first. */
	commandsReceived() {
		return this.exchanges.filter((e) => e.authenticated && e.decoded && e.decoded.type !== 'ping').map((e) => e.decoded)
	}

	broadcastState() {
		const state = this.getCurrentState()
		let sent = false
		for (const c of this.clients.values()) {
			if (c.isAuthenticated) {
				this.#sendState(c, state)
				sent = true
			}
		}
		if (sent) this.stateBroadcasts++
	}

	// States go out once a second while a client is authenticated.
	#updatePeriodic() {
		const has = [...this.clients.values()].some((c) => c.isAuthenticated)
		if (has && !this.broadcastTimer) {
			this.broadcastTimer = setInterval(() => this.broadcastState(), this.broadcastIntervalMs)
		} else if (!has && this.broadcastTimer) {
			this.#stopPeriodic()
		}
	}

	#stopPeriodic() {
		if (this.broadcastTimer) clearInterval(this.broadcastTimer)
		this.broadcastTimer = null
	}

	get authenticatedClientCount() {
		return [...this.clients.values()].filter((c) => c.isAuthenticated).length
	}

	// ================================================================ state
	getCurrentState() {
		const show = this.show
		const v2 = this.api >= 2
		const state = {
			type: 'stateUpdate',
			stacks: show.activeEvent ? show.stacks.map((s) => this.#stackState(s)) : [],
			modules: show.modules.map((m) => ({
				id: m.id,
				name: m.name,
				enabled: show.activeEvent ? m.enabled : false,
				available: m.usable,
				...(v2 && !m.usable ? { requiredLicence: m.requiredLicence } : {}),
			})),
			system: {
				licensesUsed: show.connectedDevices,
				licensesAvailable: show.licensesAvailable,
				connectedDevices: show.connectedDevices,
				serverVersion: show.serverVersion,
			},
			transport:
				show.control.lockedStack != null
					? { mode: 'locked', target: show.control.lockedStack, focusedStack: show.control.focusedStack ?? undefined }
					: { mode: 'following', focusedStack: show.control.focusedStack ?? undefined },
		}
		if (!v2) return state
		const reason = this.notInControlReason()
		Object.assign(state.system, {
			apiVersion: 2,
			capabilities: V2_CAPABILITIES,
			role: show.role === 'backup' ? 'backup' : 'main',
			inControl: reason === null,
			controlState:
				show.role === 'backup'
					? reason === null
						? 'inControl'
						: 'standby'
					: reason === null
						? 'inControl'
						: 'yielded',
			controlEpoch: show.controlEpoch ?? 0,
			notInControlReason: reason ?? undefined,
			globalCueBufferMs: Math.round(show.globalCueBuffer * 1000),
			autoDistribute: show.activeEvent ? show.autoDistribute : false,
		})
		const stackById = (id) => show.stacks.find((s) => s.id === id)
		if (show.control.lockedStack != null) {
			const locked = show.control.lockedStackId ? stackById(show.control.lockedStackId) : undefined
			state.transport.target = locked?.name ?? show.control.lockedStack
			state.transport.targetId = locked?.id
		}
		const focused = show.control.focusedStackId ? stackById(show.control.focusedStackId) : undefined
		if (show.control.focusedStack != null) state.transport.focusedStack = focused?.name ?? show.control.focusedStack
		state.transport.focusedStackId = focused?.id
		const groups = show.activeEvent ? (show.groups ?? []) : []
		state.groups = groups.map((g) => ({
			id: g.id,
			name: g.name,
			displayOrder: g.displayOrder,
			lockedToModule: false,
			volume: g.volume ?? undefined,
			brightness: g.brightness ?? undefined,
			muted: g.muted,
			screens: g.screens,
			connected: g.connected,
			offline: g.screens - g.connected,
			lowBattery: 0,
			identifying: g.identifying,
			blackout: g.blackout,
		}))
		// total, connected and offline count the groups' screens only; `ungrouped` is the connected screens in no group
		// (show.ungrouped, optional); `identifying` counts every screen of the event.
		const loose = show.activeEvent ? ungroupedOf(show) : ungroupedOf({})
		const total = groups.reduce((n, g) => n + g.screens, 0)
		const connected = groups.reduce((n, g) => n + g.connected, 0)
		// allMuted: at least one group with registered screens or one connected screen in no group; every group with
		// registered screens muted; every connected screen in no group under a Companion mute.
		const withScreens = groups.filter((g) => g.screens > 0)
		state.screens = {
			total,
			connected,
			offline: total - connected,
			ungrouped: loose.connected,
			lowBattery: 0,
			criticalBattery: 0,
			identifying: groups.reduce((n, g) => n + g.identifying, 0) + loose.identifying,
			allMuted:
				(withScreens.length > 0 || loose.connected > 0) &&
				withScreens.every((g) => g.muted) &&
				(loose.connected === 0 || loose.muted),
		}
		state.distribution = {
			active: false,
			files: 0,
			receiving: 0,
			waiting: 0,
			done: 0,
			failed: 0,
			total: 0,
			autoDistributeRunning: false,
		}
		if (show.activeEvent) state.operatorMenu = { ...show.operatorMenu }
		return state
	}

	#remaining(session, now) {
		if (!session.duration || session.duration <= 0 || session.startTime == null) return null
		const elapsed = (now - session.startTime) / 1000
		if (session.isLoop) return Math.max(0, session.duration - (elapsed % session.duration))
		return Math.max(0, session.duration - elapsed)
	}

	#liveSessions(stack, now) {
		// Cues that have run out (not loops) are dropped first
		for (const [id, s] of stack.sessions) {
			if (s.duration != null && s.startTime != null && !s.isLoop && (now - s.startTime) / 1000 >= s.duration) {
				stack.sessions.delete(id)
			}
		}
		return [...stack.sessions.values()]
	}

	#stackState(stack) {
		const now = Date.now()
		const sessions = this.#liveSessions(stack, now)
		let videoTimeRemaining, waitTimeRemaining, latestVideo, latestWait, videoSession, waitSession
		for (const s of sessions) {
			const remaining = this.#remaining(s, now)
			if (remaining == null) continue
			if (s.cueType === 'playback') {
				if (latestVideo == null || s.startTime > latestVideo) {
					latestVideo = s.startTime
					videoTimeRemaining = remaining
					videoSession = s
				}
			} else if (s.cueType === 'wait') {
				if (latestWait == null || s.startTime > latestWait) {
					latestWait = s.startTime
					waitTimeRemaining = remaining
					waitSession = s
				}
			}
		}
		const n = stack.cues.length
		let effectiveStandby
		if (stack.standbyIndex != null) effectiveStandby = stack.standbyIndex < n ? stack.standbyIndex : undefined
		else if (n > 0) effectiveStandby = 0
		const nextIdx = effectiveStandby == null ? undefined : effectiveStandby + 1 < n ? effectiveStandby + 1 : undefined
		const currentCue =
			stack.currentCueIndex != null && stack.currentCueIndex < n ? stack.cues[stack.currentCueIndex].name : undefined
		let standbyCue
		if (stack.standbyIndex == null) standbyCue = stack.cues[0]?.name
		else if (stack.standbyIndex >= 0 && stack.standbyIndex < n) standbyCue = stack.cues[stack.standbyIndex].name
		const nextIndexForName = (stack.standbyIndex ?? -1) + 1
		const nextCue = nextIndexForName >= 0 && nextIndexForName < n ? stack.cues[nextIndexForName].name : undefined
		const state = {
			id: stack.id,
			name: stack.name,
			currentCue,
			currentCueIndex: stack.currentCueIndex != null ? stack.currentCueIndex + 1 : undefined,
			standbyCue,
			standbyIndex: effectiveStandby != null ? effectiveStandby + 1 : undefined,
			nextCue,
			nextCueIndex: nextIdx != null ? nextIdx + 1 : undefined,
			videoTimeRemaining,
			waitTimeRemaining,
			playbackState: sessions.length > 0 ? 'playing' : 'stopped', // version 1 has no "paused"
			cues: stack.cues.map((c, i) => ({ id: c.id, position: i + 1, name: c.name, type: c.type })),
		}
		if (this.api < 2) return state
		// v2: cue ids, the paused state, the lengths of the countdowns, and the next cue even before standby has moved
		state.nextCue = nextIdx != null ? stack.cues[nextIdx].name : undefined
		state.currentCueId = currentCue !== undefined ? stack.cues[stack.currentCueIndex].id : undefined
		state.standbyCueId = effectiveStandby != null ? stack.cues[effectiveStandby].id : undefined
		state.nextCueId = nextIdx != null ? stack.cues[nextIdx].id : undefined
		state.runningCueIds = [...stack.sessions.keys()]
		state.atEnd = effectiveStandby == null && n > 0
		state.cueCount = n
		state.videoDuration = videoSession?.duration ?? undefined
		state.videoLoops = videoSession ? !!videoSession.isLoop : undefined
		state.waitDuration = waitSession?.duration ?? undefined
		if (stack.paused && sessions.length > 0) state.playbackState = 'paused'
		return state
	}

	// ================================================================ the cue stacks
	#findStack(name) {
		return this.show.stacks.find((s) => s.name === name)
	}

	#go(stack) {
		const executeIndex = stack.standbyIndex ?? 0
		if (!(executeIndex >= 0 && executeIndex < stack.cues.length)) throw new EndOfList()
		const previousCurrentIndex = stack.currentCueIndex
		stack.currentCueIndex = executeIndex
		stack.standbyIndex = executeIndex + 1
		const cue = stack.cues[executeIndex]
		if (cue.broken) {
			// The current cue as it was; standby is on the next one
			stack.currentCueIndex =
				previousCurrentIndex != null && previousCurrentIndex < stack.cues.length ? previousCurrentIndex : null
			return { success: false, message: `'${cue.name}' did not run. Content not found` }
		}
		if (CONTENT_REPLACING_TYPES.has(cue.type)) stack.sessions.clear()
		stack.paused = false
		stack.sessions.set(cue.id, { startTime: Date.now(), duration: cue.duration, cueType: cue.type, isLoop: cue.loop })
		return { success: true, message: 'Executed successfully' }
	}

	#reset(stack) {
		stack.currentCueIndex = null
		stack.standbyIndex = null
	}

	#stop(stack) {
		stack.sessions.clear()
		stack.paused = false
		this.#reset(stack)
	}

	#moveStandbyNext(stack) {
		const next = (stack.standbyIndex ?? -1) + 1
		if (next >= stack.cues.length) return null
		stack.standbyIndex = next
		return stack.cues[next]
	}

	#moveStandbyPrevious(stack) {
		const current = stack.standbyIndex
		if (current == null || current <= 0) return null
		stack.standbyIndex = current - 1
		return stack.cues[current - 1]
	}

	#jumpTo(stack, index) {
		if (!(index >= 0 && index < stack.cues.length)) return null
		stack.standbyIndex = index
		return stack.cues[index]
	}

	// ================================================================ commands
	static changesShow(type) {
		// Select, Lock and Unlock work on a server that is not in control
		return ![
			'selectStack',
			'lockTransport',
			'unlockTransport',
			'authenticate',
			'authSuccess',
			'authFailed',
			'stateUpdate',
			'error',
			'commandResult',
			'ping',
			'pong',
		].includes(type)
	}

	notInControlReason() {
		if (this.show.role === 'main' && !this.show.inControl)
			return 'Backup server is currently in control. Cue operations are disabled on the primary server.'
		if (this.show.role === 'backup' && !this.show.inControl)
			return "Backup server is in standby mode. Press 'Take Control' to enable cue operations."
		return null
	}

	route(m) {
		return this.api >= 2 ? this.#routeV2(m) : this.#routeV1(m)
	}

	#routeV1(m) {
		const ok = (message) => ({ success: true, message })
		const fail = (message) => ({ success: false, message })
		if (MockControlAPIServer.changesShow(m.type)) {
			const refusal = this.notInControlReason()
			if (refusal) return fail(refusal)
		}
		try {
			switch (m.type) {
				case 'globalGo':
					return this.#globalGo()
				case 'globalStop':
					return this.#globalStop()
				case 'globalPause':
					return ok('PAUSE executed') // as version 1 does: its state has no "paused"
				case 'globalResume':
					return ok('RESUME executed')
				case 'globalNext':
					return this.#globalStep('next')
				case 'globalPrevious':
					return this.#globalStep('previous')
				case 'globalFire':
					if (m.position == null) return fail('Position required')
					return this.#globalFire(m.position)
				case 'stackGo':
				case 'stackStop':
				case 'stackPause':
				case 'stackResume':
				case 'stackNext':
				case 'stackPrevious':
					if (m.stack == null) return fail('Stack name required')
					return this.#stackCommand(m.type.slice(5).toLowerCase(), m.stack)
				case 'stackFire':
					if (m.stack == null || m.position == null) return fail('Stack name and position required')
					return this.#stackFire(m.stack, m.position)
				case 'focusGo':
				case 'focusStop':
				case 'focusPause':
				case 'focusResume':
				case 'focusNext':
				case 'focusPrevious': {
					const focused = this.show.control.lockedStack ?? this.show.control.focusedStack
					if (focused == null) return fail('No stack focused')
					return this.#stackCommand(m.type.slice(5).toLowerCase(), focused)
				}
				case 'focusFire': {
					if (m.position == null) return fail('Position required')
					const focused = this.show.control.lockedStack ?? this.show.control.focusedStack
					if (focused == null) return fail('No stack focused')
					return this.#stackFire(focused, m.position)
				}
				case 'lockTransport':
					if (m.stack == null) return fail('Stack name required')
					this.show.control.lockedStack = m.stack // as version 1 does
					return ok(`Transport locked to ${m.stack}`)
				case 'unlockTransport':
					this.show.control.lockedStack = null
					return ok('Transport unlocked')
				case 'selectStack': {
					if (m.stack == null) return fail('Stack name required')
					const found = this.show.activeEvent ? this.#findStack(m.stack) : undefined
					this.show.control.focusedStack = m.stack // as version 1 does
					this.show.control.focusedStackId = found?.id ?? null
					return ok(`Selected stack: ${m.stack}`)
				}
				case 'moduleEnable':
				case 'moduleDisable': {
					if (m.module == null) return fail('Module name required')
					const mod = this.show.modules.find((x) => x.name === m.module)
					if (!mod) return fail(`Module not found: ${m.module}`)
					const enable = m.type === 'moduleEnable'
					if (enable && !mod.usable) {
						return fail(`NOT_LICENSED: this module needs the ${mod.requiredLicence} licence.`)
					}
					if (!this.show.activeEvent) throw new Error('No active event')
					mod.enabled = enable
					return ok(`Module ${enable ? 'enabled' : 'disabled'}: ${m.module}`)
				}
				case 'setGlobalBuffer': {
					if (m.ms == null) return fail('Milliseconds required')
					const clamped = Math.min(Math.max(m.ms, 200), 3000)
					this.show.globalCueBuffer = clamped / 1000
					return ok(`Global buffer set to ${clamped}ms`)
				}
				case 'setAutoDistribute':
					if (m.enabled == null) return fail('Enabled flag required')
					if (!this.show.activeEvent) return fail('No active event')
					this.show.autoDistribute = m.enabled
					return ok(`Auto-distribute ${m.enabled ? 'enabled' : 'disabled'}`)
				default:
					// authenticate (again), the server's own types, ping and pong
					return fail('Invalid command type')
			}
		} catch (e) {
			return fail(e.message)
		}
	}

	// ---------------------------------------------------------------- v2 commands: items by id first, a code with every refusal
	#stackV2(m) {
		if (!this.show.activeEvent) throw new Refusal('No active event', 'noActiveEvent')
		if (m.stackId != null) {
			const byId = this.show.stacks.find((s) => s.id.toLowerCase() === m.stackId.toLowerCase())
			if (byId) return byId
		}
		if (m.stack != null) {
			const named = this.show.stacks.filter((s) => s.name === m.stack)
			if (named.length === 0) throw new Refusal(`Stack not found: ${m.stack}`, 'stackNotFound')
			if (named.length > 1)
				throw new Refusal(
					`More than one cue stack is called '${m.stack}'. Rename one in the Dashboard.`,
					'ambiguousStack',
				)
			return named[0]
		}
		if (m.stackId != null) throw new Refusal(`Stack not found: ${m.stackId}`, 'stackNotFound')
		throw new Refusal('Stack name required', 'badMessage')
	}

	#focusV2() {
		// The lock first, then the selection; an id resolves by id only
		if (!this.show.activeEvent) throw new Refusal('No active event', 'noActiveEvent')
		const c = this.show.control
		const entry =
			c.lockedStack != null
				? { id: c.lockedStackId, name: c.lockedStack }
				: { id: c.focusedStackId, name: c.focusedStack }
		if (entry.id) {
			const s = this.show.stacks.find((x) => x.id === entry.id)
			if (s) return s
			throw new Refusal('No stack focused', 'noFocus')
		}
		if (entry.name != null) return this.#stackV2({ stack: entry.name })
		throw new Refusal('No stack focused', 'noFocus')
	}

	#groupsV2(m) {
		if (!this.show.activeEvent) throw new Refusal('No active event', 'noActiveEvent')
		const groups = this.show.groups ?? []
		if (m.groupId === 'all' || (m.groupId == null && m.group === 'all')) return { groups, target: 'all screens' }
		const g =
			(m.groupId != null && groups.find((x) => x.id.toLowerCase() === m.groupId.toLowerCase())) ||
			(m.group != null && groups.find((x) => x.name === m.group))
		if (g) return { groups: [g], target: g.name }
		if (m.groupId == null && m.group == null)
			throw new Refusal('Group required (use "all" for every screen)', 'badMessage')
		throw new Refusal(`Group not found: ${m.group ?? m.groupId}`, 'groupNotFound')
	}

	#routeV2(m) {
		const ok = (message, extra = {}) => ({ success: true, message, ...extra })
		if (MockControlAPIServer.changesShow(m.type)) {
			const refusal = this.notInControlReason()
			if (refusal) return { success: false, message: refusal, code: 'notInControl' }
		}
		try {
			switch (m.type) {
				case 'stackGo':
				case 'focusGo': {
					const stack = m.type === 'stackGo' ? this.#stackV2(m) : this.#focusV2()
					return this.#goV2(stack)
				}
				case 'stackFire':
				case 'focusFire': {
					const stack = m.type === 'stackFire' ? this.#stackV2(m) : this.#focusV2()
					if (m.cueId != null) {
						const index = stack.cues.findIndex((c) => c.id.toLowerCase() === m.cueId.toLowerCase())
						if (index < 0) throw new Refusal(`That cue is not in '${stack.name}'`, 'cueNotFound')
						this.#jumpTo(stack, index)
					} else {
						if (m.position == null) throw new Refusal('Position required', 'badMessage')
						if (this.#jumpTo(stack, m.position - 1) == null)
							throw new Refusal(
								`Invalid cue position: ${m.position} (${stack.name} has ${stack.cues.length} cues)`,
								'badPosition',
							)
					}
					const fired = stack.cues[stack.standbyIndex]
					const r = this.#goV2(stack)
					return r.success ? ok(`FIRE '${fired.name}' (Q${stack.cues.indexOf(fired) + 1}) on ${stack.name}`) : r
				}
				case 'stackStandby':
				case 'focusStandby': {
					const stack = m.type === 'stackStandby' ? this.#stackV2(m) : this.#focusV2()
					let index
					if (m.cueId != null) {
						index = stack.cues.findIndex((c) => c.id.toLowerCase() === m.cueId.toLowerCase())
						if (index < 0) throw new Refusal(`That cue is not in '${stack.name}'`, 'cueNotFound')
					} else if (m.position != null) {
						index = m.position - 1
						if (index < 0 || index >= stack.cues.length)
							throw new Refusal(
								`Invalid cue position: ${m.position} (${stack.name} has ${stack.cues.length} cues)`,
								'badPosition',
							)
					} else throw new Refusal('Cue number or cue id required', 'badMessage')
					this.#jumpTo(stack, index)
					return ok(`STANDBY '${stack.cues[index].name}' (Q${index + 1}) on ${stack.name}`)
				}
				case 'stackReset':
				case 'focusReset': {
					const stack = m.type === 'stackReset' ? this.#stackV2(m) : this.#focusV2()
					if (stack.sessions.size > 0 || stack.paused)
						throw new Refusal(`'${stack.name}' is playing. Stop it first, or use Set Standby.`, 'stackPlaying')
					this.#reset(stack)
					return ok(
						stack.cues.length ? `RESET ${stack.name}: cue 1 on standby` : `RESET ${stack.name}: the cue stack is empty`,
					)
				}
				case 'stackStop':
				case 'focusStop': {
					const stack = m.type === 'stackStop' ? this.#stackV2(m) : this.#focusV2()
					this.#stop(stack)
					return ok(`STOP executed on ${stack.name}`)
				}
				case 'stackPause':
				case 'focusPause':
				case 'stackResume':
				case 'focusResume': {
					const stack = m.type.startsWith('stack') ? this.#stackV2(m) : this.#focusV2()
					if (stack.sessions.size === 0) throw new Refusal(`Nothing of '${stack.name}' is playing`, 'nothingPlaying')
					const pause = m.type.endsWith('Pause')
					stack.paused = pause
					return ok(`${pause ? 'PAUSE' : 'RESUME'} executed on ${stack.name}`)
				}
				case 'stackNext':
				case 'focusNext':
				case 'stackPrevious':
				case 'focusPrevious': {
					const stack = m.type.startsWith('stack') ? this.#stackV2(m) : this.#focusV2()
					if (m.type.endsWith('Next')) {
						const cue = this.#moveStandbyNext(stack)
						if (!cue) throw new Refusal('End of cue list', 'endOfList')
						return ok(`NEXT - standby moved to ${cue.name}`)
					}
					const cue = this.#moveStandbyPrevious(stack)
					if (!cue) throw new Refusal('Beginning of cue list', 'beginningOfList')
					return ok(`PREVIOUS - standby moved to ${cue.name}`)
				}
				case 'globalPause':
				case 'globalResume': {
					const pause = m.type === 'globalPause'
					for (const s of this.show.stacks) if (s.sessions.size > 0) s.paused = pause
					return ok(pause ? 'PAUSE executed' : 'RESUME executed')
				}
				case 'globalGo': {
					const r = this.#globalGo()
					return r.message.startsWith('GO executed on 0')
						? { success: false, message: 'GO fired nothing: every cue stack is at its end', code: 'nothingFired' }
						: r
				}
				case 'lockTransport': {
					const stack = this.#stackV2(m)
					this.show.control.lockedStack = stack.name
					this.show.control.lockedStackId = stack.id
					return ok(`Transport locked to ${stack.name}`)
				}
				case 'unlockTransport':
					this.show.control.lockedStack = null
					this.show.control.lockedStackId = null
					return ok('Transport unlocked')
				case 'selectStack': {
					const stack = this.#stackV2(m)
					this.show.control.focusedStack = stack.name
					this.show.control.focusedStackId = stack.id
					return ok(`Selected stack: ${stack.name}`)
				}
				case 'moduleEnable':
				case 'moduleDisable': {
					if (m.moduleId == null && m.module == null) throw new Refusal('Module name required', 'badMessage')
					const { modules } = this.show
					const mod =
						(m.moduleId != null && modules.find((x) => x.id === m.moduleId)) || modules.find((x) => x.name === m.module)
					if (!mod) throw new Refusal(`Module not found: ${m.module ?? m.moduleId}`, 'moduleNotFound')
					const enable = m.type === 'moduleEnable'
					if (enable && !mod.usable)
						throw new Refusal(`NOT_LICENSED: this module needs the ${mod.requiredLicence} licence.`, 'notLicensed')
					mod.enabled = enable
					return ok(`Module ${enable ? 'enabled' : 'disabled'}: ${mod.name}`)
				}
				case 'setVolume':
				case 'setBrightness': {
					const { groups, target } = this.#groupsV2(m)
					if (m.level == null || m.level < 0 || m.level > 1)
						throw new Refusal('Level between 0 and 1 required', 'badMessage')
					const key = m.type === 'setVolume' ? 'volume' : 'brightness'
					for (const g of groups) g[key] = m.level
					// A level set on All screens ends the Companion mute of the screens in no group.
					if (key === 'volume' && target === 'all screens' && this.show.ungrouped) this.show.ungrouped.muted = false
					return ok(`${key === 'volume' ? 'Volume' : 'Brightness'} ${Math.round(m.level * 100)}% on ${target}`)
				}
				case 'stepVolume':
				case 'stepBrightness': {
					const { groups, target } = this.#groupsV2(m)
					if (m.delta == null || m.delta === 0 || m.delta < -1 || m.delta > 1)
						throw new Refusal('Step between -1 and 1 required', 'badMessage')
					const key = m.type === 'stepVolume' ? 'volume' : 'brightness'
					for (const g of groups) g[key] = Math.min(1, Math.max(0, (g[key] ?? 1) + m.delta))
					if (key === 'volume' && target === 'all screens' && this.show.ungrouped) this.show.ungrouped.muted = false
					return ok(
						`${key === 'volume' ? 'Volume' : 'Brightness'} ${m.delta > 0 ? '+' : ''}${Math.round(m.delta * 100)}% on ${target}`,
					)
				}
				case 'setMute': {
					const { groups, target } = this.#groupsV2(m)
					if (m.enabled == null) throw new Refusal('Mute on or off required', 'badMessage')
					// A group with no screens and no level known is left alone (nothing to put back).
					for (const g of groups) if (!(m.enabled && g.screens === 0 && g.volume == null)) g.muted = m.enabled
					// All screens: the connected screens in no group too.
					if (target === 'all screens' && this.show.ungrouped) this.show.ungrouped.muted = m.enabled
					return ok(m.enabled ? `Muted ${target}` : `Unmuted ${target}`)
				}
				case 'blackout': {
					const { groups, target } = this.#groupsV2(m)
					for (const g of groups) g.blackout = true
					return ok(`Blackout on ${target} (${m.fade ?? 2} s fade)`)
				}
				case 'identify': {
					const { groups, target } = this.#groupsV2(m)
					if (m.enabled == null) throw new Refusal('Identify on or off required', 'badMessage')
					for (const g of groups) g.identifying = m.enabled ? g.connected : 0
					// All screens: the ungrouped ones too.
					const loose = target === 'all screens' && this.show.ungrouped ? this.show.ungrouped : null
					if (loose) loose.identifying = m.enabled ? loose.connected : 0
					return ok(
						m.enabled
							? `Identify on: ${groups.reduce((n, g) => n + g.connected, 0) + (loose?.connected ?? 0)} screens in ${target}`
							: 'Identify off',
					)
				}
				case 'setOperatorMenu': {
					if (m.enabled == null) throw new Refusal('Enabled flag required', 'badMessage')
					if (!this.show.activeEvent) throw new Refusal('No active event', 'noActiveEvent')
					this.show.operatorMenu.enabled = m.enabled
					if (m.passcodeProtected != null) this.show.operatorMenu.passcodeProtected = m.passcodeProtected
					return ok(m.enabled ? 'Operator Menu on' : 'Operator Menu off')
				}
				default: {
					// the remaining v1 commands keep their v1 handling
					const r = this.#routeV1(m)
					return r.success ? r : { ...r, code: r.code ?? 'failed' }
				}
			}
		} catch (e) {
			if (e instanceof Refusal) return { success: false, message: e.message, code: e.code }
			return { success: false, message: e.message, code: 'failed' }
		}
	}

	#goV2(stack) {
		const index = stack.standbyIndex ?? 0
		let r
		try {
			r = this.#go(stack)
		} catch (e) {
			if (e instanceof EndOfList) throw new Refusal('End of cue list', 'endOfList')
			throw e
		}
		const cue = stack.cues[index]
		if (!r.success) {
			const standby =
				stack.standbyIndex != null && stack.standbyIndex < stack.cues.length ? stack.cues[stack.standbyIndex] : null
			const note = standby
				? ` Standby is now Q${stack.standbyIndex + 1} '${standby.name}'.`
				: ' The cue stack is at its end.'
			return { success: false, message: `${r.message}.${note}`, code: 'cueFailed' }
		}
		return { success: true, message: `GO '${cue.name}' on ${stack.name}` }
	}

	#needEvent() {
		return this.show.activeEvent ? null : { success: false, message: 'No active event' }
	}

	#globalGo() {
		const noEvent = this.#needEvent()
		if (noEvent) return noEvent
		let success = 0
		for (const stack of this.show.stacks) {
			try {
				this.#go(stack)
				success++
			} catch (e) {
				if (!(e instanceof EndOfList)) throw e
			}
		}
		return { success: true, message: `GO executed on ${success} stack(s)` }
	}

	#globalStop() {
		const noEvent = this.#needEvent()
		if (noEvent) return noEvent
		for (const stack of this.show.stacks) this.#stop(stack)
		return { success: true, message: 'STOP ALL executed' }
	}

	#globalStep(dir) {
		const noEvent = this.#needEvent()
		if (noEvent) return noEvent
		let n = 0
		for (const stack of this.show.stacks) {
			if ((dir === 'next' ? this.#moveStandbyNext(stack) : this.#moveStandbyPrevious(stack)) != null) n++
		}
		return {
			success: true,
			message: dir === 'next' ? `NEXT - standby moved on ${n} stack(s)` : `PREVIOUS - standby moved on ${n} stack(s)`,
		}
	}

	#globalFire(position) {
		const noEvent = this.#needEvent()
		if (noEvent) return noEvent
		let success = 0
		for (const stack of this.show.stacks) {
			if (this.#jumpTo(stack, position - 1) != null) {
				this.#go(stack)
				success++
			}
		}
		return { success: true, message: `FIRE position ${position} executed on ${success} stack(s)` }
	}

	#stackCommand(verb, name) {
		const noEvent = this.#needEvent()
		if (noEvent) return noEvent
		const stack = this.#findStack(name)
		if (!stack) return { success: false, message: `Stack not found: ${name}` }
		switch (verb) {
			case 'go': {
				try {
					const result = this.#go(stack)
					return { success: true, message: `GO executed: ${result.message}` } // as version 1 answers
				} catch (e) {
					if (e instanceof EndOfList) return { success: false, message: 'End of cue list' }
					throw e
				}
			}
			case 'stop':
				this.#stop(stack)
				return { success: true, message: `STOP executed on ${name}` }
			case 'pause':
			case 'resume':
				// "playing" = the stack has a cue running
				if (stack.sessions.size === 0) return { success: false, message: `Nothing of '${name}' is playing` }
				return { success: true, message: `${verb.toUpperCase()} executed on ${name}` }
			case 'next': {
				const cue = this.#moveStandbyNext(stack)
				return cue
					? { success: true, message: `NEXT - standby moved to ${cue.name}` }
					: { success: false, message: 'End of cue list' }
			}
			case 'previous': {
				const cue = this.#moveStandbyPrevious(stack)
				return cue
					? { success: true, message: `PREVIOUS - standby moved to ${cue.name}` }
					: { success: false, message: 'Beginning of cue list' }
			}
		}
		throw new Error(`unknown verb ${verb}`)
	}

	#stackFire(name, position) {
		const noEvent = this.#needEvent()
		if (noEvent) return noEvent
		const stack = this.#findStack(name)
		if (!stack) return { success: false, message: `Stack not found: ${name}` }
		if (this.#jumpTo(stack, position - 1) != null) {
			const result = this.#go(stack)
			return { success: true, message: `FIRE position ${position} on ${name}: ${result.message}` }
		}
		return { success: false, message: `Invalid cue position: ${position}` }
	}

	// ---------------------------------------------------------------- test helpers
	/** Make a stack look as if a cue started `secondsAgo` (for countdown tests). */
	startCue(stackName, cueIndex, secondsAgo = 0) {
		const stack = this.#findStack(stackName)
		const cue = stack.cues[cueIndex]
		stack.currentCueIndex = cueIndex
		stack.standbyIndex = cueIndex + 1
		if (CONTENT_REPLACING_TYPES.has(cue.type)) stack.sessions.clear()
		stack.sessions.set(cue.id, {
			startTime: Date.now() - secondsAgo * 1000,
			duration: cue.duration,
			cueType: cue.type,
			isLoop: cue.loop,
		})
	}
}
