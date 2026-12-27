// The presets. Preset ids carry server ids, so a renamed stack keeps its presets. A preset is offered only when the
// routed server accepts every command its actions send and has every capability its actions and feedbacks need: an
// older server gets no button that could only answer "needs a newer OmninoSync server". Feedbacks that only decorate a
// button (the countdown bar) are dropped on their own instead of taking the button with them.
//
// The texts, as an operator reads them on a key:
// - what the key does comes first (GO, STOP, …), then what it does it to: ALL for every cue stack, the stack's or the
//   screen group's name for one, and nothing for the focused stack. So a STOP for one stack never looks like the STOP
//   of the focused one, and a key that fires a cue (GO Q3) never looks like one that only puts it on standby;
// - the size is always 'auto'. A fixed size breaks a word that is too wide for the key: at size 24 the STOP key read
//   "STO" in Companion 5.1, where a fixed size is a share of the height left by the top bar;
// - a two-line text that holds a wide word would be broken by the coarser 'auto' of Companion 4.2 to 5.0; a third line,
//   if need be an empty one (twoLines in format.ts), makes the text small enough. What a variable will read isn't known
//   here: a wide cue name on the focused stack's GO is still broken there. test/surface-labels.test.mjs checks every
//   preset for all of these.
import {
	combineRgb,
	type CompanionButtonPresetDefinition,
	type CompanionButtonPresetOptions,
	type CompanionButtonStepActions,
	type CompanionButtonStyleProps,
	type CompanionOptionValues,
	type CompanionPresetAction,
	type CompanionPresetDefinitions,
	type CompanionPresetFeedback,
} from '@companion-module/base'
import type { CommandType } from './protocol.js'
import { shownName, type GroupView, type ShowState, type StackView } from './state.js'
import type { ModuleContext } from './types.js'
import { cueButtonText, plainText, twoLines } from './format.js'

const CUE_PRESETS_PER_STACK = 64

const WHITE = combineRgb(255, 255, 255)
const BLACK = combineRgb(0, 0, 0)
const GREY = combineRgb(50, 50, 50)
const DARK = combineRgb(25, 25, 25)
const GREEN = combineRgb(0, 170, 0)
const DARK_GREEN = combineRgb(0, 100, 0)
const RED = combineRgb(200, 0, 0)
const DARK_RED = combineRgb(110, 0, 0)
/** For red text on black: RED is too dark to read there. */
const LIGHT_RED = combineRgb(255, 90, 90)
const AMBER = combineRgb(255, 150, 0)
const BLUE = combineRgb(0, 90, 200)
const PURPLE = combineRgb(90, 0, 140)

/** `$(omninosync:<id>)`: a new connection is labelled with the manifest's shortname. */
const v = (id: string): string => `$(omninosync:${id})`

/** The commands each action sends; cue_page sends nothing. */
function actionCommands(actionId: string, options: CompanionOptionValues): readonly CommandType[] {
	switch (actionId) {
		case 'global_pause_toggle':
			return ['globalPause', 'globalResume']
		case 'stack_pause_toggle':
			return ['stackPause', 'stackResume']
		case 'focus_pause_toggle':
			return ['focusPause', 'focusResume']
		case 'stack_go_cue':
			return ['stackFire']
		case 'stack_standby_cue':
			return ['stackStandby']
		case 'cue_slot':
			return [options.mode === 'go' ? 'stackFire' : 'stackStandby']
		case 'cue_page':
			return []
		case 'lock_transport':
			return ['lockTransport']
		case 'unlock_transport':
			return ['unlockTransport']
		case 'select_stack':
			return ['selectStack']
		case 'module_enable':
			return ['moduleEnable']
		case 'module_disable':
			return ['moduleDisable']
		case 'module_toggle':
			return ['moduleEnable', 'moduleDisable']
		case 'volume_set':
			return ['setVolume']
		case 'volume_step':
			return ['stepVolume']
		case 'volume_mute':
			return ['setMute']
		case 'brightness_set':
			return ['setBrightness']
		case 'brightness_step':
			return ['stepBrightness']
		case 'blackout':
			return ['blackout']
		case 'identify':
			return ['identify']
		case 'set_global_buffer':
			return ['setGlobalBuffer']
		case 'set_auto_distribute':
			return ['setAutoDistribute']
		case 'set_operator_menu':
			return ['setOperatorMenu']
	}
	// global_go → globalGo, stack_next → stackNext, focus_fire → focusFire, …
	const [scope, ...rest] = actionId.split('_')
	const verb = rest.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('')
	return [`${scope}${verb}` as CommandType]
}

