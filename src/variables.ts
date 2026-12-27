// The variables. `<s>`, `<g>` and `<m>` are the unique keys of the stacks, groups and modules (uniqueKeys in state.ts).
// While the server commands go to is not online every show value shows the offline display: cue names read
// `cfg.offlineText`, countdowns `--:--`, the cue list page `--`, numbers blank, playback states `offline`; a stale cue
// name on a dead link is the most dangerous thing a button can show.
//
// Every value is plain text (plainText): a name that holds `$(…)` reads the same here as on the buttons that write it.
//
// A number with nothing to show is blank, never text, so that expressions and triggers can rely on it. On a button that
// would leave a lone "%" or nothing under a title. So the variables the presets print as a value have a twin,
// `<variable>_display`, for a button's text: the same value with its unit, or `--` when there is none.
import type { CompanionVariableDefinition, CompanionVariableValues } from '@companion-module/base'
import { focusTarget, formatCountdown, type StackView } from './state.js'
import type { LinkView, ModuleContext, View } from './types.js'
import {
	ceilSeconds,
	comingUp,
	cueLine,
	currentCueOf,
	elapsedFraction,
	groupLevel,
	percent,
	plainText,
	standbyCueOf,
} from './format.js'

const UP_COUNT = 5

type Value = string | number

/** The twin of a variable, for a button's text. */
const twin = (variableId: string, name: string): CompanionVariableDefinition => ({
	variableId: `${variableId}_display`,
	name: `${name} as button text (-- with no value)`,
})
/** What a twin reads. */
const asButtonText = (value: Value, unit = ''): string => (value === '' ? '--' : `${value}${unit}`)

/** The per-stack variable suffixes and their names, the same for `focus_*` and `stack_<s>_*`. */
function stackFields(pageSize: number): [suffix: string, name: string][] {
	const fields: [string, string][] = [
		['current_cue', 'Running cue'],
		['current_cue_index', 'Running cue number'],
		['standby_cue', 'Standby cue'],
		['standby_index', 'Standby cue number'],
		['next_cue', 'Next cue'],
		['next_cue_index', 'Next cue number'],
		['current_type', 'Running cue type'],
		['standby_type', 'Standby cue type'],
	]
	for (let i = 1; i <= UP_COUNT; i++) fields.push([`up_${i}`, `Coming up ${i}`])
	fields.push(
		['cue_count', 'Number of cues'],
		['video_time', 'Video time remaining'],
		['video_time_s', 'Video time remaining (seconds)'],
		['video_total', 'Video length'],
		['video_progress', 'Video progress (%)'],
		['wait_time', 'Wait time remaining'],
		['wait_time_s', 'Wait time remaining (seconds)'],
		['wait_total', 'Wait length'],
		['wait_progress', 'Wait progress (%)'],
		['playback_state', 'Playback state'],
		['page', 'Cue list page'],
	)
	for (let i = 1; i <= pageSize; i++) fields.push([`slot_${i}`, `Cue list slot ${i}`])
	return fields
}

