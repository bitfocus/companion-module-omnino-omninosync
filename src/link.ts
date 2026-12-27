// One connection to one OmninoSync server: the socket, authentication, liveness, reconnecting, and matching replies to
// the commands that were sent.
import WebSocket from 'ws'
import type { LogLevel } from '@companion-module/base'
import { parseState, type Handshake, type ShowState } from './state.js'
import type { WireCommand } from './protocol.js'
import type { LinkRole, LinkStatus, LinkView } from './types.js'

export const HANDSHAKE_TIMEOUT_MS = 10000
/** No authSuccess or authFailed this long after the socket opened: terminate and retry. */
export const AUTH_TIMEOUT_MS = 5000
/** A probe of the socket, so that a dead one closes. Only states count as life: a pong keeps nothing alive. */
export const PING_INTERVAL_MS = 2000
export const WATCHDOG_INTERVAL_MS = 1000
/** A command with no reply this long is `no answer`. */
export const REQUEST_TIMEOUT_MS = 5000
/** Reconnect delays in seconds; the last repeats. Reset by authSuccess. */
export const BACKOFF_SECONDS: readonly number[] = [1, 2, 5]
/** The same warning is logged at most once in this long. */
export const WARN_REPEAT_MS = 60000
/** A timed-out command is remembered this long, so a late reply to it can be recognised. */
const LATE_REPLY_MEMORY_MS = 60000
const LATE_REPLY_MEMORY_MAX = 64

/** What became of one command sent on a link. */
export type LinkReply =
	| {
			kind: 'reply'
			requestId: string | null
			success: boolean
			message: string | null
			code: string | null
			warning: string | null
	  }
	/** Written to the socket, but no reply came: within 5 s ('timeout'), or before the link dropped ('lost'). */
	| { kind: 'no answer'; requestId: string; reason: 'timeout' | 'lost' }
	/** Never left the module: the link was not online. */
	| { kind: 'not sent'; requestId: null }

export type LinkAnswer = Extract<LinkReply, { kind: 'reply' }>

/** A command waiting for its reply. */
export interface PendingCommand {
	readonly requestId: string
	readonly seq: number
	readonly type: string
	readonly label: string
	readonly sentAt: number
	readonly internal: boolean
}

export interface LinkSettings {
	role: LinkRole
	host: string // '' = not configured
	port: number
	passcode: string
	/** Read at every watchdog tick, so a config change applies at once. */
	livenessSeconds: () => number
	/** The wall clock, for the times shown (lastStateAt). Default Date.now. */
	now?: () => number
	/**
	 * A monotonic clock for every duration (liveness, the late-reply memory, warning repeats), so a step of the system
	 * clock never drops the link or keeps it up. Default performance.now.
	 */
	monotonic?: () => number
}

export interface LinkHandlers {
	log(level: LogLevel, message: string): void
	/** Status, online, authentication or control changed, or a state was accepted. */
	changed(link: Link): void
	/** A state frame was accepted (after `changed`). */
	state(link: Link): void
	/** A reply came for a command that had already timed out (`no answer`). */
	lateReply(link: Link, command: PendingCommand, reply: LinkAnswer): void
}

interface Pending extends PendingCommand {
	resolve: (reply: LinkReply) => void
	timer: ReturnType<typeof setTimeout>
}

/** A timed-out command that is kept in the reply queue until its own reply comes (FIFO matching). */
interface Ghost extends PendingCommand {
	/** Monotonic. */
	timedOutAt: number
}

const ROLE_NAMES: Record<LinkRole, string> = { main: 'Primary server', backup: 'Backup server' }

export class Link {
	readonly role: LinkRole
	readonly host: string
	readonly port: number
	private readonly passcode: string
	private readonly livenessSeconds: () => number
	private readonly now: () => number
	private readonly monotonic: () => number
	private readonly handlers: LinkHandlers

