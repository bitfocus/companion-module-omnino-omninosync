// The main and backup links, which one commands go to, and keeping the other server's focus and lock the same.
import type { LogLevel } from '@companion-module/base'
import type { ModuleConfig, ModuleSecrets } from './config.js'
import { Link, WARN_REPEAT_MS, type LinkAnswer, type LinkReply, type PendingCommand } from './link.js'
import type { WireCommand } from './protocol.js'
import { emptyState, type ShowState } from './state.js'
import type { LinkRole, LinkView } from './types.js'

/** A link's transport is re-sent to match the routed link's at most this often (a refusing server is not hammered). */
export const MIRROR_INTERVAL_MS = 3000

export type OutgoingCommand = Omit<WireCommand, 'requestId'>

export interface ManagerOptions {
	log(level: LogLevel, message: string): void
	/**
	 * Anything the view depends on changed: a link's status, the routing, or the routed link's state. Not called for
	 * a state of a link commands do not go to that changes none of these.
	 */
	changed(): void
	livenessSeconds: () => number
	/** The wall clock, for the times shown (lastStateAt, offlineSince). Default Date.now. */
	now?: () => number
	/** A monotonic clock for durations (mirror interval, liveness, warning repeats). Default performance.now. */
	monotonic?: () => number
}

/** What one link connects to. */
interface LinkSpec {
	host: string
	port: number
	passcode: string
}

/** A reply that came after its command had timed out, for the command layer to record if it is still the latest. */
export type LateReplyHandler = (link: Link, command: PendingCommand, reply: LinkAnswer) => void

export class ConnectionManager {
	private readonly opts: ManagerOptions
	private readonly now: () => number
	private readonly monotonic: () => number
	/** Where the log last said that commands go. The first server gets no such line: its link says that it is connected. */
	private saidGoTo: string | null = null
	private main: Link | null = null
	private backup: Link | null = null
	private mainHost = ''
	private routedLink: Link | null = null
	private conflictFlag = false
	/** The state shown: the routed link's last accepted state, kept while every link is offline. */
	private shownState: ShowState = emptyState()
	private shownStateAt: number | null = null
	private offlineAt: number | null
	/**
	 * The last link commands were routed to while it was in control, its last state, and when (monotonic): the
	 * reference for a failover. A standby link routed only because nothing else was online (a backup that connected
	 * first) is never the reference: its focus would overwrite the main's. It is good only for the switch it is for:
	 * within the failover window of that time, and never across a save that changed the links.
	 */
	private lastRouted: { link: Link; state: ShowState; at: number } | null = null
	/** What the view showed when `changed` was last called: the next call comes when any of it changes. */
	private shownKey: readonly unknown[] = []
	/** The config of the last configure(), for retryRefused(). */
	private config: { cfg: ModuleConfig; secrets: ModuleSecrets } | null = null
	private readonly mirroredAt = new Map<LinkRole, number>()
	private readonly warned = new Map<string, number>()
	lateReply: LateReplyHandler = () => {}

	constructor(opts: ManagerOptions) {
		this.opts = opts
		this.now = opts.now ?? Date.now
		this.monotonic = opts.monotonic ?? (() => performance.now())
		this.offlineAt = this.now()
	}

	// ---------------------------------------------------------------- links

	/**
	 * Connects to the servers in the config, link by link: a link whose server, port and passcode are unchanged is
	 * kept, unless a passcode refusal stopped it (saving the config retries it); only a changed one is rebuilt.
	 * Without a main passcode no link is built: nothing could authenticate, and the server would count the refusal.
	 */
	configure(cfg: ModuleConfig, secrets: ModuleSecrets): void {
		this.config = { cfg, secrets }
		if (cfg.host !== this.mainHost) {
			// Another server: its show is not this one.
			this.shownState = emptyState()
			this.shownStateAt = null
			this.mainHost = cfg.host
		}
		const passcode = secrets?.passcode ?? ''
		const backupPasscode = secrets?.backupPasscode ? secrets.backupPasscode : passcode
		const complete = passcode !== ''
		const started: Link[] = []
		const before = [this.main, this.backup]
		this.main = this.place('main', complete ? { host: cfg.host, port: cfg.port, passcode } : null, started)
		this.backup = this.place(
			'backup',
			complete && cfg.backupHost !== ''
				? { host: cfg.backupHost, port: cfg.backupPort, passcode: backupPasscode }
				: null,
			started,
		)
		// Links added, replaced or dropped: the next switch is not a failover from the old reference (a backup added
		// after the main died must keep the focus chosen on it). An unchanged routed link sets it again below.
		if (this.main !== before[0] || this.backup !== before[1]) this.lastRouted = null
		for (const link of started) link.start()
		this.recompute()
	}