export function getVariableDefinitions(ctx: ModuleContext): CompanionVariableDefinition[] {
	const view = ctx.view()
	const state = view.state
	const defs: CompanionVariableDefinition[] = [
		// Connection and control
		{ variableId: 'connection_status', name: 'Connection status' },
		{ variableId: 'seconds_since_update', name: 'Seconds since the last state from the server' },
		twin('seconds_since_update', 'Time since the last state from the server'),
		{ variableId: 'server_version', name: 'Server version' },
		twin('server_version', 'Server version'),
		{ variableId: 'api_version', name: 'Server Control API version' },
		{ variableId: 'server_role', name: 'Server role (primary or backup)' },
		{ variableId: 'in_control', name: 'Server in control (yes or no)' },
		{ variableId: 'controlling_server', name: 'Server in control (primary or backup)' },
		twin('controlling_server', 'Server in control'),
		{ variableId: 'control_state', name: 'Control state' },
		{ variableId: 'not_in_control_reason', name: 'Why the server is not in control' },
		{ variableId: 'peer_status', name: 'Primary/backup sync status' },
		{ variableId: 'main_link_status', name: 'Primary server connection status' },
		{ variableId: 'backup_link_status', name: 'Backup server connection status' },
		// Playback and focus
		{ variableId: 'playback_state', name: 'Playback state (any cue stack)' },
		{ variableId: 'focused_stack', name: 'Focused cue stack: the one the Focus actions drive (locked, else selected)' },
		{ variableId: 'selected_stack', name: 'Selected cue stack (in the Dashboard, or by Select Cue Stack)' },
		{ variableId: 'focus_target', name: 'Focused cue stack (the same as focused_stack)' },
		{ variableId: 'locked_stack', name: 'Focus locked to' },
		{ variableId: 'transport_mode', name: 'Focus lock (locked: stack, or following)' },
	]
	const fields = stackFields(view.cfg.cueListPageSize)
	for (const [suffix, name] of fields) defs.push({ variableId: `focus_${suffix}`, name: `Focus: ${name}` })
	for (const stack of state.stacks) {
		for (const [suffix, name] of fields) {
			defs.push({ variableId: `stack_${stack.key}_${suffix}`, name: `${stack.label}: ${name}` })
		}
	}
	defs.push(
		// Licences and devices
		{ variableId: 'licences_used', name: 'Device licences in use' },
		{ variableId: 'licences_available', name: 'Device licences available' },
		{ variableId: 'licences_display', name: 'Device licences (in use/available) as button text (-- with no value)' },
		{ variableId: 'connected_devices', name: 'Connected devices' },
		// Last command
		{ variableId: 'last_command', name: 'Last command' },
		{ variableId: 'last_result', name: 'Last command result' },
		{ variableId: 'last_result_status', name: 'Last command status' },
		twin('last_result_status', 'Last command status'),
		{ variableId: 'last_result_code', name: 'Last command result code' },
		// Screens
		{ variableId: 'screens_total', name: 'Screens registered' },
		{ variableId: 'screens_connected', name: 'Screens connected' },
		{ variableId: 'screens_offline', name: 'Screens offline' },
		twin('screens_offline', 'Screens offline'),
		{ variableId: 'screens_ungrouped', name: 'Screens connected with no group' },
		{ variableId: 'screens_low_battery', name: 'Screens with a low battery' },
		{ variableId: 'screens_identifying', name: 'Screens identifying' },
		{ variableId: 'screens_lowest_battery', name: 'Lowest screen battery (%)' },
		twin('screens_lowest_battery', 'Lowest screen battery'),
		{ variableId: 'screens_lowest_battery_screen', name: 'Screen with the lowest battery' },
	)
	for (const group of state.groups) {
		const p = `group_${group.key}`
		defs.push(
			{ variableId: `${p}_volume`, name: `${group.label}: Volume (%)` },
			twin(`${p}_volume`, `${group.label}: Volume`),
			{ variableId: `${p}_brightness`, name: `${group.label}: Brightness (%)` },
			twin(`${p}_brightness`, `${group.label}: Brightness`),
			{ variableId: `${p}_muted`, name: `${group.label}: Muted` },
			{ variableId: `${p}_level_source`, name: `${group.label}: Level source (set or reported)` },
			{ variableId: `${p}_screens`, name: `${group.label}: Screens` },
			{ variableId: `${p}_connected`, name: `${group.label}: Screens connected` },
			{ variableId: `${p}_offline`, name: `${group.label}: Screens offline` },
			twin(`${p}_offline`, `${group.label}: Screens offline`),
			{ variableId: `${p}_lowest_battery`, name: `${group.label}: Lowest battery (%)` },
			twin(`${p}_lowest_battery`, `${group.label}: Lowest battery`),
			{ variableId: `${p}_showing`, name: `${group.label}: Showing (cue type)` },
		)
	}
	defs.push(
		// Distribution: receiving/waiting count screens; done/failed/total count transfers
		{ variableId: 'distribution_active', name: 'Distribution running' },
		{ variableId: 'distribution_screens_receiving', name: 'Distribution: screens receiving' },
		{ variableId: 'distribution_screens_waiting', name: 'Distribution: screens waiting' },
		{ variableId: 'distribution_transfers_done', name: 'Distribution: transfers done' },
		{ variableId: 'distribution_transfers_failed', name: 'Distribution: transfers failed' },
		{ variableId: 'distribution_transfers_total', name: 'Distribution: transfers in the round' },
		{ variableId: 'distribution_progress', name: 'Distribution progress (%)' },
		twin('distribution_progress', 'Distribution progress'),
	)
	for (const module of state.modules) {
		defs.push(
			{ variableId: `module_${module.key}_state`, name: `${module.label}: State` },
			twin(`module_${module.key}_state`, `${module.label}: State`),
		)
	}
	defs.push(
		// Settings
		{ variableId: 'global_buffer_ms', name: 'Global cue buffer (ms)' },
		twin('global_buffer_ms', 'Global cue buffer'),
		{ variableId: 'auto_distribute', name: 'Auto-distribute (on or off)' },
		twin('auto_distribute', 'Auto-distribute'),
		{ variableId: 'operator_menu', name: 'Operator menu (on, on (passcode) or off)' },
		twin('operator_menu', 'Operator menu'),
	)

	// Keys are unique by construction; this only guards against a duplicate ever reaching Companion.
	const seen = new Set<string>()
	return defs.filter((d) => (seen.has(d.variableId) ? false : (seen.add(d.variableId), true)))
}

