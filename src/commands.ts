// What the actions call (CommandsApi, types.ts), and how each press becomes a message: resolving the target in the
// show of the server commands go to, refusing here what cannot work, the GO guard, toggles, sending, and recording the
// result for the last_result variables and the Last Command Refused feedback.
import type { LogLevel } from '@companion-module/base'
import type { ModuleConfig } from './config.js'
import type { ConnectionManager, OutgoingCommand } from './connection-manager.js'
import type { Link, LinkReply, PendingCommand } from './link.js'
import type { CommandType } from './protocol.js'
import {
	allScreensMuted,
	findCue,
	findGroup,
	findModule,
	findStack,
	focusTarget,
	type GroupView,
	type ShowState,
	type StackView,
} from './state.js'
import type {
	CommandsApi,
	FocusOrStack,
	GroupTarget,
	LastResult,
	LastResultStatus,
	Mode,
	StackTarget,
} from './types.js'

/** Steps of one kind on one group within this long are summed into one message: a dial sends many. */
export const STEP_COALESCE_MS = 100

export const TEXT = {
	notConnected: 'Not connected to OmninoSync; nothing was sent',
	noAnswer: 'OmninoSync did not answer within 5 s; check the show before pressing again',
	connectionLost: 'Connection lost before OmninoSync answered; check the show before pressing again',
	staleStack: 'That cue stack is no longer in the show',
	staleGroup: 'That screen group is no longer in the show',
	staleModule: 'That module is no longer in the show',
	staleCue: 'That cue is no longer in the show',
	nothingPlaying: 'Nothing is playing',
	noEvent: 'No event is active, so there is nothing to toggle',
	mainPasscode: ' (the primary server refused the passcode)',
	/** An older server finds an item by its name alone and takes the first of that name, whichever was meant. */
	sameName: (kind: 'cue stack' | 'module', name: string) =>
		`More than one ${kind} is called '${name}', and this OmninoSync server cannot tell them apart. Rename one of them`,
} as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CommandsDeps {
	manager: ConnectionManager
	cfg: () => ModuleConfig
	log(level: LogLevel, message: string): void
	/** A result was recorded (the view's lastResult changed). */
	recorded(result: LastResult): void
	/**
	 * A monotonic clock for the GO guard and LastResult.at (the Last Command Refused window), so a step of the system
	 * clock never blocks a GO, nor keeps a refusal lit or ends it early. Default performance.now.
	 */
	now?: () => number
}

export interface Commands extends CommandsApi {
	readonly lastResult: LastResult | null
	/** Drops queued volume/brightness steps (their callers resolve) and the GO guard's memory. */
	destroy(): void
}

/**
 * What one press turns into, worked out from the routed server's show. A refusal names the command it stands for
 * (`wanted`) too: on a server that does not have it, that is the reason given, never the target. An older server does not
 * list every kind of target, so one it does not know is not gone. `unsupported`: the state lacks what the press needs.
 */
type Step =
	| { unsupported: true }
	| { refuse: string; wanted: CommandType; needs?: readonly string[] }
	| {
			command: OutgoingCommand & { type: CommandType }
			/** Capabilities the server must have, beyond knowing the command type. */
			needs?: readonly string[]
			/** GO guard scope: 'global', or the stack key `stack:<id>`. */
			guard?: string
			/** Select, Lock, Unlock: to every online link. */
			all?: boolean
	  }

type StackFields = { stackId?: string; stack?: string }
type GroupFields = { groupId?: string; group?: string }

type ResolvedStack =
	| { kind: 'global' }
	| { kind: 'focus'; stack: StackView | null }
	| { kind: 'stack'; stack: StackView | null; ref: string; fields: StackFields }
	| { refuse: string }

type ResolvedGroups = { fields: GroupFields; groups: readonly GroupView[] | null; ref: string } | { refuse: string }

interface QueuedStep {
	kind: 'volume' | 'brightness'
	group: GroupTarget
	delta: number
	fade: number | null
	label: string
	timer: ReturnType<typeof setTimeout>
	waiters: (() => void)[]
}

