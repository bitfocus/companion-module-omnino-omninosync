// The parts of the module together: the definitions built over a state as a server writes it, and the real module
// (dist/main.js) driving them against the mock. Checked here is what no test of one part can see: every preset names
// actions, options, feedbacks and variables that exist; what a preset runs reaches the server as the right message; the
// flashing and time-limited feedbacks are checked again in time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { MODULE_DIR, distUrl } from './lib/paths.mjs'
import { sleep, waitFor } from './lib/wait.mjs'
import {
	OmninoSyncModule,
	startMock,
	startPair,
	startModule,
	waitOnline,
	view,
	cleanup,
	PASSCODE,
} from './lib/core-harness.mjs'
import { makeContext, actionContext } from './lib/fake-context.mjs'
import { makeGroup, makeStack } from './lib/mock-server.mjs'

const { parseState, uniqueKeys } = await import(distUrl('state.js'))
const { getActionDefinitions } = await import(distUrl('actions.js'))
const { getFeedbackDefinitions, FLASHING_FEEDBACK_IDS } = await import(distUrl('feedbacks.js'))
const { getVariableDefinitions, computeVariableValues } = await import(distUrl('variables.js'))
const { getPresetDefinitions } = await import(distUrl('presets.js'))

const fixture = JSON.parse(await readFile(`${MODULE_DIR}/test/fixtures/control-api-v2-state.json`, 'utf8'))

/** The fixture as a v1 server would send it: no v2 sections, no capabilities, no control fields. */
function v1Frame() {
	const raw = structuredClone(fixture)
	for (const k of ['groups', 'screens', 'distribution', 'operatorMenu']) delete raw[k]
	for (const k of ['apiVersion', 'capabilities', 'role', 'inControl', 'controlState', 'controlEpoch', 'peer']) {
		delete raw.system[k]
	}
	delete raw.system.globalCueBufferMs
	delete raw.system.autoDistribute
	delete raw.transport.focusedStackId
	for (const s of raw.stacks) {
		for (const k of ['currentCueId', 'standbyCueId', 'nextCueId', 'runningCueIds', 'atEnd', 'cueCount']) delete s[k]
		for (const k of ['videoDuration', 'waitDuration', 'videoLoops']) delete s[k]
	}
	return raw
}

function parsed(raw) {
	const r = parseState(raw, null)
	assert.equal(r.ok, true, r.reason)
	assert.deepEqual(r.notes, [])
	return r.state
}

/** Every action a preset runs: press and release, rotation, and the delay (hold) steps. */
function presetActions(preset) {
	const out = []
	for (const step of preset.steps ?? []) {
		for (const value of Object.values(step)) {
			if (Array.isArray(value)) out.push(...value)
			else if (value && typeof value === 'object' && Array.isArray(value.actions)) out.push(...value.actions)
		}
	}
	return out
}

/** Checks an action or feedback a preset uses against its definition: options exist, dropdown values are listed. */
function checkEntity(where, def, options) {
	assert.ok(def, `${where}: not defined`)
	const fields = new Map(def.options.map((o) => [o.id, o]))
	for (const [key, value] of Object.entries(options ?? {})) {
		const field = fields.get(key)
		assert.ok(field, `${where}: option '${key}' is not an option of it`)
		if (field.type === 'dropdown') {
			assert.ok(
				field.choices.some((c) => c.id === value),
				`${where}: '${key}' = ${JSON.stringify(value)} is not one of its choices`,
			)
		}
	}
}