export function computeVariableValues(ctx: ModuleContext): CompanionVariableValues {
	const view = ctx.view()
	const state = view.state
	const online = view.online
	const sys = state.system
	const values: CompanionVariableValues = {}
	const show = <T extends Value>(value: T): T | '' => (online ? value : '')
	/** A variable that has a twin. */
	const setBoth = (variableId: string, value: Value, unit = ''): void => {
		values[variableId] = value
		values[`${variableId}_display`] = asButtonText(value, unit)
	}

	// ---------- Connection and control ----------
	const main = view.links.find((l) => l.role === 'main')
	const backup = view.links.find((l) => l.role === 'backup')
	values.connection_status = connectionStatus(view, main)
	const age = view.lastStateAt === null ? '' : Math.max(0, Math.floor((view.now - view.lastStateAt) / 1000))
	setBoth('seconds_since_update', age, ' s ago')
	setBoth('server_version', show(sys.serverVersion))
	values.api_version = show(sys.apiVersion)
	values.server_role = show(roleText(sys.role))
	values.in_control = show(sys.inControl === true ? 'yes' : sys.inControl === false ? 'no' : '')
	setBoth('controlling_server', roleText(view.controlling))
	values.control_state = show(sys.controlState ?? '')
	values.not_in_control_reason = show(sys.notInControlReason ?? '')
	values.peer_status = show(sys.peer?.syncStatus ?? '')
	values.main_link_status = main?.status ?? (view.configured ? 'offline' : 'not configured')
	values.backup_link_status =
		backup !== undefined && backup.status !== 'not configured' && view.cfg.backupHost !== '' ? backup.status : ''

	// ---------- Playback and focus ----------
	values.playback_state = !online
		? 'offline'
		: state.stacks.some((s) => s.playbackState === 'playing')
			? 'playing'
			: state.stacks.some((s) => s.playbackState === 'paused')
				? 'paused'
				: 'stopped'
	const t = state.transport
	const target = focusTarget(state)
	// focused_stack is the stack the Focus actions drive, the locked one first: a button that shows it must name the
	// stack Focus GO fires. The selection alone is selected_stack.
	values.focused_stack = show(target?.label ?? '')
	values.selected_stack = show(stackLabel(view, t.selectedStackId, t.selectedStack))
	values.focus_target = show(target?.label ?? '')
	const locked = t.mode === 'locked' ? stackLabel(view, t.lockedStackId, t.lockedStack) : ''
	values.locked_stack = show(locked)
	values.transport_mode = show(t.mode === 'locked' ? `locked: ${locked}` : 'following')
	stackValues(values, 'focus', target, ctx, view)
	for (const stack of state.stacks) stackValues(values, `stack_${stack.key}`, stack, ctx, view)

	// ---------- Licences and devices ----------
	values.licences_used = show(sys.licensesUsed)
	values.licences_available = show(sys.licensesAvailable)
	values.licences_display = asButtonText(show(`${sys.licensesUsed}/${sys.licensesAvailable}`))
	values.connected_devices = show(sys.connectedDevices)

	// ---------- Last command: what Companion itself did, so it shows offline too ----------
	const r = view.lastResult
	values.last_command = r?.command ?? ''
	values.last_result = r?.message ?? ''
	setBoth('last_result_status', r?.status ?? '')
	values.last_result_code = r?.code ?? ''

	// ---------- Screens ----------
	const screens = online ? state.screens : null
	values.screens_total = screens?.total ?? ''
	values.screens_connected = screens?.connected ?? ''
	setBoth('screens_offline', screens?.offline ?? '')
	values.screens_ungrouped = screens?.ungrouped ?? ''
	values.screens_low_battery = screens?.lowBattery ?? ''
	values.screens_identifying = screens?.identifying ?? ''
	setBoth('screens_lowest_battery', percentOrBlank(screens?.lowestBattery), '%')
	values.screens_lowest_battery_screen = screens?.lowestBatteryScreen ?? ''
	for (const group of state.groups) {
		const p = `group_${group.key}`
		const volume = groupLevel(group, 'volume')
		const brightness = groupLevel(group, 'brightness')
		setBoth(`${p}_volume`, show(percentOrBlank(volume)), '%')
		setBoth(`${p}_brightness`, show(percentOrBlank(brightness)), '%')
		values[`${p}_muted`] = show(group.muted ? 'yes' : 'no')
		values[`${p}_level_source`] = show(
			group.volume !== null || group.brightness !== null
				? 'set'
				: group.reportedVolume !== null || group.reportedBrightness !== null
					? 'reported'
					: '',
		)
		values[`${p}_screens`] = show(group.screens)
		values[`${p}_connected`] = show(group.connected)
		setBoth(`${p}_offline`, show(group.offline))
		setBoth(`${p}_lowest_battery`, show(percentOrBlank(group.lowestBattery)), '%')
		values[`${p}_showing`] = show(group.showing ?? '')
	}

	// ---------- Distribution ----------
	const d = online ? state.distribution : null
	values.distribution_active = d === null ? '' : d.active ? 'yes' : 'no'
	values.distribution_screens_receiving = d?.receiving ?? ''
	values.distribution_screens_waiting = d?.waiting ?? ''
	values.distribution_transfers_done = d?.done ?? ''
	values.distribution_transfers_failed = d?.failed ?? ''
	values.distribution_transfers_total = d?.total ?? ''
	setBoth('distribution_progress', percentOrBlank(d?.progress), '%')

	// ---------- Modules ----------
	for (const module of state.modules) {
		const unavailable = `needs ${module.requiredLicence ?? 'a licence'}`
		setBoth(
			`module_${module.key}_state`,
			show(module.enabled ? 'enabled' : !module.available ? unavailable : 'disabled'),
		)
	}

	// ---------- Settings ----------
	setBoth('global_buffer_ms', show(sys.globalCueBufferMs ?? ''), ' ms')
	setBoth('auto_distribute', show(sys.autoDistribute === true ? 'on' : sys.autoDistribute === false ? 'off' : ''))
	const menu = state.operatorMenu
	setBoth(
		'operator_menu',
		show(menu === null ? '' : !menu.enabled ? 'off' : menu.passcodeProtected ? 'on (passcode)' : 'on'),
	)

	for (const [id, value] of Object.entries(values)) if (typeof value === 'string') values[id] = plainText(value)
	return values
}

