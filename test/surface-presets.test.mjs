// The presets, and what HELP.md says about them. Drives dist/presets.js through the fake ModuleContext. How their texts
// look on a key is checked in surface-labels.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { MODULE_DIR, distUrl } from './lib/paths.mjs'
import { actionContext, makeContext, makeState } from './lib/fake-context.mjs'
import { drawnStyle } from './lib/drawn.mjs'

const { getPresetDefinitions } = await import(distUrl('presets.js'))
const { getActionDefinitions } = await import(distUrl('actions.js'))
const { getFeedbackDefinitions } = await import(distUrl('feedbacks.js'))
const { V1_COMMANDS, CAPABILITY_COMMANDS } = await import(distUrl('protocol.js'))
const { parseState } = await import(distUrl('state.js'))
const { computeVariableValues } = await import(distUrl('variables.js'))
const { combineRgb } = await import('@companion-module/base')

// ---------------------------------------------------------------------------------------------------------------
// A small v2 show (views as parseState builds them)

const MAIN = '8F2A1C00-0000-4000-8000-000000000001'
const BAR = '8F2A1C00-0000-4000-8000-000000000002'
const C = (n) => `C0000000-0000-4000-8000-00000000000${n}`
const G1 = '6A000000-0000-4000-8000-000000000001'
const M1 = '3B000000-0000-4000-8000-000000000001'
const M2 = '3B000000-0000-4000-8000-000000000002'
const CAPABILITIES = [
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
const V2_COMMANDS = [...V1_COMMANDS, ...Object.values(CAPABILITY_COMMANDS).flat()]

const cue = (id, position, name, type = 'playback') => ({ id, position, name, type, label: `Q${position}: ${name}` })
const stack = (p) => ({
	key: p.name,
	label: p.name,
	currentCue: null,
	currentCueIndex: null,
	currentCueId: null,
	standbyCue: null,
	standbyIndex: null,
	standbyCueId: null,
	nextCue: null,
	nextCueIndex: null,
	nextCueId: null,
	runningCueIds: [],
	atEnd: false,
	cueCount: p.cues?.length ?? 0,
	cuesTruncated: false,
	videoTimeRemaining: null,
	videoDuration: null,
	videoLoops: false,
	waitTimeRemaining: null,
	waitDuration: null,
	playbackState: 'stopped',
	cues: [],
	...p,
})
const group = (p) => ({
	key: p.name,
	label: p.name,
	colour: null,
	lockedStackId: null,
	lockedToModule: false,
	volume: null,
	brightness: null,
	muted: false,
	reportedVolume: null,
	reportedBrightness: null,
	screens: 0,
	connected: 0,
	offline: 0,
	lowestBattery: null,
	lowBattery: 0,
	identifying: 0,
	showing: null,
	blackout: false,
	...p,
})
const manyCues = Array.from({ length: 70 }, (_, i) =>
	cue(`D${String(i).padStart(7, '0')}-0000-4000-8000-000000000000`, i + 1, `Cue ${i + 1}`),
)
const stacks = [
	stack({
		id: MAIN,
		name: 'Main',
		cues: [cue(C(1), 1, 'Walk-in'), cue(C(2), 2, 'Keynote'), cue(C(3), 3, 'Awards', 'image')],
		standbyCue: 'Walk-in',
		standbyIndex: 1,
		standbyCueId: C(1),
	}),
	stack({ id: BAR, name: 'Bar', cues: manyCues }),
]
const groups = [group({ id: G1, name: 'Tables', volume: 0.6 })]
const modules = [
	{
		id: M1,
		name: 'Live Poll',
		key: 'Live_Poll',
		label: 'Live Poll',
		enabled: true,
		available: true,
		requiredLicence: null,
	},
	{
		id: M2,
		name: 'Locked Module',
		key: 'Locked_Module',
		label: 'Locked Module',
		enabled: false,
		available: false,
		requiredLicence: 'Example',
	},
]
const v2 = (over = {}) =>
	makeState({
		stacks,
		groups,
		modules,
		system: { inControl: true, apiVersion: 2 },
		commands: V2_COMMANDS,
		capabilities: CAPABILITIES,
		...over,
	})
// A v1 server: V1_COMMANDS, no capabilities, no groups (it sends none)
const v1 = () => makeState({ stacks, modules: modules.map((m) => ({ ...m, requiredLicence: null })) })

const presetsFor = (state, cfg) => getPresetDefinitions(makeContext({ state, cfg }).ctx)
/** Every action of a preset: on press, on release, rotations and delayed steps. */
const actionsOf = (preset) =>
	preset.steps.flatMap((step) =>
		Object.values(step).flatMap((x) => (Array.isArray(x) ? x : Array.isArray(x?.actions) ? x.actions : [])),
	)

// ---------------------------------------------------------------------------------------------------------------

test('the preset categories', () => {
	const presets = presetsFor(v2())
	const categories = new Set(Object.values(presets).map((p) => p.category))
	assert.deepEqual([...categories].sort(), [
		'Cue List Pages',
		'Cue Stack (Focused)',
		'Cue Stack Focus Lock',
		'Cue Stack: Bar',
		'Cue Stack: Main',
		'Cues: Bar',
		'Cues: Main',
		'Global',
		'Modules',
		'Screens',
		'Stream Deck+ Dials',
		'System Status',
	])
})

test('preset ids use server ids', () => {
	const presets = presetsFor(v2())
	for (const id of [`stack_${MAIN}_go`, `cue_${C(2)}`, `group_${G1}_vol_up`, `module_${M1}_toggle`, `lock_${BAR}`]) {
		assert.ok(presets[id], id)
	}
	assert.equal(presets[`module_${M2}_toggle`], undefined, 'only available modules get a toggle')
})

test('every preset uses only defined actions and feedbacks, with option ids they know', () => {
	const ctx = makeContext({ state: v2() }).ctx
	const actions = getActionDefinitions(ctx)
	const feedbacks = getFeedbackDefinitions(ctx)
	for (const [id, preset] of Object.entries(presetsFor(v2()))) {
		assert.equal(preset.type, 'button', id)
		for (const a of actionsOf(preset)) {
			assert.ok(actions[a.actionId], `${id}: ${a.actionId}`)
			const known = actions[a.actionId].options.map((o) => o.id)
			for (const key of Object.keys(a.options)) assert.ok(known.includes(key), `${id}: ${a.actionId}.${key}`)
		}
		for (const f of preset.feedbacks) {
			assert.ok(feedbacks[f.feedbackId], `${id}: ${f.feedbackId}`)
			const known = feedbacks[f.feedbackId].options.map((o) => o.id)
			for (const key of Object.keys(f.options)) assert.ok(known.includes(key), `${id}: ${f.feedbackId}.${key}`)
		}
	}
})

test('Hold GO is a 1000 ms runWhileHeld step with nothing on press; Hold STOP 500 ms', () => {
	const presets = presetsFor(v2())
	const go = presets.global_go_hold
	assert.equal(go.name, 'Hold GO')
	assert.deepEqual(go.steps[0].down, [])
	assert.deepEqual(go.steps[0][1000], {
		options: { runWhileHeld: true },
		actions: [{ actionId: 'global_go', options: {} }],
	})
	const stop = presets.global_stop_hold
	assert.deepEqual(stop.steps[0].down, [])
	assert.deepEqual(stop.steps[0][500].options, { runWhileHeld: true })
	assert.equal(stop.steps[0][500].actions[0].actionId, 'global_stop')
	// The instant GO stays next to it
	assert.deepEqual(presets.global_go.steps[0].down, [{ actionId: 'global_go', options: {} }])
})

test('dial presets rotate, and every dial push is a 500 ms runWhileHeld step with nothing on press', () => {
	const presets = presetsFor(v2())
	const dials = Object.entries(presets).filter(([, p]) => p.category === 'Stream Deck+ Dials')
	assert.ok(dials.length >= 5)
	for (const [id, preset] of dials) {
		assert.equal(preset.options?.rotaryActions, true, id)
		const [step] = preset.steps
		assert.deepEqual(step.down, [], id)
		assert.deepEqual(step.up, [], id)
		assert.ok(step.rotate_left.length > 0 && step.rotate_right.length > 0, id)
		const delayed = Object.keys(step).filter((k) => /^\d+$/.test(k))
		assert.ok(
			delayed.every((k) => k === '500'),
			`${id}: ${delayed}`,
		)
		if (step[500]) assert.deepEqual(step[500].options, { runWhileHeld: true }, id)
	}
	const push = (id) => presets[id].steps[0][500].actions.map((a) => [a.actionId, a.options])
	assert.deepEqual(push('dial_focus_standby'), [['focus_go', {}]])
	assert.deepEqual(push(`dial_stack_${MAIN}_standby`), [['stack_go', { stack: MAIN }]])
	assert.deepEqual(push(`dial_group_${G1}_volume`), [['volume_mute', { group: G1, mode: 'toggle' }]])
	assert.deepEqual(push('dial_all_volume'), [['volume_mute', { group: 'all', mode: 'toggle' }]])
	assert.equal(presets.dial_all_brightness.steps[0][500], undefined, 'Brightness All has no push action')
	const turn = presets[`dial_group_${G1}_volume`].steps[0]
	assert.deepEqual(turn.rotate_left, [{ actionId: 'volume_step', options: { group: G1, step: -5, fade: 0 } }])
	assert.deepEqual(turn.rotate_right, [{ actionId: 'volume_step', options: { group: G1, step: 5, fade: 0 } }])
	assert.ok(presets[`dial_group_${G1}_volume`].feedbacks.some((f) => f.feedbackId === 'level_bar'))
})

test('every Blackout, Mute All screens, Unmute All screens, Identify All screens and the Auto-Distribute tile are 1 s holds; per-group Mute and Identify are a single press', () => {
	const presets = presetsFor(v2())
	const held = {
		group_all_blackout: { actionId: 'blackout', options: { group: 'all', fade: 2 } },
		[`group_${G1}_blackout`]: { actionId: 'blackout', options: { group: G1, fade: 2 } },
		group_all_mute: { actionId: 'volume_mute', options: { group: 'all', mode: 'toggle' } },
		group_all_unmute: { actionId: 'volume_mute', options: { group: 'all', mode: 'off' } },
		group_all_identify: { actionId: 'identify', options: { group: 'all', mode: 'toggle' } },
		status_auto_distribute: { actionId: 'set_auto_distribute', options: { mode: 'toggle', enabled: false } },
	}
	for (const [id, action] of Object.entries(held)) {
		const [step] = presets[id].steps
		assert.deepEqual(step.down, [], `${id}: nothing on press`)
		assert.deepEqual(step.up, [], id)
		assert.deepEqual(step[1000], { options: { runWhileHeld: true }, actions: [action] }, id)
		assert.match(presets[id].name, /\(hold 1 s\)$/, id)
		assert.match(presets[id].style.text, /\(hold\)$/, id)
	}
	// A show with one group: its Blackout is the whole room, and is held like Blackout All
	const one = presetsFor(v2({ groups: [group({ id: G1, name: 'Main Room' })] }))
	assert.deepEqual(one[`group_${G1}_blackout`].steps[0].down, [])
	assert.ok(one[`group_${G1}_blackout`].steps[0][1000])
	// Per-group Mute and Identify stay instant
	for (const id of [`group_${G1}_mute`, `group_${G1}_identify`]) {
		const [step] = presets[id].steps
		assert.equal(step.down.length, 1, id)
		assert.deepEqual(
			Object.keys(step).filter((k) => /^\d+$/.test(k)),
			[],
			id,
		)
	}
	// No other Screens or System Status preset acts on a single press on the whole room: neither a mute nor an unmute
	// of every screen (an unmute puts every screen back to its level at once, with no fade)
	for (const [id, preset] of Object.entries(presets)) {
		if (preset.category !== 'Screens' && preset.category !== 'System Status') continue
		for (const a of preset.steps[0]?.down ?? []) {
			assert.ok(!['blackout', 'set_auto_distribute'].includes(a.actionId), `${id} acts on press`)
			if (a.actionId === 'volume_mute') {
				assert.notEqual(a.options.group, 'all', `${id} mutes or unmutes every screen on press`)
			}
		}
	}
	assert.ok(presets.operator_menu_toggle)
})

test('All screens has the held Mute toggle and, next to it, an Unmute held 1 s as well; in a show with no groups too', () => {
	for (const state of [v2(), v2({ groups: [] })]) {
		const presets = presetsFor(state)
		const ids = Object.keys(presets)
		const unmute = presets.group_all_unmute
		assert.ok(unmute, 'All screens: Unmute')
		assert.equal(unmute.category, 'Screens')
		assert.equal(unmute.name, 'All screens: Unmute (hold 1 s)')
		assert.equal(unmute.style.text, 'UNMUTE\\nAll screens\\n(hold)')
		// Every screen back to its level at once is a whole-room change: a brush of the key does nothing
		assert.deepEqual(unmute.steps, [
			{
				down: [],
				up: [],
				1000: {
					options: { runWhileHeld: true },
					actions: [{ actionId: 'volume_mute', options: { group: 'all', mode: 'off' } }],
				},
			},
		])
		assert.equal(ids.indexOf('group_all_unmute'), ids.indexOf('group_all_mute') + 1, 'next to Mute All')
		assert.deepEqual(presets.group_all_mute.steps[0][1000].actions, [
			{ actionId: 'volume_mute', options: { group: 'all', mode: 'toggle' } },
		])
	}
	// A group's Mute is its own toggle: no separate Unmute per group
	assert.equal(presetsFor(v2())[`group_${G1}_unmute`], undefined)
	// It needs what Mute needs
	assert.equal(presetsFor(v1()).group_all_unmute, undefined)
})

test('both Set First Cue presets use *_standby with position "1"; no preset resets', () => {
	const presets = presetsFor(v2())
	assert.deepEqual(actionsOf(presets.focus_set_first_cue), [{ actionId: 'focus_standby', options: { position: '1' } }])
	for (const s of [MAIN, BAR]) {
		assert.equal(presets[`stack_${s}_set_first_cue`].name, 'Set First Cue')
		assert.deepEqual(actionsOf(presets[`stack_${s}_set_first_cue`]), [
			{ actionId: 'stack_standby', options: { stack: s, position: '1' } },
		])
	}
	const all = Object.values(presets).flatMap(actionsOf)
	assert.ok(!all.some((a) => /_reset$/.test(a.actionId)))
})

test('cue-list slot presets arm the cue (mode standby); no slot preset fires', () => {
	const presets = presetsFor(v2(), { cueListPageSize: 4 })
	const slots = Object.values(presets)
		.flatMap(actionsOf)
		.filter((a) => a.actionId === 'cue_slot')
	assert.equal(slots.length, 4 * 3, 'focus + 2 stacks, 4 slots each')
	assert.ok(slots.every((a) => a.options.mode === 'standby'))
	assert.equal(presets[`stack_${MAIN}_slot_3`].name, 'Main Slot 3')
	assert.equal(presets[`stack_${MAIN}_slot_3`].category, 'Cue List Pages')
	assert.ok(presets.focus_page_next && presets.focus_page_previous)
	assert.ok(presets.focus_slot_1.feedbacks.every((f) => f.feedbackId === 'cue_slot_state'))
})

test('the Cues category holds the first 64 cues of each stack, by id', () => {
	const presets = presetsFor(v2())
	const bar = Object.entries(presets).filter(([, p]) => p.category === 'Cues: Bar')
	assert.equal(bar.length, 64)
	const main = presets[`cue_${C(3)}`]
	assert.deepEqual(actionsOf(main), [{ actionId: 'stack_go_cue', options: { cue: C(3) } }])
	assert.deepEqual(
		main.feedbacks.map((f) => [f.feedbackId, f.options.state ?? null]),
		[
			['cue_label', null],
			['cue_state', 'standby'],
			['cue_state', 'running'],
		],
	)
	// The text it is dragged in with is the one cue_label then keeps up to date
	for (const state of [v2(), v2({ stacks: v2().stacks.slice(0, 1) })]) {
		const preset = presetsFor(state)[`cue_${C(3)}`]
		const [label] = preset.feedbacks
		const drawn = getFeedbackDefinitions(makeContext({ state }).ctx).cue_label.callback({
			...{ id: 'f', controlId: 'c', type: 'advanced' },
			...{ feedbackId: label.feedbackId, options: label.options },
		})
		assert.equal(preset.style.text, drawn.text.replaceAll('\n', '\\n'))
		assert.match(preset.style.text, state.stacks.length > 1 ? /^GO Q3\\nMain\\n/ : /^GO Q3\\n(?!Main)/)
	}
})

test('each stack has Lock and Select presets with their feedbacks', () => {
	const presets = presetsFor(v2())
	for (const s of [MAIN, BAR]) {
		const lock = presets[`stack_${s}_lock`]
		const select = presets[`stack_${s}_select`]
		assert.deepEqual(actionsOf(lock), [{ actionId: 'lock_transport', options: { stack: s } }])
		assert.deepEqual(
			lock.feedbacks.map((f) => f.feedbackId),
			['stack_locked', 'stack_text_stale'],
		)
		assert.deepEqual(actionsOf(select), [{ actionId: 'select_stack', options: { stack: s } }])
		assert.deepEqual(
			select.feedbacks.map((f) => f.feedbackId),
			['stack_focused', 'stack_text_stale'],
		)
	}
	// The same against a v1 server: lock and select are v1 commands
	const old = presetsFor(v1())
	assert.ok(old[`stack_${MAIN}_lock`] && old[`stack_${MAIN}_select`] && old[`lock_${MAIN}`])
})

test('against a v1 server no preset needs what it lacks', () => {
	const presets = presetsFor(v1())
	const ids = Object.keys(presets)
	const all = Object.values(presets).flatMap(actionsOf)
	assert.ok(!all.some((a) => /pause_toggle$/.test(a.actionId)), 'no Pause/Resume toggle')
	assert.ok(!all.some((a) => /_standby(_cue)?$/.test(a.actionId)), 'no Set First Cue / standby')
	assert.ok(!Object.values(presets).some((p) => p.category === 'Screens'), 'no Screens')
	assert.ok(!Object.values(presets).some((p) => p.category.startsWith('Cues: ')), 'no Cues')
	assert.ok(!Object.values(presets).some((p) => p.category === 'Cue List Pages'), 'no cue-list pages')
	assert.equal(presets.status_distribution, undefined, 'no Distribution')
	assert.equal(presets.status_in_control, undefined)
	assert.equal(presets.status_auto_distribute, undefined)
	assert.equal(presets.status_global_buffer, undefined)
	assert.ok(!Object.values(presets).some((p) => p.feedbacks.some((f) => f.feedbackId === 'countdown_bar')))
	// What a v1 server can do is still offered
	for (const id of [
		'global_go',
		'global_go_hold',
		'global_pause',
		'focus_go',
		'focus_stop',
		`stack_${MAIN}_go`,
		'focus_unlock',
		'status_connection',
		'dial_focus_standby',
		`module_${M1}_toggle`,
	]) {
		assert.ok(ids.includes(id), id)
	}
	// Every command a v1 preset sends is a v1 command
	const actions = getActionDefinitions(makeContext({ state: v1() }).ctx)
	for (const a of all) assert.ok(actions[a.actionId], a.actionId)
})

test('a v2 server without one capability loses only the presets that need it', () => {
	const without = (cap) => presetsFor(v2({ capabilities: CAPABILITIES.filter((c) => c !== cap) }))
	assert.equal(without('pausedState').global_pause_toggle, undefined)
	assert.ok(without('pausedState').global_pause)
	assert.equal(without('control').status_in_control, undefined)
	assert.ok(without('levels')[`group_${G1}_blackout`])
	assert.equal(without('levels')[`group_${G1}_vol_up`], undefined)
	// The countdown bar decorates the GO key; without countdown totals the key stays, without the bar
	const go = without('countdownTotals').focus_go
	assert.ok(go)
	assert.ok(!go.feedbacks.some((f) => f.feedbackId === 'countdown_bar'))
	assert.ok(presetsFor(v2()).focus_go.feedbacks.some((f) => f.feedbackId === 'countdown_bar'))
	// A missing command list (but the capability) is covered by parseState; a missing command here drops the preset
	assert.equal(
		presetsFor(v2({ commands: V2_COMMANDS.filter((c) => c !== 'stackStandby') }))[`stack_${MAIN}_set_first_cue`],
		undefined,
	)
})

test('the focused GO shows the standby cue and warns of the countdown', () => {
	const go = presetsFor(v2()).focus_go
	assert.match(go.style.text, /\$\(omninosync:focus_standby_cue\)/)
	assert.deepEqual(
		go.feedbacks.map((f) => [f.feedbackId, f.options.seconds ?? null]),
		[
			['standby_ready', null],
			['countdown_below', 30],
			['countdown_ending', 10],
			['countdown_bar', null],
		],
	)
	assert.deepEqual(actionsOf(go), [{ actionId: 'focus_go', options: {} }])
})

test('Go Cue Number presets, focused and per stack, start with an empty cue number: unedited, they refuse instead of firing row 1', async () => {
	const presets = presetsFor(v2())
	const focus = presets.focus_go_cue_number
	assert.equal(focus.category, 'Cue Stack (Focused)')
	assert.equal(focus.name, 'Go Cue Number')
	assert.equal(focus.style.text, 'GO\\nCUE #')
	assert.deepEqual(actionsOf(focus), [{ actionId: 'focus_fire', options: { position: '' } }])
	for (const [s, name] of [
		[MAIN, 'Main'],
		[BAR, 'Bar'],
	]) {
		const preset = presets[`stack_${s}_go_cue_number`]
		assert.equal(preset.name, 'Go Cue Number')
		assert.equal(preset.style.text, `GO CUE #\\n${name}`, 'the per-stack key names its stack')
		assert.deepEqual(actionsOf(preset), [{ actionId: 'stack_fire', options: { stack: s, position: '' } }])
		assert.deepEqual(preset.feedbacks.at(-1).feedbackId, 'stack_text_stale')
		assert.deepEqual(preset.feedbacks.at(-1).options, { stack: s, name, key: '' })
	}
	// No preset fires a row on every stack at once
	assert.ok(
		!Object.values(presets)
			.flatMap(actionsOf)
			.some((a) => a.actionId === 'global_fire'),
	)

	// Dragged in and pressed without filling in the number: refused visibly, nothing sent
	const f = makeContext({ state: v2() })
	const actions = getActionDefinitions(f.ctx)
	const context = actionContext()
	for (const a of [...actionsOf(focus), ...actionsOf(presets[`stack_${MAIN}_go_cue_number`])]) {
		await actions[a.actionId].callback({ id: 'a', controlId: 'c', actionId: a.actionId, options: a.options }, context)
	}
	assert.deepEqual(
		f.calls.map((c) => [c.method, c.args[1]]),
		[
			['refuse', 'Cue number must be a whole number'],
			['refuse', 'Cue number must be a whole number'],
		],
	)
	// A v1 server fires by row too, so it gets them as well
	assert.ok(presetsFor(v1()).focus_go_cue_number && presetsFor(v1())[`stack_${MAIN}_go_cue_number`])
})

test('every button bound to a stack, group or module shows NOT IN SHOW after a rename swap or an event change: those whose text reads its variables or names it, and those with a fixed text', () => {
	const A = '11111111-1111-4111-8111-111111111111'
	const B = '22222222-2222-4222-8222-222222222222'
	const GA = '6A111111-1111-4111-8111-111111111111'
	const GB = '6A222222-2222-4222-8222-222222222222'
	const MA = '3B111111-1111-4111-8111-111111111111'
	const MB = '3B222222-2222-4222-8222-222222222222'
	const cueId = (id) => `${id.slice(0, 8)}-0000-4000-8000-000000000001`
	const raw = (id, name, standby) => ({
		id,
		name,
		playbackState: 'stopped',
		standbyCue: standby,
		standbyIndex: 1,
		standbyCueId: cueId(id),
		cues: [{ id: cueId(id), position: 1, name: standby, type: 'playback' }],
		cueCount: 1,
	})
	const rawGroup = (id, name, volume) => ({ id, name, volume, muted: false, screens: 4, connected: 4, offline: 0 })
	const rawModule = (id, name, enabled) => ({ id, name, enabled, available: true })
	const frame = ({ stacks, groups, modules }) => ({
		type: 'stateUpdate',
		stacks,
		groups,
		modules,
		system: {
			serverVersion: '1.0.70',
			apiVersion: 2,
			capabilities: [
				'cueId',
				'standby',
				'stackId',
				'pausedState',
				'countdownTotals',
				'moduleId',
				'levels',
				'screens',
				'blackout',
				'identify',
			],
		},
		transport: { mode: 'following' },
	})
	const parse = (show) => {
		const r = parseState(frame(show), null)
		assert.equal(r.ok, true)
		return r.state
	}
	/** What Companion draws: the preset's style, then each feedback that is on, in order. */
	const drawn = (preset, state) => {
		const ctx = makeContext({ state }).ctx
		const feedbacks = getFeedbackDefinitions(ctx)
		const values = computeVariableValues(ctx)
		let style = { ...preset.style }
		for (const f of preset.feedbacks ?? []) {
			if (feedbacks[f.feedbackId].type !== 'boolean') continue
			const on = feedbacks[f.feedbackId].callback({
				id: 'f',
				controlId: 'c',
				feedbackId: f.feedbackId,
				type: 'boolean',
				options: f.options,
			})
			if (on) style = { ...style, ...f.style }
		}
		return style.text.replace(/\$\(omninosync:([^)]+)\)/g, (_, k) => String(values[k] ?? ''))
	}
	const STALE = {
		stack: 'STACK\\nNOT IN SHOW',
		group: 'GROUP\\nNOT IN SHOW',
		module: 'MODULE\\nNOT IN SHOW',
	}
	const show = {
		stacks: [raw(A, 'Main', 'Keynote walk-in'), raw(B, 'Bar', 'Bar loop')],
		groups: [rawGroup(GA, 'Stage', 0.4), rawGroup(GB, 'Tables', 0.8)],
		modules: [rawModule(MA, 'Poll', true), rawModule(MB, 'Quiz', false)],
	}
	const before = parse(show)
	const presets = presetsFor(before, { cueListPageSize: 2 })
	const ownerOf = (id) => [A, B, GA, GB, MA, MB].find((x) => id.includes(x))

	// Every preset whose text reads stack_<key>_…, group_<key>_… or module_<key>_… carries the matching check, last,
	// with the item's name, the key its text uses and the grey NOT IN SHOW text
	const nameOf = { [A]: 'Main', [B]: 'Bar', [GA]: 'Stage', [GB]: 'Tables', [MA]: 'Poll', [MB]: 'Quiz' }
	const keyed =
		/\$\(omninosync:(stack|group|module)_(.+?)_(standby_cue|video_time|wait_time|slot_\d+|page|(?:volume|brightness|offline|lowest_battery|state)_display)\)/
	const textual = Object.entries(presets).filter(([, p]) => keyed.test(p.style.text))
	const count = (kind) => textual.filter(([, p]) => p.style.text.match(keyed)[1] === kind).length
	assert.ok(
		count('stack') >= 2 * (4 + 2 + 2 + 1),
		`GO, standby, video, wait, 2 slots, 2 page keys, dial: ${count('stack')}`,
	)
	assert.equal(count('group'), 2 * 7, 'volume and brightness up and down, offline, battery, the volume dial, per group')
	assert.equal(count('module'), 2, 'on/off per module')
	for (const [id, preset] of textual) {
		const [, kind, key] = preset.style.text.match(keyed)
		const last = preset.feedbacks.at(-1)
		assert.equal(last.feedbackId, `${kind}_text_stale`, id)
		assert.deepEqual(last.options, { [kind]: ownerOf(id), name: nameOf[ownerOf(id)], key }, id)
		assert.deepEqual(
			last.style,
			{ text: STALE[kind], size: 'auto', color: combineRgb(255, 255, 255), bgcolor: combineRgb(50, 50, 50) },
			id,
		)
	}
	for (const id of [
		`stack_${A}_go`,
		`stack_${A}_standby_cue`,
		`stack_${A}_video_time`,
		`stack_${A}_wait_time`,
		`stack_${A}_slot_1`,
		`stack_${A}_page_next`,
		`stack_${A}_page_previous`,
		`dial_stack_${A}_standby`,
		`group_${GA}_vol_up`,
		`group_${GA}_vol_down`,
		`group_${GA}_bright_up`,
		`group_${GA}_bright_down`,
		`group_${GA}_offline`,
		`group_${GA}_battery`,
		`dial_group_${GA}_volume`,
		`module_${MA}_toggle`,
	]) {
		assert.ok(
			textual.some(([x]) => x === id),
			id,
		)
	}
	// Buttons whose text names their stack or group but reads no variable: Select, Lock, Lock to, Go Cue Number, STOP,
	// Pause/Resume, Next, Previous, Set First Cue, and a group's Mute, Blackout (hold) and Identify. Their text does not
	// change on a rename or in the next event, so without the check they would look as good as new while acting on an
	// item that is gone, or name another one than the one they act on. They are checked by the name alone: with no
	// variable in their text, a new variable key leaves it as right as it was
	const named = [`stack_${A}_select`, `stack_${A}_lock`, `lock_${A}`, `stack_${A}_go_cue_number`]
	for (const id of named) {
		assert.match(presets[id].style.text, /\\nMain$/, id)
		assert.deepEqual(presets[id].feedbacks.at(-1).options, { stack: A, name: 'Main', key: '' }, id)
		assert.equal(presets[id].feedbacks.at(-1).feedbackId, 'stack_text_stale', id)
	}
	const fixed = [
		...['stop', 'pause_toggle', 'next', 'previous', 'set_first_cue'].flatMap((k) => [
			`stack_${A}_${k}`,
			`stack_${B}_${k}`,
		]),
		...['mute', 'blackout', 'identify'].flatMap((k) => [`group_${GA}_${k}`, `group_${GB}_${k}`]),
	]
	const kindOf = (id) => (id.startsWith('stack_') ? 'stack' : 'group')
	for (const id of fixed) {
		assert.ok(presets[id], id)
		const kind = kindOf(id)
		assert.ok(presets[id].style.text.split('\\n').includes(nameOf[ownerOf(id)]), `${id} names its ${kind}`)
		assert.equal(presets[id].feedbacks.at(-1).feedbackId, `${kind}_text_stale`, id)
		assert.deepEqual(
			presets[id].feedbacks.at(-1).options,
			{ [kind]: ownerOf(id), name: nameOf[ownerOf(id)], key: '' },
			id,
		)
	}
	assert.equal(drawn(presets[`group_${GA}_blackout`], before), 'BLACKOUT\\nStage\\n(hold)')
	assert.equal(drawn(presets[`stack_${A}_stop`], before), 'STOP\\nMain')
	const goA = presets[`stack_${A}_go`]
	assert.equal(drawn(goA, before), 'GO\\nMain\\nKeynote walk-in')
	assert.equal(drawn(presets[`group_${GA}_vol_up`], before), 'VOL +\\nStage\\n40%')
	assert.equal(drawn(presets[`module_${MA}_toggle`], before), 'Poll\\nenabled')

	// Rename swaps in the Dashboard: A becomes "Keynote", B becomes "Main"; the groups and the modules swap names.
	// The buttons act on their own ids: they must not show the other one's cue, level or state
	const swapped = parse({
		stacks: [raw(A, 'Keynote', 'Keynote walk-in'), raw(B, 'Main', 'Bar loop')],
		groups: [rawGroup(GA, 'Tables', 0.4), rawGroup(GB, 'Stage', 0.8)],
		modules: [rawModule(MA, 'Quiz', true), rawModule(MB, 'Poll', false)],
	})
	assert.deepEqual(actionsOf(goA), [{ actionId: 'stack_go', options: { stack: A } }])
	assert.equal(drawn(goA, swapped), STALE.stack)
	assert.equal(drawn(presets[`stack_${B}_go`], swapped), STALE.stack)
	assert.equal(drawn(presets[`dial_stack_${A}_standby`], swapped), STALE.stack)
	for (const id of named) assert.equal(drawn(presets[id], swapped), STALE.stack, id)
	for (const g of [GA, GB]) {
		for (const id of [
			`group_${g}_vol_up`,
			`group_${g}_vol_down`,
			`group_${g}_offline`,
			`group_${g}_battery`,
			`dial_group_${g}_volume`,
		]) {
			assert.equal(drawn(presets[id], swapped), STALE.group, id)
		}
	}
	assert.deepEqual(actionsOf(presets[`group_${GA}_vol_up`]), [
		{ actionId: 'volume_step', options: { group: GA, step: 10, fade: 0 } },
	])
	for (const m of [MA, MB]) assert.equal(drawn(presets[`module_${m}_toggle`], swapped), STALE.module, m)
	for (const id of fixed) assert.equal(drawn(presets[id], swapped), STALE[kindOf(id)], `swapped: ${id}`)
	assert.deepEqual(actionsOf(presets[`group_${GA}_blackout`]), [
		{ actionId: 'blackout', options: { group: GA, fade: 2 } },
	])

	// Next week's event: the same names, new ids. The old buttons would be refused, so they say so
	const nextEvent = parse({
		stacks: [
			raw('33333333-3333-4333-8333-333333333333', 'Main', 'Keynote walk-in'),
			raw('44444444-4444-4444-8444-444444444444', 'Bar', 'Bar loop'),
		],
		groups: [
			rawGroup('6A333333-3333-4333-8333-333333333333', 'Stage', 0.4),
			rawGroup('6A444444-4444-4444-8444-444444444444', 'Tables', 0.8),
		],
		modules: [
			rawModule('3B333333-3333-4333-8333-333333333333', 'Poll', true),
			rawModule('3B444444-4444-4444-8444-444444444444', 'Quiz', false),
		],
	})
	for (const [id, preset] of textual)
		assert.equal(drawn(preset, nextEvent), STALE[preset.style.text.match(keyed)[1]], id)
	for (const id of named) assert.equal(drawn(presets[id], nextEvent), STALE.stack, id)
	for (const id of fixed) assert.equal(drawn(presets[id], nextEvent), STALE[kindOf(id)], `next event: ${id}`)

	// Nothing changed: every button reads its own stack, group or module
	for (const [id, preset] of [...textual, ...[...named, ...fixed].map((id) => [id, presets[id]])]) {
		assert.ok(!Object.values(STALE).includes(drawn(preset, before)), id)
	}
})

