// The actions. Drives dist/actions.js through the fake ModuleContext.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { distUrl } from './lib/paths.mjs'
import { makeContext, makeState, actionContext, filledIn } from './lib/fake-context.mjs'

const { getActionDefinitions } = await import(distUrl('actions.js'))
const { V1_COMMANDS, CAPABILITY_COMMANDS } = await import(distUrl('protocol.js'))

// ---------------------------------------------------------------------------------------------------------------
// A small v2 show (views as parseState builds them)

const MAIN = '8F2A1C00-0000-4000-8000-000000000001'
const BAR = '8F2A1C00-0000-4000-8000-000000000002'
const C = (n) => `C0000000-0000-4000-8000-00000000000${n}`
const G1 = '6A000000-0000-4000-8000-000000000001'
const G2 = '6A000000-0000-4000-8000-000000000002'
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
const mainCues = [
	cue(C(1), 1, 'Walk-in'),
	cue(C(2), 2, 'Keynote'),
	cue(C(3), 3, 'Awards', 'image'),
	cue(C(4), 4, 'Break', 'wait'),
	cue(C(5), 5, 'Close', 'colour'),
]
const show = (over = {}) =>
	makeState({
		stacks: [
			stack({
				id: MAIN,
				name: 'Main',
				cues: mainCues,
				currentCue: 'Walk-in',
				currentCueIndex: 1,
				currentCueId: C(1),
				standbyCue: 'Keynote',
				standbyIndex: 2,
				standbyCueId: C(2),
				nextCue: 'Awards',
				nextCueIndex: 3,
				nextCueId: C(3),
				runningCueIds: [C(1)],
				playbackState: 'playing',
			}),
			stack({
				id: BAR,
				name: 'Bar',
				cues: [cue(C(6), 1, 'Loop'), cue(C(7), 2, 'Still', 'image')],
				standbyCue: 'Loop',
				standbyIndex: 1,
				standbyCueId: C(6),
			}),
		],
		groups: [
			group({ id: G1, name: 'Tables', volume: 0.6, reportedVolume: 0.6, reportedBrightness: 0.8 }),
			group({ id: G2, name: 'Lobby', reportedVolume: 0.45, muted: true }),
		],
		modules: [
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
		],
		system: { inControl: true, role: 'main', apiVersion: 2, serverVersion: '1.0.70', globalCueBufferMs: 2000 },
		transport: { mode: 'following', selectedStackId: MAIN, selectedStack: 'Main' },
		commands: V2_COMMANDS,
		capabilities: CAPABILITIES,
		...over,
	})

/** The options a new action starts with. */
const defaults = (def) => Object.fromEntries(def.options.map((o) => [o.id, o.default]))
const press = async (defs, id, options, vars = {}) =>
	defs[id].callback(
		{ id: 'a', controlId: 'c', actionId: id, options: filledIn(options, vars), surfaceId: undefined },
		actionContext(),
	)

// ---------------------------------------------------------------------------------------------------------------

const ACTIONS = {
	global_go: 'Global GO',
	global_stop: 'Global STOP',
	global_pause: 'Global Pause',
	global_resume: 'Global Resume',
	global_pause_toggle: 'Global Pause/Resume',
	global_next: 'Global Next',
	global_previous: 'Global Previous',
	global_fire: 'Global Go Cue Number',
	stack_go: 'Cue Stack GO',
	stack_stop: 'Cue Stack STOP',
	stack_pause: 'Cue Stack Pause',
	stack_resume: 'Cue Stack Resume',
	stack_pause_toggle: 'Cue Stack Pause/Resume',
	stack_next: 'Cue Stack Next',
	stack_previous: 'Cue Stack Previous',
	stack_fire: 'Cue Stack Go Cue Number',
	stack_go_cue: 'Cue Stack Go Cue',
	stack_standby: 'Cue Stack Set Standby',
	stack_standby_cue: 'Cue Stack Set Standby Cue',
	stack_reset: 'Cue Stack Reset to Top',
	focus_go: 'Focus GO',
	focus_stop: 'Focus STOP',
	focus_pause: 'Focus Pause',
	focus_resume: 'Focus Resume',
	focus_pause_toggle: 'Focus Pause/Resume',
	focus_next: 'Focus Next',
	focus_previous: 'Focus Previous',
	focus_fire: 'Focus Go Cue Number',
	focus_standby: 'Focus Set Standby',
	focus_reset: 'Focus Reset to Top',
	cue_slot: 'Cue List Slot',
	cue_page: 'Cue List Page',
	lock_transport: 'Cue Stack Focus Lock',
	unlock_transport: 'Cue Stack Focus Unlock',
	select_stack: 'Select Cue Stack',
	module_enable: 'Module Enable',
	module_disable: 'Module Disable',
	module_toggle: 'Module Enable/Disable',
	volume_set: 'Screens: Set Volume',
	volume_step: 'Screens: Volume Up/Down',
	volume_mute: 'Screens: Mute',
	brightness_set: 'Screens: Set Brightness',
	brightness_step: 'Screens: Brightness Up/Down',
	blackout: 'Screens: Blackout',
	identify: 'Screens: Identify',
	set_global_buffer: 'Set Global Cue Buffer',
	set_auto_distribute: 'Set Auto-Distribute',
	set_operator_menu: 'Screens: Operator Menu',
}

