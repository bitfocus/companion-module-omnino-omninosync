// The feedbacks. Drives dist/feedbacks.js through the fake ModuleContext.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { distUrl } from './lib/paths.mjs'
import { makeContext, makeState } from './lib/fake-context.mjs'

const { combineRgb } = await import('@companion-module/base')
const { getFeedbackDefinitions, FLASHING_FEEDBACK_IDS } = await import(distUrl('feedbacks.js'))
const { CUE_TYPE_COLOURS } = await import(distUrl('format.js'))
const { V1_COMMANDS, CAPABILITY_COMMANDS } = await import(distUrl('protocol.js'))
const { emptyState } = await import(distUrl('state.js'))

// ---------------------------------------------------------------------------------------------------------------
// A small v2 show (views as parseState builds them)

const MAIN = '8F2A1C00-0000-4000-8000-000000000001'
const BAR = '8F2A1C00-0000-4000-8000-000000000002'
const C = (n) => `C0000000-0000-4000-8000-00000000000${n}`
const G1 = '6A000000-0000-4000-8000-000000000001'
const G2 = '6A000000-0000-4000-8000-000000000002'
const G3 = '6A000000-0000-4000-8000-000000000003'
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
const mainStack = (over = {}) =>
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
		videoTimeRemaining: 8.2,
		videoDuration: 120,
		videoLoops: false,
		...over,
	})
const barStack = (over = {}) =>
	stack({
		id: BAR,
		name: 'Bar',
		cues: [cue(C(6), 1, 'Loop'), cue(C(7), 2, 'Still', 'image')],
		standbyCue: 'Loop',
		standbyIndex: 1,
		standbyCueId: C(6),
		playbackState: 'paused',
		...over,
	})
const show = (over = {}) =>
	makeState({
		stacks: [mainStack(), barStack()],
		groups: [
			group({
				id: G1,
				name: 'Tables',
				volume: 0.6,
				reportedVolume: 0.6,
				screens: 24,
				connected: 23,
				offline: 1,
				lowestBattery: 0.31,
				identifying: 1,
			}),
			group({
				id: G2,
				name: 'Lobby',
				reportedVolume: 0.45,
				muted: true,
				screens: 4,
				connected: 4,
				blackout: true,
				lowestBattery: 0.12,
			}),
			group({ id: G3, name: 'Empty', blackout: false }),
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
		screens: {
			total: 28,
			connected: 27,
			offline: 1,
			ungrouped: 0,
			lowestBattery: 0.12,
			lowestBatteryScreen: 'Lobby 2',
			lowBattery: 1,
			criticalBattery: 0,
			identifying: 1,
		},
		distribution: {
			active: true,
			files: 1,
			receiving: 3,
			waiting: 5,
			done: 96,
			failed: 2,
			total: 120,
			progress: 0.816,
			autoDistributeRunning: true,
		},
		operatorMenu: { enabled: true, passcodeProtected: true },
		system: {
			inControl: true,
			role: 'main',
			apiVersion: 2,
			serverVersion: '1.0.70',
			licensesUsed: 58,
			licensesAvailable: 60,
			globalCueBufferMs: 2000,
			autoDistribute: true,
		},
		transport: { mode: 'following', selectedStackId: MAIN, selectedStack: 'Main' },
		commands: V2_COMMANDS,
		capabilities: CAPABILITIES,
		...over,
	})

const event = (feedbackId, options, image) => ({ id: 'f', controlId: 'c', feedbackId, type: 'boolean', options, image })
/** The options a new feedback starts with. */
const defaults = (def) => Object.fromEntries(def.options.map((o) => [o.id, o.default]))
const check = (defs, id, options = {}, image) =>
	defs[id].callback(event(id, { ...defaults(defs[id]), ...options }, image), {})

// ---------------------------------------------------------------------------------------------------------------

test('FLASHING_FEEDBACK_IDS is exactly the flashing three', () => {
	assert.deepEqual([...FLASHING_FEEDBACK_IDS], ['standby_ready', 'countdown_ending', 'server_lost'])
	const defs = getFeedbackDefinitions(makeContext({ state: show() }).ctx)
	for (const id of FLASHING_FEEDBACK_IDS) assert.ok(defs[id], id)
})

test('the feedbacks, each of the right kind', () => {
	const defs = getFeedbackDefinitions(makeContext({ state: show() }).ctx)
	const advanced = ['countdown_bar', 'cue_label', 'cue_type_colour', 'level_bar']
	const boolean = [
		'focus_playing',
		'focus_stopped',
		'focus_paused',
		'playback_playing',
		'playback_stopped',
		'playback_paused',
		'stack_playing',
		'stack_stopped',
		'stack_paused',
		'stack_focused',
		'stack_locked',
		'transport_locked',
		'stack_text_stale',
		'group_text_stale',
		'module_text_stale',
		'standby_ready',
		'countdown_below',
		'countdown_ending',
		'cue_state',
		'cue_slot_state',
		'cue_type_is',
		'server_connected',
		'server_lost',
		'not_in_control',
		'backup_in_control',
		'control_conflict',
		'last_command_refused',
		'licence_warning',
		'screens_offline',
		'battery_low',
		'screens_identifying',
		'group_blackout',
		'group_muted',
		'module_enabled',
		'distribution_active',
		'distribution_failed',
		'auto_distribute_on',
		'operator_menu_on',
		'server_outdated',
	]
	assert.deepEqual(Object.keys(defs).sort(), [...advanced, ...boolean].sort())
	for (const id of advanced) assert.equal(defs[id].type, 'advanced', id)
	for (const id of boolean) assert.equal(defs[id].type, 'boolean', id)
})

test('stack_focused follows the lock first, then the selection', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'stack_focused', { stack: MAIN }), true)
	assert.equal(check(defs, 'stack_focused', { stack: BAR }), false)
	assert.equal(check(defs, 'stack_focused', { stack: 'Main' }), true, 'an old button’s stored name')

	f.options.state = show({
		transport: { mode: 'locked', lockedStackId: BAR, lockedStack: 'Bar', selectedStackId: MAIN, selectedStack: 'Main' },
	})
	assert.equal(check(defs, 'stack_focused', { stack: BAR }), true)
	assert.equal(check(defs, 'stack_focused', { stack: MAIN }), false)
	assert.equal(check(defs, 'stack_locked', { stack: BAR }), true)
	assert.equal(check(defs, 'stack_locked', { stack: MAIN }), false)
	assert.equal(check(defs, 'transport_locked'), true)
	assert.equal(check(defs, 'focus_paused'), true, 'Bar is paused')
	assert.equal(check(defs, 'focus_playing'), false)

	// v1: the lock is known by name only
	f.options.state = show({ transport: { mode: 'locked', lockedStackId: null, lockedStack: 'Bar' } })
	assert.equal(check(defs, 'stack_locked', { stack: BAR }), true)
	assert.equal(check(defs, 'stack_focused', { stack: BAR }), true)
})