/** The surface built over one state, as main.ts builds it, and checked for seams. */
function checkSurface(state, label) {
	const { ctx, refusals } = makeContext({ state })
	const actions = getActionDefinitions(ctx)
	const feedbacks = getFeedbackDefinitions(ctx)
	const variables = getVariableDefinitions(ctx)
	const values = computeVariableValues(ctx)
	const presets = getPresetDefinitions(ctx)
	const variableIds = new Set(variables.map((v) => v.variableId))

	// Every defined variable gets a value, and no value is sent for an undefined variable.
	assert.deepEqual(
		Object.keys(values).filter((id) => !variableIds.has(id)),
		[],
		`${label}: values without a definition`,
	)
	assert.deepEqual(
		[...variableIds].filter((id) => !(id in values)),
		[],
		`${label}: definitions without a value`,
	)
	for (const id of FLASHING_FEEDBACK_IDS) assert.ok(feedbacks[id], `${label}: flashing feedback ${id} is defined`)

	for (const [id, preset] of Object.entries(presets)) {
		for (const a of presetActions(preset))
			checkEntity(`${label} preset ${id}, action ${a.actionId}`, actions[a.actionId], a.options)
		for (const f of preset.feedbacks ?? []) {
			checkEntity(`${label} preset ${id}, feedback ${f.feedbackId}`, feedbacks[f.feedbackId], f.options)
		}
		for (const m of String(preset.style?.text ?? '').matchAll(/\$\(omninosync:([^)]+)\)/g)) {
			assert.ok(variableIds.has(m[1]), `${label} preset ${id}: variable ${m[1]} is not defined`)
		}
	}
	return { ctx, refusals, actions, feedbacks, variables, values, presets }
}

// ------------------------------------------------------------------ definitions over real server states

test('over the server-written state, every preset uses actions, options, feedbacks and variables that exist', async () => {
	const state = parsed(fixture)
	const s = checkSurface(state, 'v2')
	const categories = new Set(Object.values(s.presets).map((p) => p.category))
	for (const c of ['Global', 'Cue Stack (Focused)', 'Cue Stack Focus Lock', 'Cue List Pages', 'Stream Deck+ Dials']) {
		assert.ok(categories.has(c), c)
	}
	for (const c of ['Screens', 'Modules', 'System Status']) assert.ok(categories.has(c), c)
	for (const stack of state.stacks) {
		assert.ok(categories.has(`Cue Stack: ${stack.label}`), stack.label)
		assert.ok(categories.has(`Cues: ${stack.label}`), stack.label)
		assert.ok(s.presets[`stack_${stack.id}_go`], `GO preset of ${stack.label}`)
		assert.ok(s.variables.some((v) => v.variableId === `stack_${stack.key}_standby_cue`))
	}

	// Pressing every preset's actions, with exactly the options the preset stores, is never refused locally: a
	// preset never carries an option value its action would reject (a level, a missing choice). The one exception is
	// on purpose: a Go Cue Number preset leaves its cue number empty, so it refuses until the operator fills it in.
	const context = actionContext()
	const goCueNumber = Object.keys(s.presets).filter((id) => id.endsWith('_go_cue_number'))
	assert.equal(goCueNumber.length, 1 + state.stacks.length, 'focused, and one per stack')
	for (const [id, preset] of Object.entries(s.presets)) {
		for (const a of presetActions(preset)) {
			await s.actions[a.actionId].callback(
				{ id: 'a', actionId: a.actionId, controlId: id, options: a.options },
				context,
			)
		}
	}
	assert.deepEqual(
		s.refusals.map((r) => r.message),
		Array(goCueNumber.length).fill('Cue number must be a whole number'),
	)
	assert.ok(s.refusals.every((r) => /Go Cue Number/.test(r.label)))
})

test('over a v1 server state, the presets offered still hold together, and need nothing the server lacks', () => {
	const state = parsed(v1Frame())
	assert.equal(state.system.apiVersion, 1)
	const s = checkSurface(state, 'v1')
	assert.ok(Object.keys(s.presets).length > 0)
	assert.ok(!Object.values(s.presets).some((p) => p.category === 'Screens' || p.category.startsWith('Cues: ')))
})

test('variable keys come from uniqueKeys, the same for the definitions and the values', () => {
	const state = parsed(fixture)
	const keys = uniqueKeys(fixture.stacks)
	const { ctx } = makeContext({ state })
	const values = computeVariableValues(ctx)
	for (const raw of fixture.stacks) {
		assert.equal(values[`stack_${keys.get(raw.id)}_standby_cue`], raw.standbyCue ?? '')
		assert.equal(values[`stack_${keys.get(raw.id)}_cue_count`], raw.cueCount)
	}
	const groupKeys = uniqueKeys(fixture.groups)
	for (const raw of fixture.groups) {
		const level = raw.volume ?? raw.reportedVolume
		assert.equal(values[`group_${groupKeys.get(raw.id)}_volume`], level === undefined ? '' : Math.round(level * 100))
	}
})