test('the actions, each with its name', () => {
	const defs = getActionDefinitions(makeContext({ state: show() }).ctx)
	assert.deepEqual(Object.keys(defs).sort(), Object.keys(ACTIONS).sort())
	for (const [id, name] of Object.entries(ACTIONS)) assert.equal(defs[id].name, name, id)
	assert.equal(defs.global_go.description, 'Fire the standby cue on every cue stack')
	assert.equal(defs.stack_go.description, 'Fire the cue on standby')
	const reset =
		'Put cue 1 on standby on a stopped cue stack. Refused while the stack is playing: use Set Standby during a show.'
	assert.equal(defs.stack_reset.description, reset)
	assert.equal(defs.focus_reset.description, reset)
	// The same set with no show at all (definitions before the first state)
	assert.deepEqual(
		Object.keys(getActionDefinitions(makeContext({ online: false }).ctx)).sort(),
		Object.keys(ACTIONS).sort(),
	)
})

test('Global Resume, Global Pause/Resume and Blackout say what the server does: Pause-cue holds stay; Blackout stops only the timers that would light its screens', () => {
	const defs = getActionDefinitions(makeContext({ state: show() }).ctx)
	assert.equal(
		defs.global_resume.description,
		'Release every pause, except on the screens a Pause cue in the cue list holds. To release those, resume the cue stack whose video is held on them: the Pause cue may be in another stack.',
	)
	assert.equal(
		defs.global_pause_toggle.description,
		'Pause if any cue stack is playing; otherwise resume, as Global Resume does',
	)
	assert.equal(
		defs.blackout.description,
		'Fade the screens to black, and stop only the timers whose next cues would light them again. A play-next-cue video on a group that goes black never moves on by itself: its stack then waits for GO. Groups locked to or showing a module are left alone. To come back, GO the cue on standby or FIRE the cue that was showing.',
	)
})

test('stack_go sends the stored id, or an old button’s stored name, to commands.go', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'stack_go', { stack: MAIN })
	await press(defs, 'stack_go', { stack: 'Main' })
	await press(defs, 'stack_go', { stack: 'Old Name' })
	assert.deepEqual(f.calls, [
		{ method: 'go', args: [{ stack: MAIN }, 'Cue Stack GO (Main)'] },
		{ method: 'go', args: [{ stack: 'Main' }, 'Cue Stack GO (Main)'] },
		{ method: 'go', args: [{ stack: 'Old Name' }, 'Cue Stack GO (Old Name)'] },
	])
})