test('stack_text_stale: on when the stack id is gone, its name differs or its variable key moved; never resolves a stale id by name', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	const def = defs.stack_text_stale
	assert.equal(def.type, 'boolean')
	assert.deepEqual(
		def.options.map((o) => [o.id, o.type]),
		[
			['stack', 'dropdown'],
			['name', 'textinput'],
			['key', 'textinput'],
		],
	)
	// Plain text: nobody is invited to put a variable in
	for (const o of def.options.slice(1)) assert.ok(!o.useVariables, o.id)
	assert.equal(def.defaultStyle.text, 'STACK\\nNOT IN SHOW')

	// The button's text still reads its own stack's variables
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, key: 'Main' }), false)
	assert.equal(check(defs, 'stack_text_stale', { stack: BAR, key: 'Bar' }), false)
	// Renamed: the key the text uses now belongs to another stack, or to none
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, key: 'Bar' }), true)
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, key: 'Keynote' }), true)
	// The stack is gone (deleted, or another event): on, even when a stack of the same name and key is in the show
	const STALE = '8F2A1C00-0000-4000-8000-0000000000FF'
	assert.equal(check(defs, 'stack_text_stale', { stack: STALE, key: 'Main' }), true)
	// The name it was made with: compared with the stack's name now, whatever its key
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: 'Main' }), false)
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: 'Keynote' }), true)
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: 'Bar' }), true, 'the name of another stack')
	assert.equal(check(defs, 'stack_text_stale', { stack: STALE, name: 'Main' }), true)
	// Both given: either one that differs is enough
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: 'Main', key: 'Main' }), false)
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: 'Main', key: 'Main_8f2a1c' }), true)
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: 'Keynote', key: 'Main' }), true)
	// Neither (an empty option is not compared): only the stack id is checked
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: '', key: '' }), false)
	assert.equal(check(defs, 'stack_text_stale', { stack: STALE, name: '', key: '' }), true)
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: undefined, key: undefined }), false)
})

test('group_text_stale and module_text_stale: on when the id is gone, its name differs or its variable key moved; never by name', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	const STALE_GROUP = '6A000000-0000-4000-8000-0000000000FF'
	const STALE_MODULE = '3B000000-0000-4000-8000-0000000000FF'
	const cases = [
		['group_text_stale', 'group', G1, 'Tables', 'Tables', 'Lobby', STALE_GROUP, 'GROUP\\nNOT IN SHOW'],
		[
			...['module_text_stale', 'module', M1, 'Live Poll', 'Live_Poll', 'Locked_Module', STALE_MODULE],
			'MODULE\\nNOT IN SHOW',
		],
	]
	for (const [id, option, live, name, key, otherKey, stale, text] of cases) {
		const def = defs[id]
		assert.equal(def.type, 'boolean', id)
		assert.deepEqual(
			def.options.map((o) => [o.id, o.type]),
			[
				[option, 'dropdown'],
				['name', 'textinput'],
				['key', 'textinput'],
			],
			id,
		)
		for (const o of def.options.slice(1)) assert.ok(!o.useVariables, `${id}: ${o.id}`)
		assert.equal(def.defaultStyle.text, text, id)
		assert.equal(check(defs, id, { [option]: live, key }), false, `${id}: its own key`)
		assert.equal(check(defs, id, { [option]: live, key: otherKey }), true, `${id}: renamed`)
		assert.equal(check(defs, id, { [option]: live, key: 'Gone' }), true, `${id}: renamed`)
		assert.equal(check(defs, id, { [option]: stale, key }), true, `${id}: gone, though its name and key are back`)
		assert.equal(check(defs, id, { [option]: live, name }), false, `${id}: its own name`)
		assert.equal(check(defs, id, { [option]: live, name: 'Another' }), true, `${id}: another name`)
		assert.equal(check(defs, id, { [option]: live, name: 'Another', key }), true, `${id}: another name, the same key`)
		assert.equal(check(defs, id, { [option]: live, name, key: otherKey }), true, `${id}: the same name, another key`)
		assert.equal(check(defs, id, { [option]: live, name: '', key: '' }), false, `${id}: no name, no key`)
		assert.equal(check(defs, id, { [option]: stale, name: '', key: '' }), true, `${id}: no name, no key, gone`)
	}
	// A name stored by an old button is not an id: gone
	assert.equal(check(defs, 'group_text_stale', { group: 'Tables', key: 'Tables' }), true)
})

