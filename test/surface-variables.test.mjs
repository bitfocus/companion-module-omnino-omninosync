// The variables. Drives dist/variables.js through the fake ModuleContext.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { distUrl } from './lib/paths.mjs'
import { makeContext, makeState } from './lib/fake-context.mjs'

const { getVariableDefinitions, computeVariableValues } = await import(distUrl('variables.js'))
const { V1_COMMANDS, CAPABILITY_COMMANDS } = await import(distUrl('protocol.js'))
const { parseState } = await import(distUrl('state.js'))
const { getFeedbackDefinitions } = await import(distUrl('feedbacks.js'))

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
		name: 'Main Stage',
		key: 'Main_Stage',
		label: 'Main Stage',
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
		videoTimeRemaining: 42.3,
		videoDuration: 120,
		waitTimeRemaining: 0.4,
		waitDuration: 10,
		...over,
	})
const barStack = (over = {}) =>
	stack({
		id: BAR,
		name: 'Bar',
		cues: [cue(C(6), 1, 'Loop'), cue(C(7), 2, 'Still', 'image')],
		currentCue: 'Still',
		currentCueIndex: 2,
		currentCueId: C(7),
		standbyCue: 'Loop',
		standbyIndex: 1,
		standbyCueId: C(6),
		nextCue: 'Still',
		nextCueIndex: 2,
		nextCueId: C(7),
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
				reportedVolume: 0.55,
				reportedBrightness: 0.8,
				screens: 24,
				connected: 23,
				offline: 1,
				lowestBattery: 0.314,
				showing: 'playback',
			}),
			group({ id: G2, name: 'Lobby', reportedVolume: 0.45, muted: true, screens: 4, connected: 4 }),
			group({ id: G3, name: 'Empty' }),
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
			{ id: 'M3', name: 'Quiz', key: 'Quiz', label: 'Quiz', enabled: false, available: true, requiredLicence: null },
		],
		screens: {
			total: 28,
			connected: 27,
			offline: 1,
			ungrouped: 2,
			lowestBattery: 0.314,
			lowestBatteryScreen: 'Table 12',
			lowBattery: 0,
			criticalBattery: 0,
			identifying: 0,
		},
		distribution: {
			active: true,
			files: 2,
			receiving: 3,
			waiting: 5,
			done: 96,
			failed: 2,
			total: 120,
			progress: 0.8167,
			autoDistributeRunning: true,
		},
		operatorMenu: { enabled: true, passcodeProtected: true },
		system: {
			inControl: true,
			role: 'main',
			controlState: 'inControl',
			apiVersion: 2,
			serverVersion: '1.0.70',
			licensesUsed: 48,
			licensesAvailable: 60,
			connectedDevices: 49,
			globalCueBufferMs: 2000,
			autoDistribute: true,
			peer: { role: 'backup', connected: true, syncStatus: 'synced', lastSyncSecondsAgo: 4 },
		},
		transport: { mode: 'following', selectedStackId: MAIN, selectedStack: 'Main Stage' },
		commands: V2_COMMANDS,
		...over,
	})

// ---------------------------------------------------------------------------------------------------------------