test('stack dropdowns store ids, accept a stored name, and start on the first stack', () => {
	const defs = getActionDefinitions(makeContext({ state: show() }).ctx)
	const opt = defs.stack_go.options.find((o) => o.id === 'stack')
	assert.equal(opt.type, 'dropdown')
	assert.equal(opt.allowCustom, true)
	assert.deepEqual(opt.choices, [
		{ id: MAIN, label: 'Main' },
		{ id: BAR, label: 'Bar' },
	])
	assert.equal(opt.default, MAIN)
	const slot = defs.cue_slot.options.find((o) => o.id === 'stack')
	assert.deepEqual(slot.choices[0], { id: 'focus', label: 'Focused cue stack' })
	assert.equal(slot.default, 'focus')
	const cueOpt = defs.stack_go_cue.options.find((o) => o.id === 'cue')
	assert.equal(cueOpt.allowCustom, false)
	assert.deepEqual(cueOpt.choices.slice(0, 2), [
		{ id: C(1), label: 'Main · Q1: Walk-in' },
		{ id: C(2), label: 'Main · Q2: Keynote' },
	])
	assert.equal(cueOpt.choices.length, 7)
})

test('stack_fire reads the cue number as a number, a variable or padded text, and refuses the rest', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	const fire = async (position, vars) => press(defs, 'stack_fire', { stack: MAIN, position }, vars)

	await fire(3) // a JSON number where the field holds text
	await fire('$(internal:x)', { 'internal:x': '4' })
	await fire('2.0')
	await fire(' 5 ')
	assert.deepEqual(
		f.calls.map((c) => c.args),
		[
			[{ stack: MAIN }, 3, 'Cue Stack Go Cue Number (Main)'],
			[{ stack: MAIN }, 4, 'Cue Stack Go Cue Number (Main)'],
			[{ stack: MAIN }, 2, 'Cue Stack Go Cue Number (Main)'],
			[{ stack: MAIN }, 5, 'Cue Stack Go Cue Number (Main)'],
		],
	)
	assert.ok(f.calls.every((c) => c.method === 'fire'))

	f.calls.length = 0
	await fire('')
	await fire('abc')
	await fire(undefined)
	await fire('$(internal:missing)')
	assert.deepEqual(
		f.refusals.map((r) => r.message),
		Array(4).fill('Cue number must be a whole number'),
	)
	f.refusals.length = 0
	await fire('0')
	await fire(6)
	await fire('-1')
	assert.deepEqual(
		f.refusals.map((r) => r.message),
		Array(3).fill('Cue number must be between 1 and 5'),
	)
	assert.ok(
		f.calls.every((c) => c.method === 'refuse'),
		'nothing is sent for a bad cue number',
	)
	assert.equal(f.refusals[0].label, 'Cue Stack Go Cue Number (Main)')
})

test('the module never fills in a variable itself: a cue number or a level that still holds one is refused as not a number', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	for (const [id, options] of [
		['stack_fire', { stack: MAIN, position: '$(internal:x)' }],
		['focus_standby', { position: '$(internal:x)' }],
		['volume_set', { group: G1, level: '$(internal:x)', fade: 1 }],
		['brightness_set', { group: 'all', level: '$(internal:x)', fade: 1 }],
	]) {
		await defs[id].callback({ id: 'a', controlId: 'c', actionId: id, options }, actionContext())
	}
	const NUMBER = 'Cue number must be a whole number'
	const LEVEL = 'Enter a level between 0 and 100'
	assert.deepEqual(
		f.calls.map((c) => [c.method, c.args[1]]),
		[NUMBER, NUMBER, LEVEL, LEVEL].map((message) => ['refuse', message]),
	)
})

test('Go Cue Number refuses a fractional cue number, typed or from a variable, and never rounds it to a row', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	const vars = { 'internal:cue': '1.5' }
	for (const position of ['1.5', '2.6', '2.4', '0.4', '$(internal:cue)']) {
		await press(defs, 'stack_fire', { stack: MAIN, position }, vars)
		await press(defs, 'focus_fire', { position }, vars)
		await press(defs, 'global_fire', { position }, vars)
		await press(defs, 'stack_standby', { stack: MAIN, position }, vars)
	}
	await press(defs, 'stack_fire', { stack: MAIN, position: 2.6 }) // a JSON number where the field holds text
	assert.ok(
		f.calls.every((c) => c.method === 'refuse'),
		`nothing is sent: ${JSON.stringify(f.calls.filter((c) => c.method !== 'refuse'))}`,
	)
	assert.equal(f.refusals.length, 21)
	assert.ok(f.refusals.every((r) => r.message === 'Cue number must be a whole number'))

	// A whole number still fires, however it is written or stored
	f.calls.length = 0
	await press(defs, 'stack_fire', { stack: MAIN, position: 3 })
	await press(defs, 'global_fire', { position: '$(internal:cue)' }, { 'internal:cue': '2' })
	assert.deepEqual(f.calls, [
		{ method: 'fire', args: [{ stack: MAIN }, 3, 'Cue Stack Go Cue Number (Main)'] },
		{ method: 'fire', args: ['global', 2, 'Global Go Cue Number'] },
	])
})

