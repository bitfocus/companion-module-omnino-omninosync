// The feedbacks. Every feedback is off while the server commands go to is not online: a stale "playing" or "standby" on
// a dead link is worse than none. The exceptions:
// - the ones about the connection itself, control, and the last refused command (a GO pressed while the link is down is
//   recorded "not sent", and that must still show);
// - the ones that decide what a button calls its item. The text underneath is the one the button was made with, so
//   switching them off would bring back an old name: the NOT IN SHOW checks keep what they last said, and a cue button
//   reads the offline text.
import {
	combineRgb,
	type CompanionAdvancedFeedbackResult,
	type CompanionBooleanFeedbackDefinition,
	type CompanionFeedbackAdvancedEvent,
	type CompanionFeedbackBooleanEvent,
	type CompanionFeedbackDefinitions,
	type CompanionInputFieldDropdown,
	type CompanionOptionValues,
	type SomeCompanionFeedbackInputField,
} from '@companion-module/base'
import {
	allScreensMuted,
	findCue,
	findGroup,
	findModule,
	findStack,
	focusTarget,
	shownName,
	type GroupView,
	type StackView,
} from './state.js'
import type { LastResultStatus, ModuleContext, View } from './types.js'
import {
	CUE_TYPE_CHOICES,
	cueButtonText,
	cueTypeColour,
	currentCueOf,
	elapsedFraction,
	groupLevel,
	headed,
	meanLevel,
	plainText,
	standbyCueOf,
} from './format.js'
import { horizontalBar, imageSize, THIN_BAR, WIDE_BAR } from './graphics.js'
import { groupOption, moduleOption, optionText, readFlag, readNumber, stackOption, cueOption } from './options.js'

/** The feedbacks that flash: main.ts re-checks them every 500 ms as `blinkOn` flips. */
export const FLASHING_FEEDBACK_IDS: readonly string[] = ['standby_ready', 'countdown_ending', 'server_lost']

const WHITE = combineRgb(255, 255, 255)
const BLACK = combineRgb(0, 0, 0)
const GREEN = combineRgb(0, 200, 0)
const RED = combineRgb(200, 0, 0)
const AMBER = combineRgb(255, 150, 0)
const BLUE = combineRgb(0, 90, 200)
const GREY = combineRgb(50, 50, 50)

const REFUSED: readonly LastResultStatus[] = ['refused', 'not supported', 'not sent', 'no answer']

/**
 * A name as the NOT IN SHOW checks compare it: exactly, spaces and all, but as plain text (what the presets store, see
 * plainText) and with an accented letter always as one character.
 */
const comparableName = (name: string): string => plainText(name).normalize('NFC')

type Which = 'video' | 'wait' | 'either'
type CueStateOption = 'standby' | 'running' | 'current'