test('every variable id is valid and unique, focus and each stack share one field set', () => {
	const f = makeContext({ state: show() })
	const defs = getVariableDefinitions(f.ctx)
	const ids = defs.map((d) => d.variableId)
	for (const id of ids) assert.match(id, /^[a-zA-Z0-9-_.]+$/)
	assert.equal(new Set(ids).size, ids.length)
	const focus = ids
		.filter((id) => id.startsWith('focus_') && id !== 'focus_target')
		.map((id) => id.slice('focus_'.length))
	const main = ids.filter((id) => id.startsWith('stack_Main_Stage_')).map((id) => id.slice('stack_Main_Stage_'.length))
	assert.deepEqual(main, focus)
	for (const field of [
		'next_cue_index',
		'current_type',
		'standby_type',
		'up_5',
		'cue_count',
		'video_total',
		'wait_progress',
		'page',
		'slot_8',
	]) {
		assert.ok(focus.includes(field), field)
	}
	assert.ok(!focus.includes('slot_9'), 'slots up to the page size')
	assert.equal(
		getVariableDefinitions(makeContext({ state: show(), cfg: { cueListPageSize: 12 } }).ctx).filter((d) =>
			/^focus_slot_/.test(d.variableId),
		).length,
		12,
	)
	for (const id of [
		'connection_status',
		'seconds_since_update',
		'server_version',
		'api_version',
		'server_role',
		'in_control',
		'controlling_server',
		'control_state',
		'not_in_control_reason',
		'peer_status',
		'main_link_status',
		'backup_link_status',
		'playback_state',
		'focused_stack',
		'selected_stack',
		'focus_target',
		'locked_stack',
		'transport_mode',
		'licences_used',
		'licences_available',
		'licences_display',
		'connected_devices',
		'last_command',
		'last_result',
		'last_result_status',
		'last_result_code',
		'screens_total',
		'screens_connected',
		'screens_offline',
		'screens_ungrouped',
		'screens_low_battery',
		'screens_identifying',
		'screens_lowest_battery',
		'screens_lowest_battery_screen',
		'group_Tables_volume',
		'group_Tables_brightness',
		'group_Tables_muted',
		'group_Tables_level_source',
		'group_Tables_screens',
		'group_Tables_connected',
		'group_Tables_offline',
		'group_Tables_lowest_battery',
		'group_Tables_showing',
		'distribution_active',
		'distribution_screens_receiving',
		'distribution_screens_waiting',
		'distribution_transfers_done',
		'distribution_transfers_failed',
		'distribution_transfers_total',
		'distribution_progress',
		'module_Locked_Module_state',
		'global_buffer_ms',
		'auto_distribute',
		'operator_menu',
	]) {
		assert.ok(ids.includes(id), id)
	}
	// Every computed value has a definition, and the other way round
	const values = computeVariableValues(f.ctx)
	assert.deepEqual(Object.keys(values).sort(), [...ids].sort())
})

test('countdowns round up: *_time and *_time_s are ceiled', () => {
	const v = computeVariableValues(makeContext({ state: show() }).ctx)
	assert.equal(v.focus_video_time, '00:43')
	assert.equal(v.focus_video_time_s, 43)
	assert.equal(v.focus_wait_time, '00:01')
	assert.equal(v.focus_wait_time_s, 1)
	assert.equal(v.focus_video_total, '02:00')
	assert.equal(v.focus_video_progress, 65)
	assert.equal(v.focus_wait_progress, 96)
	assert.equal(v.stack_Bar_video_time, '--:--')
	assert.equal(v.stack_Bar_video_time_s, '')
	assert.equal(v.stack_Bar_video_progress, '')
})

test('cue fields: next_cue_index, the cue types, coming up, count and states', () => {
	const v = computeVariableValues(makeContext({ state: show() }).ctx)
	assert.equal(v.focus_current_cue, 'Walk-in')
	assert.equal(v.focus_current_cue_index, 1)
	assert.equal(v.focus_standby_cue, 'Keynote')
	assert.equal(v.focus_standby_index, 2)
	assert.equal(v.focus_next_cue, 'Awards')
	assert.equal(v.focus_next_cue_index, 3)
	assert.equal(v.stack_Bar_next_cue_index, 2)
	assert.equal(v.focus_current_type, 'playback')
	assert.equal(v.focus_standby_type, 'playback')
	assert.equal(v.stack_Bar_current_type, 'image')
	assert.equal(v.stack_Bar_standby_type, 'playback')
	assert.deepEqual(
		[1, 2, 3, 4, 5].map((i) => v[`focus_up_${i}`]),
		['Q3 Awards', 'Q4 Break', 'Q5 Close', '', ''],
	)
	assert.equal(v.focus_cue_count, 5)
	assert.equal(v.focus_playback_state, 'playing')
	assert.equal(v.stack_Bar_playback_state, 'paused')
	assert.equal(v.playback_state, 'playing')
	assert.equal(v.focused_stack, 'Main Stage')
	assert.equal(v.selected_stack, 'Main Stage')
	assert.equal(v.focus_target, 'Main Stage')
	assert.equal(v.transport_mode, 'following')
	assert.equal(v.locked_stack, '')

	// The lock wins; selected_stack stays the selected stack
	const locked = computeVariableValues(
		makeContext({
			state: show({
				transport: {
					mode: 'locked',
					lockedStackId: BAR,
					lockedStack: 'Bar',
					selectedStackId: MAIN,
					selectedStack: 'Main Stage',
				},
			}),
		}).ctx,
	)
	assert.equal(locked.focus_target, 'Bar')
	assert.equal(locked.focused_stack, 'Bar')
	assert.equal(locked.selected_stack, 'Main Stage')
	assert.equal(locked.locked_stack, 'Bar')
	assert.equal(locked.transport_mode, 'locked: Bar')
	assert.equal(locked.focus_standby_cue, 'Loop')
	assert.equal(locked.focus_current_type, 'image')

	// The type falls back to the row when an old server sends no cue ids
	const v1 = computeVariableValues(
		makeContext({
			state: show({ stacks: [mainStack({ standbyCueId: null, currentCueId: null, standbyIndex: 3 }), barStack()] }),
		}).ctx,
	)
	assert.equal(v1.focus_standby_type, 'image')
})