test('offline, the NOT IN SHOW checks keep what they last read; with no connection yet they are off', () => {
	const lastSeen = Date.now() - 7000
	const f = makeContext({ state: show(), online: false, lastStateAt: lastSeen })
	const defs = getFeedbackDefinitions(f.ctx)
	const GONE = '8F2A1C00-0000-4000-8000-0000000000FF'
	const cases = [
		['stack_text_stale', { stack: MAIN, name: 'Main', key: 'Main' }, false],
		['stack_text_stale', { stack: MAIN, name: 'Keynote' }, true],
		['stack_text_stale', { stack: MAIN, name: 'Main', key: 'Main_8f2a1c' }, true],
		['stack_text_stale', { stack: GONE, name: 'Main' }, true],
		['group_text_stale', { group: G1, name: 'Tables' }, false],
		['group_text_stale', { group: G1, name: 'Bar' }, true],
		['group_text_stale', { group: GONE, name: 'Tables' }, true],
		['module_text_stale', { module: M1, name: 'Live Poll' }, false],
		['module_text_stale', { module: M1, name: 'Quiz' }, true],
		['module_text_stale', { module: GONE, name: 'Live Poll' }, true],
	]
	for (const [id, options, on] of cases) {
		const what = `${id} ${JSON.stringify(options)}`
		f.options.online = true
		assert.equal(check(defs, id, options), on, `${what}: online`)
		f.options.online = false
		assert.equal(check(defs, id, options), on, `${what}: offline`)
	}
	// Companion started before the server, or was given another server: nothing is known of any show
	f.options.lastStateAt = null
	f.options.state = emptyState()
	for (const [id, options] of cases) assert.equal(check(defs, id, options), false, `${id}: no connection yet`)
})

test('a server that lists no groups or modules: their NOT IN SHOW checks are off, since nothing says they are gone', () => {
	const f = makeContext({ state: show({ groups: [], groupsKnown: false, modules: [], modulesKnown: false }) })
	const defs = getFeedbackDefinitions(f.ctx)
	for (const online of [true, false]) {
		Object.assign(f.options, { online, lastStateAt: Date.now() })
		assert.equal(check(defs, 'group_text_stale', { group: G1, name: 'Tables', key: 'Tables' }), false)
		assert.equal(check(defs, 'module_text_stale', { module: M1, name: 'Live Poll', key: 'Live_Poll' }), false)
	}
	// A server that lists them and has none: gone
	f.options.state = show({ groups: [], modules: [] })
	assert.equal(check(defs, 'group_text_stale', { group: G1, name: 'Tables' }), true)
	assert.equal(check(defs, 'module_text_stale', { module: M1, name: 'Live Poll' }), true)
})

test('group_text_stale is never on for All screens, the picker’s default in an event with no groups: All screens is never gone', () => {
	for (const state of [show(), show({ groups: [] })]) {
		const f = makeContext({ state })
		const defs = getFeedbackDefinitions(f.ctx)
		const def = defs.group_text_stale
		// A feedback added by hand in an event with no groups starts on All screens
		if (state.groups.length === 0) assert.equal(defaults(def).group, 'all')
		assert.equal(check(defs, 'group_text_stale', { group: 'all', key: '' }), false, `${state.groups.length} groups`)
		assert.equal(
			check(defs, 'group_text_stale', { group: 'all', name: 'Tables', key: 'Tables' }),
			false,
			'whatever name and key it holds',
		)
		assert.equal(check(defs, 'group_text_stale'), false, 'its defaults')
	}
	// The stack and module pickers offer no such choice: the focused stack is not a stack option of stack_text_stale
	const defs = getFeedbackDefinitions(makeContext({ state: show() }).ctx)
	assert.ok(!defs.stack_text_stale.options[0].choices.some((c) => c.id === 'focus'))
	assert.ok(!defs.module_text_stale.options[0].choices.some((c) => c.id === 'all'))
})