test('global and focus cue numbers: global needs 1 or more; focus is bounded by the focus target', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'global_fire', { position: '0' })
	await press(defs, 'global_fire', { position: '40' })
	await press(defs, 'focus_fire', { position: '6' })
	await press(defs, 'focus_standby', { position: '1' })
	assert.deepEqual(f.calls, [
		{ method: 'refuse', args: ['Global Go Cue Number', 'Cue number must be 1 or more'] },
		{ method: 'fire', args: ['global', 40, 'Global Go Cue Number'] },
		{ method: 'refuse', args: ['Focus Go Cue Number', 'Cue number must be between 1 and 5'] },
		{ method: 'standby', args: ['focus', 1, 'Focus Set Standby'] },
	])
})

test('a stack the state does not know is still sent (commands.ts resolves or refuses it), bounded only below', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'stack_standby', { stack: 'Gone', position: '12' })
	await press(defs, 'stack_standby', { stack: 'Gone', position: '0' })
	assert.deepEqual(f.calls, [
		{ method: 'standby', args: [{ stack: 'Gone' }, 12, 'Cue Stack Set Standby (Gone)'] },
		{ method: 'refuse', args: ['Cue Stack Set Standby (Gone)', 'Cue number must be 1 or more'] },
	])
})

test('learn callbacks return the standby row as a string, and nothing when there is none', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	const learn = (id, options) => defs[id].learn({ id: 'a', controlId: 'c', actionId: id, options }, actionContext())

	assert.deepEqual(await learn('stack_fire', { stack: BAR, position: 3 }), { stack: BAR, position: '1' })
	assert.deepEqual(await learn('stack_standby', { stack: MAIN, position: '1' }), { stack: MAIN, position: '2' })
	for (const id of ['global_fire', 'focus_fire', 'focus_standby']) {
		const learnt = await learn(id, { position: '9' })
		assert.deepEqual(learnt, { position: '2' }, id)
		assert.equal(typeof learnt.position, 'string')
	}
	assert.deepEqual(
		await learn('stack_go_cue', { cue: C(7) }),
		{ cue: C(6) },
		'the standby cue of the picked cue’s stack',
	)
	assert.deepEqual(await learn('stack_standby_cue', { cue: '' }), { cue: C(2) }, 'else of the focus target')
	assert.deepEqual(await learn('volume_set', { group: G1, level: '', fade: 1 }), { group: G1, level: '60', fade: 1 })
	assert.deepEqual(await learn('brightness_set', { group: G1, level: '' }), { group: G1, level: '80' })
	assert.deepEqual(await learn('volume_set', { group: G2, level: '' }), { group: G2, level: '45' }, 'reported level')
	assert.deepEqual(await learn('set_global_buffer', { ms: 500 }), { ms: 2000 })

	// Absent values: nothing learnt
	f.options.state = show({ transport: { mode: 'following', selectedStackId: null, selectedStack: null } })
	assert.equal(await learn('focus_fire', { position: '1' }), undefined)
	assert.equal(await learn('brightness_set', { group: G2, level: '' }), undefined)
	f.options.state = makeState({ stacks: [stack({ id: MAIN, name: 'Main', cues: mainCues, atEnd: true })] })
	assert.equal(await learn('stack_fire', { stack: MAIN, position: '1' }), undefined)
	assert.equal(await learn('set_global_buffer', { ms: 500 }), undefined)
})