/** The capabilities an action needs: the state a toggle reads, cue ids, and the commands a version 1 server lacks. */
function actionCapabilities(actionId: string, options: CompanionOptionValues): readonly string[] {
	switch (actionId) {
		case 'global_pause_toggle':
		case 'stack_pause_toggle':
		case 'focus_pause_toggle':
			return ['pausedState']
		case 'stack_go_cue':
		case 'stack_standby_cue':
		case 'cue_slot':
			return ['cueId']
		case 'stack_standby':
		case 'focus_standby':
			return ['standby']
		case 'stack_reset':
		case 'focus_reset':
			return ['reset']
		case 'volume_set':
		case 'volume_step':
		case 'volume_mute':
		case 'brightness_set':
		case 'brightness_step':
			return ['levels']
		case 'blackout':
			return ['blackout']
		case 'identify':
			return ['identify']
		case 'set_operator_menu':
			return ['operatorMenu']
		case 'set_auto_distribute':
			return options.mode === 'toggle' ? ['systemSettings'] : []
		default:
			return []
	}
}

/** The capabilities a feedback needs to mean anything. */
const FEEDBACK_CAPABILITIES: Readonly<Record<string, readonly string[]>> = {
	focus_paused: ['pausedState'],
	playback_paused: ['pausedState'],
	stack_paused: ['pausedState'],
	countdown_bar: ['countdownTotals'],
	cue_state: ['cueId'],
	cue_slot_state: ['cueId'],
	cue_label: ['cueId'],
	not_in_control: ['control'],
	backup_in_control: ['control'],
	control_conflict: ['control'],
	screens_offline: ['screens'],
	battery_low: ['screens'],
	screens_identifying: ['screens'],
	group_blackout: ['blackout'],
	group_muted: ['levels'],
	level_bar: ['levels'],
	distribution_active: ['distribution'],
	distribution_failed: ['distribution'],
	auto_distribute_on: ['systemSettings'],
	operator_menu_on: ['operatorMenu'],
}

/** A stack, group or module a button is made for. */
interface Item {
	kind: 'stack' | 'group' | 'module'
	id: string
	name: string
	key: string
}

interface Spec {
	category: string
	name: string
	style: CompanionButtonStyleProps
	steps: CompanionButtonStepActions[]
	feedbacks?: CompanionPresetFeedback[]
	/** Feedbacks that only decorate the button: dropped one by one when the server lacks their capability. */
	decorations?: CompanionPresetFeedback[]
	/** For every button aimed at a stack, group or module by id: `add` puts its NOT IN SHOW check on it. */
	item?: Item
	options?: CompanionButtonPresetOptions
	/** Extra requirements of a button whose actions and feedbacks do not show them (a readout, a page key). */
	needs?: { commands?: readonly CommandType[]; capabilities?: readonly string[] }
}

const style = (text: string, bgcolor: number, color = WHITE): CompanionButtonStyleProps => ({
	text,
	size: 'auto',
	color,
	bgcolor,
})

const act = (actionId: string, options: CompanionOptionValues = {}): CompanionPresetAction => ({ actionId, options })
const fb = (
	feedbackId: string,
	options: CompanionOptionValues,
	styleResult: CompanionPresetFeedback['style'] = undefined,
): CompanionPresetFeedback =>
	styleResult === undefined ? { feedbackId, options } : { feedbackId, options, style: styleResult }

/** One press runs the actions. */
const press = (...actions: CompanionPresetAction[]): CompanionButtonStepActions[] => [{ down: actions, up: [] }]
/** No action: a display key. */
const display = (): CompanionButtonStepActions[] => []
/** Hold-to-act: nothing on press; the actions run only if the key is still held after `ms`. */
const hold = (ms: number, ...actions: CompanionPresetAction[]): CompanionButtonStepActions[] => [
	{ down: [], up: [], [ms]: { options: { runWhileHeld: true }, actions } },
]
/**
 * A dial: rotate left/right, and (optionally) a push. A dial is easily pushed while it is turned, so a push acts only
 * once it has been held for 500 ms.
 */
const dial = (
	left: CompanionPresetAction,
	right: CompanionPresetAction,
	push: CompanionPresetAction | null,
): CompanionButtonStepActions[] => [
	push === null
		? { down: [], up: [], rotate_left: [left], rotate_right: [right] }
		: {
				down: [],
				up: [],
				rotate_left: [left],
				rotate_right: [right],
				500: { options: { runWhileHeld: true }, actions: [push] },
			},
]

/**
 * The NOT IN SHOW check of a button aimed at a stack, group or module by id. The button's text names the item or reads
 * its variables (`<kind>_<key>_…`), or is fixed, while its actions follow the id. Once the item is gone (deleted,
 * another event) or has another name, the button says so, instead of naming or showing another one or looking as good as
 * new while it would be refused. The item is never looked up by name: the next event may well have a stack of the same
 * name. The variable key is checked only where the text reads those variables: a second item whose name gives the same
 * key moves the key of both, which leaves a text without them (STOP, MUTE) as right as it was. So does a second item of
 * the same name, which gives both another label: the check holds the name, not the label in the text.
 */