test('the NOT IN SHOW check compares a name as it is: spaces at its ends, accents, no Latin letters, none at all, text that looks like a variable', () => {
	const named = (name, key = 'K') => show({ stacks: [mainStack({ name, key }), barStack()] })
	const f = makeContext()
	const defs = getFeedbackDefinitions(f.ctx)
	/** The button was made while the stack was called `was`; now it is called `now`, with the same variable key. */
	const stale = (was, now) => {
		f.options.state = named(now)
		return check(defs, 'stack_text_stale', { stack: MAIN, name: was, key: 'K' })
	}
	const differ = [
		['客席', '舞台'],
		['Été', 'Âtÿ'],
		['Main', 'Main '],
		[' Main', 'Main'],
		['Main Stage', 'Main  Stage'],
		['main', 'Main'],
		[' ', '  '],
		['100', '100.0'],
		['$(internal:time_hms)', '$(internal:date_iso)'],
		['=1+1', '=2'],
	]
	for (const [a, b] of differ) {
		assert.equal(stale(a, a), false, `${JSON.stringify(a)} is still ${JSON.stringify(a)}`)
		assert.equal(stale(b, b), false, `${JSON.stringify(b)} is still ${JSON.stringify(b)}`)
		assert.equal(stale(a, b), true, `${JSON.stringify(a)} became ${JSON.stringify(b)}`)
		assert.equal(stale(b, a), true, `${JSON.stringify(b)} became ${JSON.stringify(a)}`)
	}
	// A stack with no name is shown as "(no name)", and a button is made with that
	assert.equal(stale('(no name)', ''), false)
	assert.equal(stale('(no name)', 'Main'), true)
	assert.equal(stale('Main', ''), true)
	// é as one character or as e and an accent: the same name on the button, so the same name here
	assert.equal(stale('Caf\u00e9', 'Cafe\u0301'), false)
	// As the presets store a name that looks like a variable, so that Companion leaves it alone
	assert.equal(stale('Hall $ (omninosync:in_control)', 'Hall $(omninosync:in_control)'), false)
	assert.equal(stale('Hall $ (omninosync:in_control)', 'Hall $(omninosync:server_role)'), true)
	// Not text: a button edited by hand, or by a script
	f.options.state = named('2024')
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: 2024 }), false)
	assert.equal(check(defs, 'stack_text_stale', { stack: MAIN, name: null }), false)
})

test('the NOT IN SHOW checks say what they check, and what the two text options are for', () => {
	const defs = getFeedbackDefinitions(makeContext({ state: show() }).ctx)
	for (const [id, title, noun, kind] of [
		['stack_text_stale', 'Cue Stack', 'cue stack', 'stack'],
		['group_text_stale', 'Screen Group', 'screen group', 'group'],
		['module_text_stale', 'Module', 'module', 'module'],
	]) {
		const def = defs[id]
		const [, name, key] = def.options
		assert.equal(def.name, `${title} Not In Show (button text)`)
		assert.match(def.description, new RegExp(`${noun} this button was made for is no longer in the show`), id)
		assert.match(def.description, /has another name/, id)
		assert.match(def.description, /variables/, id)
		assert.match(name.label, /name when the button was made/i, id)
		assert.match(name.tooltip, /\(no name\)/, id)
		assert.match(key.label, new RegExp(`${kind}_<key>_`), id)
		assert.match(key.tooltip, /only if the button's text uses/, id)
		for (const o of [name, key]) assert.match(o.tooltip, /Empty: not compared/, `${id}: ${o.id}`)
	}
})

test('group_muted on All screens follows screens.allMuted; without it, every group with screens muted', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	const screens = show().screens
	const muted = (p) => group({ muted: true, screens: 4, connected: 4, ...p })
	// The server's word wins, whatever the groups say
	f.options.state = show({ screens: { ...screens, allMuted: true } })
	assert.equal(check(defs, 'group_muted', { group: 'all' }), true)
	f.options.state = show({
		groups: [muted({ id: G1, name: 'Tables' }), muted({ id: G2, name: 'Lobby' })],
		screens: { ...screens, allMuted: false },
	})
	assert.equal(check(defs, 'group_muted', { group: 'all' }), false, 'a screen in no group is not muted')
	// No groups at all, every screen in no group muted
	f.options.state = show({ groups: [], screens: { ...screens, ungrouped: 3, allMuted: true } })
	assert.equal(check(defs, 'group_muted', { group: 'all' }), true)
	// An older server: a group with no screens (never muted by the server) does not count
	f.options.state = show({
		groups: [muted({ id: G1, name: 'Tables' }), muted({ id: G2, name: 'Lobby' }), group({ id: G3, name: 'Empty' })],
	})
	assert.equal(check(defs, 'group_muted', { group: 'all' }), true)
	f.options.state = show({ groups: [group({ id: G3, name: 'Empty', muted: true })] })
	assert.equal(check(defs, 'group_muted', { group: 'all' }), false, 'no group with screens: nothing to call muted')
	f.options.state = show({ groups: [muted({ id: G1, name: 'Tables' }), group({ id: G2, name: 'Lobby', screens: 4 })] })
	assert.equal(check(defs, 'group_muted', { group: 'all' }), false)
	// One group: its own muted flag
	assert.equal(check(defs, 'group_muted', { group: G1 }), true)
	assert.equal(check(defs, 'group_muted', { group: G2 }), false)
})