/** A server's role as people read it: OmninoSync says primary for what the wire calls main. */
function roleText(role: string | null | undefined): string {
	return role === 'main' ? 'primary' : (role ?? '')
}

/** connected | connecting | offline | passcode refused | not configured. */
function connectionStatus(view: View, main: LinkView | undefined): string {
	if (!view.configured) return 'not configured'
	if (view.online) return 'connected'
	const status = main?.status
	return status === 'connecting' || status === 'passcode refused' ? status : 'offline'
}

/** A stack as the buttons name it, looked up by id first (renames), else the name the server sent. */
function stackLabel(view: View, id: string | null, name: string | null): string {
	const byId = id !== null ? view.state.stacks.find((s) => s.id === id) : undefined
	return byId?.label ?? name ?? ''
}

function percentOrBlank(fraction: number | null | undefined): number | '' {
	return fraction === null || fraction === undefined || !Number.isFinite(fraction) ? '' : percent(fraction)
}

/** The `<prefix>_*` values of one stack (the focus target, or `stack_<s>`). */
function stackValues(
	values: CompanionVariableValues,
	prefix: string,
	stack: StackView | null,
	ctx: ModuleContext,
	view: View,
): void {
	const pageSize = view.cfg.cueListPageSize
	const set = (suffix: string, value: Value): void => {
		values[`${prefix}_${suffix}`] = value
	}

	if (!view.online || stack === null) {
		// Offline: cue names read the offline text. With no focus target (online): everything blank.
		const name = view.online ? '' : view.cfg.offlineText
		for (const suffix of ['current_cue', 'standby_cue', 'next_cue']) set(suffix, name)
		for (let i = 1; i <= UP_COUNT; i++) set(`up_${i}`, name)
		for (let i = 1; i <= pageSize; i++) set(`slot_${i}`, name)
		for (const suffix of ['video_time', 'wait_time', 'video_total', 'wait_total']) set(suffix, '--:--')
		for (const suffix of [
			'current_cue_index',
			'standby_index',
			'next_cue_index',
			'current_type',
			'standby_type',
			'cue_count',
			'video_time_s',
			'video_progress',
			'wait_time_s',
			'wait_progress',
		]) {
			set(suffix, '')
		}
		set('page', '--') // text (`1/3`), under the title of the page keys
		set('playback_state', view.online ? '' : 'offline')
		return
	}

	set('current_cue', stack.currentCue ?? '')
	set('current_cue_index', stack.currentCueIndex ?? '')
	set('standby_cue', stack.standbyCue ?? '')
	set('standby_index', stack.standbyIndex ?? '')
	set('next_cue', stack.nextCue ?? '')
	set('next_cue_index', stack.nextCueIndex ?? '')
	set('current_type', currentCueOf(stack)?.type ?? '')
	set('standby_type', standbyCueOf(stack)?.type ?? '')
	const up = comingUp(stack, UP_COUNT)
	for (let i = 1; i <= UP_COUNT; i++) set(`up_${i}`, up[i - 1] ? cueLine(up[i - 1]) : '')
	set('cue_count', stack.cueCount)
	set('video_time', formatCountdown(stack.videoTimeRemaining))
	set('video_time_s', ceilSeconds(stack.videoTimeRemaining))
	set('video_total', formatCountdown(stack.videoDuration))
	set('video_progress', progress(stack.videoTimeRemaining, stack.videoDuration))
	set('wait_time', formatCountdown(stack.waitTimeRemaining))
	set('wait_time_s', ceilSeconds(stack.waitTimeRemaining))
	set('wait_total', formatCountdown(stack.waitDuration))
	set('wait_progress', progress(stack.waitTimeRemaining, stack.waitDuration))
	set('playback_state', stack.playbackState)

	// Cue list pages: rows are the cues the state carries (a truncated list simply lacks the rest).
	const start = ctx.ui.cuePageStart(stack)
	const pages = Math.max(1, Math.ceil(stack.cues.length / pageSize))
	const page = Math.min(pages, Math.floor(start / pageSize) + 1)
	set('page', `${page}/${pages}`)
	for (let i = 1; i <= pageSize; i++) {
		const cue = stack.cues[start + i - 1]
		set(`slot_${i}`, cue ? cueLine(cue) : '')
	}
}

function progress(remaining: number | null, total: number | null): number | '' {
	const fraction = elapsedFraction(remaining, total)
	return fraction === null ? '' : percent(fraction)
}