test('every preset bound to a stack, group or module id ends with that item’s NOT IN SHOW check; no other preset has one', () => {
	const G2 = '6A000000-0000-4000-8000-000000000002'
	const STALE_TEXT = { stack: 'STACK\\nNOT IN SHOW', group: 'GROUP\\nNOT IN SHOW', module: 'MODULE\\nNOT IN SHOW' }
	const isCheck = (f) => /^(stack|group|module)_text_stale$/.test(f.feedbackId)
	/**
	 * `<kind>:<id>` for every stack, group or module the preset's actions or feedbacks are aimed at by id, or whose
	 * `<kind>_<key>_…` variables its text reads (a display key has no action).
	 */
	const boundTo = (preset, items) => {
		const options = [
			...actionsOf(preset).map((a) => a.options),
			...preset.feedbacks.filter((f) => !isCheck(f)).map((f) => f.options),
		]
		const bound = new Set()
		for (const o of options) {
			for (const kind of ['stack', 'group', 'module']) {
				const value = o?.[kind]
				// 'focus' and 'all' follow whatever the show has: no item to lose
				if (value !== undefined && value !== 'focus' && value !== 'all') bound.add(`${kind}:${value}`)
			}
		}
		for (const [, variable] of preset.style.text.matchAll(/\$\(omninosync:([^)]+)\)/g)) {
			const kind = variable.split('_')[0]
			const owners = (items[kind] ?? []).filter((x) => variable.startsWith(`${kind}_${x.key}_`))
			const owner = owners.sort((a, b) => b.key.length - a.key.length)[0]
			if (owner) bound.add(`${kind}:${owner.id}`)
		}
		return [...bound].sort()
	}
	const shows = {
		'v2, one group': [v2(), { cueListPageSize: 3 }],
		'v2, two groups': [v2({ groups: [...groups, group({ id: G2, name: 'Stage' })] }), {}],
		'v2, no groups': [v2({ groups: [] }), {}],
		v1: [v1(), {}],
	}
	for (const [label, [state, cfg]] of Object.entries(shows)) {
		const presets = presetsFor(state, cfg)
		const items = { stack: state.stacks, group: state.groups, module: state.modules }
		const counted = { stack: 0, group: 0, module: 0 }
		const reading = { stack: 0, group: 0, module: 0 }
		for (const [id, preset] of Object.entries(presets)) {
			const where = `${label}: ${id}`
			const bound = boundTo(preset, items)
			const checks = preset.feedbacks.filter(isCheck)
			// One check per item the button is aimed at, and none on a button aimed at no item
			assert.deepEqual(
				checks.map((f) => `${f.feedbackId.split('_')[0]}:${f.options[f.feedbackId.split('_')[0]]}`).sort(),
				bound,
				where,
			)
			// Last: nothing after them puts the old text back
			assert.deepEqual(preset.feedbacks.slice(preset.feedbacks.length - checks.length), checks, `${where}: last`)
			for (const f of checks) {
				const kind = f.feedbackId.split('_')[0]
				const item = items[kind].find((x) => x.id === f.options[kind])
				assert.ok(item, `${where}: aimed at a ${kind} of the show`)
				// With the item's name, so a rename reads NOT IN SHOW too; with its key only where the text reads its
				// variables, which are blank once the key has moved
				const reads = preset.style.text.includes(`$(omninosync:${kind}_${item.key}_`)
				assert.deepEqual(f.options, { [kind]: item.id, name: item.name, key: reads ? item.key : '' }, where)
				if (reads) reading[kind]++
				assert.equal(f.style.text, STALE_TEXT[kind], where)
				counted[kind]++
			}
		}
		// The rule was checked on every kind the show has
		for (const kind of ['stack', 'group', 'module']) {
			if (items[kind].length > 0) assert.ok(counted[kind] > 0, `${label}: ${kind} buttons`)
		}
		assert.ok(reading.stack > 0 && reading.stack < counted.stack, `${label}: stack buttons with and without variables`)
	}
	// The per-stack keys with a fixed text are in it: STOP, Pause/Resume, Next, Previous, Set First Cue
	const presets = presetsFor(v2())
	for (const key of ['stop', 'pause_toggle', 'next', 'previous', 'set_first_cue']) {
		assert.deepEqual(
			presets[`stack_${MAIN}_${key}`].feedbacks.at(-1).options,
			{ stack: MAIN, name: 'Main', key: '' },
			key,
		)
	}
	// So are a group's Mute, Blackout (hold) and Identify, and Brightness up and down, which show the level
	for (const [key, variables] of Object.entries({
		...{ mute: '', blackout: '', identify: '' },
		...{ bright_up: 'Tables', bright_down: 'Tables' },
	})) {
		assert.deepEqual(
			presets[`group_${G1}_${key}`].feedbacks.at(-1).options,
			{ group: G1, name: 'Tables', key: variables },
			key,
		)
	}
})

