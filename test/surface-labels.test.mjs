// The texts of the presets as an operator sees them on a key: whole words at every size Companion draws them, no two
// buttons that do different things looking the same, and room for the bars that are drawn over the text.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { distUrl } from './lib/paths.mjs'
import { makeContext } from './lib/fake-context.mjs'
import { drawnStyle } from './lib/drawn.mjs'
import { KEYS, drawText, drawTextBefore51 } from './lib/key-text.mjs'

const { getPresetDefinitions } = await import(distUrl('presets.js'))
const { getFeedbackDefinitions } = await import(distUrl('feedbacks.js'))
const { V1_COMMANDS, CAPABILITY_COMMANDS } = await import(distUrl('protocol.js'))
const { parseState } = await import(distUrl('state.js'))

// ---------------------------------------------------------------------------------------------------------------
// A show with two cue stacks whose cue lists start alike, two screen groups and two modules

const CAPABILITIES = [
	...['cueId', 'standby', 'stackId', 'reset', 'pausedState', 'countdownTotals', 'control', 'systemSettings'],
	...['moduleId', 'levels', 'screens', 'blackout', 'identify', 'distribution', 'operatorMenu'],
]
const id = (kind, n) => `${kind}0000000-0000-4000-8000-00000000000${n}`
const CUES = ['Walk-in loop', 'Opening VT', 'Keynote', 'Sponsor reel', 'Coffee break', 'Panel', 'Awards', 'Close']

const rawStack = (n, name, over = {}) => ({
	id: id('A', n),
	name,
	playbackState: 'stopped',
	cues: CUES.map((cue, i) => ({ id: `C${n}00000${i}-0000-4000-8000-000000000000`, position: i + 1, name: cue })),
	cueCount: CUES.length,
	standbyCue: CUES[0],
	standbyIndex: 1,
	standbyCueId: `C${n}000000-0000-4000-8000-000000000000`,
	nextCue: CUES[1],
	nextCueIndex: 2,
	...over,
})
const rawGroup = (n, name, over = {}) => ({
	...{ id: id('6', n), name, volume: 0.6, brightness: 0.8, muted: false },
	...{ screens: 12, connected: 12, offline: 0, lowestBattery: 0.85, identifying: 0, blackout: false },
	...over,
})

function show({ stack = {}, group = {}, screens = {}, system = {}, ids = 0, ...over } = {}) {
	const frame = {
		type: 'stateUpdate',
		stacks: [rawStack(1 + ids, 'Main Stage', stack), rawStack(2 + ids, 'Foyer', stack)],
		groups: [rawGroup(1 + ids, 'Tables', group), rawGroup(2 + ids, 'Front of House', group)],
		modules: [
			{ id: id('3', 1 + ids), name: 'Live Poll', enabled: true, available: true },
			{ id: id('3', 2 + ids), name: 'Sponsor Wall', enabled: false, available: true },
		],
		screens: {
			...{ total: 24, connected: 24, offline: 0, ungrouped: 0, lowestBattery: 0.85, lowBattery: 0, identifying: 0 },
			...{ allMuted: false },
			...screens,
		},
		distribution: { active: false, files: 0, receiving: 0, waiting: 0, done: 0, failed: 0, total: 0 },
		operatorMenu: { enabled: false, passcodeProtected: false },
		system: {
			...{ serverVersion: '1.0.70', apiVersion: 2, role: 'main', inControl: true, licensesUsed: 24 },
			...{ licensesAvailable: 50, globalCueBufferMs: 2000, autoDistribute: false },
			...system,
		},
		transport: { mode: 'following', focusedStackId: id('A', 1 + ids), focusedStack: 'Main Stage' },
		...over,
	}
	const parsed = parseState(frame, {
		commands: [...V1_COMMANDS, ...Object.values(CAPABILITY_COMMANDS).flat()],
		capabilities: CAPABILITIES,
	})
	assert.ok(parsed.ok, parsed.reason)
	return parsed.state
}