test('cue-list page and slots follow the UiStore page start', () => {
	const f = makeContext({ state: show(), cfg: { cueListPageSize: 2 } })
	let v = computeVariableValues(f.ctx)
	assert.equal(v.focus_page, '1/3')
	assert.equal(v.focus_slot_1, 'Q1 Walk-in')
	assert.equal(v.focus_slot_2, 'Q2 Keynote')
	f.options.pageStart = { [MAIN]: 4 }
	v = computeVariableValues(f.ctx)
	assert.equal(v.focus_page, '3/3')
	assert.equal(v.stack_Main_Stage_slot_1, 'Q5 Close')
	assert.equal(v.stack_Main_Stage_slot_2, '')
})

test('offline: cue names read OFFLINE, times --:--, numbers blank, states offline', () => {
	const f = makeContext({ state: show(), online: false, lastStateAt: Date.now() - 7000 })
	const v = computeVariableValues(f.ctx)
	for (const prefix of ['focus', 'stack_Main_Stage', 'stack_Bar']) {
		for (const field of ['current_cue', 'standby_cue', 'next_cue', 'up_1', 'up_5', 'slot_1']) {
			assert.equal(v[`${prefix}_${field}`], 'OFFLINE', `${prefix}_${field}`)
		}
		for (const field of ['video_time', 'wait_time'])
			assert.equal(v[`${prefix}_${field}`], '--:--', `${prefix}_${field}`)
		for (const field of [
			'current_cue_index',
			'standby_index',
			'next_cue_index',
			'video_time_s',
			'wait_time_s',
			'video_progress',
			'wait_progress',
			'cue_count',
		]) {
			assert.equal(v[`${prefix}_${field}`], '', `${prefix}_${field}`)
		}
		assert.equal(v[`${prefix}_playback_state`], 'offline')
		assert.equal(v[`${prefix}_page`], '--')
	}
	assert.equal(v.playback_state, 'offline')
	for (const id of [
		'licences_used',
		'connected_devices',
		'screens_total',
		'screens_lowest_battery',
		'group_Tables_volume',
		'group_Tables_offline',
		'distribution_transfers_done',
		'distribution_progress',
		'global_buffer_ms',
		'module_Live_Poll_state',
	]) {
		assert.equal(v[id], '', id)
	}
	// For a button's text, and so never blank
	for (const id of [
		'licences_display',
		'screens_lowest_battery_display',
		'group_Tables_volume_display',
		'group_Tables_offline_display',
		'distribution_progress_display',
		'global_buffer_ms_display',
		'module_Live_Poll_state_display',
	]) {
		assert.equal(v[id], '--', id)
	}
	assert.equal(v.connection_status, 'offline')
	assert.equal(v.seconds_since_update, 7)
	assert.equal(v.seconds_since_update_display, '7 s ago')

	// A configured offline text
	f.options.cfg = { offlineText: 'NO LINK' }
	assert.equal(computeVariableValues(f.ctx).focus_standby_cue, 'NO LINK')
	// Not configured at all: still offline, and says so
	f.options.configured = false
	assert.equal(computeVariableValues(f.ctx).connection_status, 'not configured')
	assert.equal(computeVariableValues(f.ctx).focus_standby_cue, 'NO LINK')
})