// ------------------------------------------------------------------ the real module

/** The frames a mock received from authenticated clients, as sent, without pings and requestIds. */
function framesSince(mock, from) {
	return mock.exchanges
		.filter((e) => e.authenticated)
		.map((e) => JSON.parse(e.text))
		.filter((m) => m.type !== 'ping')
		.slice(from)
		.map(({ requestId, ...rest }) => {
			assert.match(requestId, /^\d+$/, 'every command carries a decimal requestId')
			return rest
		})
}
const commandCount = (mock) =>
	mock.exchanges.filter((e) => e.authenticated && JSON.parse(e.text).type !== 'ping').length

test('the real module: what a preset runs reaches the server as the right message', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const [stage] = mock.show.stacks
		const [tables] = mock.show.groups
		const polling = mock.show.modules.find((m) => m.name === 'Polling')
		const { actions, presets } = inst.__defs

		const press = async (presetId) => {
			const preset = presets[presetId]
			assert.ok(preset, `preset ${presetId}`)
			const from = commandCount(mock)
			for (const a of presetActions(preset)) {
				await actions[a.actionId].callback(
					{ id: 'a', actionId: a.actionId, controlId: presetId, options: a.options },
					actionContext(),
				)
			}
			await waitFor(() => commandCount(mock) > from, { label: `${presetId} sent` })
			return framesSince(mock, from)
		}

		assert.deepEqual(await press(`stack_${stage.id}_go`), [{ type: 'stackGo', stackId: stage.id, stack: 'Main Stage' }])
		assert.deepEqual(await press(`stack_${stage.id}_set_first_cue`), [
			{ type: 'stackStandby', stackId: stage.id, stack: 'Main Stage', position: 1 },
		])
		assert.deepEqual(await press(`cue_${stage.cues[2].id}`), [
			{ type: 'stackFire', stackId: stage.id, stack: 'Main Stage', cueId: stage.cues[2].id },
		])
		assert.deepEqual(await press(`stack_${stage.id}_slot_2`), [
			{ type: 'stackStandby', stackId: stage.id, stack: 'Main Stage', cueId: stage.cues[1].id },
		])
		assert.deepEqual(await press(`lock_${stage.id}`), [
			{ type: 'lockTransport', stackId: stage.id, stack: 'Main Stage' },
		])
		assert.deepEqual(await press(`group_${tables.id}_vol_up`), [
			{ type: 'stepVolume', groupId: tables.id, group: 'Tables', delta: 0.1, fade: 0 },
		])
		assert.deepEqual(await press(`group_${tables.id}_blackout`), [
			{ type: 'blackout', groupId: tables.id, group: 'Tables', fade: 2 },
		])
		assert.deepEqual(await press('group_all_mute'), [{ type: 'setMute', groupId: 'all', group: 'all', enabled: true }])
		assert.deepEqual(await press('operator_menu_toggle'), [{ type: 'setOperatorMenu', enabled: true }])
		assert.deepEqual(await press('status_auto_distribute'), [{ type: 'setAutoDistribute', enabled: true }])
		assert.deepEqual(await press(`module_${polling.id}_toggle`), [
			{ type: 'moduleDisable', moduleId: polling.id, module: 'Polling' },
		])
		assert.equal(view(inst).lastResult.status, 'ok', view(inst).lastResult.message)

		// A Set Volume action with a level: % in, 0…1 out, the fade as given.
		const from = commandCount(mock)
		await actions.volume_set.callback(
			{ id: 'a', actionId: 'volume_set', controlId: 'c', options: { group: tables.id, level: '60', fade: 1 } },
			actionContext(),
		)
		assert.deepEqual(framesSince(mock, from), [
			{ type: 'setVolume', groupId: tables.id, group: 'Tables', level: 0.6, fade: 1 },
		])
	} finally {
		await cleanup(inst, mock)
	}
})