export function createCommands(deps: CommandsDeps): Commands {
	const now = deps.now ?? (() => performance.now())
	const guardTimes = new Map<string, number>()
	const queuedSteps = new Map<string, QueuedStep>()
	let lastResult: LastResult | null = null
	/** The link and requestId of the command the last result came from: a late reply still corrects it. */
	let lastSent: { link: Link; requestId: string } | null = null

	// ------------------------------------------------------------ recording

	const record = (
		label: string,
		status: LastResultStatus,
		message: string,
		code: string | null,
		quiet = false,
	): void => {
		lastResult = { command: label, status, message, code, at: now() }
		if (!quiet) {
			if (status === 'ok') deps.log('info', `${label}: ${message}`)
			else deps.log('warn', `${label}: ${message} (${code ?? status})`)
		}
		deps.recorded(lastResult)
	}

	const recordReply = (label: string, link: Link, reply: LinkReply, quiet = false): void => {
		if (reply.kind === 'not sent') {
			lastSent = null
			record(label, 'not sent', TEXT.notConnected, null, quiet)
			return
		}
		lastSent = reply.requestId !== null ? { link, requestId: reply.requestId } : null
		if (reply.kind === 'no answer') {
			record(label, 'no answer', reply.reason === 'timeout' ? TEXT.noAnswer : TEXT.connectionLost, null, quiet)
			return
		}
		if (reply.success) {
			const message = reply.message ?? 'Done'
			if (reply.warning !== null || reply.code === 'partial') {
				const text = reply.warning !== null ? `${message}; ${reply.warning}` : message
				record(label, 'warning', text, reply.code, quiet)
			} else {
				record(label, 'ok', message, null, quiet)
			}
			return
		}
		let message = reply.message ?? 'Refused by OmninoSync'
		if (reply.code === 'notInControl' && deps.manager.link('main')?.authFailure) message += TEXT.mainPasscode
		record(label, reply.code === 'unsupported' ? 'not supported' : 'refused', message, reply.code, quiet)
	}

	/** A reply to a command that had become `no answer`: it replaces the last result only if that is still this one. */
	deps.manager.lateReply = (link: Link, command: PendingCommand, reply) => {
		if (lastSent !== null && lastSent.link === link && lastSent.requestId === command.requestId) {
			recordReply(command.label, link, reply)
		}
	}

	/** Whether the server has the command, and what else it takes. */
	const can = (state: ShowState, step: Exclude<Step, { unsupported: true }>): boolean =>
		state.commands.has('refuse' in step ? step.wanted : step.command.type) &&
		(step.needs ?? []).every((c) => state.capabilities.has(c))

	/** The server lacks the command, or what the press needs to know. */
	const unsupported = (label: string): void => {
		const version = deps.manager.state.system.serverVersion || deps.manager.routed?.serverVersion || 'an older version'
		lastSent = null
		record(
			label,
			'not supported',
			`"${label}" needs a newer OmninoSync server (this one is ${version}). Update OmninoSync.`,
			null,
		)
	}

	// ------------------------------------------------------------ GO guard

	/** Stack scope: blocked by its own key or 'global'. Global: blocked by any key. */
	const guardBlocks = (scope: string): boolean => {
		const window = deps.cfg().goGuardMs
		if (window <= 0) return false
		const t = now()
		for (const [key, at] of guardTimes) if (t - at >= window) guardTimes.delete(key)
		if (scope === 'global') return guardTimes.size > 0
		return guardTimes.has(scope) || guardTimes.has('global')
	}

	// ------------------------------------------------------------ from a press to its result

	const run = async (label: string, plan: (state: ShowState) => Step): Promise<void> => {
		try {
			const link = deps.manager.routed
			if (link === null || !link.online) {
				lastSent = null
				record(label, 'not sent', TEXT.notConnected, null)
				return
			}
			const state = deps.manager.state
			const step = plan(state)
			if ('unsupported' in step || !can(state, step)) {
				unsupported(label)
				return
			}
			if ('refuse' in step) {
				lastSent = null
				record(label, 'refused', step.refuse, null)
				return
			}
			if (step.guard !== undefined) {
				if (guardBlocks(step.guard)) {
					lastSent = null
					record(label, 'refused', `GO ignored: pressed again within ${deps.cfg().goGuardMs} ms`, null)
					return
				}
				if (deps.cfg().goGuardMs > 0) guardTimes.set(step.guard, now())
			}
			const reply = await (step.all
				? deps.manager.sendAll(step.command, label)
				: deps.manager.sendShow(step.command, label))
			recordReply(label, link, reply)
		} catch (e) {
			deps.log('error', `${label}: ${e instanceof Error ? e.message : String(e)}`)
		}
	}

	// ------------------------------------------------------------ resolving targets

	/**
	 * Whether the name would reach the wrong item: the server takes no ids (`capability`), and more than one item has
	 * the name. Composed and decomposed accents are one name to the server.
	 */
	const ambiguous = (
		state: ShowState,
		capability: 'stackId' | 'moduleId',
		items: readonly { name: string }[],
		name: string,
	): boolean =>
		!state.capabilities.has(capability) &&
		items.filter((item) => item.name.normalize('NFC') === name.normalize('NFC')).length > 1

	const resolveStack = (state: ShowState, target: StackTarget): ResolvedStack => {
		if (target === 'global') return { kind: 'global' }
		if (target === 'focus') {
			const stack = focusTarget(state)
			const { mode, lockedStack, selectedStack } = state.transport
			// Locked or selected, an older server keeps the stack in focus by its name
			const name = stack?.name ?? (mode === 'locked' ? (lockedStack ?? selectedStack) : selectedStack)
			if (name !== null && ambiguous(state, 'stackId', state.stacks, name)) {
				return { refuse: TEXT.sameName('cue stack', name) }
			}
			return { kind: 'focus', stack }
		}
		return resolveNamedStack(state, target.stack)
	}

	const resolveNamedStack = (state: ShowState, value: unknown): ResolvedStack => {
		const ref = optionText(value)
		const stack = findStack(state, ref)
		const name = stack?.name ?? ref
		if (ambiguous(state, 'stackId', state.stacks, name)) return { refuse: TEXT.sameName('cue stack', name) }
		if (stack) return { kind: 'stack', stack, ref, fields: { stackId: stack.id, stack: stack.name } }
		// Sent as a name, an id that is gone would be refused with "Stack not found: 8F2A…", which tells nobody anything.
		if (UUID.test(ref)) return { refuse: TEXT.staleStack }
		return { kind: 'stack', stack: null, ref, fields: { stack: ref } }
	}

	const resolveGroups = (state: ShowState, value: GroupTarget): ResolvedGroups => {
		const ref = optionText(value)
		if (ref === 'all') return { fields: { groupId: 'all', group: 'all' }, groups: state.groups, ref }
		const group = findGroup(state, ref)
		if (group) return { fields: { groupId: group.id, group: group.name }, groups: [group], ref }
		if (UUID.test(ref)) return { refuse: TEXT.staleGroup }
		return { fields: { group: ref }, groups: null, ref }
	}

	/** The GO guard key of a resolved stack target. */
	const guardScope = (r: ResolvedStack): string => {
		if ('refuse' in r || r.kind === 'global') return 'global'
		if (r.kind === 'focus') return r.stack ? `stack:${r.stack.id}` : 'stack:(focus)'
		return r.stack ? `stack:${r.stack.id}` : `stack:(name)${r.ref}`
	}

	/** A plain stack-scoped command: global*, focus* or stack* with the stack's id and name. */
	const stackCommand = (
		state: ShowState,
		target: StackTarget,
		types: { global: CommandType; focus: CommandType; stack: CommandType },
		extra: Partial<OutgoingCommand> = {},
		guarded = false,
	): Step => {
		const r = resolveStack(state, target)
		if ('refuse' in r) return { ...r, wanted: types.stack }
		const type = r.kind === 'global' ? types.global : r.kind === 'focus' ? types.focus : types.stack
		const fields = r.kind === 'stack' ? r.fields : {}
		return {
			command: { type, ...fields, ...extra },
			...(guarded ? { guard: guardScope(r) } : {}),
		}
	}

	// ------------------------------------------------------------ toggles

	const pauseToggle = (state: ShowState, target: StackTarget): Step => {
		// A version 1 server never reports "paused", so the toggle could never resume.
		const needs = ['pausedState']
		const r = resolveStack(state, target)
		if ('refuse' in r) return { ...r, wanted: 'stackPause', needs }
		if (r.kind === 'global') {
			if (state.stacks.some((s) => s.playbackState === 'playing')) return { command: { type: 'globalPause' }, needs }
			if (state.stacks.some((s) => s.playbackState === 'paused')) return { command: { type: 'globalResume' }, needs }
			return { refuse: TEXT.nothingPlaying, wanted: 'globalPause', needs }
		}
		const stack = r.stack
		if (stack === null) {
			return r.kind === 'focus'
				? { refuse: 'No stack focused', wanted: 'focusPause', needs }
				: { refuse: `Stack not found: ${r.ref}`, wanted: 'stackPause', needs }
		}
		const pause = stack.playbackState === 'playing'
		const type = r.kind === 'focus' ? (pause ? 'focusPause' : 'focusResume') : pause ? 'stackPause' : 'stackResume'
		if (stack.playbackState === 'stopped') {
			return { refuse: `Nothing of '${stack.label}' is playing`, wanted: type, needs }
		}
		return { command: { type, ...(r.kind === 'stack' ? r.fields : {}) }, needs }
	}

	const groupToggle = (
		state: ShowState,
		group: GroupTarget,
		mode: Mode,
		type: 'setMute' | 'identify',
		isOn: (groups: readonly GroupView[], all: boolean) => boolean,
	): Step => {
		const r = resolveGroups(state, group)
		if ('refuse' in r) return { ...r, wanted: type }
		let enabled: boolean
		if (mode === 'toggle') {
			if (r.groups === null) return { refuse: `Group not found: ${r.ref}`, wanted: type }
			enabled = !isOn(r.groups, r.fields.groupId === 'all')
		} else {
			enabled = mode === 'on'
		}
		return { command: { type, ...r.fields, enabled } }
	}

	// ------------------------------------------------------------ volume/brightness steps

	const flushStep = async (key: string): Promise<void> => {
		const queued = queuedSteps.get(key)
		if (!queued) return
		queuedSteps.delete(key)
		const delta = Math.round(Math.min(1, Math.max(-1, queued.delta)) * 1e6) / 1e6
		try {
			if (delta !== 0) {
				await run(queued.label, (state) => {
					const type = queued.kind === 'volume' ? 'stepVolume' : 'stepBrightness'
					const r = resolveGroups(state, queued.group)
					if ('refuse' in r) return { ...r, wanted: type }
					return {
						command: {
							type,
							...r.fields,
							delta,
							...(queued.fade !== null ? { fade: queued.fade } : {}),
						},
					}
				})
			}
		} finally {
			for (const done of queued.waiters) done()
		}
	}

	// ------------------------------------------------------------ the API

	return {
		get lastResult(): LastResult | null {
			return lastResult
		},

		destroy(): void {
			for (const queued of queuedSteps.values()) {
				clearTimeout(queued.timer)
				for (const done of queued.waiters) done()
			}
			queuedSteps.clear()
			guardTimes.clear()
		},

		go: async (target, label) =>
			run(label, (s) => stackCommand(s, target, { global: 'globalGo', focus: 'focusGo', stack: 'stackGo' }, {}, true)),
		stop: async (target, label) =>
			run(label, (s) => stackCommand(s, target, { global: 'globalStop', focus: 'focusStop', stack: 'stackStop' })),
		pause: async (target, label) =>
			run(label, (s) => stackCommand(s, target, { global: 'globalPause', focus: 'focusPause', stack: 'stackPause' })),
		resume: async (target, label) =>
			run(label, (s) =>
				stackCommand(s, target, { global: 'globalResume', focus: 'focusResume', stack: 'stackResume' }),
			),
		togglePause: async (target, label) => run(label, (s) => pauseToggle(s, target)),
		next: async (target, label) =>
			run(label, (s) => stackCommand(s, target, { global: 'globalNext', focus: 'focusNext', stack: 'stackNext' })),
		previous: async (target, label) =>
			run(label, (s) =>
				stackCommand(s, target, { global: 'globalPrevious', focus: 'focusPrevious', stack: 'stackPrevious' }),
			),
		fire: async (target, position, label) =>
			run(label, (s) =>
				stackCommand(
					s,
					target,
					{ global: 'globalFire', focus: 'focusFire', stack: 'stackFire' },
					{ position: Math.round(position) },
					true,
				),
			),
		fireCue: async (cueId, label) =>
			run(label, (s) => {
				const found = findCue(s, cueId)
				if (!found) return { refuse: TEXT.staleCue, wanted: 'stackFire', needs: ['cueId'] }
				return {
					command: { type: 'stackFire', stackId: found.stack.id, stack: found.stack.name, cueId },
					needs: ['cueId'],
					guard: `stack:${found.stack.id}`,
				}
			}),
		standby: async (target: FocusOrStack, position, label) =>
			run(label, (s) => {
				const r = target === 'focus' ? resolveStack(s, 'focus') : resolveNamedStack(s, target.stack)
				if ('refuse' in r) return { ...r, wanted: 'stackStandby' }
				const fields = r.kind === 'stack' ? r.fields : {}
				return {
					command: {
						type: r.kind === 'stack' ? 'stackStandby' : 'focusStandby',
						...fields,
						position: Math.round(position),
					},
				}
			}),
		standbyCue: async (cueId, label) =>
			run(label, (s) => {
				const found = findCue(s, cueId)
				if (!found) return { refuse: TEXT.staleCue, wanted: 'stackStandby', needs: ['cueId'] }
				return {
					command: { type: 'stackStandby', stackId: found.stack.id, stack: found.stack.name, cueId },
					needs: ['cueId'],
				}
			}),
		reset: async (target: FocusOrStack, label) =>
			run(label, (s) => {
				const r = target === 'focus' ? resolveStack(s, 'focus') : resolveNamedStack(s, target.stack)
				if ('refuse' in r) return { ...r, wanted: 'stackReset' }
				return r.kind === 'stack'
					? { command: { type: 'stackReset', ...r.fields } }
					: { command: { type: 'focusReset' } }
			}),
		lock: async (stack, label) =>
			run(label, (s) => {
				const r = resolveNamedStack(s, stack)
				if ('refuse' in r) return { ...r, wanted: 'lockTransport' }
				return { command: { type: 'lockTransport', ...(r.kind === 'stack' ? r.fields : {}) }, all: true }
			}),
		unlock: async (label) => run(label, () => ({ command: { type: 'unlockTransport' }, all: true })),
		select: async (stack, label) =>
			run(label, (s) => {
				const r = resolveNamedStack(s, stack)
				if ('refuse' in r) return { ...r, wanted: 'selectStack' }
				return { command: { type: 'selectStack', ...(r.kind === 'stack' ? r.fields : {}) }, all: true }
			}),
		moduleSet: async (module, mode, label) =>
			run(label, (s) => {
				const ref = optionText(module)
				const m = findModule(s, ref)
				const wanted = mode === 'disable' ? 'moduleDisable' : 'moduleEnable'
				// If the server does not list its modules, nothing says that this one is gone
				if (!m && UUID.test(ref)) return s.modulesKnown ? { refuse: TEXT.staleModule, wanted } : { unsupported: true }
				const name = m?.name ?? ref
				if (ambiguous(s, 'moduleId', s.modules, name)) return { refuse: TEXT.sameName('module', name), wanted }
				const fields = m ? { moduleId: m.id, module: m.name } : { module: ref }
				let enable: boolean
				if (mode === 'toggle') {
					if (!m) return { refuse: `Module not found: ${ref}`, wanted }
					enable = !m.enabled
				} else {
					enable = mode === 'enable'
				}
				return { command: { type: enable ? 'moduleEnable' : 'moduleDisable', ...fields } }
			}),
		setGlobalBuffer: async (ms, label) =>
			run(label, () => ({ command: { type: 'setGlobalBuffer', ms: Math.round(ms) } })),
		setAutoDistribute: async (mode, label) =>
			run(label, (s) => {
				let enabled: boolean
				if (mode === 'toggle') {
					if (s.system.autoDistribute === null) return { unsupported: true }
					enabled = !s.system.autoDistribute
				} else {
					enabled = mode === 'on'
				}
				return { command: { type: 'setAutoDistribute', enabled } }
			}),
		setOperatorMenu: async (mode, passcode, label) =>
			run(label, (s) => {
				let enabled: boolean
				if (mode === 'toggle') {
					if (s.operatorMenu === null) return { refuse: TEXT.noEvent, wanted: 'setOperatorMenu' }
					enabled = !s.operatorMenu.enabled
				} else {
					enabled = mode === 'on'
				}
				// Passcode protection is asked for only when turning the menu on: turning it off must never be refused
				// for want of a passcode (passcodeNeeded).
				return {
					command: {
						type: 'setOperatorMenu',
						enabled,
						...(passcode === 'on' && enabled ? { passcodeProtected: true } : {}),
					},
				}
			}),
		setLevel: async (kind, group, level, fade, label) =>
			run(label, (s) => {
				const type = kind === 'volume' ? 'setVolume' : 'setBrightness'
				const r = resolveGroups(s, group)
				if ('refuse' in r) return { ...r, wanted: type }
				return {
					command: {
						type,
						...r.fields,
						level,
						...(fade !== null ? { fade } : {}),
					},
				}
			}),
		stepLevel: async (kind, group, delta, fade, label) =>
			new Promise<void>((resolve) => {
				const key = `${kind}\u0000${optionText(group)}`
				let queued = queuedSteps.get(key)
				if (!queued) {
					const created: QueuedStep = {
						kind,
						group,
						delta: 0,
						fade,
						label,
						waiters: [],
						timer: setTimeout(() => void flushStep(key), STEP_COALESCE_MS),
					}
					queuedSteps.set(key, created)
					queued = created
				}
				queued.delta += Number.isFinite(delta) ? delta : 0
				queued.fade = fade
				queued.label = label
				queued.waiters.push(resolve)
			}),
		mute: async (group, mode, label) =>
			run(label, (s) =>
				groupToggle(s, group, mode, 'setMute', (gs, all) =>
					// All screens: as the Screens Muted feedback reads it, so a lit Mute All key unmutes.
					all ? allScreensMuted(s) : gs.length > 0 && gs.every((g) => g.muted),
				),
			),
		blackout: async (group, fade, label) =>
			run(label, (s) => {
				const r = resolveGroups(s, group)
				if ('refuse' in r) return { ...r, wanted: 'blackout' }
				return { command: { type: 'blackout', ...r.fields, fade } }
			}),
		identify: async (group, mode, label) =>
			run(label, (s) =>
				groupToggle(s, group, mode, 'identify', (gs, all) =>
					// All screens: the event's count, ungrouped screens included, as the screens_identifying feedback reads it.
					all && s.screens !== null ? s.screens.identifying > 0 : gs.some((g) => g.identifying > 0),
				),
			),
		unsupported,
		refuse(label: string, message: string): void {
			lastSent = null
			record(label, 'refused', message, null)
		},
		notSent(label: string): void {
			lastSent = null
			record(label, 'not sent', TEXT.notConnected, null)
		},
	}
}

/** An option value as text: stored options may be numbers or missing. */
function optionText(value: unknown): string {
	if (typeof value === 'string') return value
	if (typeof value === 'number' && Number.isFinite(value)) return String(value)
	return ''
}