	/** Saving the config again retries every link a passcode refusal stopped; healthy links are left alone. */
	retryRefused(): void {
		if (this.config === null || !this.links().some((l) => l.authFailure !== null)) return
		this.configure(this.config.cfg, this.config.secrets)
	}

	destroy(): void {
		for (const link of this.links()) this.drop(link)
		this.main = null
		this.backup = null
		this.config = null
	}

	/** The link for `role` after a save: the current one if it still fits `spec`, else a new one (in `started`). */
	private place(role: LinkRole, spec: LinkSpec | null, started: Link[]): Link | null {
		const current = this.link(role)
		if (current !== null && spec !== null && current.authFailure === null) {
			if (current.connectsTo(spec.host, spec.port, spec.passcode)) return current
		}
		if (current !== null) this.drop(current)
		if (spec === null) return null
		const link = this.makeLink(role, spec.host, spec.port, spec.passcode)
		started.push(link)
		return link
	}

	/** Closes a link and forgets what referred to it. */
	private drop(link: Link): void {
		link.destroy()
		if (this.routedLink === link) this.routedLink = null
		if (this.lastRouted?.link === link) this.lastRouted = null
		this.mirroredAt.delete(link.role)
		if (this.routedLink === null && this.offlineAt === null) this.offlineAt = this.now()
	}

	private makeLink(role: LinkRole, host: string, port: number, passcode: string): Link {
		return new Link(
			{
				role,
				host,
				port,
				passcode,
				livenessSeconds: this.opts.livenessSeconds,
				now: this.now,
				monotonic: this.monotonic,
			},
			{
				log: (level, message) => this.opts.log(level, message),
				changed: (link) => {
					if (this.isCurrent(link)) this.recompute()
				},
				state: (link) => {
					if (this.isCurrent(link)) this.mirror()
				},
				lateReply: (link, command, reply) => this.onLateReply(link, command, reply),
			},
		)
	}

	private isCurrent(link: Link): boolean {
		return link === this.main || link === this.backup
	}

	links(): Link[] {
		return [this.main, this.backup].filter((l): l is Link => l !== null)
	}

	link(role: LinkRole): Link | null {
		return role === 'main' ? this.main : this.backup
	}

	linkViews(): LinkView[] {
		return this.links().map((l) => l.view())
	}

	// ---------------------------------------------------------------- routing

	get routed(): Link | null {
		return this.routedLink
	}

	/** The routed link is online (it is null otherwise). */
	get online(): boolean {
		return this.routedLink !== null
	}

	get conflict(): boolean {
		return this.conflictFlag
	}

	/** The role of the routed link when it is in control, else null. */
	get controlling(): LinkRole | null {
		const r = this.routedLink
		return r !== null && r.inControl === true ? r.role : null
	}

	get state(): ShowState {
		return this.shownState
	}

	get lastStateAt(): number | null {
		return this.shownStateAt
	}

	get offlineSince(): number | null {
		return this.offlineAt
	}