// ---------------------------------------------------------------------------------------------------------------
// The NOT IN SHOW check with names as they come: on every button bound to an item, as Companion draws it

const NOT_IN_SHOW = /^(STACK|GROUP|MODULE)\\nNOT IN SHOW$/
const uuid = (kind, n) => `${kind}${n}000000-0000-4000-8000-00000000000${n}`
/** The show a server sends with these names: `[id, name]` for each stack, group and module. */
const namedShow = ({ stacks, groups, modules, cue = 'Walk-in' }) => {
	const parsed = parseState(
		{
			type: 'stateUpdate',
			stacks: stacks.map(([id, name]) => ({
				...{ id, name, playbackState: 'stopped', cueCount: 1, standbyCue: cue, standbyIndex: 1 },
				standbyCueId: id.replace(/^./, 'C'),
				cues: [{ id: id.replace(/^./, 'C'), position: 1, name: cue, type: 'playback' }],
			})),
			groups: groups.map(([id, name]) => ({
				id,
				name,
				volume: 0.6,
				brightness: 0.8,
				screens: 4,
				connected: 4,
				offline: 0,
			})),
			modules: modules.map(([id, name]) => ({ id, name, enabled: true, available: true })),
			system: { serverVersion: '1.0.70', apiVersion: 2, inControl: true },
			transport: { mode: 'following' },
		},
		{ commands: V2_COMMANDS, capabilities: CAPABILITIES },
	)
	assert.ok(parsed.ok, parsed.reason)
	return parsed.state
}
/** The buttons bound to an item, made in this show. */
const boundButtons = (state) =>
	Object.entries(presetsFor(state, { cueListPageSize: 2 })).filter(([, p]) =>
		/_text_stale$/.test(p.feedbacks.at(-1)?.feedbackId ?? ''),
	)