const cfg = { cueListPageSize: 4 }
const presets = getPresetDefinitions(makeContext({ state: show(), cfg }).ctx)

/** What the buttons can show in the course of an event: the same presets against a show that has moved on. */
const running = {
	stack: {
		playbackState: 'playing',
		videoTimeRemaining: 95.2,
		videoDuration: 120,
		waitTimeRemaining: 9,
		waitDuration: 10,
	},
}
const MOMENTS = {
	'standing by': { state: show() },
	'a video and a Wait running': { state: show(running) },
	'a video of more than an hour': { state: show({ stack: { ...running.stack, videoTimeRemaining: 3725 } }) },
	paused: { state: show({ stack: { playbackState: 'paused' } }) },
	'muted, black, identifying, screens and batteries down': {
		state: show({
			group: { muted: true, blackout: true, identifying: 3, offline: 12, lowestBattery: 0.09 },
			screens: { allMuted: true, identifying: 6, offline: 12, lowestBattery: 0.09 },
			operatorMenu: { enabled: true, passcodeProtected: true },
			distribution: {
				active: true,
				files: 4,
				receiving: 6,
				waiting: 6,
				done: 20,
				failed: 1,
				total: 48,
				progress: 0.42,
			},
			system: { autoDistribute: true, licensesUsed: 48 },
			transport: { mode: 'locked', targetId: id('A', 1), target: 'Main Stage' },
		}),
	},
	'no server in control': { state: show({ system: { inControl: false } }) },
	'another event': { state: show({ ids: 4 }) },
	'nothing known yet': {
		state: show({
			group: { screens: 0, connected: 0, offline: 0, volume: null, brightness: null, lowestBattery: null },
			screens: { total: 0, connected: 0, offline: 0, lowestBattery: null, lowestBatteryScreen: null },
			distribution: { active: false, files: 0, receiving: 0, waiting: 0, done: 0, failed: 0, total: 0, progress: null },
		}),
	},
	offline: { state: show(), online: false },
	'before the first connection': { state: show(), online: false, lastStateAt: null, controlling: null },
	'passcode refused': {
		state: show(),
		online: false,
		links: [{ role: 'main', status: 'passcode refused', online: false, inControl: null, serverVersion: '' }],
	},
	...Object.fromEntries(
		['ok', 'warning', 'refused', 'not supported', 'not sent', 'no answer'].map((status) => [
			`last command: ${status}`,
			{ state: show(), lastResult: { command: 'Global GO', status, message: '', code: null, at: performance.now() } },
		]),
	),
}

const isDial = (preset) => preset.category === 'Stream Deck+ Dials'

// ---------------------------------------------------------------------------------------------------------------

test('no preset, and no feedback that writes a text, uses a fixed size its text does not fit at', () => {
	const fixed = []
	for (const [moment, options] of Object.entries(MOMENTS)) {
		for (const [name, preset] of Object.entries(presets)) {
			const { text, size } = drawnStyle(preset, { cfg, ...options })
			if (size !== 'auto') fixed.push([`${name}, ${moment}`, text, size])
		}
	}
	for (const [name, { defaultStyle }] of Object.entries(getFeedbackDefinitions(makeContext({ state: show() }).ctx))) {
		if (defaultStyle?.text !== undefined && defaultStyle.size !== 'auto') {
			fixed.push([`feedback ${name}`, defaultStyle.text, defaultStyle.size])
		}
	}
	const cut = new Map()
	for (const [where, text, size] of fixed) {
		for (const drawn of [
			...Object.values(KEYS).map((key) => drawText(text, size, key)),
			drawTextBefore51(text, size),
		]) {
			if (drawn.brokenWords.length > 0) cut.set(`size ${size} breaks ${drawn.brokenWords} in ${text}`, where)
			else if (!drawn.fits) cut.set(`size ${size} does not fit ${text}`, where)
		}
	}
	assert.deepEqual([...cut], [])
})