	/**
	 * Among the online links, those in control (inControl true, or absent on a v1 server). One: that link. Two: the
	 * higher controlEpoch, the main on a tie or a missing epoch; a conflict only when both say inControl explicitly.
	 * None: the main if online, else the backup; the server then refuses with its own reason.
	 */
	private recompute(): void {
		const online = this.links().filter((l) => l.online)
		const inControl = online.filter((l) => l.inControl === true)
		let routed: Link | null
		let conflict = false
		if (inControl.length === 1) {
			routed = inControl[0]
		} else if (inControl.length >= 2) {
			const main = inControl.find((l) => l.role === 'main') ?? inControl[0]
			const backup = inControl.find((l) => l !== main) ?? null
			const me = main.state?.system.controlEpoch ?? null
			const be = backup?.state?.system.controlEpoch ?? null
			routed = backup !== null && me !== null && be !== null && be > me ? backup : main
			conflict = inControl.every((l) => l.state?.system.inControl === true)
		} else {
			routed = online.find((l) => l.role === 'main') ?? online[0] ?? null
		}

		if (routed !== null) {
			const goTo = `${routed.name.toLowerCase()} (${routed.inControl === true ? 'in control' : 'not in control'})`
			if (this.saidGoTo !== null && this.saidGoTo !== goTo) this.opts.log('info', `Commands go to the ${goTo}`)
			this.saidGoTo = goTo
		}
		if (routed !== this.routedLink) {
			this.routedLink = routed
			const previous = this.lastRouted
			if (routed !== null && previous !== null && previous.link !== routed) {
				if (this.monotonic() - previous.at <= this.failoverWindowMs()) {
					this.failover(routed, previous.state)
				} else {
					// Not a failover: commands went nowhere for longer than a dead server takes to be noticed, and
					// what was chosen on this server meanwhile stands.
					this.opts.log('debug', `${previous.link.name}: its focus is too old to copy; it is not sent`)
					this.lastRouted = null
				}
			}
		}
		this.conflictFlag = conflict
		if (routed !== null && routed.state !== null) {
			this.shownState = routed.state
			this.shownStateAt = routed.lastStateAt
			if (routed.inControl === true) this.lastRouted = { link: routed, state: routed.state, at: this.monotonic() }
			this.offlineAt = null
		} else if (this.offlineAt === null) {
			this.offlineAt = this.now()
		}
		const key = [
			routed,
			conflict,
			this.controlling,
			this.shownState,
			...this.links().flatMap((l) => [l, l.status, l.statusMessage, l.online, l.view().inControl]),
		]
		if (key.length === this.shownKey.length && key.every((k, i) => k === this.shownKey[i])) return
		this.shownKey = key
		this.opts.changed()
	}

	/**
	 * How long after the reference's last in-control state a switch still counts as a failover from it: a server that
	 * dies silently is noticed after livenessSeconds (checked every second), and one mirror interval more covers the
	 * other link's reconnection. Longer, and commands went nowhere: the focus chosen on the new server stands.
	 */
	private failoverWindowMs(): number {
		return Math.max(1, this.opts.livenessSeconds()) * 1000 + MIRROR_INTERVAL_MS
	}

	/**
	 * Commands switched to another link: the focus and lock of the server they went to before are put on it now,
	 * once, so a Focus command acts on the stack the operator was looking at. A focus or lock chosen on the server in
	 * control after this wins: nothing is put back later.
	 */
	private failover(link: Link, reference: ShowState): void {
		if (link.state === null) return
		for (const m of transportDifference(reference, link.state)) this.sendInternal(link, m, 'focus after failover')
	}

	// ---------------------------------------------------------------- sending

	/** A show command: to the routed link only, never resent to the other server, where it might fire a second time. */
	async sendShow(command: OutgoingCommand, label: string): Promise<LinkReply> {
		const link = this.routedLink
		if (link === null || !link.online) return Promise.resolve({ kind: 'not sent', requestId: null })
		return link.send(command, label)
	}

	/** Select, Lock and Unlock: to every online link. The routed link's reply is the one reported. */
	async sendAll(command: OutgoingCommand, label: string): Promise<LinkReply> {
		const routed = this.routedLink
		if (routed === null || !routed.online) return Promise.resolve({ kind: 'not sent', requestId: null })
		for (const other of this.links()) {
			if (other === routed || !other.online) continue
			// It gets the same message now; no need to mirror the routed link's next state onto it as well.
			this.mirroredAt.set(other.role, this.monotonic())
			void other.send(command, label, true).then((reply) => {
				if (reply.kind === 'reply' && !reply.success) {
					this.opts.log('debug', `${other.name}: ${label}: ${reply.message ?? 'refused'}`)
				}
			})
		}
		return routed.send(command, label)
	}