test('focused_stack is the stack the Focus actions drive (the locked one first); selected_stack is the selection', () => {
	// A version 1 server: focus locked to Bar by name, Main Stage selected in the Dashboard
	const frame = {
		type: 'stateUpdate',
		stacks: [
			{ id: MAIN, name: 'Main Stage', playbackState: 'stopped', cues: [], standbyCue: 'Walk-in' },
			{ id: BAR, name: 'Bar', playbackState: 'stopped', cues: [], standbyCue: 'Loop' },
		],
		modules: [],
		system: { serverVersion: '1.0.63' },
		transport: { mode: 'locked', target: 'Bar', focusedStack: 'Main Stage' },
	}
	const r = parseState(frame, null)
	assert.equal(r.ok, true)
	const v = computeVariableValues(makeContext({ state: r.state }).ctx)
	// A button that reads 'FOCUS $(omninosync:focused_stack)' names the stack Focus GO fires
	assert.equal(v.focused_stack, 'Bar')
	assert.equal(v.focus_standby_cue, 'Loop', 'the name and the cue on one button belong to the same stack')
	assert.equal(v.focus_target, 'Bar')
	assert.equal(v.selected_stack, 'Main Stage')
	assert.equal(v.locked_stack, 'Bar')

	// By id (v2), after a rename, and unlocked
	const byId = computeVariableValues(
		makeContext({
			state: show({
				transport: {
					mode: 'locked',
					lockedStackId: BAR,
					lockedStack: 'Old Bar',
					selectedStackId: MAIN,
					selectedStack: 'Old Main',
				},
			}),
		}).ctx,
	)
	assert.equal(byId.focused_stack, 'Bar')
	assert.equal(byId.selected_stack, 'Main Stage')
	const following = computeVariableValues(
		makeContext({ state: show({ transport: { mode: 'following', selectedStackId: BAR, selectedStack: 'Bar' } }) }).ctx,
	)
	assert.equal(following.focused_stack, 'Bar')
	assert.equal(following.selected_stack, 'Bar')

	// Offline, both are blank like every show value
	const offline = computeVariableValues(makeContext({ state: r.state, online: false }).ctx)
	assert.equal(offline.focused_stack, '')
	assert.equal(offline.selected_stack, '')

	const names = Object.fromEntries(
		getVariableDefinitions(makeContext({ state: r.state }).ctx).map((d) => [d.variableId, d.name]),
	)
	assert.match(names.focused_stack, /locked/)
	assert.match(names.selected_stack, /[Ss]elected/)
})

test('online with nothing focused: blank, not OFFLINE', () => {
	const v = computeVariableValues(makeContext({ state: show({ transport: { mode: 'following' } }) }).ctx)
	assert.equal(v.focus_standby_cue, '')
	assert.equal(v.focus_video_time, '--:--')
	assert.equal(v.focus_playback_state, '')
	assert.equal(v.stack_Main_Stage_standby_cue, 'Keynote')
})

test('group levels are in percent and fall back to the screens’ own reports', () => {
	const v = computeVariableValues(makeContext({ state: show() }).ctx)
	assert.equal(v.group_Tables_volume, 60, 'the tracked level wins over the report')
	assert.equal(v.group_Tables_brightness, 80, 'reported')
	assert.equal(v.group_Tables_level_source, 'set')
	assert.equal(v.group_Lobby_volume, 45)
	assert.equal(v.group_Lobby_brightness, '')
	assert.equal(v.group_Lobby_level_source, 'reported')
	assert.equal(v.group_Lobby_muted, 'yes')
	assert.equal(v.group_Tables_muted, 'no')
	assert.equal(v.group_Empty_volume, '')
	assert.equal(v.group_Empty_level_source, '')
	assert.equal(v.group_Tables_screens, 24)
	assert.equal(v.group_Tables_connected, 23)
	assert.equal(v.group_Tables_offline, 1)
	assert.equal(v.group_Tables_lowest_battery, 31)
	assert.equal(v.group_Tables_showing, 'playback')
	assert.equal(v.screens_lowest_battery, 31)
	assert.equal(v.screens_lowest_battery_screen, 'Table 12')
	assert.equal(v.screens_ungrouped, 2)
})