/** The presets that cannot be read on a key in one of these moments, and why. */
function unreadable(presets, moments) {
	const bad = new Set()
	for (const [moment, options] of Object.entries(moments)) {
		for (const [name, preset] of Object.entries(presets)) {
			const { text, size } = drawnStyle(preset, { cfg, ...options })
			const keys = {
				key: KEYS.key,
				keyWithoutTopBar: KEYS.keyWithoutTopBar,
				...(isDial(preset) ? { dial: KEYS.dial } : {}),
			}
			const drawn = Object.entries(keys).map(([key, k]) => [key, drawText(text, size, k)])
			// Offline, the cue names read the operator's own offline text, which these versions may break
			if (options.online !== false) drawn.push(['Companion before 5.1', drawTextBefore51(text, size)])
			for (const [where, d] of drawn) {
				const what = `${name} (${moment}, ${where}): ${d.lines.join(' / ')}`
				if (d.brokenWords.length > 0) bad.add(`${what}: breaks ${d.brokenWords}`)
				else if (!d.fits) bad.add(`${what}: does not fit`)
				else if (d.px < 9) bad.add(`${what}: ${d.px.toFixed(1)} px is too small`)
			}
		}
	}
	return [...bad]
}

test('every preset can be read on a key: whole words, all of the text, never tiny, whatever the button shows', () => {
	assert.deepEqual(unreadable(presets, MOMENTS), [])
})

test('a wide word on a two-line key stays whole in Companion before 5.1 too', () => {
	// The built-in modules whose names those versions broke ("Feedbac/k"), one cue stack, and cues of one short and one wide word
	const names = [
		'Auction',
		'Countdown Timer',
		'Feedback',
		'Leaderboard',
		'Polling',
		'Q&A',
		'Raise Your Hand',
		'Schedule',
	]
	const cues = ['Loop', 'Welcome', 'Intermission', 'Close'].map((name, i) => ({
		id: `C1${i}00000-0000-4000-8000-000000000000`,
		position: i + 1,
		name,
	}))
	const state = show({
		stacks: [
			rawStack(1, 'Main Stage', {
				cues,
				cueCount: 4,
				standbyCue: 'Loop',
				standbyCueId: cues[0].id,
				nextCue: 'Welcome',
			}),
		],
		modules: names.map((name, n) => ({ id: id('3', n + 1), name, enabled: n % 2 === 0, available: true })),
	})
	const own = Object.entries(getPresetDefinitions(makeContext({ state, cfg }).ctx)).filter(([name]) =>
		/^(module_|cue_|focus_standby_cue)/.test(name),
	)
	assert.equal(own.length, names.length + cues.length + 1)
	const unfocused = show({ transport: { mode: 'following' } })
	const moments = {
		online: { state },
		'nothing in focus': { state: unfocused },
		offline: { state, online: false, lastStateAt: Date.now() },
	}
	const bad = []
	for (const [moment, options] of Object.entries(moments)) {
		for (const [name, preset] of own) {
			if (moment === 'nothing in focus' && name !== 'focus_standby_cue') continue
			const { text, size } = drawnStyle(preset, { cfg, ...options })
			for (const drawn of [
				...Object.values(KEYS).map((key) => drawText(text, size, key)),
				drawTextBefore51(text, size),
			]) {
				if (drawn.brokenWords.length > 0 || !drawn.fits || drawn.px < 9)
					bad.push(`${name}, ${moment}: ${drawn.lines.join(' / ')} at ${drawn.px.toFixed(1)} px`)
			}
		}
	}
	assert.deepEqual(bad, [])
})

test('so can the presets of two stacks, groups and modules of one name, which show the start of their ids too', () => {
	const other = (item) => ({ ...item, id: item.id.replace(/^.{6}/, '8F2A1C') })
	const state = show({
		stacks: [rawStack(1, 'Main Stage'), other(rawStack(2, 'Main Stage'))],
		groups: [rawGroup(1, 'Front of House'), other(rawGroup(2, 'Front of House'))],
		modules: [1, 2].map((n) => ({ id: id(n, n), name: 'Sponsor Wall', enabled: true, available: true })),
	})
	const same = getPresetDefinitions(makeContext({ state, cfg }).ctx)
	assert.equal(Object.values(same).filter((p) => /\(8f2a1c\)/.test(p.style.text)).length > 20, true)
	assert.deepEqual(
		unreadable(same, { online: { state }, offline: { state, online: false, lastStateAt: Date.now() } }),
		[],
	)
})