test('the real module: after the event changes, an old per-stack GO shows STACK NOT IN SHOW and its press is refused', async () => {
	const mock = await startMock({ api: 2 })
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const old = mock.show.stacks[0]
		old.standbyIndex = 1
		await waitFor(() => inst.__values.stack_Main_Stage_standby_cue === old.cues[0].name, { label: 'standby' })
		const preset = inst.__defs.presets[`stack_${old.id}_go`]
		const stale = preset.feedbacks.at(-1)
		assert.equal(stale.feedbackId, 'stack_text_stale')
		const isStale = () =>
			inst.__defs.feedbacks.stack_text_stale.callback({
				id: 'f',
				controlId: 'c',
				feedbackId: stale.feedbackId,
				options: stale.options,
			})
		assert.equal(isStale(), false)

		// Next week's event: the same stack names, new ids (stacks belong to an event)
		mock.show.stacks = mock.show.stacks.map((st) =>
			makeStack(
				st.name,
				st.cues.map((c) => ({ name: `${c.name} (new event)`, type: c.type })),
			),
		)
		mock.show.stacks[0].standbyIndex = 1
		await waitFor(() => view(inst).state.stacks[0]?.id === mock.show.stacks[0].id, { label: 'new event' })
		await waitFor(() => String(inst.__values.stack_Main_Stage_standby_cue).includes('new event'), { label: 'vars' })

		// The text variable reads the new event's cue, but the button belongs to the old event: it says so
		assert.equal(isStale(), true)
		assert.equal(stale.style.text, 'STACK\\nNOT IN SHOW')
		const from = commandCount(mock)
		await inst.__defs.actions.stack_go.callback(
			{ id: 'a', actionId: 'stack_go', controlId: 'c', options: preset.steps[0].down[0].options },
			actionContext(),
		)
		assert.equal(view(inst).lastResult.status, 'refused')
		assert.equal(view(inst).lastResult.message, 'That cue stack is no longer in the show')
		assert.equal(commandCount(mock), from, 'nothing was sent')
	} finally {
		await cleanup(inst, mock)
	}
})

test('the real module: every group button made before reads GROUP NOT IN SHOW after the groups swap names and in the next event; the old Blackout is refused', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const [tables, stage] = mock.show.groups
		const STALE = 'GROUP\\nNOT IN SHOW'
		// The Tables buttons a page was built from: every Screens key of the group, and its volume dial
		const keys = [
			'vol_up',
			'vol_down',
			'mute',
			'bright_up',
			'bright_down',
			'blackout',
			'identify',
			'offline',
			'battery',
		]
		const made = Object.fromEntries(
			[...keys.map((k) => `group_${tables.id}_${k}`), `dial_group_${tables.id}_volume`].map((id) => [
				id,
				inst.__defs.presets[id],
			]),
		)
		/** What Companion draws now: the preset's style, then each boolean feedback that is on, in order. */
		const drawn = (preset) => {
			let style = { ...preset.style }
			for (const f of preset.feedbacks) {
				const def = inst.__defs.feedbacks[f.feedbackId]
				if (def.type !== 'boolean') continue
				if (def.callback({ id: 'f', controlId: 'c', feedbackId: f.feedbackId, type: 'boolean', options: f.options }))
					style = { ...style, ...f.style }
			}
			return style.text.replace(/\$\(omninosync:([^)]+)\)/g, (_, k) => String(inst.__values[k] ?? ''))
		}
		for (const [id, preset] of Object.entries(made)) {
			assert.ok(preset, id)
			assert.notEqual(drawn(preset), STALE, id)
			assert.match(drawn(preset), /Tables/, id)
		}

		// Tables and Stage swap names in the Dashboard: the old Tables buttons act on the group now called Stage
		tables.name = 'Stage'
		stage.name = 'Tables'
		mock.broadcastState()
		await waitFor(() => view(inst).state.groups.find((g) => g.id === tables.id)?.name === 'Stage', { label: 'swap' })
		for (const [id, preset] of Object.entries(made)) assert.equal(drawn(preset), STALE, `swapped: ${id}`)
		// Dragged in again, the group's buttons read its name as it is now
		assert.equal(drawn(inst.__defs.presets[`group_${tables.id}_blackout`]), 'BLACKOUT\\nStage\\n(hold)')
		assert.equal(drawn(inst.__defs.presets[`group_${tables.id}_mute`]), 'MUTE\\nStage')

		// The next day's event: the same group names, new ids
		mock.show.groups = mock.show.groups.map((g) => makeGroup(g.name, { displayOrder: g.displayOrder }))
		mock.broadcastState()
		await waitFor(() => !view(inst).state.groups.some((g) => g.id === tables.id), { label: 'next event' })
		await waitFor(() => view(inst).state.groups.some((g) => g.name === 'Tables'), { label: 'Tables is back' })
		for (const [id, preset] of Object.entries(made)) assert.equal(drawn(preset), STALE, `next event: ${id}`)

		// Held anyway, the old BLACKOUT Tables is refused: it says so before, and nothing reaches the server
		const blackout = made[`group_${tables.id}_blackout`].steps[0][1000].actions[0]
		const from = commandCount(mock)
		await inst.__defs.actions.blackout.callback(
			{ id: 'a', actionId: 'blackout', controlId: 'c', options: blackout.options },
			actionContext(),
		)
		assert.equal(view(inst).lastResult.status, 'refused')
		assert.equal(view(inst).lastResult.message, 'That screen group is no longer in the show')
		assert.equal(commandCount(mock), from, 'nothing was sent')
	} finally {
		await cleanup(inst, mock)
	}
})