/** The names of the buttons that read NOT IN SHOW now. */
const notInShow = (buttons, state) =>
	buttons.filter(([, p]) => NOT_IN_SHOW.test(drawnStyle(p, { state }).text)).map(([id]) => id)
const readsVariables = ([, p]) => /\$\(omninosync:(stack|group|module)_/.test(p.style.text)

test('two items swap names: every button made for either reads NOT IN SHOW, whatever the names are made of', () => {
	const pairs = {
		'Latin letters': ['Main Stage', 'Foyer'],
		'no Latin letters': ['客席', '舞台'],
		'no Latin letters, right to left': ['المسرح', 'القاعة'],
		'accents only': ['Été', 'Âtÿ'],
		'the same name but for an accent': ['Café', 'Cafè'],
		'spaces at the ends': ['Main', 'Main '],
		'more spaces at the ends': [' Main  ', '  Main '],
		'no name, and a name': ['', 'Main'],
		'text like a variable': ['$(internal:time_hms)', '$(internal:date_iso)'],
		"text like the module's own variables": ['$(omninosync:stack_x_page)', '$(omninosync:group_x_volume)'],
		'text like an expression': ['=1+1', '`${1+1}`'],
		'a line break as Companion writes one': ['Main\\nStage', 'Main\\nHall'],
	}
	for (const [what, [a, b]] of Object.entries(pairs)) {
		const [s1, s2, g1, g2, m1, m2] = ['A', 'A', '6', '6', '3', '3'].map((kind, i) => uuid(kind, i))
		const both = (first, second) => ({
			stacks: [
				[s1, first],
				[s2, second],
			],
			groups: [
				[g1, first],
				[g2, second],
			],
			modules: [
				[m1, first],
				[m2, second],
			],
		})
		const before = namedShow(both(a, b))
		const swapped = namedShow(both(b, a))
		const buttons = boundButtons(before)
		for (const kind of ['stack', 'group', 'module']) {
			assert.ok(
				buttons.some(([, p]) => p.feedbacks.at(-1).feedbackId === `${kind}_text_stale`),
				`${what}: ${kind} buttons`,
			)
		}
		assert.deepEqual(notInShow(buttons, before), [], `${what}: as made`)
		assert.deepEqual(
			notInShow(buttons, swapped),
			buttons.map(([id]) => id),
			`${what}: swapped`,
		)
		// Made again in the show as it is now, they fit
		assert.deepEqual(notInShow(boundButtons(swapped), swapped), [], `${what}: made again`)
	}
})

test('a second item whose name gives the same variable id: only the buttons whose text reads the variables read NOT IN SHOW; STOP, MUTE and BLACKOUT stay', () => {
	const [s1, s2, g1, g2, m1, m2] = ['A', 'A', '6', '6', '3', '3'].map((kind, i) => uuid(kind, i))
	const one = { stacks: [[s1, 'Main Stage']], groups: [[g1, 'Main Stage']], modules: [[m1, 'Main Stage']] }
	const before = namedShow(one)
	const buttons = boundButtons(before)
	assert.deepEqual(notInShow(buttons, before), [])
	const fixed = ['stop', 'pause_toggle', 'next', 'previous', 'set_first_cue', 'go_cue_number', 'select', 'lock']
	const still = [
		...fixed.map((k) => `stack_${s1}_${k}`),
		`lock_${s1}`,
		...['mute', 'blackout', 'identify'].map((k) => `group_${g1}_${k}`),
	]
	for (const other of ['Main-Stage', 'Main Stage']) {
		// First or last in the show
		for (const add of ['push', 'unshift']) {
			const two = structuredClone(one)
			two.stacks[add]([s2, other])
			two.groups[add]([g2, other])
			two.modules[add]([m2, other])
			const now = namedShow(two)
			assert.notEqual(now.stacks.find((s) => s.id === s1).key, 'Main_Stage', 'its variables have new ids')
			assert.deepEqual(
				notInShow(buttons, now),
				buttons.filter(readsVariables).map(([id]) => id),
				`${other}, ${add}`,
			)
			for (const id of still) {
				const [, preset] = buttons.find(([x]) => x === id)
				assert.equal(
					drawnStyle(preset, { state: now }).text,
					drawnStyle(preset, { state: before }).text,
					`${other}: ${id}`,
				)
			}
			// Made while there were two, and then the other one is deleted: the ids change back
			const pair = boundButtons(now).filter(([id]) => [s1, g1, m1].some((x) => id.includes(x)))
			assert.deepEqual(notInShow(pair, now), [], `${other}, ${add}`)
			assert.deepEqual(
				notInShow(pair, before),
				pair.filter(readsVariables).map(([id]) => id),
				`${other}, ${add}: deleted`,
			)
		}
	}
})

test('two items of one name: whatever comes, goes or moves, no button shows the name of the other one, and STOP, MUTE and the like stay', () => {
	const [s1, s2, g1, g2, m1, m2] = ['A', 'A', '6', '6', '3', '3'].map((kind, i) => uuid(kind, i))
	const named = (first, second, reversed = false) => {
		const list = (a, b) => {
			const items = [
				[a, first],
				[b, second],
			].filter(([, name]) => name !== null)
			return reversed ? items.reverse() : items
		}
		return namedShow({ stacks: list(s1, s2), groups: list(g1, g2), modules: list(m1, m2) })
	}
	const views = (state) => [...state.stacks, ...state.groups, ...state.modules]
	/** Every button of the show: the ones bound to an item, and Go Cue, which names the stack of its cue. */
	const buttons = (state) => {
		const cues = state.stacks.map((s) => `cue_${s.cues[0].id}`)
		const all = presetsFor(state, { cueListPageSize: 2 })
		return [...boundButtons(state), ...cues.map((id) => [id, all[id]])]
	}
	const ownerOf = (id, state) =>
		views(state).find((v) => id.includes(v.id)) ?? state.stacks.find((s) => id === `cue_${s.cues[0].id}`)
	/** What each button reads now, by the button. */
	const reads = (made, state) => Object.fromEntries(made.map(([id, p]) => [id, drawnStyle(p, { state }).text]))
	/** No button reads as another item is labelled now. */
	const ownNamesOnly = (made, state, what) => {
		for (const [id, text] of Object.entries(reads(made, state))) {
			const owner = ownerOf(id, state)
			for (const other of views(state)) {
				if (other === owner || other.id[0] !== owner?.id[0]) continue
				const lines = text.split(/\\n|\n/).map((line) => line.replace(/^VOL /, ''))
				assert.ok(!lines.includes(other.label), `${what}: ${id} reads ${text}`)
			}
		}
	}

	// Two of one name, then the other way round: every button, made before or after, reads as it did
	const pair = named('Main', 'Main')
	const turned = named('Main', 'Main', true)
	const made = buttons(pair)
	assert.deepEqual(reads(made, turned), reads(made, pair))
	assert.deepEqual(
		buttons(turned)
			.map(([id, p]) => [id, p.name, p.category, p.style.text])
			.sort(),
		made.map(([id, p]) => [id, p.name, p.category, p.style.text]).sort(),
	)
	const stops = [s1, s2].map((s) => drawnStyle(Object.fromEntries(made)[`stack_${s}_stop`], { state: pair }).text)
	assert.deepEqual(stops, ['STOP\\nMain (a00000)', 'STOP\\nMain (a10000)'])
	ownNamesOnly(made, pair, 'two of one name')

	const greyed = (made, state) => notInShow(made, state).sort()
	const variables = (made) =>
		made
			.filter(([id]) => !id.startsWith('cue_'))
			.filter(readsVariables)
			.map(([id]) => id)
			.sort()
	const alone = named('Main', null)
	const other = named('Main', 'Hall')
	for (const [what, before, after] of [
		['a second one comes', alone, pair],
		['another one takes the name', other, pair],
		['the other one is deleted', pair, alone],
		['the other one is renamed', pair, other],
	]) {
		const old = buttons(before)
		ownNamesOnly(old, after, what)
		const mine = old.filter(([id]) => ownerOf(id, after)?.name === 'Main' && ownerOf(id, before)?.name === 'Main')
		assert.ok(mine.length > 0, what)
		// Only the buttons whose variables have new ids go grey, never one with a fixed text
		assert.deepEqual(greyed(mine, after), variables(mine), what)
	}
})

test('a name is text on a button: nothing in it is read as a variable', () => {
	const id = uuid('A', 1)
	const state = namedShow({
		stacks: [[id, 'Hall $(internal:time_hms)']],
		groups: [[uuid('6', 1), '$(omninosync:group_x_volume)']],
		modules: [[uuid('3', 1), 'Poll $(custom:x)']],
		cue: 'Cue $(internal:date_iso)',
	})
	const presets = presetsFor(state)
	assert.equal(presets[`stack_${id}_stop`].style.text, 'STOP\\nHall $ (internal:time_hms)')
	// A cue's button too, as the feedback on it writes its text
	const cueButton = presets[`cue_${state.stacks[0].cues[0].id}`]
	assert.equal(cueButton.style.text, 'GO Q1\\nCue $ (internal:date_iso)')
	assert.equal(drawnStyle(cueButton, { state }).text, 'GO Q1\nCue $ (internal:date_iso)')
	// Every `$(` left is a whole reference to a variable of the module
	const variables = computeVariableValues(makeContext({ state }).ctx)
	for (const [name, p] of Object.entries(presets)) {
		for (const [at] of p.style.text.matchAll(/\$\([^)]*\)?/g)) {
			const variable = /^\$\(omninosync:(\w+)\)$/.exec(at)?.[1] ?? at
			assert.ok(variable in variables, `${name}: ${at}`)
		}
		// Nor in the options of its feedbacks: Companion would fill it in, or write a renamed connection's new label over it
		for (const f of p.feedbacks) assert.doesNotMatch(JSON.stringify(f.options), /\$\(/, name)
	}
	assert.equal(presets[`stack_${id}_stop`].feedbacks.at(-1).options.name, 'Hall $ (internal:time_hms)')
})

test('the volume dials light when their screens are muted, by the rule their push toggles by (All: screens.allMuted)', () => {
	const RED = combineRgb(200, 0, 0)
	const lit = (preset, state) => {
		const defs = getFeedbackDefinitions(makeContext({ state }).ctx)
		return preset.feedbacks.some(
			(f) =>
				defs[f.feedbackId].type === 'boolean' &&
				f.style?.bgcolor === RED &&
				defs[f.feedbackId].callback({ id: 'f', controlId: 'c', feedbackId: f.feedbackId, options: f.options }),
		)
	}
	const screens = (allMuted) => ({
		total: 4,
		connected: 4,
		offline: 0,
		ungrouped: 0,
		lowBattery: 0,
		identifying: 0,
		lowestBattery: null,
		lowestBatteryScreen: null,
		allMuted,
	})
	const presets = presetsFor(v2())
	const all = presets.dial_all_volume
	const one = presets[`dial_group_${G1}_volume`]
	for (const [preset, group] of [
		[all, 'all'],
		[one, G1],
	]) {
		const muted = preset.feedbacks.find((f) => f.feedbackId === 'group_muted')
		assert.ok(muted, `${group}: Screens Muted`)
		assert.deepEqual(muted.options, { group }, group)
		assert.deepEqual(muted.style, { bgcolor: RED, color: combineRgb(255, 255, 255) }, group)
		// The push toggles this group's mute (All: every screen)
		assert.deepEqual(preset.steps[0][500].actions, [{ actionId: 'volume_mute', options: { group, mode: 'toggle' } }])
	}
	assert.equal(lit(all, v2({ screens: screens(true) })), true, 'All muted: lit')
	assert.equal(lit(all, v2({ screens: screens(false) })), false, 'not all muted: dark')
	assert.equal(lit(one, v2({ groups: [group({ id: G1, name: 'Tables', screens: 4, muted: true })] })), true)
	assert.equal(lit(one, v2()), false)
	// The level bar is still drawn
	for (const preset of [all, one]) assert.equal(preset.feedbacks[0].feedbackId, 'level_bar')
})

test('preset texts use the omninosync connection label and the stack keys', () => {
	const presets = presetsFor(v2())
	assert.match(presets[`stack_${MAIN}_go`].style.text, /\$\(omninosync:stack_Main_standby_cue\)/)
	const vars = JSON.stringify(presets).match(/\$\(([^)]+)\)/g)
	assert.ok(
		vars.every((x) => x.startsWith('$(omninosync:')),
		'every variable is the module’s own',
	)
})