test('offline: every feedback is off except connection, control, last-refused and NOT IN SHOW ones, and a cue button reads the offline text', async () => {
	const lastResult = {
		command: 'Focus GO',
		status: 'not sent',
		message: 'Not connected',
		code: null,
		at: performance.now(),
	}
	const online = makeContext({ state: show(), lastResult, conflict: true, blinkOn: true })
	const defs = getFeedbackDefinitions(online.ctx)
	const run = (id) =>
		defs[id].callback(
			event(id, { ...defaults(defs[id]), stack: MAIN, cue: C(2), group: G2, module: M1 }, undefined),
			{},
		)

	// With the link up, most of them are on in this show
	const onWhileOnline = Object.keys(defs).filter((id) => {
		const r = run(id)
		return r === true || (typeof r === 'object' && Object.keys(r).length > 0)
	})
	assert.ok(onWhileOnline.length >= 20, `only ${onWhileOnline.join(', ')}`)

	const EXCEPTIONS = ['server_connected', 'server_lost', 'not_in_control', 'control_conflict', 'last_command_refused']
	online.options.online = false
	for (const id of Object.keys(defs)) {
		const r = run(id)
		if (EXCEPTIONS.includes(id)) continue
		if (id === 'cue_label') assert.deepEqual(r, { text: 'OFFLINE' }, id)
		else if (defs[id].type === 'advanced') assert.deepEqual(r, {}, id)
		else assert.equal(r, false, id)
	}
	assert.equal(run('server_connected'), false)
	assert.equal(run('server_lost'), true)
	assert.equal(run('not_in_control'), true, 'every link offline')
	assert.equal(run('control_conflict'), true)
	assert.equal(run('last_command_refused'), true, 'a GO pressed while the link is down still shows')
})

test('server_lost flashes only when a server is configured; server_connected follows the routed link', () => {
	const f = makeContext({ state: show(), online: false, blinkOn: true })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'server_lost'), true)
	f.options.blinkOn = false
	assert.equal(check(defs, 'server_lost'), false)
	f.options.blinkOn = true
	f.options.configured = false
	assert.equal(check(defs, 'server_lost'), false)
	f.options.online = true
	f.options.configured = true
	assert.equal(check(defs, 'server_lost'), false)
	assert.equal(check(defs, 'server_connected'), true)
})

test('not_in_control, backup_in_control and control_conflict', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'not_in_control'), false)
	assert.equal(check(defs, 'backup_in_control'), false)

	f.options.state = show({ system: { inControl: false, role: 'main', apiVersion: 2 } })
	assert.equal(check(defs, 'not_in_control'), true)

	// The backup is routed and in control, but the main refused the passcode: still lit
	f.options.state = show({ system: { inControl: true, role: 'backup', apiVersion: 2 } })
	f.options.controlling = 'backup'
	f.options.links = [
		{ role: 'main', status: 'passcode refused', online: false, inControl: null, serverVersion: '', lastStateAt: null },
		{
			role: 'backup',
			status: 'connected',
			online: true,
			inControl: true,
			serverVersion: '1.0.70',
			lastStateAt: Date.now(),
		},
	]
	assert.equal(check(defs, 'backup_in_control'), true)
	assert.equal(check(defs, 'not_in_control'), true)
	assert.equal(check(defs, 'control_conflict'), false)
	f.options.conflict = true
	assert.equal(check(defs, 'control_conflict'), true)
})

test('countdown_ending follows blinkOn; looping videos are ignored unless asked', () => {
	const f = makeContext({ state: show(), blinkOn: true })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'countdown_below', { stack: MAIN }), true, '8.2 s ≤ 30')
	assert.equal(check(defs, 'countdown_ending', { stack: MAIN }), true, '8.2 s ≤ 10, blink on')
	assert.equal(check(defs, 'countdown_below', { stack: 'focus' }), true)
	f.options.blinkOn = false
	assert.equal(check(defs, 'countdown_ending', { stack: MAIN }), false)
	f.options.blinkOn = true
	assert.equal(check(defs, 'countdown_below', { stack: MAIN, seconds: 5 }), false)
	assert.equal(check(defs, 'countdown_below', { stack: MAIN, which: 'wait' }), false, 'no Wait running')

	f.options.state = show({ stacks: [mainStack({ videoLoops: true }), barStack()] })
	assert.equal(check(defs, 'countdown_below', { stack: MAIN }), false)
	assert.equal(check(defs, 'countdown_ending', { stack: MAIN }), false)
	assert.equal(check(defs, 'countdown_below', { stack: MAIN, ignoreLoops: false }), true)
	assert.equal(check(defs, 'countdown_ending', { stack: MAIN, ignoreLoops: false }), true)

	// A Wait still warns next to a looping video
	f.options.state = show({
		stacks: [mainStack({ videoLoops: true, waitTimeRemaining: 4, waitDuration: 10 }), barStack()],
	})
	assert.equal(check(defs, 'countdown_ending', { stack: MAIN }), true)
	// Finished (0 s) is not "below"
	f.options.state = show({ stacks: [mainStack({ videoTimeRemaining: 0 }), barStack()] })
	assert.equal(check(defs, 'countdown_below', { stack: MAIN }), false)
})

test('standby_ready: a standby cue on a stack that is not playing, flashing with blinkOn', () => {
	const f = makeContext({ state: show(), blinkOn: true })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'standby_ready', { stack: MAIN }), false, 'Main is playing')
	assert.equal(check(defs, 'standby_ready', { stack: BAR }), true)
	f.options.blinkOn = false
	assert.equal(check(defs, 'standby_ready', { stack: BAR }), false)
	assert.equal(check(defs, 'standby_ready', { stack: BAR, flash: false }), true)
	f.options.state = show({
		stacks: [mainStack(), barStack({ standbyCue: null, standbyIndex: null, standbyCueId: null, atEnd: true })],
	})
	assert.equal(check(defs, 'standby_ready', { stack: BAR, flash: false }), false)
})