	private onLateReply(link: Link, command: PendingCommand, reply: LinkAnswer): void {
		if (!command.internal) this.lateReply(link, command, reply)
	}

	// ---------------------------------------------------------------- mirroring focus and lock

	/** After any accepted state: bring every other online link's focus and lock into line with the routed link's. */
	private mirror(): void {
		const reference = this.routedLink
		if (reference === null || reference.state === null) return
		for (const other of this.links()) {
			if (other === reference || !other.online || other.state === null) continue
			const messages = transportDifference(reference.state, other.state)
			if (messages.length === 0) continue
			const last = this.mirroredAt.get(other.role)
			if (last !== undefined && this.monotonic() - last < MIRROR_INTERVAL_MS) continue
			this.mirroredAt.set(other.role, this.monotonic())
			for (const m of messages) this.sendInternal(other, m, `focus from the ${reference.role} server`)
		}
	}

	/** An internal message: logged at debug, never recorded as the last result; a refusal warned once a minute. */
	private sendInternal(link: Link, command: OutgoingCommand, why: string): void {
		const stack = command.stack !== undefined ? ` '${command.stack}'` : ''
		this.opts.log('debug', `${link.name}: ${command.type}${stack} (${why})`)
		void link.send(command, `Copy ${why}`, true).then((reply) => {
			if (reply.kind === 'reply' && !reply.success) {
				this.warnOnce(`${link.name} refused ${command.type} (${why}): ${reply.message ?? 'no reason given'}`)
			}
		})
	}

	private warnOnce(text: string): void {
		const now = this.monotonic()
		const last = this.warned.get(text)
		if (last !== undefined && now - last < WARN_REPEAT_MS) return
		this.warned.set(text, now)
		this.opts.log('warn', text)
	}
}

interface StackRef {
	id: string | null
	name: string | null
}

/**
 * The messages that make `target`'s focus and lock match `reference`'s: `unlockTransport` or `lockTransport`, then
 * `selectStack`, each only when that part differs. A stack is compared by id when the target's show has a stack with
 * the reference's id, else by name (a backup whose ids differ is not re-sent the same focus every 3 s).
 */
export function transportDifference(reference: ShowState, target: ShowState): OutgoingCommand[] {
	const out: OutgoingCommand[] = []
	const ref = reference.transport
	const tgt = target.transport
	const refLock = ref.mode === 'locked' ? withName(reference, { id: ref.lockedStackId, name: ref.lockedStack }) : null
	const tgtLock = tgt.mode === 'locked' ? { id: tgt.lockedStackId, name: tgt.lockedStack } : null
	if (refLock === null) {
		if (tgtLock !== null) out.push({ type: 'unlockTransport' })
	} else if (refLock.id !== null || refLock.name !== null) {
		if (tgtLock === null || !sameStack(refLock, tgtLock, target))
			out.push({ type: 'lockTransport', ...fields(refLock) })
	}
	const refSel = withName(reference, { id: ref.selectedStackId, name: ref.selectedStack })
	if (refSel.id !== null || refSel.name !== null) {
		if (!sameStack(refSel, { id: tgt.selectedStackId, name: tgt.selectedStack }, target)) {
			out.push({ type: 'selectStack', ...fields(refSel) })
		}
	}
	return out
}

/** The stack's current name from the reference's own show when it has the id. */
function withName(state: ShowState, ref: StackRef): StackRef {
	if (ref.id === null) return ref
	const stack = state.stacks.find((s) => s.id === ref.id)
	return stack ? { id: ref.id, name: stack.name } : ref
}

function sameStack(ref: StackRef, other: StackRef, target: ShowState): boolean {
	if (ref.id !== null) {
		const there = target.stacks.find((s) => s.id === ref.id)
		if (there) return other.id !== null ? other.id === ref.id : other.name === there.name
	}
	return ref.name !== null && other.name === ref.name
}

function fields(ref: StackRef): { stackId?: string; stack?: string } {
	const out: { stackId?: string; stack?: string } = {}
	if (ref.id !== null) out.stackId = ref.id
	if (ref.name !== null) out.stack = ref.name
	return out
}