/**
 * The variables a preset may print blank, as HELP.md says: no such cue, or focus not locked. Every
 * other one stands for a value the title promises.
 */
const MAY_BE_BLANK = /^(focus|stack_.+)_(standby_cue|next_cue|up_\d|slot_\d+)$|^locked_stack$/

test('no key shows a lone "%" or nothing where its title promises a value, whatever is known', () => {
	const bare = new Set()
	const placeholders = new Set()
	for (const [moment, options] of Object.entries(MOMENTS)) {
		for (const [name, preset] of Object.entries(presets)) {
			// The button's own text, not a feedback's (NOT IN SHOW)
			const drawn = drawnStyle({ ...preset, feedbacks: [] }, { cfg, ...options }).text.split('\\n')
			for (const [i, line] of preset.style.text.split('\\n').entries()) {
				const ids = [...line.matchAll(/\$\(omninosync:([^)]+)\)/g)].map((m) => m[1])
				if (ids.length === 0 || ids.every((id) => MAY_BE_BLANK.test(id))) continue
				if (/^\W*(ms|s ago)?$/.test(drawn[i]) && drawn[i] !== '--' && drawn[i] !== '--:--') {
					bare.add(`${name} (${moment}): ${JSON.stringify(drawn[i])}`)
				}
				if (drawn[i] === '--') placeholders.add(name)
			}
		}
	}
	assert.deepEqual([...bare], [])
	const G = `group_${id('6', 1)}`
	const module = Object.keys(presets).find((name) => name.startsWith('module_'))
	for (const name of [
		...['vol_up', 'vol_down', 'bright_up', 'bright_down', 'offline', 'battery'].map((key) => `${G}_${key}`),
		`dial_${G}_volume`,
		...['group_all_offline', 'group_all_battery', 'operator_menu_toggle', module],
		...['seconds_since_update', 'in_control', 'server_version', 'licences', 'distribution', 'auto_distribute'].map(
			(key) => `status_${key}`,
		),
		...['status_global_buffer', 'status_last_result'],
	]) {
		assert.ok(presets[name], name)
		assert.ok(placeholders.has(name), `${name} shows -- when there is no value`)
	}
})

/** The contrast of two colours, 1 to 21, as WCAG defines it. */
function contrast(a, b) {
	const luminance = (colour) => {
		const [red, green, blue] = [16, 8, 0].map((shift) => {
			const c = ((colour >> shift) & 0xff) / 255
			return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
		})
		return 0.2126 * red + 0.7152 * green + 0.0722 * blue
	}
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
	return (light + 0.05) / (dark + 0.05)
}

test('the text of every preset stands out from its background, whatever the button shows', () => {
	const faint = new Set()
	for (const options of Object.values(MOMENTS)) {
		for (const [name, preset] of Object.entries(presets)) {
			for (const blinkOn of [true, false]) {
				const { color, bgcolor } = drawnStyle(preset, { cfg, ...options, blinkOn })
				const ratio = contrast(color, bgcolor)
				// 4.5 is what WCAG asks of small text
				if (ratio < 4.5) faint.add(`${name}: ${ratio.toFixed(1)}`)
			}
		}
	}
	assert.deepEqual([...faint], [])
})