test('volume_set refuses anything outside 0…100 and never clamps; "60" is 0.6 with a 1 s fade', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	for (const level of ['', '600', '-1', 'x', '100.5']) {
		await press(defs, 'volume_set', { group: G1, level, fade: 1 })
	}
	assert.equal(f.refusals.length, 5)
	assert.ok(f.refusals.every((r) => r.message === 'Enter a level between 0 and 100'))
	assert.ok(
		f.calls.every((c) => c.method === 'refuse'),
		'nothing sent',
	)

	f.calls.length = 0
	await press(defs, 'volume_set', { ...defaults(defs.volume_set), level: '60' })
	await press(defs, 'brightness_set', { group: 'all', level: '$(internal:b)', fade: 0 }, { 'internal:b': '25' })
	assert.deepEqual(f.calls, [
		{ method: 'setLevel', args: ['volume', G1, 0.6, 1, 'Screens: Set Volume (Tables)'] },
		{ method: 'setLevel', args: ['brightness', 'all', 0.25, 0, 'Screens: Set Brightness (All screens)'] },
	])
})

test('screen actions start on the first group, list All screens last, and start on All only with no groups', () => {
	const defs = getActionDefinitions(makeContext({ state: show() }).ctx)
	for (const id of [
		'volume_set',
		'volume_step',
		'volume_mute',
		'brightness_set',
		'brightness_step',
		'blackout',
		'identify',
	]) {
		const opt = defs[id].options.find((o) => o.id === 'group')
		assert.equal(opt.default, G1, id)
		assert.deepEqual(opt.choices.at(-1), { id: 'all', label: 'All screens' }, id)
		assert.equal(opt.allowCustom, true)
	}
	const level = defs.volume_set.options.find((o) => o.id === 'level')
	assert.equal(level.type, 'textinput')
	assert.equal(level.default, '')
	assert.equal(level.useVariables, true)
	assert.equal(defs.volume_set.options.find((o) => o.id === 'fade').default, 1)
	assert.equal(defs.blackout.options.find((o) => o.id === 'fade').default, 2)
	assert.equal(defs.blackout.options.find((o) => o.id === 'fade').max, 30)

	const empty = getActionDefinitions(makeContext({ state: makeState({}) }).ctx)
	assert.equal(empty.volume_set.options.find((o) => o.id === 'group').default, 'all')
})

test('steps, mute, blackout and identify reach the commands with their options', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'volume_step', defaults(defs.volume_step))
	await press(defs, 'brightness_step', { group: G2, step: '-5', fade: 0 })
	await press(defs, 'volume_step', { group: G1, step: 0, fade: 0 })
	await press(defs, 'volume_mute', defaults(defs.volume_mute))
	await press(defs, 'blackout', defaults(defs.blackout))
	await press(defs, 'blackout', { group: 'all', fade: 99 })
	await press(defs, 'identify', { group: 'all', mode: 'on' })
	assert.deepEqual(f.calls, [
		{ method: 'stepLevel', args: ['volume', G1, 0.1, 0, 'Screens: Volume Up/Down (Tables)'] },
		{ method: 'stepLevel', args: ['brightness', G2, -0.05, 0, 'Screens: Brightness Up/Down (Lobby)'] },
		{ method: 'refuse', args: ['Screens: Volume Up/Down (Tables)', 'Enter a step between -100 and 100, other than 0'] },
		{ method: 'mute', args: [G1, 'toggle', 'Screens: Mute (Tables)'] },
		{ method: 'blackout', args: [G1, 2, 'Screens: Blackout (Tables)'] },
		{ method: 'blackout', args: ['all', 30, 'Screens: Blackout (All screens)'] },
		{ method: 'identify', args: ['all', 'on', 'Screens: Identify (All screens)'] },
	])
})

test('set_auto_distribute: a stored button with no mode does what its checkbox says; a new button starts Off', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'set_auto_distribute', { enabled: false }) // a stored button with no `mode`
	await press(defs, 'set_auto_distribute', { enabled: true })
	await press(defs, 'set_auto_distribute', { mode: 'set', enabled: false })
	await press(defs, 'set_auto_distribute', { mode: 'toggle', enabled: true })
	await press(defs, 'set_auto_distribute', defaults(defs.set_auto_distribute))
	assert.deepEqual(
		f.calls.map((c) => [c.method, c.args[0]]),
		[
			['setAutoDistribute', 'off'],
			['setAutoDistribute', 'on'],
			['setAutoDistribute', 'off'],
			['setAutoDistribute', 'toggle'],
			['setAutoDistribute', 'off'],
		],
	)
	const [mode, enabled] = defs.set_auto_distribute.options
	assert.equal(mode.id, 'mode')
	assert.equal(mode.default, 'set')
	assert.deepEqual(mode.choices[0], { id: 'set', label: 'On or off, as ticked below' })
	assert.equal(enabled.id, 'enabled')
	assert.equal(enabled.label, 'Enabled')
	assert.equal(enabled.default, false)
})