function notInShow(item: Item, text: string): CompanionPresetFeedback {
	const readsVariables = text.includes(v(`${item.kind}_${item.key}_`).slice(0, -1))
	return fb(
		`${item.kind}_text_stale`,
		{ [item.kind]: item.id, name: plainText(shownName(item.name)), key: readsVariables ? item.key : '' },
		{ text: `${item.kind.toUpperCase()}\\nNOT IN SHOW`, size: 'auto', color: WHITE, bgcolor: GREY },
	)
}

/** Every action a preset's steps run. */
function stepActions(steps: readonly CompanionButtonStepActions[]): CompanionPresetAction[] {
	const actions: CompanionPresetAction[] = []
	for (const step of steps) {
		for (const value of Object.values(step) as unknown[]) {
			if (Array.isArray(value)) actions.push(...(value as CompanionPresetAction[]))
			else if (value !== null && typeof value === 'object' && Array.isArray((value as { actions?: unknown }).actions)) {
				actions.push(...(value as { actions: CompanionPresetAction[] }).actions)
			}
		}
	}
	return actions
}

export function getPresetDefinitions(ctx: ModuleContext): CompanionPresetDefinitions {
	const view = ctx.view()
	const state = view.state
	const pageSize = view.cfg.cueListPageSize
	const presets: CompanionPresetDefinitions = {}

	const has = (s: ShowState, commands: readonly string[], capabilities: readonly string[]): boolean =>
		commands.every((c) => s.commands.has(c)) && capabilities.every((c) => s.capabilities.has(c))
	const feedbackSupported = (f: CompanionPresetFeedback): boolean =>
		has(state, [], FEEDBACK_CAPABILITIES[f.feedbackId] ?? [])

	const add = (id: string, spec: Spec): void => {
		const actions = stepActions(spec.steps)
		const commands = [...actions.flatMap((a) => actionCommands(a.actionId, a.options)), ...(spec.needs?.commands ?? [])]
		const capabilities = [
			...actions.flatMap((a) => actionCapabilities(a.actionId, a.options)),
			...(spec.feedbacks ?? []).flatMap((f) => FEEDBACK_CAPABILITIES[f.feedbackId] ?? []),
			...(spec.needs?.capabilities ?? []),
		]
		if (!has(state, commands, capabilities)) return
		const preset: CompanionButtonPresetDefinition = {
			type: 'button',
			category: spec.category,
			name: spec.name,
			style: spec.style,
			feedbacks: [
				...(spec.feedbacks ?? []),
				...(spec.decorations ?? []).filter(feedbackSupported),
				// Last, as its style replaces the text: nothing after it puts the old text back
				...(spec.item ? [notInShow(spec.item, spec.style.text)] : []),
			],
			steps: spec.steps,
		}
		if (spec.options) preset.options = spec.options
		presets[id] = preset
	}

	// ---------- Global ----------
	{
		const category = 'Global'
		add('global_go', {
			category,
			name: 'GO',
			style: style('GO\\nALL', DARK_GREEN),
			steps: press(act('global_go')),
		})
		add('global_go_hold', {
			category,
			name: 'Hold GO',
			style: style('GO\\nALL\\n(hold 1 s)', DARK_GREEN),
			steps: hold(1000, act('global_go')),
		})
		add('global_stop', {
			category,
			name: 'STOP',
			style: style('STOP\\nALL', DARK_RED),
			steps: press(act('global_stop')),
		})
		add('global_stop_hold', {
			category,
			name: 'Hold STOP',
			style: style('STOP\\nALL\\n(hold)', DARK_RED),
			steps: hold(500, act('global_stop')),
		})
		add('global_pause_toggle', {
			category,
			name: 'Pause/Resume',
			style: style('PAUSE\\nALL\\non/off', GREY),
			steps: press(act('global_pause_toggle')),
			feedbacks: [fb('playback_paused', {}, { bgcolor: AMBER, color: BLACK })],
		})
		add('global_pause', {
			category,
			name: 'Pause',
			style: style('PAUSE\\nALL', GREY),
			steps: press(act('global_pause')),
		})
		add('global_resume', {
			category,
			name: 'Resume',
			style: style('RESUME\\nALL\\nSTACKS', GREY),
			steps: press(act('global_resume')),
		})
		add('global_next', {
			category,
			name: 'Next',
			style: style('NEXT\\nALL', GREY),
			steps: press(act('global_next')),
		})
		add('global_previous', {
			category,
			name: 'Previous',
			style: style('PREV\\nALL', GREY),
			steps: press(act('global_previous')),
		})
	}

	// ---------- One stack: the focused one, or each stack by id ----------
	/** On a GO key: flashing while a cue is on standby, and warning before the end of a countdown. */
	const goFeedbacks = (stack: string): CompanionPresetFeedback[] => [
		fb('standby_ready', { stack, flash: true }, { bgcolor: GREEN, color: BLACK }),
		fb('countdown_below', { stack, which: 'either', seconds: 30, ignoreLoops: true }, { bgcolor: AMBER, color: BLACK }),
		fb('countdown_ending', { stack, which: 'either', seconds: 10, ignoreLoops: true }, { bgcolor: RED, color: WHITE }),
	]
	const countdownBar = (stack: string, which: 'video' | 'wait' | 'either'): CompanionPresetFeedback =>
		fb('countdown_bar', { stack, which, position: 'bottom', colour: WHITE, ignoreLoops: true })
	{
		const category = 'Cue Stack (Focused)'
		add('focus_go', {
			category,
			name: 'GO',
			style: style(`GO\\n${v('focus_standby_cue')}`, DARK_GREEN),
			steps: press(act('focus_go')),
			feedbacks: goFeedbacks('focus'),
			decorations: [countdownBar('focus', 'either')],
		})
		add('focus_stop', {
			category,
			name: 'STOP',
			style: style('STOP', DARK_RED),
			steps: press(act('focus_stop')),
			feedbacks: [fb('focus_stopped', {}, { bgcolor: RED })],
		})
		add('focus_pause_toggle', {
			category,
			name: 'Pause/Resume',
			style: style('PAUSE\\non/off', GREY),
			steps: press(act('focus_pause_toggle')),
			feedbacks: [fb('focus_paused', {}, { bgcolor: AMBER, color: BLACK })],
		})
		add('focus_next', { category, name: 'Next', style: style('NEXT', GREY), steps: press(act('focus_next')) })
		add('focus_previous', {
			category,
			name: 'Previous',
			style: style('PREV', GREY),
			steps: press(act('focus_previous')),
		})
		add('focus_standby_cue', {
			category,
			name: 'Standby cue',
			// With an empty line (see above): STANDBY is as wide as the key at any size that leaves room for two lines
			style: style(`STANDBY\\n\\n${v('focus_standby_cue')}`, AMBER, BLACK),
			steps: display(),
		})
		add('focus_next_cue', {
			category,
			name: 'Next cue',
			style: style(`NEXT CUE\\n${v('focus_next_cue')}`, DARK),
			steps: display(),
		})
		add('focus_video_time', {
			category,
			name: 'Video time',
			style: style(`VIDEO\\n${v('focus_video_time')}`, DARK),
			steps: display(),
			decorations: [countdownBar('focus', 'video')],
		})
		add('focus_wait_time', {
			category,
			name: 'Wait time',
			style: style(`WAIT\\n${v('focus_wait_time')}`, DARK),
			steps: display(),
			decorations: [countdownBar('focus', 'wait')],
		})
		// Set Standby to row 1, not Reset to Top: it moves standby only, and cancels nothing that runs.
		add('focus_set_first_cue', {
			category,
			name: 'Set First Cue',
			style: style('FIRST\\nCUE', GREY),
			steps: press(act('focus_standby', { position: '1' })),
		})
		// No cue number yet: until one is filled in, a press is refused ("whole number") and never fires row 1.
		add('focus_go_cue_number', {
			category,
			name: 'Go Cue Number',
			style: style('GO\\nCUE #', DARK_GREEN),
			steps: press(act('focus_fire', { position: '' })),
		})
		for (let i = 1; i <= 5; i++) {
			add(`focus_up_${i}`, {
				category,
				name: `Coming Up ${i}`,
				style: style(`${i}: ${v(`focus_up_${i}`)}`, DARK),
				steps: display(),
			})
		}
	}

	{
		const category = 'Cue Stack Focus Lock'
		add('focus_unlock', {
			category,
			name: 'Unlock',
			// With the stack focus is locked to, if any
			style: style(`UNLOCK\\nFOCUS\\n${v('locked_stack')}`, GREY),
			steps: press(act('unlock_transport')),
			feedbacks: [fb('transport_locked', {}, { bgcolor: AMBER, color: BLACK })],
		})
		for (const stack of state.stacks) {
			add(`lock_${stack.id}`, {
				category,
				name: `Lock to ${stack.label}`,
				style: style(`LOCK\\n${plainText(stack.label)}`, GREY),
				steps: press(act('lock_transport', { stack: stack.id })),
				feedbacks: [fb('stack_locked', { stack: stack.id }, { bgcolor: AMBER, color: BLACK })],
				item: { kind: 'stack', ...stack },
			})
		}
	}

	for (const stack of state.stacks) {
		const category = `Cue Stack: ${stack.label}`
		const id = stack.id
		const p = `stack_${id}`
		const k = `stack_${stack.key}`
		const title = plainText(stack.label)
		const item: Item = { kind: 'stack', ...stack }
		add(`${p}_go`, {
			category,
			name: 'GO',
			style: style(`GO\\n${title}\\n${v(`${k}_standby_cue`)}`, DARK_GREEN),
			steps: press(act('stack_go', { stack: id })),
			feedbacks: goFeedbacks(id),
			decorations: [countdownBar(id, 'either')],
			item,
		})
		add(`${p}_stop`, {
			category,
			name: 'STOP',
			style: style(`STOP\\n${title}`, DARK_RED),
			steps: press(act('stack_stop', { stack: id })),
			feedbacks: [fb('stack_stopped', { stack: id }, { bgcolor: RED })],
			item,
		})
		add(`${p}_pause_toggle`, {
			category,
			name: 'Pause/Resume',
			style: style(`PAUSE\\n${title}\\non/off`, GREY),
			steps: press(act('stack_pause_toggle', { stack: id })),
			feedbacks: [fb('stack_paused', { stack: id }, { bgcolor: AMBER, color: BLACK })],
			item,
		})
		add(`${p}_next`, {
			category,
			name: 'Next',
			style: style(`NEXT\\n${title}`, GREY),
			steps: press(act('stack_next', { stack: id })),
			item,
		})
		add(`${p}_previous`, {
			category,
			name: 'Previous',
			style: style(`PREV\\n${title}`, GREY),
			steps: press(act('stack_previous', { stack: id })),
			item,
		})
		add(`${p}_standby_cue`, {
			category,
			name: 'Standby cue',
			style: style(`STANDBY\\n${title}\\n${v(`${k}_standby_cue`)}`, AMBER, BLACK),
			steps: display(),
			item,
		})
		add(`${p}_video_time`, {
			category,
			name: 'Video time',
			// The time before the name: on a key without a top bar the countdown bar lies over the last line
			style: style(`VIDEO\\n${v(`${k}_video_time`)}\\n${title}`, DARK),
			steps: display(),
			decorations: [countdownBar(id, 'video')],
			item,
		})
		add(`${p}_wait_time`, {
			category,
			name: 'Wait time',
			style: style(`WAIT\\n${v(`${k}_wait_time`)}\\n${title}`, DARK),
			steps: display(),
			decorations: [countdownBar(id, 'wait')],
			item,
		})
		add(`${p}_select`, {
			category,
			name: 'Select',
			style: style(`SELECT\\n${title}`, GREY),
			steps: press(act('select_stack', { stack: id })),
			feedbacks: [fb('stack_focused', { stack: id }, { bgcolor: GREEN, color: BLACK })],
			item,
		})
		add(`${p}_lock`, {
			category,
			name: 'Lock',
			style: style(`LOCK\\n${title}`, GREY),
			steps: press(act('lock_transport', { stack: id })),
			feedbacks: [fb('stack_locked', { stack: id }, { bgcolor: AMBER, color: BLACK })],
			item,
		})
		add(`${p}_set_first_cue`, {
			category,
			name: 'Set First Cue',
			style: style(`FIRST CUE\\n${title}`, GREY),
			steps: press(act('stack_standby', { stack: id, position: '1' })),
			item,
		})
		add(`${p}_go_cue_number`, {
			category,
			name: 'Go Cue Number',
			style: style(`GO CUE #\\n${title}`, DARK_GREEN),
			steps: press(act('stack_fire', { stack: id, position: '' })),
			item,
		})
	}

	// ---------- Cues by id ----------
	const severalStacks = state.stacks.length > 1
	for (const stack of state.stacks) {
		const category = `Cues: ${stack.label}`
		const cues = stack.cues.filter((c) => c.id !== null).slice(0, CUE_PRESETS_PER_STACK)
		for (const cue of cues) {
			const cueId = cue.id as string
			add(`cue_${cueId}`, {
				category,
				name: `Q${cue.position}: ${cue.name}`,
				// As cue_label writes it once the button is in use
				style: style(
					cueButtonText(cue, { before: 'GO', stack: severalStacks ? stack.label : null }).replaceAll('\n', '\\n'),
					DARK,
				),
				steps: press(act('stack_go_cue', { cue: cueId })),
				feedbacks: [
					fb('cue_label', { cue: cueId, before: 'GO', stack_name: true }),
					fb('cue_state', { cue: cueId, state: 'standby' }, { bgcolor: AMBER, color: BLACK }),
					fb('cue_state', { cue: cueId, state: 'running' }, { bgcolor: GREEN, color: BLACK }),
				],
			})
		}
	}

	// ---------- Cue list pages: a slot puts its cue on standby, no preset fires from one ----------
	{
		const category = 'Cue List Pages'
		const slotNeeds = { commands: ['stackStandby'] as const, capabilities: ['cueId'] }
		/** The keys of one stack's pages, or with null those of the focused stack. */
		const pageKeys = (own: StackView | null): void => {
			const stack = own?.id ?? 'focus'
			const idPrefix = own === null ? 'focus' : `stack_${own.id}`
			const namePrefix = `${own?.label ?? 'Focus'} `
			const prefix = own === null ? 'focus' : `stack_${own.key}`
			const of = own === null ? '' : `${plainText(own.label)}\\n`
			const item: Item | undefined = own === null ? undefined : { kind: 'stack', ...own }
			for (let n = 1; n <= pageSize; n++) {
				add(`${idPrefix}_slot_${n}`, {
					category,
					name: `${namePrefix}Slot ${n}`,
					style: style(`${of}${v(`${prefix}_slot_${n}`)}`, DARK),
					steps: press(act('cue_slot', { stack, slot: n, mode: 'standby' })),
					feedbacks: [
						fb('cue_slot_state', { stack, slot: n, state: 'standby' }, { bgcolor: AMBER, color: BLACK }),
						fb('cue_slot_state', { stack, slot: n, state: 'running' }, { bgcolor: GREEN, color: BLACK }),
					],
					item,
				})
			}
			add(`${idPrefix}_page_previous`, {
				category,
				name: `${namePrefix}Page Previous`,
				style: style(`◀ PAGE\\n${of}${v(`${prefix}_page`)}`, PURPLE),
				steps: press(act('cue_page', { stack, direction: 'previous' })),
				needs: slotNeeds,
				item,
			})
			add(`${idPrefix}_page_next`, {
				category,
				name: `${namePrefix}Page Next`,
				style: style(`PAGE ▶\\n${of}${v(`${prefix}_page`)}`, PURPLE),
				steps: press(act('cue_page', { stack, direction: 'next' })),
				needs: slotNeeds,
				item,
			})
		}
		pageKeys(null)
		for (const stack of state.stacks) pageKeys(stack)
	}

	// ---------- Stream Deck+ dials ----------
	{
		const category = 'Stream Deck+ Dials'
		const options: CompanionButtonPresetOptions = { rotaryActions: true }
		add('dial_focus_standby', {
			category,
			name: 'Focus standby',
			style: style(`STANDBY\\n${v('focus_standby_cue')}\\nhold: GO`, DARK),
			steps: dial(act('focus_previous'), act('focus_next'), act('focus_go')),
			options,
		})
		for (const stack of state.stacks) {
			add(`dial_stack_${stack.id}_standby`, {
				category,
				name: `${stack.label} standby`,
				style: style(`${plainText(stack.label)}\\n${v(`stack_${stack.key}_standby_cue`)}\\nhold: GO`, DARK),
				steps: dial(
					act('stack_previous', { stack: stack.id }),
					act('stack_next', { stack: stack.id }),
					act('stack_go', { stack: stack.id }),
				),
				item: { kind: 'stack', ...stack },
				options,
			})
		}
		/** The level bar is drawn over the foot of the dial: the empty last line is its place, so it covers no text. */
		const barLine = '\\n'
		/** One group's volume, or with null that of all screens. */
		const volumeDial = (own: GroupView | null): void => {
			const group = own?.id ?? 'all'
			const title = own?.label ?? 'All screens'
			// All screens show no level in the text: the groups may each have their own, and the bar shows their mean
			const level = own === null ? '' : `\\n${v(`group_${own.key}_volume_display`)}`
			add(own === null ? 'dial_all_volume' : `dial_group_${own.id}_volume`, {
				category,
				name: `${title} volume`,
				style: style(`VOL ${plainText(title)}${level}\\nhold: mute${barLine}`, DARK),
				steps: dial(
					act('volume_step', { group, step: -5, fade: 0 }),
					act('volume_step', { group, step: 5, fade: 0 }),
					act('volume_mute', { group, mode: 'toggle' }),
				),
				// Lit while muted, by the rule the push toggles by (All: every screen muted, screens.allMuted)
				feedbacks: [
					fb('level_bar', { group, kind: 'volume' }),
					fb('group_muted', { group }, { bgcolor: RED, color: WHITE }),
				],
				item: own === null ? undefined : { kind: 'group', ...own },
				options,
			})
		}
		for (const group of state.groups) volumeDial(group)
		volumeDial(null)
		add('dial_all_brightness', {
			category,
			name: 'All screens brightness',
			style: style(`BRIGHT\\nAll screens${barLine}`, DARK),
			steps: dial(
				act('brightness_step', { group: 'all', step: -5, fade: 0 }),
				act('brightness_step', { group: 'all', step: 5, fade: 0 }),
				null,
			),
			feedbacks: [fb('level_bar', { group: 'all', kind: 'brightness' })],
			options,
		})
	}

	// ---------- Screens ----------
	{
		const category = 'Screens'
		/** The keys of one group, or with null those of all screens. */
		const screenKeys = (own: GroupView | null): void => {
			const all = own === null
			const group = own?.id ?? 'all'
			const idPrefix = `group_${group}`
			const label = own?.label ?? 'All screens'
			const title = plainText(label)
			const item: Item | undefined = own === null ? undefined : { kind: 'group', ...own }
			/** A group's own level. All screens have no single one. */
			const level = (kind: 'volume' | 'brightness'): string =>
				own === null ? '' : `\\n${v(`group_${own.key}_${kind}_display`)}`
			const count = (field: 'offline' | 'lowest_battery'): string =>
				v(own === null ? `screens_${field}_display` : `group_${own.key}_${field}_display`)
			add(`${idPrefix}_vol_up`, {
				category,
				name: `${label}: Volume up`,
				style: style(`VOL +\\n${title}${level('volume')}`, DARK),
				steps: press(act('volume_step', { group, step: 10, fade: 0 })),
				item,
			})
			add(`${idPrefix}_vol_down`, {
				category,
				name: `${label}: Volume down`,
				style: style(`VOL -\\n${title}${level('volume')}`, DARK),
				steps: press(act('volume_step', { group, step: -10, fade: 0 })),
				item,
			})
			// Mute or unmute on every screen at once changes the whole room's sound: held 1 s (an unmute puts every screen
			// back to its level at once). A group's own Mute stays instant. Mute All lights from the server's allMuted, so
			// the held toggle unmutes what it muted; Unmute All, next to it, is an explicit unmute.
			const mute = act('volume_mute', { group, mode: 'toggle' })
			add(`${idPrefix}_mute`, {
				category,
				name: all ? `${label}: Mute (hold 1 s)` : `${label}: Mute`,
				style: style(`MUTE\\n${title}${all ? '\\n(hold)' : ''}`, DARK),
				steps: all ? hold(1000, mute) : press(mute),
				feedbacks: [fb('group_muted', { group }, { bgcolor: RED, color: WHITE })],
				item,
			})
			if (all) {
				add(`${idPrefix}_unmute`, {
					category,
					name: `${label}: Unmute (hold 1 s)`,
					style: style(`UNMUTE\\n${title}\\n(hold)`, DARK),
					steps: hold(1000, act('volume_mute', { group, mode: 'off' })),
				})
			}
			add(`${idPrefix}_bright_up`, {
				category,
				name: `${label}: Brightness up`,
				style: style(`BRIGHT +\\n${title}${level('brightness')}`, DARK),
				steps: press(act('brightness_step', { group, step: 10, fade: 0 })),
				item,
			})
			add(`${idPrefix}_bright_down`, {
				category,
				name: `${label}: Brightness down`,
				style: style(`BRIGHT -\\n${title}${level('brightness')}`, DARK),
				steps: press(act('brightness_step', { group, step: -10, fade: 0 })),
				item,
			})
			// Every Blackout is held 1 s: a black audience group is never a one-brush action, and in a show with one group
			// that group is the whole room. Identify on every screen at once is held too: it covers the show on all of them.
			add(`${idPrefix}_blackout`, {
				category,
				name: `${label}: Blackout (hold 1 s)`,
				style: style(`BLACKOUT\\n${title}\\n(hold)`, DARK),
				steps: hold(1000, act('blackout', { group, fade: 2 })),
				feedbacks: [fb('group_blackout', { group }, { bgcolor: BLACK, color: LIGHT_RED })],
				item,
			})
			const identify = act('identify', { group, mode: 'toggle' })
			add(`${idPrefix}_identify`, {
				category,
				name: all ? `${label}: Identify (hold 1 s)` : `${label}: Identify`,
				style: style(`IDENTIFY\\n${title}\\n${all ? '(hold)' : 'on/off'}`, DARK),
				steps: all ? hold(1000, identify) : press(identify),
				feedbacks: [fb('screens_identifying', { group }, { bgcolor: BLUE, color: WHITE })],
				item,
			})
			add(`${idPrefix}_offline`, {
				category,
				name: `${label}: Screens offline`,
				style: style(`OFFLINE\\n${title}\\n${count('offline')}`, DARK),
				steps: display(),
				feedbacks: [fb('screens_offline', { group, min: 1 }, { bgcolor: RED, color: WHITE })],
				item,
			})
			add(`${idPrefix}_battery`, {
				category,
				name: `${label}: Lowest battery`,
				style: style(`BATTERY\\n${title}\\n${count('lowest_battery')}`, DARK),
				steps: display(),
				feedbacks: [fb('battery_low', { group, percent: 20 }, { bgcolor: AMBER, color: BLACK })],
				item,
			})
		}
		for (const group of state.groups) screenKeys(group)
		screenKeys(null)
		add('operator_menu_toggle', {
			category,
			name: 'Operator Menu on/off',
			style: style(`OPERATOR\\nMENU\\n${v('operator_menu_display')}`, DARK),
			steps: press(act('set_operator_menu', { mode: 'toggle', passcode: 'keep' })),
			feedbacks: [fb('operator_menu_on', {}, { bgcolor: AMBER, color: BLACK })],
		})
	}

	// ---------- Modules ----------
	for (const module of state.modules.filter((m) => m.available)) {
		add(`module_${module.id}_toggle`, {
			category: 'Modules',
			name: `${module.label} on/off`,
			style: style(
				twoLines(plainText(module.label), v(`module_${module.key}_state_display`), 'disabled').join('\\n'),
				DARK,
			),
			steps: press(act('module_toggle', { module: module.id })),
			feedbacks: [fb('module_enabled', { module: module.id }, { bgcolor: GREEN, color: BLACK })],
			item: { kind: 'module', ...module },
		})
	}

	// ---------- System status ----------
	{
		const category = 'System Status'
		add('status_connection', {
			category,
			name: 'Connection',
			style: style(`SERVER\\nLINK\\n${v('connection_status')}`, DARK),
			steps: display(),
			feedbacks: [
				fb('server_connected', {}, { bgcolor: DARK_GREEN, color: WHITE }),
				fb('server_lost', {}, { bgcolor: RED, color: WHITE }),
			],
		})
		add('status_seconds_since_update', {
			category,
			name: 'Seconds since update',
			style: style(`LAST\\nUPDATE\\n${v('seconds_since_update_display')}`, DARK),
			steps: display(),
		})
		add('status_in_control', {
			category,
			name: 'In Control',
			style: style(`CONTROL\\nSERVER\\n${v('controlling_server_display')}`, DARK_GREEN),
			steps: display(),
			feedbacks: [
				fb('not_in_control', {}, { bgcolor: RED, color: WHITE }),
				fb('backup_in_control', {}, { bgcolor: AMBER, color: BLACK }),
				fb('control_conflict', {}, { bgcolor: RED, color: WHITE }),
			],
		})
		add('status_server_version', {
			category,
			name: 'Server version',
			style: style(`SERVER\\nVERSION\\n${v('server_version_display')}`, DARK),
			steps: display(),
			feedbacks: [fb('server_outdated', {}, { bgcolor: AMBER, color: BLACK })],
		})
		add('status_licences', {
			category,
			name: 'Licences',
			style: style(`LICENCES\\nin use\\n${v('licences_display')}`, DARK),
			steps: display(),
			feedbacks: [fb('licence_warning', {}, { bgcolor: RED, color: WHITE })],
		})
		add('status_distribution', {
			category,
			name: 'Distribution progress',
			style: style(`CONTENT\\nSENT\\n${v('distribution_progress_display')}`, DARK),
			steps: display(),
			feedbacks: [
				fb('distribution_active', {}, { bgcolor: BLUE, color: WHITE }),
				fb('distribution_failed', {}, { bgcolor: RED, color: WHITE }),
			],
		})
		// Switching auto-distribute on mid-show loads the screens' network: held 1 s, so a tap changes nothing.
		add('status_auto_distribute', {
			category,
			name: 'Auto-Distribute on/off (hold 1 s)',
			style: style(`AUTO DIST\\n${v('auto_distribute_display')}\\n(hold)`, DARK),
			steps: hold(1000, act('set_auto_distribute', { mode: 'toggle', enabled: false })),
			feedbacks: [fb('auto_distribute_on', {}, { bgcolor: AMBER, color: BLACK })],
		})
		add('status_global_buffer', {
			category,
			name: 'Global cue buffer',
			style: style(`CUE\\nBUFFER\\n${v('global_buffer_ms_display')}`, DARK),
			steps: display(),
			needs: { capabilities: ['systemSettings'] },
		})
		add('status_last_result', {
			category,
			name: 'Last result',
			style: style(`LAST\\nRESULT\\n${v('last_result_status_display')}`, DARK),
			steps: display(),
			feedbacks: [fb('last_command_refused', { seconds: 3, warnings: false }, { bgcolor: RED, color: WHITE })],
		})
	}

	return presets
}