test('module states, distribution units, settings and the operator menu', () => {
	const v = computeVariableValues(makeContext({ state: show() }).ctx)
	assert.equal(v.module_Live_Poll_state, 'enabled')
	assert.equal(v.module_Locked_Module_state, 'needs Example')
	assert.equal(v.module_Quiz_state, 'disabled')
	assert.equal(v.distribution_active, 'yes')
	assert.equal(v.distribution_screens_receiving, 3)
	assert.equal(v.distribution_screens_waiting, 5)
	assert.equal(v.distribution_transfers_done, 96)
	assert.equal(v.distribution_transfers_failed, 2)
	assert.equal(v.distribution_transfers_total, 120)
	assert.equal(v.distribution_progress, 82)
	assert.equal(v.operator_menu, 'on (passcode)')
	assert.equal(v.global_buffer_ms, 2000)
	assert.equal(v.auto_distribute, 'on')
	assert.equal(v.licences_display, '48/60')

	const other = computeVariableValues(
		makeContext({
			state: show({
				operatorMenu: { enabled: true, passcodeProtected: false },
				distribution: {
					active: false,
					files: 0,
					receiving: 0,
					waiting: 0,
					done: 0,
					failed: 0,
					total: 0,
					progress: null,
					autoDistributeRunning: false,
				},
				system: { autoDistribute: false },
			}),
		}).ctx,
	)
	assert.equal(other.operator_menu, 'on')
	assert.equal(other.distribution_active, 'no')
	assert.equal(other.distribution_progress, '')
	assert.equal(other.auto_distribute, 'off')
	assert.equal(
		computeVariableValues(
			makeContext({ state: show({ operatorMenu: { enabled: false, passcodeProtected: true } }) }).ctx,
		).operator_menu,
		'off',
	)

	// v1: the sections are absent and read blank
	const v1 = computeVariableValues(makeContext({ state: makeState({ system: { serverVersion: '0.9.300' } }) }).ctx)
	assert.equal(v1.operator_menu, '')
	assert.equal(v1.auto_distribute, '')
	assert.equal(v1.global_buffer_ms, '')
	assert.equal(v1.distribution_active, '')
	assert.equal(v1.screens_total, '')
	assert.equal(v1.api_version, 1)
	assert.equal(v1.in_control, '')
})

test('control and link variables, main_link_status shows a refused passcode behind a routed backup', () => {
	const now = Date.now()
	const f = makeContext({ state: show(), now, lastStateAt: now - 2400 })
	let v = computeVariableValues(f.ctx)
	assert.equal(v.connection_status, 'connected')
	assert.equal(v.seconds_since_update, 2)
	assert.equal(v.server_role, 'primary')
	assert.equal(v.in_control, 'yes')
	assert.equal(v.controlling_server, 'primary')
	assert.equal(v.control_state, 'inControl')
	assert.equal(v.peer_status, 'synced')
	assert.equal(v.server_version, '1.0.70')
	assert.equal(v.api_version, 2)
	assert.equal(v.main_link_status, 'connected')
	assert.equal(v.backup_link_status, '', 'no backup configured')

	f.options.state = show({ system: { role: 'backup', inControl: true, apiVersion: 2 } })
	f.options.controlling = 'backup'
	f.options.cfg = { backupHost: '10.0.0.2' }
	f.options.links = [
		{ role: 'main', status: 'passcode refused', online: false, inControl: null, serverVersion: '', lastStateAt: null },
		{ role: 'backup', status: 'connected', online: true, inControl: true, serverVersion: '1.0.70', lastStateAt: now },
	]
	v = computeVariableValues(f.ctx)
	assert.equal(v.main_link_status, 'passcode refused')
	assert.equal(v.backup_link_status, 'connected')
	assert.equal(v.controlling_server, 'backup')
	assert.equal(v.connection_status, 'connected')

	// Everything down, main refused: the module says why
	f.options.online = false
	f.options.controlling = null
	f.options.links = [
		{ role: 'main', status: 'passcode refused', online: false, inControl: null, serverVersion: '', lastStateAt: null },
		{ role: 'backup', status: 'connecting', online: false, inControl: null, serverVersion: '', lastStateAt: null },
	]
	v = computeVariableValues(f.ctx)
	assert.equal(v.connection_status, 'passcode refused')
	assert.equal(v.backup_link_status, 'connecting')
	assert.equal(v.in_control, '')
	assert.equal(v.controlling_server, '')
})