export function getFeedbackDefinitions(ctx: ModuleContext): CompanionFeedbackDefinitions {
	/** A boolean feedback that is false while the routed server is not online. */
	const live = (
		name: string,
		description: string,
		defaultStyle: CompanionBooleanFeedbackDefinition['defaultStyle'],
		options: SomeCompanionFeedbackInputField[],
		test: (view: View, options: CompanionOptionValues) => boolean,
	): CompanionBooleanFeedbackDefinition => ({
		type: 'boolean',
		name,
		description,
		defaultStyle,
		options,
		callback: (feedback: CompanionFeedbackBooleanEvent) => {
			const view = ctx.view()
			return view.online && test(view, feedback.options)
		},
	})

	/** A boolean feedback that keeps working offline: connection, control, and the last refused command. */
	const always = (
		name: string,
		description: string,
		defaultStyle: CompanionBooleanFeedbackDefinition['defaultStyle'],
		options: SomeCompanionFeedbackInputField[],
		test: (view: View, options: CompanionOptionValues) => boolean,
	): CompanionBooleanFeedbackDefinition => ({
		type: 'boolean',
		name,
		description,
		defaultStyle,
		options,
		callback: (feedback: CompanionFeedbackBooleanEvent) => test(ctx.view(), feedback.options),
	})

	/** Whether the state is one a server sent: as it is now, or, offline, as it was last. */
	const showKnown = (view: View): boolean => view.online || view.lastStateAt !== null

	/**
	 * "<Thing> Not In Show (button text)": on when the item the button acts on (by id) is no longer in the show, or has
	 * another name than the button was made with, or no longer has the variable key the button's text uses
	 * (`<kind>_<key>_…`: the key comes from the name, but two names can give one key, and a second item can take it).
	 * By id only: an id that is gone is never looked up by name, which would show another item's values again. Never on
	 * for All screens (the group picker's default in an event with no groups), which cannot leave the show, nor for an
	 * item of a kind the server does not list (an older server and its groups): nothing says that it is gone.
	 *
	 * Offline it goes by the last known show. The variables in a button's text read the offline display then, but the
	 * name in it, or a fixed text such as STOP, would look as good as new. With no known show it is off.
	 */
	const textStale = (
		kind: 'stack' | 'group' | 'module',
		title: string,
		noun: string,
		picker: CompanionInputFieldDropdown,
		/** The items of this kind in the show; null when the server does not list them. */
		items: (view: View) => readonly { id: string; key: string; name: string }[] | null,
	): CompanionBooleanFeedbackDefinition =>
		always(
			`${title} Not In Show (button text)`,
			`The ${noun} this button was made for is no longer in the show, or has another name now, or the ids of its variables in the button's text have changed`,
			{ text: `${kind.toUpperCase()}\\nNOT IN SHOW`, size: 'auto', color: WHITE, bgcolor: GREY },
			[
				picker,
				{
					type: 'textinput',
					id: 'name',
					label: 'Its name when the button was made',
					default: '',
					tooltip: `The exact name of the ${noun}, or (no name) if it has none. Empty: not compared.`,
				},
				{
					type: 'textinput',
					id: 'key',
					label: `Variable key in the button's text (${kind}_<key>_…)`,
					default: '',
					tooltip: `Needed only if the button's text uses variables of the ${noun}. Empty: not compared.`,
				},
			],
			(v, o) => {
				const ref = optionText(o, kind)
				if (kind === 'group' && ref === 'all') return false
				const listed = showKnown(v) ? items(v) : null
				if (listed === null) return false
				const item = listed.find((x) => x.id === ref)
				if (item === undefined) return true
				// Not optionText, which trims: a space at the end of a name is part of it
				const name = String(o.name ?? '')
				if (name !== '' && comparableName(name) !== comparableName(shownName(item.name))) return true
				const key = optionText(o, 'key')
				return key !== '' && item.key !== key
			},
		)

	/** The stack a `stack` option (with or without 'focus') names now. */
	const stackOf = (view: View, options: CompanionOptionValues): StackView | null => {
		const ref = optionText(options, 'stack')
		return ref === 'focus' ? focusTarget(view.state) : findStack(view.state, ref)
	}
	/** The groups a `group` option covers: one group, or every group for 'all'. */
	const groupsOf = (view: View, options: CompanionOptionValues): readonly GroupView[] => {
		const ref = optionText(options, 'group')
		if (ref === 'all') return view.state.groups
		const group = findGroup(view.state, ref)
		return group ? [group] : []
	}
	const isAll = (options: CompanionOptionValues): boolean => optionText(options, 'group') === 'all'

	const stackPicker = (): CompanionInputFieldDropdown => stackOption(ctx)
	const stackOrFocus = (): CompanionInputFieldDropdown => stackOption(ctx, 'stack', true)
	const whichOption: CompanionInputFieldDropdown = {
		type: 'dropdown',
		id: 'which',
		label: 'Countdown',
		choices: [
			{ id: 'either', label: 'Video or Wait' },
			{ id: 'video', label: 'Video' },
			{ id: 'wait', label: 'Wait' },
		],
		default: 'either',
	}
	const ignoreLoopsOption: SomeCompanionFeedbackInputField = {
		type: 'checkbox',
		id: 'ignoreLoops',
		label: 'Ignore looping videos',
		default: true,
		tooltip: 'A looping video "ends" every loop; leave this ticked so the warning means the end of the cue',
	}
	const cueStateOption: CompanionInputFieldDropdown = {
		type: 'dropdown',
		id: 'state',
		label: 'When the cue is',
		choices: [
			{ id: 'standby', label: 'On standby' },
			{ id: 'running', label: 'Running' },
			{ id: 'current', label: 'The last one fired' },
		],
		default: 'standby',
	}
	const slotOption: SomeCompanionFeedbackInputField = {
		type: 'number',
		id: 'slot',
		label: 'Slot',
		default: 1,
		min: 1,
		max: 32,
		step: 1,
	}
	const standbyOrCurrent: CompanionInputFieldDropdown = {
		type: 'dropdown',
		id: 'which',
		label: 'Cue',
		choices: [
			{ id: 'standby', label: 'The cue on standby' },
			{ id: 'current', label: 'The last cue fired' },
		],
		default: 'standby',
	}

	/** The countdown a `which` option picks: remaining and total seconds, or null. */
	const countdownOf = (
		stack: StackView,
		options: CompanionOptionValues,
	): { remaining: number; total: number | null } | null => {
		const raw = optionText(options, 'which')
		const which: Which = raw === 'video' || raw === 'wait' ? raw : 'either'
		const ignoreLoops = readFlag(options, 'ignoreLoops', true)
		const video =
			stack.videoTimeRemaining !== null && !(ignoreLoops && stack.videoLoops)
				? { remaining: stack.videoTimeRemaining, total: stack.videoDuration }
				: null
		const wait =
			stack.waitTimeRemaining !== null ? { remaining: stack.waitTimeRemaining, total: stack.waitDuration } : null
		if (which === 'video') return video
		if (which === 'wait') return wait
		return video ?? wait
	}
	const countdownBelow = (view: View, options: CompanionOptionValues, fallbackSeconds: number): boolean => {
		const stack = stackOf(view, options)
		if (!stack) return false
		const limit = readNumber(options, 'seconds') ?? fallbackSeconds
		const raw = optionText(options, 'which')
		const candidates: ({ remaining: number } | null)[] =
			raw === 'video' || raw === 'wait'
				? [countdownOf(stack, options)]
				: [countdownOf(stack, { ...options, which: 'video' }), countdownOf(stack, { ...options, which: 'wait' })]
		return candidates.some((c) => c !== null && c.remaining > 0 && c.remaining <= limit)
	}

	/** Whether a cue is on standby, running or the current one on its stack. */
	const cueIs = (stack: StackView, cueId: string | null, state: CueStateOption): boolean => {
		if (cueId === null) return false
		if (state === 'running') return stack.runningCueIds.includes(cueId)
		if (state === 'current') return stack.currentCueId === cueId
		return stack.standbyCueId === cueId
	}
	const readCueState = (options: CompanionOptionValues): CueStateOption => {
		const raw = optionText(options, 'state')
		return raw === 'running' || raw === 'current' ? raw : 'standby'
	}
	const slotCue = (view: View, options: CompanionOptionValues): { stack: StackView; cueId: string | null } | null => {
		const stack = stackOf(view, options)
		if (!stack) return null
		const slot = Math.round(readNumber(options, 'slot') ?? 0)
		if (slot < 1 || slot > view.cfg.cueListPageSize) return null
		const cue = stack.cues[ctx.ui.cuePageStart(stack) + slot - 1]
		return cue ? { stack, cueId: cue.id } : null
	}
	const typedCue = (view: View, options: CompanionOptionValues): string | null => {
		const stack = stackOf(view, options)
		if (!stack) return null
		const cue = optionText(options, 'which') === 'current' ? currentCueOf(stack) : standbyCueOf(stack)
		return cue?.type ?? null
	}

	return {
		// ---------- Focus (the locked stack first, then the selected one) ----------
		focus_playing: live(
			'Focused Cue Stack Playing',
			'The focused cue stack is playing',
			{ bgcolor: GREEN, color: BLACK },
			[],
			(v) => focusTarget(v.state)?.playbackState === 'playing',
		),
		focus_stopped: live(
			'Focused Cue Stack Stopped',
			'The focused cue stack is stopped',
			{ bgcolor: RED, color: WHITE },
			[],
			(v) => focusTarget(v.state)?.playbackState === 'stopped',
		),
		focus_paused: live(
			'Focused Cue Stack Paused',
			'The focused cue stack is paused',
			{ bgcolor: AMBER, color: BLACK },
			[],
			(v) => focusTarget(v.state)?.playbackState === 'paused',
		),

		// ---------- All stacks ----------
		playback_playing: live(
			'Any Cue Stack Playing',
			'At least one cue stack is playing',
			{ bgcolor: GREEN, color: BLACK },
			[],
			(v) => v.state.stacks.some((s) => s.playbackState === 'playing'),
		),
		playback_stopped: live(
			'All Cue Stacks Stopped',
			'Every cue stack is stopped',
			{ bgcolor: RED, color: WHITE },
			[],
			(v) => v.state.stacks.every((s) => s.playbackState === 'stopped'),
		),
		playback_paused: live(
			'Any Cue Stack Paused',
			'At least one cue stack is paused',
			{ bgcolor: AMBER, color: BLACK },
			[],
			(v) => v.state.stacks.some((s) => s.playbackState === 'paused'),
		),

		// ---------- One stack ----------
		stack_playing: live(
			'Cue Stack Playing',
			'The cue stack is playing',
			{ bgcolor: GREEN, color: BLACK },
			[stackPicker()],
			(v, o) => stackOf(v, o)?.playbackState === 'playing',
		),
		stack_stopped: live(
			'Cue Stack Stopped',
			'The cue stack is stopped',
			{ bgcolor: RED, color: WHITE },
			[stackPicker()],
			(v, o) => stackOf(v, o)?.playbackState === 'stopped',
		),
		stack_paused: live(
			'Cue Stack Paused',
			'The cue stack is paused',
			{ bgcolor: AMBER, color: BLACK },
			[stackPicker()],
			(v, o) => stackOf(v, o)?.playbackState === 'paused',
		),
		stack_focused: live(
			'Cue Stack Focused',
			'The Focus actions drive this cue stack (the locked stack, else the selected one)',
			{ bgcolor: GREEN, color: BLACK },
			[stackPicker()],
			(v, o) => {
				const stack = stackOf(v, o)
				return stack !== null && focusTarget(v.state)?.id === stack.id
			},
		),
		stack_locked: live(
			'Cue Stack Focus Locked to This Stack',
			'Focus is locked to this cue stack',
			{ bgcolor: AMBER, color: BLACK },
			[stackPicker()],
			(v, o) => {
				const stack = stackOf(v, o)
				const t = v.state.transport
				if (stack === null || t.mode !== 'locked') return false
				if (t.lockedStackId !== null) return t.lockedStackId === stack.id
				// By name only (an older server): of two stacks of that name, neither is guessed
				return t.lockedStack !== null && focusTarget(v.state)?.id === stack.id
			},
		),
		transport_locked: live(
			'Cue Stack Focus Locked',
			'Focus is locked to a cue stack',
			{ bgcolor: AMBER, color: BLACK },
			[],
			(v) => v.state.transport.mode === 'locked',
		),
		// A per-stack button's actions follow the stack id, its text a stack_<key>_… variable whose key comes from the
		// name (or the name, or a fixed word). After a rename (or a swap of names) the key moves to another stack, and in
		// another event the id is gone while the same names come back: the text would then show a cue the button does not
		// fire, or look as good as new on a button that is refused. This replaces it.
		stack_text_stale: textStale('stack', 'Cue Stack', 'cue stack', stackPicker(), (v) => v.state.stacks),

		// ---------- Standby and countdowns ----------
		standby_ready: live(
			'Cue on Standby (flashes)',
			'A cue is on standby and the cue stack is not playing',
			{ bgcolor: GREEN, color: BLACK },
			[stackOrFocus(), { type: 'checkbox', id: 'flash', label: 'Flash', default: true }],
			(v, o) => {
				const stack = stackOf(v, o)
				if (!stack || stack.playbackState === 'playing') return false
				if (stack.standbyCueId === null && stack.standbyIndex === null && stack.standbyCue === null) return false
				return readFlag(o, 'flash', true) ? v.blinkOn : true
			},
		),
		countdown_below: live(
			'Countdown Below',
			'The video or Wait countdown is running and has this many seconds or fewer left',
			{ bgcolor: AMBER, color: BLACK },
			[
				stackOrFocus(),
				whichOption,
				{ type: 'number', id: 'seconds', label: 'Seconds', default: 30, min: 1, max: 3600, step: 1 },
				ignoreLoopsOption,
			],
			(v, o) => countdownBelow(v, o, 30),
		),
		countdown_ending: live(
			'Countdown Ending (flashes)',
			'As Countdown Below, flashing',
			{ bgcolor: RED, color: WHITE },
			[
				stackOrFocus(),
				whichOption,
				{ type: 'number', id: 'seconds', label: 'Seconds', default: 10, min: 1, max: 3600, step: 1 },
				ignoreLoopsOption,
			],
			(v, o) => v.blinkOn && countdownBelow(v, o, 10),
		),
		countdown_bar: {
			type: 'advanced',
			name: 'Countdown Progress Bar',
			description: 'A bar of how much of the video or Wait has run',
			options: [
				stackOrFocus(),
				whichOption,
				{
					type: 'dropdown',
					id: 'position',
					label: 'Position',
					choices: [
						{ id: 'bottom', label: 'Bottom' },
						{ id: 'top', label: 'Top' },
					],
					default: 'bottom',
				},
				{ type: 'colorpicker', id: 'colour', label: 'Colour', default: WHITE },
				ignoreLoopsOption,
			],
			callback: (feedback: CompanionFeedbackAdvancedEvent): CompanionAdvancedFeedbackResult => {
				const view = ctx.view()
				if (!view.online) return {}
				const stack = stackOf(view, feedback.options)
				if (!stack) return {}
				const countdown = countdownOf(stack, feedback.options)
				const fraction = countdown ? elapsedFraction(countdown.remaining, countdown.total) : null
				if (fraction === null) return {}
				const { width, height } = imageSize(feedback.image)
				const colour = feedback.options.colour
				return {
					imageBuffer: horizontalBar(
						width,
						height,
						fraction,
						typeof colour === 'number' || typeof colour === 'string' ? colour : WHITE,
						optionText(feedback.options, 'position') === 'top' ? 'top' : 'bottom',
						THIN_BAR,
					),
					imageBufferEncoding: { pixelFormat: 'RGBA' },
				}
			},
		},

		// ---------- Cues ----------
		cue_state: live(
			'Cue Is On Standby / Running',
			'This cue is on standby, running, or the last one fired',
			{ bgcolor: AMBER, color: BLACK },
			[cueOption(ctx), cueStateOption],
			(v, o) => {
				const cueId = optionText(o, 'cue')
				const found = cueId === '' ? null : findCue(v.state, cueId)
				return found !== null && cueIs(found.stack, cueId, readCueState(o))
			},
		),
		cue_slot_state: live(
			'Cue List Slot Is On Standby / Running',
			'The cue in this slot of the cue list page is on standby, running, or the last one fired',
			{ bgcolor: AMBER, color: BLACK },
			[stackOrFocus(), slotOption, cueStateOption],
			(v, o) => {
				const slot = slotCue(v, o)
				return slot !== null && cueIs(slot.stack, slot.cueId, readCueState(o))
			},
		),
		cue_label: {
			type: 'advanced',
			name: 'Cue Name on Button',
			description:
				"The cue's current number and name, kept up to date when cues are renamed or moved. It reads CUE NOT IN SHOW when the cue is gone, or another event is active, and the offline text while there is no connection.",
			options: [
				cueOption(ctx),
				{
					type: 'textinput',
					id: 'before',
					label: 'Text before the number',
					default: '',
					tooltip: 'For example GO on a button that fires the cue',
				},
				{
					type: 'checkbox',
					id: 'stack_name',
					label: "With the cue stack's name, in a show with more than one",
					default: false,
				},
			],
			callback: (feedback: CompanionFeedbackAdvancedEvent): CompanionAdvancedFeedbackResult => {
				const view = ctx.view()
				const cueId = optionText(feedback.options, 'cue')
				if (cueId === '') return {}
				const found = findCue(view.state, cueId)
				// The same rule as a press of Go Cue, which is refused for such a cue
				if (found === null && showKnown(view)) {
					return { text: 'CUE\nNOT IN SHOW', size: 'auto', color: WHITE, bgcolor: GREY }
				}
				const before = optionText(feedback.options, 'before')
				// The cue may be renamed or moved meanwhile, so no name: not this one, nor the one the button was made with
				if (found === null || !view.online) {
					const offline = plainText(view.cfg.offlineText)
					return { text: before === '' || offline === '' ? before + offline : headed(before, offline) }
				}
				const withStack = readFlag(feedback.options, 'stack_name', false) && view.state.stacks.length > 1
				return { text: cueButtonText(found.cue, { before, stack: withStack ? found.stack.label : null }) }
			},
		},
		cue_type_colour: {
			type: 'advanced',
			name: 'Cue Type Colour',
			description: 'Colour the button by the type of the cue on standby, or of the last cue fired',
			options: [stackOrFocus(), standbyOrCurrent],
			callback: (feedback: CompanionFeedbackAdvancedEvent): CompanionAdvancedFeedbackResult => {
				const view = ctx.view()
				if (!view.online) return {}
				const type = typedCue(view, feedback.options)
				return type !== null ? { bgcolor: cueTypeColour(type) } : {}
			},
		},
		cue_type_is: live(
			'Cue Type Is',
			'The cue on standby (or the last cue fired) is of this type',
			{ bgcolor: BLUE, color: WHITE },
			[
				stackOrFocus(),
				standbyOrCurrent,
				{ type: 'dropdown', id: 'type', label: 'Type', choices: CUE_TYPE_CHOICES, default: 'playback' },
			],
			(v, o) => {
				const type = typedCue(v, o)
				return type !== null && type === optionText(o, 'type')
			},
		),

		// ---------- Connection and control (these work offline) ----------
		server_connected: always(
			'Server Connected',
			'Connected to the OmninoSync server in control',
			{ bgcolor: GREEN, color: BLACK },
			[],
			(v) => v.online,
		),
		server_lost: always(
			'Server Lost (flashes)',
			'A server is set up but Companion cannot reach it',
			{ bgcolor: RED, color: WHITE },
			[],
			(v) => v.configured && !v.online && v.blinkOn,
		),
		not_in_control: always(
			'Server Not In Control',
			'Commands would not reach the screens: the server is not in control, two servers claim control, no server is reachable, or the primary server refused the passcode',
			{ bgcolor: RED, color: WHITE },
			[],
			(v) =>
				(v.online && v.state.system.inControl === false) ||
				v.conflict ||
				(v.configured && v.links.every((l) => !l.online)) ||
				v.links.some((l) => l.role === 'main' && l.status === 'passcode refused'),
		),
		backup_in_control: live(
			'Backup Server In Control',
			'The backup server is the one in control',
			{ bgcolor: AMBER, color: BLACK },
			[],
			(v) => v.controlling === 'backup' || (v.state.system.role === 'backup' && v.state.system.inControl === true),
		),
		control_conflict: always(
			'Two Servers In Control',
			'Both servers say they are in control',
			{ bgcolor: RED, color: WHITE },
			[],
			(v) => v.conflict,
		),
		last_command_refused: always(
			'Last Command Refused',
			'The last command was refused, not supported, not sent or not answered, within the last few seconds',
			{ bgcolor: RED, color: WHITE },
			[
				{ type: 'number', id: 'seconds', label: 'For (seconds)', default: 3, min: 1, max: 60, step: 1 },
				{ type: 'checkbox', id: 'warnings', label: 'Warnings too', default: false },
			],
			(v, o) => {
				const r = v.lastResult
				if (r === null) return false
				const counts = REFUSED.includes(r.status) || (r.status === 'warning' && readFlag(o, 'warnings', false))
				const seconds = readNumber(o, 'seconds') ?? 3
				return counts && v.monotonicNow - r.at < seconds * 1000
			},
		),
		licence_warning: live(
			'Device licences nearly used up (>90%)',
			'More than 90% of the device licences are in use',
			{ bgcolor: RED, color: WHITE },
			[],
			(v) =>
				v.state.system.licensesAvailable > 0 && v.state.system.licensesUsed / v.state.system.licensesAvailable > 0.9,
		),
		server_outdated: live(
			'Server Needs Updating',
			'The server is older than this Companion module expects; update OmninoSync',
			{ bgcolor: AMBER, color: BLACK },
			[],
			(v) => v.state.system.apiVersion < 2,
		),

		// ---------- Screens ----------
		screens_offline: live(
			'Screens Offline',
			'At least this many screens are not connected',
			{ bgcolor: RED, color: WHITE },
			[groupOption(ctx), { type: 'number', id: 'min', label: 'At least', default: 1, min: 1, max: 1000, step: 1 }],
			(v, o) => {
				const min = readNumber(o, 'min') ?? 1
				if (isAll(o)) {
					const offline = v.state.screens?.offline ?? v.state.groups.reduce((sum, g) => sum + g.offline, 0)
					return offline >= min
				}
				const group = findGroup(v.state, optionText(o, 'group'))
				return group !== null && group.offline >= min
			},
		),
		battery_low: live(
			'Screen Battery Low',
			'A connected screen on battery is below this level',
			{ bgcolor: AMBER, color: BLACK },
			[groupOption(ctx), { type: 'number', id: 'percent', label: 'Below (%)', default: 20, min: 1, max: 100, step: 1 }],
			(v, o) => {
				const lowest = lowestBattery(v, o)
				return lowest !== null && lowest * 100 < (readNumber(o, 'percent') ?? 20)
			},
		),
		screens_identifying: live(
			'Screens Identifying',
			'Screens are showing their names',
			{ bgcolor: BLUE, color: WHITE },
			[groupOption(ctx)],
			(v, o) => {
				if (isAll(o) && v.state.screens !== null) return v.state.screens.identifying > 0
				return groupsOf(v, o).some((g) => g.identifying > 0)
			},
		),
		group_blackout: live(
			'Screens Blacked Out',
			'The screens are blacked out (All screens: every group with screens)',
			{ bgcolor: BLACK, color: WHITE },
			[groupOption(ctx)],
			(v, o) => {
				const groups = isAll(o) ? v.state.groups.filter((g) => g.screens > 0) : groupsOf(v, o)
				return groups.length > 0 && groups.every((g) => g.blackout)
			},
		),
		group_muted: live(
			'Screens Muted',
			'The screens are muted (All screens: every screen, as Mute All leaves them)',
			{ bgcolor: RED, color: WHITE },
			[groupOption(ctx)],
			(v, o) => {
				if (isAll(o)) return allScreensMuted(v.state)
				const groups = groupsOf(v, o)
				return groups.length > 0 && groups.every((g) => g.muted)
			},
		),
		// As stack_text_stale, for every button aimed at a group by id (its text reads group_<key>_…, or names it).
		group_text_stale: textStale('group', 'Screen Group', 'screen group', groupOption(ctx), (v) =>
			v.state.groupsKnown ? v.state.groups : null,
		),
		level_bar: {
			type: 'advanced',
			name: 'Volume/Brightness Bar',
			description: "A bar of the screens' volume or brightness",
			options: [
				groupOption(ctx),
				{
					type: 'dropdown',
					id: 'kind',
					label: 'Level',
					choices: [
						{ id: 'volume', label: 'Volume' },
						{ id: 'brightness', label: 'Brightness' },
					],
					default: 'volume',
				},
			],
			callback: (feedback: CompanionFeedbackAdvancedEvent): CompanionAdvancedFeedbackResult => {
				const view = ctx.view()
				if (!view.online) return {}
				const kind = optionText(feedback.options, 'kind') === 'brightness' ? 'brightness' : 'volume'
				const level = isAll(feedback.options)
					? meanLevel(view.state.groups, kind)
					: (() => {
							const group = findGroup(view.state, optionText(feedback.options, 'group'))
							return group ? groupLevel(group, kind) : null
						})()
				if (level === null) return {}
				const { width, height } = imageSize(feedback.image)
				return {
					imageBuffer: horizontalBar(width, height, level, kind === 'volume' ? GREEN : AMBER, 'bottom', WIDE_BAR),
					imageBufferEncoding: { pixelFormat: 'RGBA' },
				}
			},
		},

		// ---------- Modules, distribution, settings ----------
		module_enabled: live(
			'Module Enabled',
			'The module is on',
			{ bgcolor: GREEN, color: BLACK },
			[moduleOption(ctx, false)],
			(v, o) => findModule(v.state, optionText(o, 'module'))?.enabled === true,
		),
		// As stack_text_stale, for a module button (its text reads module_<key>_state).
		module_text_stale: textStale('module', 'Module', 'module', moduleOption(ctx, false), (v) =>
			v.state.modulesKnown ? v.state.modules : null,
		),
		distribution_active: live(
			'Content Distribution Running',
			'Content is being sent to the screens',
			{ bgcolor: BLUE, color: WHITE },
			[],
			(v) => v.state.distribution?.active === true,
		),
		distribution_failed: live(
			'Content Distribution Failures',
			'Some transfers to screens failed in the current or last round',
			{ bgcolor: RED, color: WHITE },
			[],
			(v) => (v.state.distribution?.failed ?? 0) > 0,
		),
		auto_distribute_on: live(
			'Auto-Distribute On',
			'Automatic content distribution is on',
			{ bgcolor: AMBER, color: BLACK },
			[],
			(v) => v.state.system.autoDistribute === true,
		),
		operator_menu_on: live(
			'Operator Menu On',
			"The screens' operator menu is on",
			{ bgcolor: AMBER, color: BLACK },
			[],
			(v) => v.state.operatorMenu?.enabled === true,
		),
	}
}

/** The lowest battery (0…1) of the screens a group option covers, or null. */
function lowestBattery(view: View, options: CompanionOptionValues): number | null {
	const ref = optionText(options, 'group')
	if (ref === 'all') {
		const fromScreens = view.state.screens?.lowestBattery
		if (fromScreens !== undefined && fromScreens !== null) return fromScreens
		const levels = view.state.groups.map((g) => g.lowestBattery).filter((x): x is number => x !== null)
		return levels.length > 0 ? Math.min(...levels) : null
	}
	return findGroup(view.state, ref)?.lowestBattery ?? null
}