test('cue_state: standby, running and current by cue id', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'cue_state', { cue: C(2), state: 'standby' }), true)
	assert.equal(check(defs, 'cue_state', { cue: C(1), state: 'standby' }), false)
	assert.equal(check(defs, 'cue_state', { cue: C(1), state: 'running' }), true)
	assert.equal(check(defs, 'cue_state', { cue: C(2), state: 'running' }), false)
	assert.equal(check(defs, 'cue_state', { cue: C(1), state: 'current' }), true)
	assert.equal(check(defs, 'cue_state', { cue: C(6), state: 'standby' }), true, 'another stack')
	assert.equal(check(defs, 'cue_state', { cue: 'gone', state: 'standby' }), false)

	// The same cue moved to another row keeps its feedback (by id, not position)
	const moved = [mainCues[1], mainCues[0], ...mainCues.slice(2)].map((c, i) => ({ ...c, position: i + 1 }))
	f.options.state = show({ stacks: [mainStack({ cues: moved, standbyIndex: 1 }), barStack()] })
	assert.equal(check(defs, 'cue_state', { cue: C(2), state: 'standby' }), true)
	assert.deepEqual(check(defs, 'cue_label', { cue: C(2) }), { text: 'Q1\nKeynote' })
})

test('cue_label writes the cue as it is now, with text before the number and the name of its stack when asked for', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	const label = (options) => check(defs, 'cue_label', { cue: C(2), ...options })
	assert.deepEqual(defs.cue_label.options.map((o) => [o.id, o.default]).slice(1), [
		['before', ''],
		['stack_name', false],
	])
	assert.deepEqual(label({}), { text: 'Q2\nKeynote' })
	assert.deepEqual(label({ before: ' GO ' }), { text: 'GO Q2\nKeynote' })
	assert.deepEqual(label({ stack_name: true }), { text: 'Q2\nMain\nKeynote' })
	assert.deepEqual(label({ before: 'GO', stack_name: true }), { text: 'GO Q2\nMain\nKeynote' })

	// In a show with one cue stack its name says nothing, and takes room
	f.options.state = show({ stacks: [mainStack()] })
	assert.deepEqual(label({ before: 'GO', stack_name: true }), { text: 'GO Q2\nKeynote' })
	// No cue chosen yet: the button keeps its own text
	assert.deepEqual(check(defs, 'cue_label', { cue: '', before: 'GO' }), {})
})

test('cue_label offline: the words before the number and the offline text, never the name of a cue or a stack', () => {
	const f = makeContext({ state: show(), online: false, lastStateAt: Date.now() - 7000 })
	const defs = getFeedbackDefinitions(f.ctx)
	const label = (options) => check(defs, 'cue_label', { cue: C(2), stack_name: true, ...options })
	assert.deepEqual(label({ before: ' GO ' }), { text: 'GO\n\nOFFLINE' })
	assert.deepEqual(label({}), { text: 'OFFLINE' })
	f.options.cfg = { offlineText: 'NO LINK $(internal:time_hms)' }
	assert.deepEqual(label({ before: 'GO' }), { text: 'GO\nNO LINK $ (internal:time_hms)' })
	f.options.cfg = { offlineText: '' }
	assert.deepEqual(label({ before: 'GO' }), { text: 'GO' })
	// Companion started before the server: the same
	f.options.cfg = {}
	f.options.state = emptyState()
	f.options.lastStateAt = null
	assert.deepEqual(label({ before: 'GO' }), { text: 'GO\n\nOFFLINE' })
	// No cue chosen yet: the button keeps its own text
	assert.deepEqual(label({ cue: '' }), {})
})

test('cue_label says that the cue is not in the show, whenever a press of its Go Cue button would be refused', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	const gone = {
		text: 'CUE\nNOT IN SHOW',
		size: 'auto',
		color: combineRgb(255, 255, 255),
		bgcolor: combineRgb(50, 50, 50),
	}
	const GONE = 'C0000000-0000-4000-8000-0000000000FF'
	assert.deepEqual(check(defs, 'cue_label', { cue: GONE, before: 'GO', stack_name: true }), gone)
	// Another event with a cue of the same name: never looked up by name
	const renumbered = mainCues.map((c, i) => ({ ...c, id: `D0000000-0000-4000-8000-00000000000${i}` }))
	f.options.state = show({ stacks: [mainStack({ cues: renumbered }), barStack()] })
	assert.deepEqual(check(defs, 'cue_label', { cue: C(2) }), gone)
	// Offline it keeps that, as the other NOT IN SHOW checks do
	f.options.online = false
	f.options.lastStateAt = Date.now() - 7000
	assert.deepEqual(check(defs, 'cue_label', { cue: C(2) }), gone)
	assert.deepEqual(
		check(defs, 'cue_label', { cue: C(6), before: 'GO' }),
		{ text: 'GO\n\nOFFLINE' },
		'still in the show',
	)
})

test('stack_locked on a server that knows the lock by name only: two stacks of that name are not guessed between', () => {
	const locked = { mode: 'locked', lockedStackId: null, lockedStack: 'Main' }
	const twins = [mainStack(), barStack({ name: 'Main' })]
	const f = makeContext({ state: show({ stacks: twins, transport: locked }) })
	const defs = getFeedbackDefinitions(f.ctx)
	for (const id of [MAIN, BAR]) {
		assert.equal(check(defs, 'stack_locked', { stack: id }), false, id)
		assert.equal(check(defs, 'stack_focused', { stack: id }), false, id)
	}
	assert.equal(check(defs, 'transport_locked'), true)
	f.options.state = show({ transport: locked })
	assert.equal(check(defs, 'stack_locked', { stack: MAIN }), true)
})