test('the _display variables are for a button’s text: the value with its unit, or -- with no value; the variables themselves stay a number or blank', () => {
	const lastResult = { command: 'Global GO', status: 'ok', message: '', code: null, at: performance.now() }
	const now = Date.now()
	const f = makeContext({ state: show(), now, lastStateAt: now - 3000, lastResult })
	const v = computeVariableValues(f.ctx)
	const pairs = {
		seconds_since_update: [3, '3 s ago'],
		server_version: ['1.0.70', '1.0.70'],
		controlling_server: ['primary', 'primary'],
		last_result_status: ['ok', 'ok'],
		screens_offline: [1, '1'],
		screens_lowest_battery: [31, '31%'],
		group_Tables_volume: [60, '60%'],
		group_Tables_brightness: [80, '80%'],
		group_Lobby_brightness: ['', '--'],
		group_Tables_offline: [1, '1'],
		group_Tables_lowest_battery: [31, '31%'],
		distribution_progress: [82, '82%'],
		module_Live_Poll_state: ['enabled', 'enabled'],
		global_buffer_ms: [2000, '2000 ms'],
		auto_distribute: ['on', 'on'],
		operator_menu: ['on (passcode)', 'on (passcode)'],
	}
	for (const [id, [value, display]] of Object.entries(pairs)) {
		assert.equal(v[id], value, id)
		assert.equal(v[`${id}_display`], display, `${id}_display`)
	}
	assert.equal(v.licences_display, '48/60')

	// Every one of them, by the same rule, at any moment. 0 is a value.
	const moments = {
		online: {},
		'a level of 0': { state: show({ groups: show().groups.map((g) => ({ ...g, volume: 0, brightness: 0 })) }) },
		'nothing sent yet': { state: show({ distribution: null }), lastResult: null },
		offline: { online: false },
		'before the first connection': { online: false, lastStateAt: null, controlling: null, lastResult: null },
		'an older server': { state: makeState({ groups: show().groups, system: { serverVersion: '0.9.300' } }) },
	}
	for (const [moment, options] of Object.entries(moments)) {
		const values = computeVariableValues(makeContext({ ...f.options, ...options }).ctx)
		const displays = Object.keys(values).filter((id) => id.endsWith('_display') && id !== 'licences_display')
		for (const id of Object.keys(pairs)) {
			if (id in values) assert.ok(displays.includes(`${id}_display`), `${moment}: ${id}`)
		}
		for (const id of displays) {
			const value = values[id.slice(0, -'_display'.length)]
			const unit = typeof value === 'number' ? /^(%| s ago| ms|)$/ : /^$/
			assert.ok(value !== undefined, `${moment}: ${id} belongs to a variable`)
			if (value === '') assert.equal(values[id], '--', `${moment}: ${id}`)
			else {
				assert.ok(String(values[id]).startsWith(String(value)), `${moment}: ${id}`)
				assert.match(values[id].slice(String(value).length), unit, `${moment}: ${id}`)
			}
			assert.notEqual(value, '--', `${moment}: ${id.slice(0, -'_display'.length)} never holds the placeholder`)
		}
	}
	const zero = computeVariableValues(makeContext({ state: moments['a level of 0'].state }).ctx)
	assert.equal(zero.group_Tables_volume_display, '0%')
})