/** What Companion draws on a preset's button now: its style, then each feedback that is on, in order. */
function drawnNow(inst, preset) {
	let style = { ...preset.style }
	for (const f of preset.feedbacks) {
		const def = inst.__defs.feedbacks[f.feedbackId]
		const result = def.callback({
			id: 'f',
			controlId: 'c',
			feedbackId: f.feedbackId,
			type: def.type,
			options: f.options,
		})
		style = { ...style, ...(def.type === 'advanced' ? result : result ? f.style : {}) }
	}
	return style.text
		.replaceAll('\\n', '\n')
		.replace(/\$\(omninosync:([^)]+)\)/g, (_, k) => String(inst.__values[k] ?? '$NA'))
}

test('the real module: when an older backup takes over, the group buttons do not call their group gone, and a press says what is needed', async () => {
	const { main, backup } = await startPair({ backupApi: 1 })
	const inst = await startModule({ port: main.port, backupHost: '127.0.0.1', backupPort: backup.port })
	try {
		await waitOnline(inst, { links: 2, predicate: (v) => v.controlling === 'main' })
		const [tables] = main.show.groups
		const { presets, actions } = inst.__defs
		const keys = ['vol_up', 'mute', 'bright_up', 'blackout', 'identify', 'offline', 'battery']
		const made = [...keys.map((k) => `group_${tables.id}_${k}`), `dial_group_${tables.id}_volume`].map(
			(id) => presets[id],
		)
		assert.ok(made.every((p) => p !== undefined))

		await main.stop()
		await waitFor(() => view(inst).online && view(inst).controlling === 'backup', { label: 'backup routed' })
		assert.equal(view(inst).state.system.apiVersion, 1)
		for (const preset of made) assert.match(drawnNow(inst, preset), /Tables/, preset.name)

		const from = commandCount(backup)
		for (const preset of made) {
			for (const a of presetActions(preset)) {
				await actions[a.actionId].callback(
					{ id: 'a', actionId: a.actionId, controlId: 'c', options: a.options },
					actionContext(),
				)
				const { status, message } = view(inst).lastResult
				assert.equal(status, 'not supported', message)
				assert.match(message, /^"Screens: [A-Za-z /]+" needs a newer OmninoSync server \(this one is 1\.0\.63\)/)
			}
		}
		assert.equal(commandCount(backup), from, 'nothing was sent')
	} finally {
		await cleanup(inst, main, backup)
	}
})