	/** The link's own status, as the `*_link_status` variables show it. */
	status: LinkStatus
	/** Detail for the connection status ("connect ECONNREFUSED …", "Too many wrong passcodes; …"). */
	statusMessage = ''
	/** Set when the server refused the passcode; the link then stays down until it is rebuilt with new settings. */
	authFailure: { message: string; code: string | null } | null = null
	/** The last state this link's server sent that parseState accepted (kept while offline). */
	state: ShowState | null = null
	/** Wall-clock time of that state, for display. */
	lastStateAt: number | null = null
	serverVersion = ''

	private ws: WebSocket | null = null
	private authenticated = false
	/** Monotonic times for the liveness watchdog. */
	private authSuccessAt: number | null = null
	private stateSeenAt: number | null = null
	/** A state has been accepted on the current socket: the link is online. */
	private live = false
	private handshake: Handshake = null
	private failures = 0
	private destroyed = false
	private seq = 0
	private readonly pending = new Map<string, Pending>()
	/** Timed-out commands, oldest first. A reply without requestId belongs to the oldest of these first. */
	private ghosts: Ghost[] = []
	private readonly warned = new Map<string, number>()

	private reconnectTimer: ReturnType<typeof setTimeout> | null = null
	private authTimer: ReturnType<typeof setTimeout> | null = null
	private pingTimer: ReturnType<typeof setInterval> | null = null
	private watchdogTimer: ReturnType<typeof setInterval> | null = null

	constructor(settings: LinkSettings, handlers: LinkHandlers) {
		this.role = settings.role
		this.host = settings.host
		this.port = settings.port
		this.passcode = settings.passcode
		this.livenessSeconds = settings.livenessSeconds
		this.now = settings.now ?? Date.now
		this.monotonic = settings.monotonic ?? (() => performance.now())
		this.handlers = handlers
		this.status = this.host === '' ? 'not configured' : 'connecting'
	}

	get name(): string {
		return ROLE_NAMES[this.role]
	}

	/** Built for this server and passcode: a save that changes none of them keeps the link. */
	connectsTo(host: string, port: number, passcode: string): boolean {
		return this.host === host && this.port === port && this.passcode === passcode
	}

	/** Authenticated, and delivering states parseState accepts. */
	get online(): boolean {
		return this.live
	}

	/** In control by its last state: `inControl` true, or absent (v1, counted as in control). Null when offline. */
	get inControl(): boolean | null {
		if (!this.live || this.state === null) return null
		return this.state.system.inControl !== false
	}

	view(): LinkView {
		return {
			role: this.role,
			status: this.status,
			online: this.live,
			inControl: this.live && this.state ? this.state.system.inControl : null,
			serverVersion: this.serverVersion,
			lastStateAt: this.lastStateAt,
		}
	}

	start(): void {
		if (this.host === '' || this.destroyed) return
		this.connect()
	}

	/** Closes the socket for good and clears every timer. Pending commands become `no answer`. */
	destroy(): void {
		if (this.destroyed) return
		this.destroyed = true
		this.teardown()
		this.failPending()
	}

	/**
	 * Sends one command. Resolves with the server's reply, `no answer` (timeout or link lost; it was written and may
	 * have run), or `not sent` (the link was not online, nothing left the module). Never rejects.
	 */
	async send(command: Omit<WireCommand, 'requestId'>, label: string, internal = false): Promise<LinkReply> {
		const ws = this.ws
		if (!this.live || ws === null || ws.readyState !== WebSocket.OPEN) {
			return Promise.resolve({ kind: 'not sent', requestId: null })
		}
		const seq = ++this.seq
		const requestId = String(seq)
		return new Promise<LinkReply>((resolve) => {
			const entry: Pending = {
				requestId,
				seq,
				type: command.type,
				label,
				sentAt: this.now(),
				internal,
				resolve,
				timer: setTimeout(() => this.timeOut(requestId), REQUEST_TIMEOUT_MS),
			}
			this.pending.set(requestId, entry)
			try {
				ws.send(JSON.stringify({ ...command, requestId }))
			} catch (e) {
				clearTimeout(entry.timer)
				this.pending.delete(requestId)
				this.handlers.log('warn', `${this.name}: could not send ${command.type}: ${errorText(e)}`)
				resolve({ kind: 'not sent', requestId: null })
			}
		})
	}

