// A fake ModuleContext (src/types.ts) for driving the surface files in dist/ directly: no Companion, no server.
//
//   const { ctx, calls, refusals, logs, ui } = makeContext({ state: makeState({ stacks: [...] }), online: true })
//   await getActionDefinitions(ctx).stack_go.callback({ options: { stack: id } }, actionContext())
//   assert.deepEqual(calls, [{ method: 'go', args: [{ stack: id }, 'Cue Stack GO (Main)'] }])
//
// makeContext(opts), every field optional:
//   state         ShowState (default emptyState())
//   online        true        configured   true
//   cfg           merged over normalizeConfig({ host: '10.0.0.1' }), so a partial config is enough
//   links         default: one main link matching online/configured and the state's inControl/serverVersion
//   controlling   default: 'main' when online and state.system.inControl !== false, else null
//   conflict      false       lastResult   null
//   now           default: Date.now() at each view()
//   monotonicNow  default: performance.now() at each view() (the clock of lastResult.at)
//   blinkOn       true
//   lastStateAt   default: now when online, else null
//   offlineSince  default: null when online, else now
//   pageStart     { [stackId]: 0-based first row }, read by ctx.ui.cuePageStart(stack) (default 0)
// An explicit null is kept (it is not replaced by the default).
//
// It returns { ctx, calls, refusals, logs, ui, options, refreshes }:
//   ctx.view()               a View built from the options as they are now (`options` may be changed between calls)
//   ctx.commands.<method>()  pushes { method, args } to `calls` and resolves
//   ctx.commands.refuse()    pushes { method: 'refuse', args } to `calls` and { label, message } to `refusals`
//   ctx.commands.notSent()   pushes { method: 'notSent', args } to `calls`; ctx.commands.unsupported() likewise
//   ctx.ui.movePage() / ctx.ui.notePagePress()   push { method, args } to `ui`
//   ctx.log(level, message)  pushes { level, message } to `logs`
//   ctx.refresh()            counted: read `refreshes`
import assert from 'node:assert/strict'
import { distUrl } from './paths.mjs'

const { emptyState } = await import(distUrl('state.js'))
const { normalizeConfig } = await import(distUrl('config.js'))

// CommandsApi (src/types.ts), apart from refuse, notSent and unsupported. A method that is not here is not a function on the fake, so a
// surface file calling a misspelt command fails the test.
const COMMAND_METHODS = [
	'go',
	'stop',
	'pause',
	'resume',
	'togglePause',
	'next',
	'previous',
	'fire',
	'fireCue',
	'standby',
	'standbyCue',
	'reset',
	'lock',
	'unlock',
	'select',
	'moduleSet',
	'setGlobalBuffer',
	'setAutoDistribute',
	'setOperatorMenu',
	'setLevel',
	'stepLevel',
	'mute',
	'blackout',
	'identify',
]

const given = (value, fallback) => (value !== undefined ? value : fallback)

export function makeContext(opts = {}) {
	const options = { ...opts }
	if (options.state === undefined) options.state = emptyState()

	const calls = []
	const refusals = []
	const logs = []
	const ui = []
	let refreshes = 0

	const view = () => {
		const o = options
		const state = o.state
		const online = given(o.online, true)
		const configured = given(o.configured, true)
		const now = given(o.now, Date.now())
		const lastStateAt = given(o.lastStateAt, online ? now : null)
		return {
			state,
			online,
			configured,
			blinkOn: given(o.blinkOn, true),
			now,
			monotonicNow: given(o.monotonicNow, performance.now()),
			lastStateAt,
			offlineSince: given(o.offlineSince, online ? null : now),
			lastResult: given(o.lastResult, null),
			links: given(o.links, [
				{
					role: 'main',
					status: !configured ? 'not configured' : online ? 'connected' : 'offline',
					online,
					inControl: state.system.inControl,
					serverVersion: state.system.serverVersion,
					lastStateAt,
				},
			]),
			controlling: given(o.controlling, online && state.system.inControl !== false ? 'main' : null),
			conflict: given(o.conflict, false),
			cfg: normalizeConfig({ host: '10.0.0.1', ...(o.cfg ?? {}) }),
		}
	}

	const commands = {}
	for (const method of COMMAND_METHODS) {
		commands[method] = async (...args) => {
			calls.push({ method, args })
		}
	}
	commands.refuse = (label, message) => {
		calls.push({ method: 'refuse', args: [label, message] })
		refusals.push({ label, message })
	}
	for (const method of ['notSent', 'unsupported']) {
		commands[method] = (label) => {
			calls.push({ method, args: [label] })
		}
	}

	const ctx = {
		view,
		commands,
		ui: {
			cuePageStart: (stack) => options.pageStart?.[stack.id] ?? 0,
			movePage: (stackId, direction) => {
				ui.push({ method: 'movePage', args: [stackId, direction] })
			},
			notePagePress: (stackId) => {
				ui.push({ method: 'notePagePress', args: [stackId] })
			},
		},
		refresh: () => {
			refreshes++
		},
		log: (level, message) => {
			logs.push({ level, message })
		},
	}

	return {
		ctx,
		calls,
		refusals,
		logs,
		ui,
		options,
		get refreshes() {
			return refreshes
		},
	}
}

/**
 * A ShowState: emptyState() with the given fields, from a server that lists its groups and modules (`groupsKnown`,
 * `modulesKnown`) unless the fields say otherwise. `system` and `transport` are merged over the empty ones, so
 * `makeState({ system: { inControl: false } })` keeps the other defaults; `commands` and `capabilities` may be given
 * as arrays or Sets.
 */
export function makeState(partial = {}) {
	const base = emptyState()
	const { system, transport, commands, capabilities, ...rest } = partial
	return {
		...base,
		groupsKnown: true,
		modulesKnown: true,
		...rest,
		system: { ...base.system, ...(system ?? {}) },
		transport: { ...base.transport, ...(transport ?? {}) },
		commands: commands === undefined ? base.commands : new Set(commands),
		capabilities: capabilities === undefined ? base.capabilities : new Set(capabilities),
	}
}

/** The second argument of an action callback: the module leaves the variables in its options to Companion (filledIn). */
export const actionContext = () => ({
	parseVariablesInString: () => assert.fail('the module does not parse its options itself'),
})

/**
 * An action's options as Companion hands them to a callback, from version 4.1 on: each `$(connection:variable)` in a text
 * is filled in from `vars`, and reads `$NA` when there is no such variable.
 */
export const filledIn = (options, vars = {}) =>
	Object.fromEntries(
		Object.entries(options).map(([id, value]) => [
			id,
			typeof value === 'string' ? value.replace(/\$\(([^)]+)\)/g, (_, k) => String(vars[k] ?? '$NA')) : value,
		]),
	)