test('the real module: when the connection drops, a renamed cue is not called by its old name, and what was NOT IN SHOW stays so', async () => {
	const mock = await startMock()
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		const [stage, foyer] = mock.show.stacks
		const { presets } = inst.__defs
		const made = {
			renamed: presets[`cue_${stage.cues[1].id}`],
			deleted: presets[`cue_${stage.cues[2].id}`],
			stop: presets[`stack_${stage.id}_stop`],
			renamedStop: presets[`stack_${foyer.id}_stop`],
		}
		stage.cues[1].name = 'Closing film'
		stage.cues.splice(2, 1)
		foyer.name = 'Ballroom'
		mock.broadcastState()
		await waitFor(() => view(inst).state.stacks[1].name === 'Ballroom', { label: 'renamed' })
		const reads = () => Object.fromEntries(Object.entries(made).map(([k, p]) => [k, drawnNow(inst, p)]))
		const online = {
			renamed: 'GO Q2\nMain Stage\nClosing film',
			deleted: 'CUE\nNOT IN SHOW',
			stop: 'STOP\nMain Stage',
			renamedStop: 'STACK\nNOT IN SHOW',
		}
		assert.deepEqual(reads(), online)

		mock.refuseConnections = true
		mock.dropAllClients()
		await waitFor(() => !view(inst).online, { label: 'offline' })
		assert.deepEqual(reads(), { ...online, renamed: 'GO\n\nOFFLINE' })
		mock.refuseConnections = false
		await waitOnline(inst, { timeout: 15000 })
		assert.deepEqual(reads(), online)
	} finally {
		await cleanup(inst, mock)
	}
})

test('the real module over the server-written frame: online, in control, its values on the buttons', async () => {
	const mock = await startMock()
	mock.stateTransform = () => fixture
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		await waitFor(() => inst.__values.focus_standby_cue !== undefined && inst.__values.focus_standby_cue !== '', {
			label: 'focus values',
		})
		assert.equal(view(inst).state.stacks.length, fixture.stacks.length)
		assert.equal(inst.__statuses.at(-1).status, 'ok')
		const focus = fixture.stacks.find((s) => s.id === fixture.transport.focusedStackId)
		assert.equal(inst.__values.focus_standby_cue, focus.standbyCue)
		assert.equal(inst.__values.focus_target, focus.name)
		assert.equal(inst.__values.connection_status, 'connected')
		assert.equal(inst.__values.api_version, 2)
		assert.equal(inst.__values.server_role, 'primary')
		for (const s of view(inst).state.stacks) assert.ok(inst.__defs.presets[`stack_${s.id}_go`], s.name)
		const stateWarnings = inst.__logs.filter((l) => l.level === 'warn' && /state/.test(l.message))
		assert.deepEqual(stateWarnings, [], 'the server frame is read without a warning')
	} finally {
		await cleanup(inst, mock)
	}
})

test('main.ts re-checks exactly the flashing feedbacks every 500 ms', async () => {
	const inst = new OmninoSyncModule('blink')
	const checks = []
	inst.checkFeedbacks = (...ids) => checks.push(ids)
	await inst.init({ host: '' }, true, {})
	try {
		await sleep(1150)
		const flashing = checks.filter((ids) => ids.length > 0)
		assert.ok(flashing.length >= 2, `${flashing.length} blinks`)
		for (const ids of flashing) assert.deepEqual(ids, ['standby_ready', 'countdown_ending', 'server_lost'])
		for (const id of FLASHING_FEEDBACK_IDS) assert.ok(inst.__defs.feedbacks[id], id)
	} finally {
		await inst.destroy()
	}
})

test('the mock counts the screens summary as the server does: groups only in the totals, connected loose screens apart', async () => {
	const mock = await startMock()
	mock.show.groups[1].connected = 3 // Stage: 4 screens, 1 offline
	mock.show.ungrouped = { screens: 3, connected: 2, identifying: 2 }
	const inst = await startModule({ port: mock.port })
	try {
		await waitOnline(inst)
		// total, connected and offline are over the groups; ungrouped = connected screens in no group; identifying counts
		// every screen of the event
		assert.deepEqual(mock.getCurrentState().screens, {
			total: 8,
			connected: 7,
			offline: 1,
			ungrouped: 2,
			lowBattery: 0,
			criticalBattery: 0,
			identifying: 2,
			allMuted: false,
		})
		await waitFor(() => inst.__values.screens_total === 8, { label: 'screens_total' })
		assert.deepEqual(
			[inst.__values.screens_connected, inst.__values.screens_offline, inst.__values.screens_ungrouped],
			[7, 1, 2],
		)
		// allMuted needs every group with screens and the connected screens in no group
		mock.show.groups.forEach((g) => (g.muted = true))
		assert.equal(mock.getCurrentState().screens.allMuted, false, 'the loose screens are not muted')
		mock.show.ungrouped.muted = true
		assert.equal(mock.getCurrentState().screens.allMuted, true)
		mock.show.groups.push(makeGroup('Spare', { screens: 0, connected: 0 }))
		assert.equal(mock.getCurrentState().screens.allMuted, true, 'a group with no screens does not count')
		mock.show.groups = []
		mock.show.ungrouped = { screens: 1, connected: 0, muted: false }
		assert.equal(mock.getCurrentState().screens.allMuted, false, 'no screen to mute')
	} finally {
		await cleanup(inst, mock)
	}
})