	// ---------------------------------------------------------------- socket

	private connect(): void {
		if (this.destroyed) return
		const url = `ws://${this.host.includes(':') ? `[${this.host}]` : this.host}:${this.port}/control`
		this.handlers.log('debug', `${this.name}: connecting to ${url}`)
		let ws: WebSocket
		try {
			ws = new WebSocket(url, { handshakeTimeout: HANDSHAKE_TIMEOUT_MS, perMessageDeflate: false })
		} catch (e) {
			this.connectionLost(`Cannot connect to ${url}: ${errorText(e)}`)
			return
		}
		this.ws = ws
		ws.on('open', () => this.onOpen(ws))
		ws.on('message', (data: WebSocket.RawData, isBinary: boolean) => this.onMessage(ws, data, isBinary))
		ws.on('error', (err: Error) => this.onSocketEnd(ws, err.message))
		ws.on('close', () => this.onSocketEnd(ws, 'The server closed the connection'))
	}

	private onOpen(ws: WebSocket): void {
		if (ws !== this.ws) return
		this.handlers.log('debug', `${this.name}: connected, authenticating`)
		ws.send(JSON.stringify({ type: 'authenticate', passcode: this.passcode }))
		this.authTimer = setTimeout(() => {
			this.authTimer = null
			this.connectionLost(`No answer to the passcode within ${AUTH_TIMEOUT_MS / 1000} s`)
		}, AUTH_TIMEOUT_MS)
	}

	private onSocketEnd(ws: WebSocket, reason: string): void {
		if (ws !== this.ws) return
		this.connectionLost(reason)
	}

	/**
	 * The only place a socket is closed: listeners off, a no-op error listener on (terminating a socket that is still
	 * connecting makes ws emit 'error' on the next tick, which would otherwise be unhandled and end the module
	 * process), terminate, then every timer of the link cleared.
	 */
	private teardown(): void {
		const ws = this.ws
		this.ws = null
		if (ws !== null) {
			ws.removeAllListeners()
			ws.on('error', () => {})
			ws.terminate()
		}
		for (const timer of [this.reconnectTimer, this.authTimer]) if (timer !== null) clearTimeout(timer)
		for (const timer of [this.pingTimer, this.watchdogTimer]) if (timer !== null) clearInterval(timer)
		this.reconnectTimer = null
		this.authTimer = null
		this.pingTimer = null
		this.watchdogTimer = null
		this.authenticated = false
		this.authSuccessAt = null
		this.live = false
	}