test('set_operator_menu: defaults toggle and keep; no choice removes passcode protection', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'set_operator_menu', defaults(defs.set_operator_menu))
	await press(defs, 'set_operator_menu', { mode: 'on', passcode: 'on' })
	await press(defs, 'set_operator_menu', { mode: 'off', passcode: 'off' }) // a hand-edited value is not "off"
	assert.deepEqual(
		f.calls.map((c) => c.args.slice(0, 2)),
		[
			['toggle', 'keep'],
			['on', 'on'],
			['off', 'keep'],
		],
	)
	const passcode = defs.set_operator_menu.options.find((o) => o.id === 'passcode')
	assert.deepEqual(
		passcode.choices.map((c) => c.id),
		['keep', 'on'],
	)
})

test('cue_slot arms the cue by default, notes the press first, and an empty slot does nothing', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	const opts = defaults(defs.cue_slot)
	assert.equal(opts.mode, 'standby')
	assert.equal(opts.stack, 'focus')
	assert.deepEqual(
		defs.cue_slot.options.find((o) => o.id === 'mode').choices.find((c) => c.id === 'go'),
		{ id: 'go', label: 'Fire the cue at once' },
	)

	await press(defs, 'cue_slot', { ...opts, slot: 2 })
	assert.deepEqual(f.ui, [{ method: 'notePagePress', args: [MAIN] }])
	assert.deepEqual(f.calls, [{ method: 'standbyCue', args: [C(2), 'Cue List Slot 2 (Main)'] }])

	await press(defs, 'cue_slot', { stack: BAR, slot: '1', mode: 'go' })
	assert.deepEqual(f.calls.at(-1), { method: 'fireCue', args: [C(6), 'Cue List Slot 1 (Bar)'] })

	f.calls.length = 0
	f.ui.length = 0
	await press(defs, 'cue_slot', { stack: BAR, slot: 3, mode: 'standby' }) // Bar has 2 cues
	assert.deepEqual(f.ui, [{ method: 'notePagePress', args: [BAR] }])
	assert.deepEqual(f.calls, [])

	// The page the UiStore shows: page 2 of Main (page size 2) starts at row 2
	f.options.cfg = { cueListPageSize: 2 }
	f.options.pageStart = { [MAIN]: 2 }
	await press(defs, 'cue_slot', { stack: MAIN, slot: 2, mode: 'standby' })
	assert.deepEqual(f.calls, [{ method: 'standbyCue', args: [C(4), 'Cue List Slot 2 (Main)'] }])
})