test('HELP.md says where to find help', () => {
	const help = fs.readFileSync(`${MODULE_DIR}/companion/HELP.md`, 'utf8')
	assert.match(help, /support@omnino\.com/)
	assert.match(help, /https:\/\/omninosync\.com/)
})

test('HELP.md says what the presets do: the held All screens: Unmute, the dials lit while muted, NOT IN SHOW on every bound button, the level a step starts from, what a Blackout stops', () => {
	const help = fs.readFileSync(`${MODULE_DIR}/companion/HELP.md`, 'utf8')
	const presets = presetsFor(v2())
	const lines = help.split('\n')
	const line = (start) => lines.find((l) => l.startsWith(start)) ?? ''
	// The held Unmute: held in the presets, and in HELP's list of 1 s holds, never "a single press"
	assert.ok(presets.group_all_unmute.steps.some((step) => step[1000] !== undefined))
	const holds = line('- **Every Blackout preset**')
	assert.match(holds, /\*\*All screens: Unmute\*\*[^.]*are held for 1 s/)
	assert.doesNotMatch(help, /Unmute\*\*[^.\n]*single press|Unmute\*\* \(a single press\)/)
	assert.doesNotMatch(holds, /A group's own[^.]*Unmute/)
	// The volume dials: lit while muted in the presets and in HELP
	for (const id of [`dial_group_${G1}_volume`, 'dial_all_volume']) {
		assert.ok(
			presets[id].feedbacks.some((f) => f.feedbackId === 'group_muted'),
			id,
		)
	}
	assert.match(line('- **Stream Deck+ Dials**'), /lit red while muted/)
	// NOT IN SHOW: every button aimed at an item, fixed texts included; All screens never
	assert.match(help, /\n## NOT IN SHOW\n\nEvery preset button aimed at one stack, group or module/)
	assert.match(help, /On All screens the feedback is never on\./)
	// The level a step or Mute starts from, in the server's order
	assert.match(
		help,
		/last set; else from the group's join level[^;]*; else from the mean of what its connected screens report; else from the mean of the levels its registered screens last reported/,
	)
	// Blackout: what it stops, and the video that was on what goes black, as the server does it
	assert.match(
		line('- **Blackout** fades'),
		/play-next-cue videos whose next cues would light one\. A play-next-cue video that was on a group that goes black never moves on by itself, even to a cue for another room/,
	)
	// Where that video still shows, its stack comes to a halt: the operator has to press GO, and is told so in the action too
	assert.match(
		line('- **Blackout** fades'),
		/even to a cue for another room: where it still shows, it plays to its end and its stack then waits for GO\. The reply names those stacks\./,
	)
	assert.match(
		getActionDefinitions(makeContext({ state: v2() }).ctx).blackout.description,
		/never moves on by itself: its stack then waits for GO\./,
	)
	// The failover copy: no claim that saving the connection stops it
	assert.doesNotMatch(help, /once the connection was saved/)
	assert.match(help, /switch straight from the server in control to the other one/)
})

test('HELP.md says which Resume releases what a Pause cue holds, and what a step on a muted group does', () => {
	const help = fs.readFileSync(`${MODULE_DIR}/companion/HELP.md`, 'utf8')
	assert.match(help, /To release those screens, resume the stack \*\*whose video is held\*\* on them/)
	assert.match(help, /It may not be the stack the Pause cue is in/)
	assert.doesNotMatch(help, /that stack's own Resume/)
	assert.match(help, /on a muted group\*\* starts from 0 and ends the mute/)
})

test('HELP.md: stack, group and cue buttons belong to their event; module buttons work in every event', () => {
	const help = fs.readFileSync(`${MODULE_DIR}/companion/HELP.md`, 'utf8')
	assert.match(help, /\*\*Stack, group and cue buttons belong to the event they were made in\.\*\*/)
	assert.match(help, /\*\*Module buttons work in every event\.\*\*/)
	// Wherever a sentence says that another event stops a button, it does not speak of modules
	for (const sentence of help.split(/(?<=[.!?;:])\s+|\n/)) {
		if (!/another event/i.test(sentence)) continue
		assert.doesNotMatch(sentence.split('; module')[0].split(', a module')[0], /module/i, sentence)
	}
	const module = help.split('\n').find((l) => l.startsWith('- **"That module is no longer in the show"**'))
	assert.match(module, /deleted, or the server no longer offers it/)
	assert.doesNotMatch(module, /event/)
})

test('HELP.md gives variable ids as the module makes them, and lists every _display variable', () => {
	const help = fs.readFileSync(`${MODULE_DIR}/companion/HELP.md`, 'utf8')
	const idOf = (names) =>
		Object.fromEntries(
			namedShow({
				stacks: names.map((name, i) => [`${i || 8}F2A1C00-0000-4000-8000-000000000000`, name]),
				groups: [],
				modules: [],
			}).stacks.map((s) => [s.name, `stack_${s.key}_standby_cue`]),
		)
	for (const [name, id] of Object.entries({ ...idOf(['Main Stage']), ...idOf(['Café 2']) })) {
		assert.ok(help.includes(`"${name}"`), name)
		assert.ok(help.includes(`\`${id}\``), `${name}: ${id}`)
	}
	// A name in another script is described, not shown: HELP is in Latin letters throughout
	const ids = [idOf(['客席']), idOf(['المسرح'])].map((o) => Object.values(o)[0])
	assert.deepEqual(ids, ['stack_id_8f2a1c00_standby_cue', 'stack_id_8f2a1c00_standby_cue'])
	assert.match(help, /none of these letters or digits, such as one in Chinese or Arabic, gives `id_`/)
	assert.ok(help.includes(`\`${ids[0]}\``))
	// Most emoji are more than one character to the module, a few are one
	const emoji = (name) => Object.values(idOf([name]))[0]
	assert.equal(emoji('🎬 Balcony'), 'stack____Balcony_standby_cue')
	assert.equal(emoji('☕ Balcony'), 'stack___Balcony_standby_cue')
	assert.ok(help.includes('**`$(` in a name** is shown as `$ (`, on every button and in every variable'))
	assert.match(help, /Most emoji count as two or more characters, so they give two or more `_`/)
	// Two of one name
	const sameName = namedShow({
		stacks: ['8F2A1C00', '1B2C3D00'].map((x) => [`${x}-0000-4000-8000-000000000000`, 'Main Stage']),
		groups: [],
		modules: [],
	}).stacks
	for (const s of sameName) assert.ok(help.includes(`"${s.label}"`), s.label)
	assert.ok(help.includes(`\`stack_${sameName[0].key}_standby_cue\``), sameName[0].key)
	assert.ok(help.includes(`\`${idOf(['Lobby & Bar', 'Lobby + Bar'])['Lobby & Bar']}\``), 'two names with one id')

	const [before, list] = help.split('These have one:\n\n')
	assert.ok(before && list)
	const named = [...list.split('\n\n')[0].matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort()
	const twins = Object.keys(computeVariableValues(makeContext({ state: v2() }).ctx))
		.filter((id) => id.endsWith('_display') && id !== 'licences_display')
		.map((id) => id.replace(/_display$/, '').replace(/^group_Tables_|^module_(Live_Poll|Locked_Module)_/, ''))
	assert.deepEqual(named, [...new Set(twins)].sort())
})

test('everything but the tests is written in Latin letters', () => {
	const OTHER_SCRIPT = /[^\p{Script=Latin}\p{Script=Greek}\p{Script=Common}\p{Script=Inherited}]/u
	const files = (dir) =>
		fs
			.readdirSync(`${MODULE_DIR}/${dir}`, { withFileTypes: true })
			.flatMap((f) => (f.isDirectory() ? files(`${dir}/${f.name}`) : [`${dir}/${f.name}`]))
	const all = [...files('src'), ...files('companion'), ...files('.github'), 'README.md', 'package.json']
	assert.ok(all.includes('companion/HELP.md'))
	for (const file of all) {
		fs.readFileSync(`${MODULE_DIR}/${file}`, 'utf8')
			.split('\n')
			.forEach((text, i) => assert.doesNotMatch(text, OTHER_SCRIPT, `${file}:${i + 1}`))
	}
})

test('HELP.md names the module API the module is built on, and the first Companion that runs it', () => {
	const help = fs.readFileSync(`${MODULE_DIR}/companion/HELP.md`, 'utf8')
	const basePackage = createRequire(`${MODULE_DIR}/package.json`).resolve('@companion-module/base/package.json')
	const [major, minor] = JSON.parse(fs.readFileSync(basePackage, 'utf8')).version.split('.')
	// Module API 1.14 came with Companion 4.2 (the library's own table still says "unconfirmed" for it). When the library
	// moves to another API version, look up which Companion runs that one, and change both sentences.
	assert.equal(`${major}.${minor}`, '1.14', 'the API version of @companion-module/base')
	assert.match(
		help,
		/\*\*Companion 4\.2 or later\.\*\* The module uses module API 1\.14, which Companion supports from version 4\.2\./,
	)
	assert.deepEqual(
		[...help.matchAll(/Companion (\d+\.\d+)/g)].map(([, v]) => v),
		['4.2'],
		'no other Companion version',
	)
	assert.match(help, /add the \*\*Omnino: OmninoSync\*\* connection/, 'manufacturer and product, as Companion lists it')
	const manifest = JSON.parse(fs.readFileSync(`${MODULE_DIR}/companion/manifest.json`, 'utf8'))
	assert.equal(`${manifest.manufacturer}: ${manifest.products[0]}`, 'Omnino: OmninoSync')
})

test('HELP.md explains the words the module puts on a button: NOT IN SHOW, and Companion’s $NA', () => {
	const help = fs.readFileSync(`${MODULE_DIR}/companion/HELP.md`, 'utf8')
	for (const what of ['STACK', 'GROUP', 'MODULE', 'CUE']) {
		assert.match(help, new RegExp(`\\*\\*${what} NOT IN SHOW\\*\\*`), what)
	}
	assert.match(
		help,
		/starts while the server cannot be reached, buttons that show a variable of one stack, group or module show Companion's `\$NA` in its place until the first connection/,
	)
	assert.match(help, /\*\*A button shows `\$NA` where a cue, a time or a level should be:\*\*/)
	assert.doesNotMatch(help, /Every button for one stack/)
	// Every cause, in its own section and in Troubleshooting
	const section = help.split('\n## NOT IN SHOW\n')[1].split('\n## ')[0]
	const entry = help.split('\n').find((l) => l.startsWith('- **A button reads STACK, GROUP or MODULE NOT IN SHOW:**'))
	for (const [where, text] of [
		['section', section],
		['Troubleshooting', entry],
	]) {
		for (const cause of [
			...[/deleted/, /renamed/, /another event/, /no event is active/],
			...[/gives the same variable ids/, /no longer offers/],
		]) {
			assert.match(text, cause, where)
		}
	}
	// With no event active the server lists no stacks, groups or cues, but still its modules
	const cueCauses = help.split('\n').filter((l) => /CUE NOT IN SHOW:?\*\*/.test(l) && /deleted/.test(l))
	assert.equal(cueCauses.length, 2)
	for (const text of cueCauses) assert.match(text, /no event is active/)
	// Offline, and against an older server
	assert.match(section, /\*\*While Companion is offline\*\*, a button keeps what it last read/)
	assert.match(
		section,
		/\*\*On an older server\*\* that does not list its screen groups, the group buttons do not read it/,
	)
	assert.match(help, /`GO` and `OFFLINE`/)
	assert.match(help, /except Server Connected, [^.]*and the NOT IN SHOW ones/)
	// The links that lead there
	for (const [, anchor] of help.matchAll(/\]\(#([^)]+)\)/g)) {
		const headings = [...help.matchAll(/^## (.+)$/gm)].map((m) =>
			m[1]
				.toLowerCase()
				.replace(/[^a-z0-9 -]/g, '')
				.replaceAll(' ', '-'),
		)
		assert.ok(headings.includes(anchor), `#${anchor}`)
	}
})