	/** The socket failed, closed or went quiet: drop it, fail what was waiting, and try again after the backoff. */
	private connectionLost(reason: string, retryInSeconds?: number): void {
		if (this.destroyed) return
		const wasOnline = this.live
		this.teardown()
		this.failPending()
		const delay = retryInSeconds ?? BACKOFF_SECONDS[Math.min(this.failures, BACKOFF_SECONDS.length - 1)]
		this.failures++
		this.status = 'offline'
		this.statusMessage = reason
		if (wasOnline) this.handlers.log('warn', `${this.name}: connection lost (${reason}); retrying in ${delay} s`)
		else this.handlers.log('debug', `${this.name}: ${reason}; retrying in ${delay} s`)
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null
			this.connect()
		}, delay * 1000)
		this.handlers.changed(this)
	}

	// ---------------------------------------------------------------- frames

	private onMessage(ws: WebSocket, data: WebSocket.RawData, isBinary: boolean): void {
		if (ws !== this.ws || isBinary) return
		let message: unknown
		try {
			message = JSON.parse(rawText(data))
		} catch {
			this.warnOnce('a message from the server is not JSON')
			return
		}
		if (typeof message !== 'object' || message === null) return
		const m = message as Record<string, unknown>
		switch (m.type) {
			case 'authSuccess':
				this.onAuthSuccess(m)
				break
			case 'authFailed':
				this.onAuthFailed(m)
				break
			case 'stateUpdate':
				this.onState(m)
				break
			case 'commandResult':
				this.onReply(m, false)
				break
			case 'error':
				if (this.authenticated) this.onReply(m, true)
				else this.handlers.log('warn', `${this.name}: ${stringOr(m.message, 'error')}`)
				break
			default:
				break // pong, and anything newer
		}
	}

	private onAuthSuccess(m: Record<string, unknown>): void {
		if (this.authenticated) return
		if (this.authTimer !== null) clearTimeout(this.authTimer)
		this.authTimer = null
		this.authenticated = true
		this.authSuccessAt = this.monotonic()
		this.failures = 0
		this.authFailure = null
		this.handshake = {
			commands: Array.isArray(m.commands) ? (m.commands as string[]) : undefined,
			capabilities: Array.isArray(m.capabilities) ? (m.capabilities as string[]) : undefined,
		}
		if (typeof m.serverVersion === 'string') this.serverVersion = m.serverVersion
		this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS)
		this.watchdogTimer = setInterval(() => this.watchdog(), WATCHDOG_INTERVAL_MS)
		this.handlers.log('debug', `${this.name}: passcode accepted`)
	}

	private onAuthFailed(m: Record<string, unknown>): void {
		const message = stringOr(m.message, 'The server refused the passcode')
		const code = typeof m.code === 'string' ? m.code : null
		if (code === 'rateLimited') {
			const wait = typeof m.retryAfter === 'number' && Number.isFinite(m.retryAfter) ? Math.max(0, m.retryAfter) : 5
			const seconds = Math.ceil(wait + 1)
			this.handlers.log('warn', `${this.name}: ${message}`)
			this.connectionLost(`Too many wrong passcodes; retrying in ${seconds} s`, wait + 1)
			return
		}
		// Any other refusal stops the link until the passcode (or the server) is changed in the config.
		this.teardown()
		this.failPending()
		this.authFailure = { message, code }
		this.status = 'passcode refused'
		this.statusMessage = message
		this.handlers.log('error', `${this.name} refused the passcode: ${message}`)
		this.handlers.changed(this)
	}

	private onState(m: Record<string, unknown>): void {
		if (!this.authenticated) return
		const parsed = parseState(m, this.handshake)
		if (!parsed.ok) {
			// The previous state is kept, and lastStateAt is not stamped: a server sending only these goes offline.
			this.warnOnce(`ignored a state from the server: ${parsed.reason}`)
			return
		}
		for (const note of parsed.notes) this.warnOnce(`state from the server: ${note}`)
		const wasLive = this.live
		this.state = parsed.state
		this.lastStateAt = this.now()
		this.stateSeenAt = this.monotonic()
		this.live = true
		if (parsed.state.system.serverVersion !== '') this.serverVersion = parsed.state.system.serverVersion
		if (!wasLive) {
			this.status = 'connected'
			this.statusMessage = ''
			this.handlers.log('info', `${this.name}: connected to OmninoSync ${this.serverVersion}`.trimEnd())
		}
		this.handlers.changed(this)
		this.handlers.state(this)
	}

	private ping(): void {
		const ws = this.ws
		if (ws === null || ws.readyState !== WebSocket.OPEN) return
		try {
			ws.send(JSON.stringify({ type: 'ping' }))
		} catch {
			// the close that follows does the rest
		}
	}

	/** Liveness: measured on accepted states only, from authSuccess until the first one. */
	private watchdog(): void {
		const since = this.lastStateAtThisSocket()
		if (since === null) return
		const limitMs = Math.max(1, this.livenessSeconds()) * 1000
		if (this.monotonic() - since > limitMs) {
			this.connectionLost(`No state from the server for ${Math.round(limitMs / 1000)} s`)
			return
		}
		this.forgetOldGhosts()
	}

	/** Monotonic. */
	private lastStateAtThisSocket(): number | null {
		if (this.authSuccessAt === null) return null
		return this.live && this.stateSeenAt !== null ? Math.max(this.stateSeenAt, this.authSuccessAt) : this.authSuccessAt
	}

	// ---------------------------------------------------------------- replies

	private onReply(m: Record<string, unknown>, isError: boolean): void {
		const requestId = typeof m.requestId === 'string' ? m.requestId : null
		const reply: LinkAnswer = {
			kind: 'reply',
			requestId,
			success: !isError && m.success === true,
			message: typeof m.message === 'string' ? m.message : null,
			code: typeof m.code === 'string' ? m.code : null,
			warning: typeof m.warning === 'string' ? m.warning : null,
		}
		if (requestId !== null) {
			const entry = this.pending.get(requestId)
			if (entry) {
				this.settle(entry, reply)
				return
			}
			const ghostIndex = this.ghosts.findIndex((g) => g.requestId === requestId)
			if (ghostIndex >= 0) {
				const [ghost] = this.ghosts.splice(ghostIndex, 1)
				this.late(ghost, reply)
				return
			}
			this.handlers.log('debug', `${this.name}: a reply to no command sent on this connection (${requestId})`)
			return
		}
		// No requestId (an older server): the server answers in order, so this is the reply to the oldest command
		// still owed one. After a timeout that is the timed-out command, never a newer one.
		const ghost = this.ghosts.shift()
		if (ghost) {
			this.late(ghost, reply)
			return
		}
		const oldest = this.pending.values().next()
		if (!oldest.done) this.settle(oldest.value, reply)
	}

	private settle(entry: Pending, reply: LinkReply): void {
		clearTimeout(entry.timer)
		this.pending.delete(entry.requestId)
		entry.resolve(reply)
	}

	private timeOut(requestId: string): void {
		const entry = this.pending.get(requestId)
		if (!entry) return
		this.pending.delete(requestId)
		this.ghosts.push({ ...publicPart(entry), timedOutAt: this.monotonic() })
		if (this.ghosts.length > LATE_REPLY_MEMORY_MAX) this.ghosts.shift()
		entry.resolve({ kind: 'no answer', requestId, reason: 'timeout' })
	}

	private late(ghost: Ghost, reply: LinkAnswer): void {
		const what = reply.success ? 'OK' : 'refused'
		this.handlers.log(
			'info',
			`${this.name} answered "${ghost.label}" after it timed out: ${what}${reply.message ? `: ${reply.message}` : ''}`,
		)
		this.handlers.lateReply(this, ghost, reply)
	}

	private forgetOldGhosts(): void {
		const cutoff = this.monotonic() - LATE_REPLY_MEMORY_MS
		while (this.ghosts.length > 0 && this.ghosts[0].timedOutAt < cutoff) this.ghosts.shift()
	}

	/** Everything waiting becomes `no answer`: it was written to the socket and may have run. */
	private failPending(): void {
		const waiting = [...this.pending.values()]
		this.pending.clear()
		this.ghosts = []
		for (const entry of waiting) {
			clearTimeout(entry.timer)
			entry.resolve({ kind: 'no answer', requestId: entry.requestId, reason: 'lost' })
		}
	}

	/** Logs a warning at most once a minute for each distinct text. */
	warnOnce(text: string): void {
		const now = this.monotonic()
		const last = this.warned.get(text)
		if (last !== undefined && now - last < WARN_REPEAT_MS) return
		this.warned.set(text, now)
		if (this.warned.size > 200) {
			for (const [key, at] of this.warned) if (now - at >= WARN_REPEAT_MS) this.warned.delete(key)
		}
		this.handlers.log('warn', `${this.name}: ${text}`)
	}
}

function publicPart(entry: Pending): PendingCommand {
	return {
		requestId: entry.requestId,
		seq: entry.seq,
		type: entry.type,
		label: entry.label,
		sentAt: entry.sentAt,
		internal: entry.internal,
	}
}

function rawText(data: WebSocket.RawData): string {
	if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
	if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
	return data.toString('utf8')
}

function stringOr(value: unknown, fallback: string): string {
	return typeof value === 'string' && value !== '' ? value : fallback
}

function errorText(e: unknown): string {
	return e instanceof Error ? e.message : String(e)
}