test('no two presets that do different things look the same', () => {
	const looks = new Map()
	for (const [name, preset] of Object.entries(presets)) {
		const { text, color, bgcolor } = drawnStyle(preset, { state: show(), cfg, blinkOn: false })
		const look = JSON.stringify([text, color, bgcolor])
		looks.set(look, [
			...(looks.get(look) ?? []),
			[name, JSON.stringify([preset.steps, preset.style, preset.feedbacks])],
		])
	}
	const alike = [...looks]
		.filter(([, same]) => new Set(same.map(([, what]) => what)).size > 1)
		.map(([look, same]) => `${same.map(([name]) => name).join(' = ')}: ${look}`)
	assert.deepEqual(alike, [])
})

test('a dial with a level bar keeps its last line empty for the bar, and no line of its text is empty before that', () => {
	const bars = Object.entries(presets).filter(([, p]) => p.feedbacks.some((f) => f.feedbackId === 'level_bar'))
	assert.equal(bars.length, 4, 'a volume dial per group and for All screens, and All brightness')
	for (const [name, preset] of bars) {
		const { text, bar } = drawnStyle(preset, { state: show(), cfg })
		assert.equal(bar, true, name)
		const { lines, px } = drawText(text, preset.style.size, KEYS.dial)
		assert.equal(lines.at(-1), '', `${name}: ${lines.join(' / ')}`)
		assert.ok(
			lines.slice(0, -1).every((line) => line.trim() !== ''),
			`${name}: ${lines.join(' / ')}`,
		)
		// The bar is a tenth of the image; the empty line, with the margin below it, is higher than that
		assert.ok(px * 1.118 >= KEYS.dial.height / 10, `${name}: ${px.toFixed(1)} px`)
	}
})

test('the countdown bar on a key stays below the letters of the last line', () => {
	const go = presets.focus_go.feedbacks.find((f) => f.feedbackId === 'countdown_bar')
	const { ctx } = makeContext({ state: show(running), cfg })
	for (const [width, height] of [
		[72, 58],
		[72, 72],
		[96, 77],
		[144, 116],
	]) {
		const { imageBuffer } = getFeedbackDefinitions(ctx).countdown_bar.callback({
			...{ id: 'f', controlId: 'c', feedbackId: 'countdown_bar', type: 'advanced', image: { width, height } },
			options: go.options,
		})
		const drawnRows = Array.from({ length: height }, (_, y) => imageBuffer[y * width * 4 + 3] > 0).filter(
			Boolean,
		).length
		// Letters stand on a line about a fifth of the font size above the bottom of the last line; a text of four lines
		// fills the key with a font a quarter of its height, less the space between the lines
		const baseline = height * (0.015 + (0.97 / 4 / 1.118) * 0.212)
		assert.ok(drawnRows >= 3, `${height} px: ${drawnRows} rows can be seen`)
		assert.ok(drawnRows <= Math.max(3, baseline), `${height} px: ${drawnRows} rows, the letters start at ${baseline}`)
	}
})

test('the countdown bar never crosses the digits of a countdown, on a key without the top bar either', () => {
	// Companion 5.1 asks for an image of 72 x 58 whether or not the key has a top bar, and centres it: without one the bar
	// is 7 px above the bottom edge, where the last line of a text that fills the key is
	const height = KEYS.keyWithoutTopBar.height
	const bar = { top: (height + 58) / 2 - 3, bottom: (height + 58) / 2 }
	const crossed = []
	for (const [name, preset] of Object.entries(presets)) {
		if (!preset.feedbacks.some((f) => f.feedbackId === 'countdown_bar')) continue
		const { text } = drawnStyle(preset, { state: show(running), cfg })
		const { lines, px } = drawText(text, 'auto', KEYS.keyWithoutTopBar)
		for (const [i, line] of lines.entries()) {
			if (!/^\d\d:\d\d$/.test(line)) continue
			// The lines are centred on the key; a digit is about 0.72 of the font size high, on a line 0.9 down
			const top = height / 2 + (i - lines.length / 2) * px * 1.118
			const digits = { top: top + px * (0.905 - 0.72), bottom: top + px * 0.905 }
			if (digits.bottom > bar.top && digits.top < bar.bottom) crossed.push(`${name}: ${lines.join(' / ')}`)
		}
	}
	assert.deepEqual(crossed, [])
})