test('cue_slot_state reads the slot of the page the UiStore shows', () => {
	const f = makeContext({ state: show(), cfg: { cueListPageSize: 2 }, pageStart: { [MAIN]: 0 } })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'cue_slot_state', { stack: 'focus', slot: 2, state: 'standby' }), true)
	assert.equal(check(defs, 'cue_slot_state', { stack: 'focus', slot: 1, state: 'running' }), true)
	assert.equal(check(defs, 'cue_slot_state', { stack: 'focus', slot: 3, state: 'standby' }), false, 'beyond the page')
	f.options.pageStart = { [MAIN]: 2 }
	assert.equal(check(defs, 'cue_slot_state', { stack: MAIN, slot: 2, state: 'standby' }), false)
	f.options.state = show({ stacks: [mainStack({ standbyCueId: C(4), standbyIndex: 4 }), barStack()] })
	assert.equal(check(defs, 'cue_slot_state', { stack: MAIN, slot: 2, state: 'standby' }), true)
})

test('last_command_refused lights for refusals and expires after `seconds`', () => {
	const now = 1_000_000 // the monotonic clock
	const result = (status, ago) => ({ command: 'Focus GO', status, message: 'x', code: null, at: now - ago })
	const f = makeContext({ state: show(), monotonicNow: now })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'last_command_refused'), false, 'no result yet')
	for (const status of ['refused', 'not supported', 'not sent', 'no answer']) {
		f.options.lastResult = result(status, 2000)
		assert.equal(check(defs, 'last_command_refused'), true, status)
	}
	f.options.lastResult = result('refused', 3500)
	assert.equal(check(defs, 'last_command_refused'), false, 'older than 3 s')
	assert.equal(check(defs, 'last_command_refused', { seconds: 5 }), true)
	f.options.lastResult = result('warning', 100)
	assert.equal(check(defs, 'last_command_refused'), false)
	assert.equal(check(defs, 'last_command_refused', { warnings: true }), true)
	f.options.lastResult = result('ok', 100)
	assert.equal(check(defs, 'last_command_refused', { warnings: true }), false)
})

test('countdown_bar draws an RGBA bar of the size Companion asks for', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	const bar = check(defs, 'countdown_bar', { stack: MAIN })
	assert.ok(bar.imageBuffer instanceof Uint8Array)
	assert.equal(bar.imageBuffer.length, 72 * 72 * 4)
	assert.deepEqual(bar.imageBufferEncoding, { pixelFormat: 'RGBA' })
	assert.equal(
		check(defs, 'countdown_bar', { stack: MAIN }, { width: 100, height: 50 }).imageBuffer.length,
		100 * 50 * 4,
	)

	// (120 - 8.2) / 120 of the width is filled, at the bottom, in the chosen colour; the top row is transparent
	const px = (buf, x, y, w = 72) => [...buf.slice((y * w + x) * 4, (y * w + x) * 4 + 4)]
	const white = check(defs, 'countdown_bar', { stack: MAIN, colour: 0xffffff }).imageBuffer
	assert.deepEqual(px(white, 0, 71), [255, 255, 255, 255])
	assert.deepEqual(px(white, 66, 71), [255, 255, 255, 255])
	assert.notDeepEqual(px(white, 70, 71), [255, 255, 255, 255])
	assert.equal(px(white, 0, 0)[3], 0)
	const top = check(defs, 'countdown_bar', { stack: MAIN, position: 'top', colour: 0xff0000 }).imageBuffer
	assert.deepEqual(px(top, 0, 0), [255, 0, 0, 255])

	// Nothing without a total, or for a looping video unless asked
	f.options.state = show({ stacks: [mainStack({ videoDuration: null }), barStack()] })
	assert.deepEqual(check(defs, 'countdown_bar', { stack: MAIN }), {})
	f.options.state = show({ stacks: [mainStack({ videoLoops: true }), barStack()] })
	assert.deepEqual(check(defs, 'countdown_bar', { stack: MAIN }), {})
	assert.equal(check(defs, 'countdown_bar', { stack: MAIN, ignoreLoops: false }).imageBuffer.length, 72 * 72 * 4)
})

test('cue_type_colour and cue_type_is follow the standby or current cue’s type', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.deepEqual(check(defs, 'cue_type_colour', { stack: MAIN, which: 'standby' }), {
		bgcolor: CUE_TYPE_COLOURS.playback,
	})
	assert.equal(check(defs, 'cue_type_is', { stack: MAIN, which: 'standby', type: 'playback' }), true)
	assert.equal(check(defs, 'cue_type_is', { stack: MAIN, which: 'standby', type: 'image' }), false)

	f.options.state = show({
		stacks: [mainStack({ standbyCueId: C(3), standbyIndex: 3, standbyCue: 'Awards' }), barStack()],
	})
	assert.deepEqual(check(defs, 'cue_type_colour', { stack: 'focus', which: 'standby' }), {
		bgcolor: CUE_TYPE_COLOURS.image,
	})
	assert.equal(check(defs, 'cue_type_is', { stack: 'focus', which: 'standby', type: 'image' }), true)
	assert.deepEqual(check(defs, 'cue_type_colour', { stack: MAIN, which: 'current' }), {
		bgcolor: CUE_TYPE_COLOURS.playback,
	})

	f.options.state = show({ stacks: [mainStack({ standbyCueId: C(4), standbyIndex: 4 }), barStack()] })
	assert.deepEqual(check(defs, 'cue_type_colour', { stack: MAIN }), { bgcolor: CUE_TYPE_COLOURS.wait })
	assert.equal(check(defs, 'cue_type_is', { stack: MAIN, type: 'wait' }), true)
	// No standby cue: nothing
	f.options.state = show({ stacks: [mainStack({ standbyCueId: null, standbyIndex: null }), barStack()] })
	assert.deepEqual(check(defs, 'cue_type_colour', { stack: MAIN }), {})

	const options = defs.cue_type_is.options.find((o) => o.id === 'type').choices.map((c) => c.id)
	assert.equal(options.length, 17)
	assert.deepEqual(Object.keys(CUE_TYPE_COLOURS).sort(), [...options].sort())
})