test('Cue List Slot presses that cannot work are refused visibly: no focus, a stale stack, an unknown name, a slot off the page, no connection', async () => {
	const STALE = '8F2A1C00-0000-4000-8000-0000000000FF'
	const f = makeContext({
		state: show({ transport: { mode: 'following', selectedStackId: null, selectedStack: null } }),
	})
	const defs = getActionDefinitions(f.ctx)
	for (const mode of ['standby', 'go']) {
		await press(defs, 'cue_slot', { stack: 'focus', slot: 1, mode })
		await press(defs, 'cue_slot', { stack: STALE, slot: 1, mode })
		await press(defs, 'cue_slot', { stack: 'Old Stack', slot: 1, mode })
	}
	assert.deepEqual(f.refusals, [
		{ label: 'Cue List Slot 1 (Focused cue stack)', message: 'No stack focused' },
		{ label: 'Cue List Slot 1', message: 'That cue stack is no longer in the show' },
		{ label: 'Cue List Slot 1 (Old Stack)', message: 'Stack not found: Old Stack' },
		{ label: 'Cue List Slot 1 (Focused cue stack)', message: 'No stack focused' },
		{ label: 'Cue List Slot 1', message: 'That cue stack is no longer in the show' },
		{ label: 'Cue List Slot 1 (Old Stack)', message: 'Stack not found: Old Stack' },
	])
	assert.ok(
		f.calls.every((c) => c.method === 'refuse'),
		'nothing is sent',
	)

	// A slot outside 1…page size is refused, not ignored (page size 8 by default)
	f.calls.length = 0
	f.refusals.length = 0
	for (const slot of [0, 9, 'x']) await press(defs, 'cue_slot', { stack: MAIN, slot, mode: 'go' })
	assert.deepEqual(
		f.refusals.map((r) => r.message),
		Array(3).fill('Slot must be between 1 and 8 (the cue list page size)'),
	)
	assert.equal(f.refusals[1].label, 'Cue List Slot 9 (Main)')
	assert.ok(
		f.calls.every((c) => c.method === 'refuse'),
		'nothing is sent',
	)

	// A genuinely empty slot (Bar has 2 cues) is still nothing to do
	f.calls.length = 0
	await press(defs, 'cue_slot', { stack: BAR, slot: 3, mode: 'go' })
	assert.deepEqual(f.calls, [])

	// Before any state (or with no link online): "not sent", never silent, and never "refused"
	const offline = makeContext({ online: false })
	const none = getActionDefinitions(offline.ctx)
	await press(none, 'cue_slot', { stack: 'focus', slot: 1, mode: 'go' })
	await press(none, 'cue_slot', { stack: MAIN, slot: 2, mode: 'standby' })
	assert.deepEqual(offline.calls, [
		{ method: 'notSent', args: ['Cue List Slot 1 (Focused cue stack)'] },
		{ method: 'notSent', args: ['Cue List Slot 2'] },
	])
	assert.deepEqual(offline.refusals, [])

	// Offline with the last state kept: the cue is known, so the command goes to the CommandsApi, which records "not sent"
	const kept = makeContext({ state: show(), online: false })
	await press(getActionDefinitions(kept.ctx), 'cue_slot', { stack: MAIN, slot: 2, mode: 'go' })
	assert.deepEqual(kept.calls, [{ method: 'fireCue', args: [C(2), 'Cue List Slot 2 (Main)'] }])
})

test('Cue List Slot on a server that knows no cue ids needs a newer server, whatever its stack', async () => {
	const without = (list) => list.map((c) => ({ ...c, id: null }))
	const f = makeContext({
		state: show({
			stacks: [stack({ id: MAIN, name: 'Main', cues: without(mainCues) })],
			commands: V1_COMMANDS,
			capabilities: [],
		}),
	})
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'cue_slot', { stack: BAR, slot: 1, mode: 'standby' }) // a stack this server does not have
	await press(defs, 'cue_slot', { stack: MAIN, slot: 1, mode: 'go' })
	assert.deepEqual(f.calls, [
		{ method: 'unsupported', args: ['Cue List Slot 1'] },
		{ method: 'unsupported', args: ['Cue List Slot 1 (Main)'] },
	])
})

test('the name of a press never holds an id: it is the message an operator reads', async () => {
	const GONE = '8F2A1C00-0000-4000-8000-0000000000FF'
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'stack_go', { stack: GONE })
	await press(defs, 'blackout', { group: GONE, fade: 2 })
	await press(defs, 'module_enable', { module: GONE })
	await press(defs, 'stack_go_cue', { cue: GONE })
	assert.deepEqual(
		f.calls.map((c) => c.args.at(-1)),
		['Cue Stack GO', 'Screens: Blackout', 'Module Enable', 'Cue Stack Go Cue'],
	)
})

test('cue_page moves the page of the resolved stack through the UiStore', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	await press(defs, 'cue_page', defaults(defs.cue_page))
	await press(defs, 'cue_page', { stack: BAR, direction: 'standby' })
	assert.deepEqual(f.ui, [
		{ method: 'movePage', args: [MAIN, 'next'] },
		{ method: 'movePage', args: [BAR, 'standby'] },
	])
	assert.deepEqual(f.calls, [])
})