test('the real module: a Cue List Slot pressed with no connection is recorded "not sent", as a GO is, not "refused"', async () => {
	const gone = await startMock()
	const port = gone.port
	await gone.stop()
	const inst = new OmninoSyncModule('slot-offline')
	await inst.init({ host: '127.0.0.1', port }, true, { passcode: PASSCODE })
	try {
		await waitFor(() => inst.__values.connection_status === 'offline', { label: 'offline' })
		for (const [stack, command] of [
			['focus', 'Cue List Slot 1 (Focused cue stack)'],
			['8F2A1C00-0000-4000-8000-0000000000FF', 'Cue List Slot 1'],
			['Old Stack', 'Cue List Slot 1 (Old Stack)'],
		]) {
			await inst.__defs.actions.cue_slot.callback(
				{ id: 'a', actionId: 'cue_slot', controlId: 'c', options: { stack, slot: 1, mode: 'standby' } },
				actionContext(),
			)
			const result = view(inst).lastResult
			assert.deepEqual(
				[result.status, result.message, result.code],
				['not sent', 'Not connected to OmninoSync; nothing was sent', null],
				stack,
			)
			assert.equal(result.command, command)
			await waitFor(() => inst.__values.last_result_status === 'not sent', { label: 'last_result_status' })
		}
		const refused = inst.__defs.feedbacks.last_command_refused
		assert.equal(refused.callback({ id: 'f', feedbackId: 'last_command_refused', options: { seconds: 3 } }), true)
	} finally {
		await inst.destroy()
	}
})

test('offline: a GO is "not sent", Last Command Refused shows it, and goes off again once its time is up', async () => {
	const gone = await startMock()
	const port = gone.port
	await gone.stop()
	const inst = new OmninoSyncModule('offline')
	const checks = []
	const realCheck = inst.checkFeedbacks.bind(inst)
	inst.checkFeedbacks = (...ids) => {
		checks.push({ ids, at: performance.now() }) // the clock of lastResult.at
		realCheck(...ids)
	}
	await inst.init({ host: '127.0.0.1', port }, true, { passcode: PASSCODE })
	try {
		await waitFor(() => inst.__values.connection_status === 'offline', { label: 'offline' })
		assert.equal(inst.__values.focus_standby_cue, 'OFFLINE')
		assert.equal(inst.__values.focus_video_time, '--:--')
		assert.equal(inst.__values.playback_state, 'offline')

		await inst.__defs.actions.global_go.callback(
			{ id: 'a', actionId: 'global_go', controlId: 'c', options: {} },
			actionContext(),
		)
		const result = view(inst).lastResult
		assert.equal(result.status, 'not sent')
		assert.equal(result.message, 'Not connected to OmninoSync; nothing was sent')
		await waitFor(() => inst.__values.last_result_status === 'not sent', { label: 'last_result_status' })

		const refused = inst.__defs.feedbacks.last_command_refused
		const ask = () => refused.callback({ id: 'f', feedbackId: 'last_command_refused', options: { seconds: 1 } })
		assert.equal(ask(), true)
		assert.equal(inst.__defs.feedbacks.focus_playing.callback({ id: 'f', options: {} }), false)
		await sleep(1100)
		assert.equal(ask(), false)
		// Companion is told to look again after the refusal expired (the 1 s tick while offline).
		await waitFor(() => checks.some((c) => c.ids.length === 0 && c.at >= result.at + 1000), {
			timeout: 2500,
			label: 'a full re-check after expiry',
		})
	} finally {
		await inst.destroy()
	}
})