test('operator_menu_on, distribution_active and distribution_failed', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'operator_menu_on'), true)
	assert.equal(check(defs, 'distribution_active'), true)
	assert.equal(check(defs, 'distribution_failed'), true)
	assert.equal(check(defs, 'auto_distribute_on'), true)
	f.options.state = show({
		operatorMenu: { enabled: false, passcodeProtected: true },
		distribution: {
			active: false,
			files: 0,
			receiving: 0,
			waiting: 0,
			done: 96,
			failed: 0,
			total: 96,
			progress: 1,
			autoDistributeRunning: false,
		},
		system: { autoDistribute: false, apiVersion: 2 },
	})
	assert.equal(check(defs, 'operator_menu_on'), false)
	assert.equal(check(defs, 'distribution_active'), false)
	assert.equal(check(defs, 'distribution_failed'), false)
	assert.equal(check(defs, 'auto_distribute_on'), false)
	// v1: the sections are absent
	f.options.state = makeState({})
	assert.equal(check(defs, 'operator_menu_on'), false)
	assert.equal(check(defs, 'distribution_failed'), false)
	assert.equal(check(defs, 'server_outdated'), true)
})

test('level_bar falls back to the reported level; nothing when neither is known', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	const px = (buf, x, y) => [...buf.slice((y * 72 + x) * 4, (y * 72 + x) * 4 + 4)]
	const tables = check(defs, 'level_bar', { group: G1, kind: 'volume' }).imageBuffer
	const lobby = check(defs, 'level_bar', { group: G2, kind: 'volume' }).imageBuffer
	assert.equal(lobby.length, 72 * 72 * 4)
	assert.equal(px(tables, 40, 71)[3], 255, '60 % reaches x = 40')
	assert.equal(px(lobby, 40, 71)[3], 200, 'the reported 45 % does not')
	assert.equal(px(lobby, 30, 71)[3], 255)
	assert.deepEqual(check(defs, 'level_bar', { group: G3, kind: 'volume' }), {})
	assert.deepEqual(check(defs, 'level_bar', { group: G2, kind: 'brightness' }), {})
	assert.ok(check(defs, 'level_bar', { group: 'all', kind: 'volume' }).imageBuffer, 'mean over the groups')
})

test('screens feedbacks: offline, battery, identifying, blackout, muted; module_enabled', () => {
	const f = makeContext({ state: show() })
	const defs = getFeedbackDefinitions(f.ctx)
	assert.equal(check(defs, 'screens_offline', { group: G1 }), true)
	assert.equal(check(defs, 'screens_offline', { group: G1, min: 2 }), false)
	assert.equal(check(defs, 'screens_offline', { group: 'all' }), true)
	assert.equal(check(defs, 'battery_low', { group: G1 }), false, '31 %')
	assert.equal(check(defs, 'battery_low', { group: G2 }), true, '12 %')
	assert.equal(check(defs, 'battery_low', { group: 'all' }), true)
	assert.equal(check(defs, 'screens_identifying', { group: G1 }), true)
	assert.equal(check(defs, 'screens_identifying', { group: G2 }), false)
	assert.equal(check(defs, 'group_blackout', { group: G2 }), true)
	assert.equal(check(defs, 'group_blackout', { group: 'all' }), false, 'Tables has screens and is not black')
	f.options.state = show({
		groups: [
			group({ id: G1, name: 'Tables', screens: 2, blackout: true }),
			group({ id: G3, name: 'Empty', screens: 0, blackout: false }),
		],
	})
	assert.equal(check(defs, 'group_blackout', { group: 'all' }), true, 'groups with no screens do not count')
	f.options.state = show()
	assert.equal(check(defs, 'group_muted', { group: G2 }), true)
	assert.equal(check(defs, 'group_muted', { group: 'all' }), false)
	assert.equal(check(defs, 'module_enabled', { module: M1 }), true)
	assert.equal(check(defs, 'module_enabled', { module: M2 }), false)
	assert.equal(check(defs, 'licence_warning'), true, '58 of 60')
	assert.equal(check(defs, 'server_outdated'), false)
})

test('the screen group dropdowns start on the first group, with All screens last', () => {
	const defs = getFeedbackDefinitions(makeContext({ state: show() }).ctx)
	const opt = defs.screens_offline.options.find((o) => o.id === 'group')
	assert.equal(opt.default, G1)
	assert.deepEqual(opt.choices.at(-1), { id: 'all', label: 'All screens' })
})