test('Cue List Page presses that cannot work are refused visibly, as Cue List Slot does: no focus, a stale stack, an unknown name, no connection', async () => {
	const STALE = '8F2A1C00-0000-4000-8000-0000000000FF'
	const f = makeContext({
		state: show({ transport: { mode: 'following', selectedStackId: null, selectedStack: null } }),
	})
	const defs = getActionDefinitions(f.ctx)
	for (const direction of ['next', 'standby']) {
		for (const stack of ['focus', STALE, 'Old Stack']) await press(defs, 'cue_page', { stack, direction })
	}
	const refusals = [
		{ label: 'Cue List Page (Focused cue stack)', message: 'No stack focused' },
		{ label: 'Cue List Page', message: 'That cue stack is no longer in the show' },
		{ label: 'Cue List Page (Old Stack)', message: 'Stack not found: Old Stack' },
	]
	assert.deepEqual(f.refusals, [...refusals, ...refusals])
	assert.deepEqual(f.ui, [], 'no page is turned')

	// Not connected: "not sent", as for a slot. With the last state kept too, since the page could not be seen to turn
	for (const state of [undefined, show()]) {
		const offline = makeContext({ state, online: false })
		const none = getActionDefinitions(offline.ctx)
		await press(none, 'cue_page', { stack: 'focus', direction: 'next' })
		await press(none, 'cue_page', { stack: MAIN, direction: 'previous' })
		assert.deepEqual(offline.calls, [
			{ method: 'notSent', args: ['Cue List Page (Focused cue stack)'] },
			{ method: 'notSent', args: [state ? 'Cue List Page (Main)' : 'Cue List Page'] },
		])
		assert.deepEqual(offline.refusals, [])
		assert.deepEqual(offline.ui, [])
	}
})

test('module dropdowns hide unavailable modules for enable and toggle, list all for disable', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	const choices = (id) => defs[id].options.find((o) => o.id === 'module').choices.map((c) => c.id)
	assert.deepEqual(choices('module_enable'), [M1])
	assert.deepEqual(choices('module_toggle'), [M1])
	assert.deepEqual(choices('module_disable'), [M1, M2])
	await press(defs, 'module_toggle', { module: M1 })
	await press(defs, 'module_disable', { module: 'Locked Module' })
	assert.deepEqual(f.calls, [
		{ method: 'moduleSet', args: [M1, 'toggle', 'Module Enable/Disable (Live Poll)'] },
		{ method: 'moduleSet', args: ['Locked Module', 'disable', 'Module Disable (Locked Module)'] },
	])
})

test('global, focus, lock and select actions call the matching commands', async () => {
	const f = makeContext({ state: show() })
	const defs = getActionDefinitions(f.ctx)
	for (const id of [
		'global_go',
		'global_pause_toggle',
		'focus_go',
		'focus_pause_toggle',
		'focus_reset',
		'unlock_transport',
	]) {
		await press(defs, id, {})
	}
	await press(defs, 'lock_transport', { stack: BAR })
	await press(defs, 'select_stack', { stack: MAIN })
	await press(defs, 'stack_reset', { stack: BAR })
	await press(defs, 'stack_go_cue', { cue: C(3) })
	await press(defs, 'set_global_buffer', { ms: '1500' })
	assert.deepEqual(f.calls, [
		{ method: 'go', args: ['global', 'Global GO'] },
		{ method: 'togglePause', args: ['global', 'Global Pause/Resume'] },
		{ method: 'go', args: ['focus', 'Focus GO'] },
		{ method: 'togglePause', args: ['focus', 'Focus Pause/Resume'] },
		{ method: 'reset', args: ['focus', 'Focus Reset to Top'] },
		{ method: 'unlock', args: ['Cue Stack Focus Unlock'] },
		{ method: 'lock', args: [BAR, 'Cue Stack Focus Lock (Bar)'] },
		{ method: 'select', args: [MAIN, 'Select Cue Stack (Main)'] },
		{ method: 'reset', args: [{ stack: BAR }, 'Cue Stack Reset to Top (Bar)'] },
		{ method: 'fireCue', args: [C(3), 'Cue Stack Go Cue (Main · Q3: Awards)'] },
		{ method: 'setGlobalBuffer', args: [1500, 'Set Global Cue Buffer'] },
	])
})