test('a name is plain text in the value of a variable too: nothing in it is filled in, so an item has one name on the whole deck', () => {
	const clock = (name) => `${name} $(internal:time_hms)`
	const plain = (name) => `${name} $ (internal:time_hms)`
	const r = parseState(
		{
			type: 'stateUpdate',
			stacks: [
				{
					id: MAIN,
					name: clock('Hall'),
					playbackState: 'playing',
					cues: ['One', 'Two', 'Three'].map((name, i) => ({
						id: `C${i}`,
						position: i + 1,
						name: clock(name),
						type: 'image',
					})),
					...{ currentCue: clock('One'), currentCueIndex: 1, currentCueId: 'C0' },
					...{ standbyCue: clock('Two'), standbyIndex: 2, standbyCueId: 'C1' },
					...{ nextCue: clock('Three'), nextCueIndex: 3, nextCueId: 'C2' },
				},
			],
			groups: [],
			modules: [{ id: 'M1', name: 'Poll', enabled: false, available: false, requiredLicence: clock('Poll') }],
			screens: { lowestBattery: 0.5, lowestBatteryScreen: clock('Table 1') },
			system: { serverVersion: '1.0.70', notInControlReason: clock('Reason') },
			transport: { mode: 'locked', target: clock('Hall'), targetId: MAIN, focusedStack: clock('Hall') },
		},
		null,
	)
	assert.equal(r.ok, true)
	const lastResult = {
		command: `Cue Stack GO (${clock('Hall')})`,
		status: 'ok',
		message: `GO executed: ${clock('One')}`,
		code: null,
		at: performance.now(),
	}
	const f = makeContext({ state: r.state, lastResult })
	const v = computeVariableValues(f.ctx)
	for (const [id, value] of Object.entries({
		focused_stack: plain('Hall'),
		focus_target: plain('Hall'),
		selected_stack: plain('Hall'),
		locked_stack: plain('Hall'),
		transport_mode: `locked: ${plain('Hall')}`,
		focus_current_cue: plain('One'),
		focus_standby_cue: plain('Two'),
		focus_next_cue: plain('Three'),
		focus_up_1: `Q3 ${plain('Three')}`,
		focus_slot_1: `Q1 ${plain('One')}`,
		screens_lowest_battery_screen: plain('Table 1'),
		not_in_control_reason: plain('Reason'),
		module_Poll_state: `needs ${plain('Poll')}`,
		module_Poll_state_display: `needs ${plain('Poll')}`,
		last_command: `Cue Stack GO (${plain('Hall')})`,
		last_result: `GO executed: ${plain('One')}`,
	})) {
		assert.equal(v[id], value, id)
	}
	// The name its Go Cue button shows
	const defs = getFeedbackDefinitions(f.ctx)
	const label = defs.cue_label.callback({ id: 'f', controlId: 'c', feedbackId: 'cue_label', options: { cue: 'C1' } })
	assert.equal(label.text, `Q2\n${v.focus_standby_cue}`)
	// Whatever else holds one, offline too
	for (const online of [true, false]) {
		const values = computeVariableValues(
			makeContext({ state: r.state, lastResult, online, cfg: { offlineText: '$(internal:x)' } }).ctx,
		)
		for (const [id, value] of Object.entries(values)) assert.ok(!String(value).includes('$('), `${id}: ${value}`)
	}
})

test('two stacks of one name: the focus variables say which one, as its buttons do', () => {
	const twins = parseState(
		{
			type: 'stateUpdate',
			stacks: [
				{ id: MAIN, name: 'Main', playbackState: 'stopped', cues: [] },
				{ id: BAR, name: 'Main', playbackState: 'stopped', cues: [] },
			],
			system: {},
			transport: { mode: 'locked', target: 'Main', targetId: BAR, focusedStack: 'Main', focusedStackId: MAIN },
		},
		null,
	).state
	const [main, bar] = twins.stacks.map((s) => s.label)
	assert.notEqual(main, bar)
	const v = computeVariableValues(makeContext({ state: twins }).ctx)
	assert.deepEqual(
		[v.focused_stack, v.focus_target, v.locked_stack, v.transport_mode, v.selected_stack],
		[bar, bar, bar, `locked: ${bar}`, main],
	)
})

test('last command variables show what Companion did, online or not', () => {
	const lastResult = {
		command: 'Cue Stack GO (Bar)',
		status: 'refused',
		message: 'End of cue list',
		code: 'endOfList',
		at: performance.now(),
	}
	for (const online of [true, false]) {
		const v = computeVariableValues(makeContext({ state: show(), online, lastResult }).ctx)
		assert.equal(v.last_command, 'Cue Stack GO (Bar)')
		assert.equal(v.last_result, 'End of cue list')
		assert.equal(v.last_result_status, 'refused')
		assert.equal(v.last_result_code, 'endOfList')
	}
	const none = computeVariableValues(makeContext({ state: show() }).ctx)
	assert.equal(none.last_result_status, '')
	assert.equal(none.last_result_code, '')
})
