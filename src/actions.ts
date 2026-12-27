// The actions. Each callback reads its options, refuses a bad one here, and hands the rest to the CommandsApi
// (commands.ts), which resolves the target, checks the server's commands and capabilities, applies the GO guard and
// records the result. Dropdowns are built from the state when the definitions are built; callbacks always read the
// state afresh.
import type {
	CompanionActionDefinition,
	CompanionActionDefinitions,
	CompanionOptionValues,
} from '@companion-module/base'
import { findCue, findGroup, findModule, findStack, focusTarget, type ShowState, type StackView } from './state.js'
import type { ModuleContext, StackTarget } from './types.js'
import { groupLevel, meanLevel, percent } from './format.js'
import {
	cueNumberOption,
	cueOption,
	fadeOption,
	groupOption,
	levelOption,
	modeOption,
	moduleOption,
	optionText,
	readCueNumber,
	readFade,
	readFlag,
	readLevel,
	readMode,
	readNumber,
	stackOption,
} from './options.js'

const RESET_DESCRIPTION =
	'Put cue 1 on standby on a stopped cue stack. Refused while the stack is playing: use Set Standby during a show.'

type Kind = 'volume' | 'brightness'

/** An id as the server sends it: a UUID. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function getActionDefinitions(ctx: ModuleContext): CompanionActionDefinitions {
	const commands = ctx.commands
	const state = (): ShowState => ctx.view().state

	/**
	 * "Cue Stack GO (Main)": the action name and what it acts on, as the item is labelled or as the option names it. The
	 * id of an item the show does not have is left out: it tells nobody anything.
	 */
	const labelled = (name: string, item: { label: string } | null, ref: string): string => {
		if (item === null && (ref === '' || UUID.test(ref))) return name
		return `${name} (${item?.label ?? ref})`
	}
	const stackLabel = (name: string, ref: string): string =>
		ref === 'focus' ? `${name} (Focused cue stack)` : labelled(name, findStack(state(), ref), ref)
	const groupLabel = (name: string, ref: string): string =>
		ref === 'all' ? `${name} (All screens)` : labelled(name, findGroup(state(), ref), ref)
	const moduleLabel = (name: string, ref: string): string => labelled(name, findModule(state(), ref), ref)
	const cueLabel = (name: string, cueId: string): string => {
		const found = cueId === '' ? null : findCue(state(), cueId)
		return found ? `${name} (${found.stack.label} · Q${found.cue.position}: ${found.cue.name})` : name
	}

	/** An action with no options. */
	const plain = (
		name: string,
		description: string,
		run: (label: string) => Promise<void>,
	): CompanionActionDefinition => ({
		name,
		description,
		options: [],
		callback: async () => run(name),
	})

	/** An action on one stack picked from the dropdown (an id, or a stored name). */
	const onStack = (
		name: string,
		description: string,
		run: (target: { stack: string }, label: string) => Promise<void>,
	): CompanionActionDefinition => ({
		name,
		description,
		options: [stackOption(ctx)],
		callback: async (event) => {
			const ref = optionText(event.options, 'stack')
			const label = stackLabel(name, ref)
			if (ref === '') return commands.refuse(label, 'Choose a cue stack')
			await run({ stack: ref }, label)
		},
	})

	/** The standby row of a stack, as the text a cue-number field holds. */
	const learnPosition = (options: CompanionOptionValues, stack: StackView | null): CompanionOptionValues | undefined =>
		stack !== null && stack.standbyIndex !== null ? { ...options, position: String(stack.standbyIndex) } : undefined

	/** A cue-number action on global, the focus target or a picked stack. */
	const fireOrStandby = (
		name: string,
		description: string,
		scope: 'global' | 'focus' | 'stack',
		run: (target: StackTarget, position: number, label: string) => Promise<void>,
	): CompanionActionDefinition => ({
		name,
		description,
		options: scope === 'stack' ? [stackOption(ctx), cueNumberOption()] : [cueNumberOption()],
		callback: async (event) => {
			const s = state()
			let target: StackTarget
			let label = name
			let max: number | null = null
			if (scope === 'stack') {
				const ref = optionText(event.options, 'stack')
				label = stackLabel(name, ref)
				if (ref === '') return commands.refuse(label, 'Choose a cue stack')
				target = { stack: ref }
				max = findStack(s, ref)?.cueCount ?? null
			} else if (scope === 'focus') {
				target = 'focus'
				max = focusTarget(s)?.cueCount ?? null
			} else {
				target = 'global'
			}
			const position = readCueNumber(event.options, 'position', max)
			if (!position.ok) return commands.refuse(label, position.message)
			await run(target, position.value, label)
		},
		learn: (event) =>
			learnPosition(
				event.options,
				scope === 'stack' ? findStack(state(), optionText(event.options, 'stack')) : focusTarget(state()),
			),
	})

	/** Go Cue / Set Standby Cue: a cue picked by id. */
	const onCue = (
		name: string,
		description: string,
		run: (cueId: string, label: string) => Promise<void>,
	): CompanionActionDefinition => ({
		name,
		description,
		options: [cueOption(ctx)],
		callback: async (event) => {
			const cueId = optionText(event.options, 'cue')
			const label = cueLabel(name, cueId)
			if (cueId === '') return commands.refuse(label, 'Choose a cue')
			await run(cueId, label)
		},
		learn: (event) => {
			const s = state()
			const picked = findCue(s, optionText(event.options, 'cue'))
			const stack = picked?.stack ?? focusTarget(s)
			const standby = stack?.standbyCueId ?? null
			return standby !== null ? { ...event.options, cue: standby } : undefined
		},
	})

	/** Set Volume / Set Brightness: a level in %, refused outside 0…100, never clamped. */
	const setLevel = (kind: Kind, name: string, description: string): CompanionActionDefinition => ({
		name,
		description,
		options: [
			groupOption(ctx),
			levelOption('level', kind === 'volume' ? 'Volume (0 to 100 %)' : 'Brightness (0 to 100 %)'),
			fadeOption(1),
		],
		callback: async (event) => {
			const group = optionText(event.options, 'group')
			const label = groupLabel(name, group)
			if (group === '') return commands.refuse(label, 'Choose the screens')
			const level = readLevel(event.options, 'level')
			if (!level.ok) return commands.refuse(label, level.message)
			await commands.setLevel(kind, group, level.value / 100, readFade(event.options, 60, null), label)
		},
		learn: (event) => {
			const s = state()
			const ref = optionText(event.options, 'group')
			const group = findGroup(s, ref)
			const level = ref === 'all' ? meanLevel(s.groups, kind) : group ? groupLevel(group, kind) : null
			return level !== null ? { ...event.options, level: String(percent(level)) } : undefined
		},
	})

	/** Volume Up/Down / Brightness Up/Down: a step in %; quick turns of a dial are summed (commands.ts). */
	const stepLevel = (kind: Kind, name: string, description: string): CompanionActionDefinition => ({
		name,
		description,
		options: [
			groupOption(ctx),
			{
				type: 'number',
				id: 'step',
				label: 'Step (%; negative to lower)',
				default: 10,
				min: -100,
				max: 100,
				step: 1,
			},
			fadeOption(0),
		],
		callback: async (event) => {
			const group = optionText(event.options, 'group')
			const label = groupLabel(name, group)
			if (group === '') return commands.refuse(label, 'Choose the screens')
			const step = readNumber(event.options, 'step')
			if (step === null || step === 0 || step < -100 || step > 100) {
				return commands.refuse(label, 'Enter a step between -100 and 100, other than 0')
			}
			await commands.stepLevel(kind, group, step / 100, readFade(event.options, 60, null), label)
		},
	})

	/** A screens action with a group and a mode (Mute, Identify). */
	const groupMode = (
		name: string,
		description: string,
		names: { on: string; off: string },
		run: (group: string, mode: 'on' | 'off' | 'toggle', label: string) => Promise<void>,
	): CompanionActionDefinition => ({
		name,
		description,
		options: [groupOption(ctx), modeOption('toggle', names)],
		callback: async (event) => {
			const group = optionText(event.options, 'group')
			const label = groupLabel(name, group)
			if (group === '') return commands.refuse(label, 'Choose the screens')
			await run(group, readMode(event.options), label)
		},
	})

	/** A module action; enable and toggle list only the modules the licence allows. */
	const onModule = (
		name: string,
		description: string,
		mode: 'enable' | 'disable' | 'toggle',
	): CompanionActionDefinition => ({
		name,
		description,
		options: [moduleOption(ctx, mode !== 'disable')],
		callback: async (event) => {
			const ref = optionText(event.options, 'module')
			const label = moduleLabel(name, ref)
			if (ref === '') return commands.refuse(label, 'Choose a module')
			await commands.moduleSet(ref, mode, label)
		},
	})

	/** Resolves a withFocus stack option to the stack it means now. */
	const slotStack = (options: CompanionOptionValues): { ref: string; stack: StackView | null } => {
		const ref = optionText(options, 'stack')
		const s = state()
		return { ref, stack: ref === 'focus' ? focusTarget(s) : findStack(s, ref) }
	}
	/** Why a slot's stack did not resolve, in the words the other actions use (commands.ts). */
	const slotStackRefusal = (ref: string): string => {
		if (ref === '') return 'Choose a cue stack'
		if (ref === 'focus') return 'No stack focused'
		// An id that is gone is never looked up by name: another event may have a stack of the same name.
		if (UUID.test(ref)) return 'That cue stack is no longer in the show'
		return `Stack not found: ${ref}`
	}

	const defs: CompanionActionDefinitions = {
		// ---------- Global ----------
		global_go: plain('Global GO', 'Fire the standby cue on every cue stack', async (label) =>
			commands.go('global', label),
		),
		global_stop: plain('Global STOP', 'Stop every cue stack', async (label) => commands.stop('global', label)),
		global_pause: plain(
			'Global Pause',
			'Pause every cue stack: video and countdowns freeze, Waits and auto-follow hold',
			async (label) => commands.pause('global', label),
		),
		global_resume: plain(
			'Global Resume',
			'Release every pause, except on the screens a Pause cue in the cue list holds. To release those, resume the cue stack whose video is held on them: the Pause cue may be in another stack.',
			async (label) => commands.resume('global', label),
		),
		global_pause_toggle: plain(
			'Global Pause/Resume',
			'Pause if any cue stack is playing; otherwise resume, as Global Resume does',
			async (label) => commands.togglePause('global', label),
		),
		global_next: plain('Global Next', 'Move standby on by one cue on every cue stack, without firing', async (label) =>
			commands.next('global', label),
		),
		global_previous: plain(
			'Global Previous',
			'Move standby back by one cue on every cue stack, without firing',
			async (label) => commands.previous('global', label),
		),
		global_fire: fireOrStandby(
			'Global Go Cue Number',
			'Fire the cue at this row on every cue stack that has one',
			'global',
			async (target, position, label) => commands.fire(target, position, label),
		),

		// ---------- One cue stack ----------
		stack_go: onStack('Cue Stack GO', 'Fire the cue on standby', async (target, label) => commands.go(target, label)),
		stack_stop: onStack('Cue Stack STOP', 'Stop the cue stack', async (target, label) => commands.stop(target, label)),
		stack_pause: onStack(
			'Cue Stack Pause',
			'Pause the cue stack: its video and countdowns freeze, its Waits and auto-follow hold',
			async (target, label) => commands.pause(target, label),
		),
		stack_resume: onStack('Cue Stack Resume', 'Resume the paused cue stack', async (target, label) =>
			commands.resume(target, label),
		),
		stack_pause_toggle: onStack(
			'Cue Stack Pause/Resume',
			'Pause the cue stack if it is playing, resume it if it is paused',
			async (target, label) => commands.togglePause(target, label),
		),
		stack_next: onStack('Cue Stack Next', 'Move standby on by one cue, without firing', async (target, label) =>
			commands.next(target, label),
		),
		stack_previous: onStack(
			'Cue Stack Previous',
			'Move standby back by one cue, without firing',
			async (target, label) => commands.previous(target, label),
		),
		stack_fire: fireOrStandby(
			'Cue Stack Go Cue Number',
			'Fire the cue at this row. Rows shift when cues are reordered; Go Cue follows the cue itself.',
			'stack',
			async (target, position, label) => commands.fire(target, position, label),
		),
		stack_go_cue: onCue('Cue Stack Go Cue', 'Fire this cue, wherever it is in its cue stack', async (cueId, label) =>
			commands.fireCue(cueId, label),
		),
		stack_standby: fireOrStandby(
			'Cue Stack Set Standby',
			'Put the cue at this row on standby, without firing',
			'stack',
			async (target, position, label) => (target === 'global' ? undefined : commands.standby(target, position, label)),
		),
		stack_standby_cue: onCue(
			'Cue Stack Set Standby Cue',
			'Put this cue on standby, without firing',
			async (cueId, label) => commands.standbyCue(cueId, label),
		),
		stack_reset: onStack('Cue Stack Reset to Top', RESET_DESCRIPTION, async (target, label) =>
			commands.reset(target, label),
		),

		// ---------- Focus (the locked stack, else the selected one) ----------
		focus_go: plain('Focus GO', 'Fire the cue on standby on the focused cue stack', async (label) =>
			commands.go('focus', label),
		),
		focus_stop: plain('Focus STOP', 'Stop the focused cue stack', async (label) => commands.stop('focus', label)),
		focus_pause: plain('Focus Pause', 'Pause the focused cue stack', async (label) => commands.pause('focus', label)),
		focus_resume: plain('Focus Resume', 'Resume the focused cue stack', async (label) =>
			commands.resume('focus', label),
		),
		focus_pause_toggle: plain(
			'Focus Pause/Resume',
			'Pause the focused cue stack if it is playing, resume it if it is paused',
			async (label) => commands.togglePause('focus', label),
		),
		focus_next: plain('Focus Next', 'Move standby on by one cue on the focused cue stack', async (label) =>
			commands.next('focus', label),
		),
		focus_previous: plain('Focus Previous', 'Move standby back by one cue on the focused cue stack', async (label) =>
			commands.previous('focus', label),
		),
		focus_fire: fireOrStandby(
			'Focus Go Cue Number',
			'Fire the cue at this row on the focused cue stack',
			'focus',
			async (target, position, label) => commands.fire(target, position, label),
		),
		focus_standby: fireOrStandby(
			'Focus Set Standby',
			'Put the cue at this row of the focused cue stack on standby, without firing',
			'focus',
			async (target, position, label) => (target === 'global' ? undefined : commands.standby(target, position, label)),
		),
		focus_reset: plain('Focus Reset to Top', RESET_DESCRIPTION, async (label) => commands.reset('focus', label)),

		// ---------- Cue list pages ----------
		cue_slot: {
			name: 'Cue List Slot',
			description:
				'A slot of the cue list page: puts that cue on standby (GO then fires it), or fires it at once if chosen',
			options: [
				stackOption(ctx, 'stack', true),
				{ type: 'number', id: 'slot', label: 'Slot', default: 1, min: 1, max: 32, step: 1 },
				{
					type: 'dropdown',
					id: 'mode',
					label: 'On press',
					choices: [
						{ id: 'standby', label: 'Put the cue on standby' },
						{ id: 'go', label: 'Fire the cue at once' },
					],
					default: 'standby',
				},
			],
			callback: async (event) => {
				const { ref, stack } = slotStack(event.options)
				const slot = Math.round(readNumber(event.options, 'slot') ?? 0)
				// A press that cannot work says why, as the other actions do. With no server online it was not refused:
				// it was not sent, as a GO is.
				if (stack === null) {
					const label = stackLabel(`Cue List Slot ${slot}`, ref)
					if (!ctx.view().online) return commands.notSent(label)
					if (!state().capabilities.has('cueId')) return commands.unsupported(label)
					return commands.refuse(label, slotStackRefusal(ref))
				}
				const label = `Cue List Slot ${slot} (${stack.label})`
				ctx.ui.notePagePress(stack.id)
				const pageSize = ctx.view().cfg.cueListPageSize
				if (slot < 1 || slot > pageSize) {
					return commands.refuse(label, `Slot must be between 1 and ${pageSize} (the cue list page size)`)
				}
				const cue = stack.cues[ctx.ui.cuePageStart(stack) + slot - 1]
				if (cue === undefined) return // a genuinely empty slot: nothing to do
				if (cue.id === null) return commands.unsupported(label)
				if (optionText(event.options, 'mode') === 'go') await commands.fireCue(cue.id, label)
				else await commands.standbyCue(cue.id, label)
			},
		},
		cue_page: {
			name: 'Cue List Page',
			description: 'Turn the cue list page, or go back to the page with the standby cue',
			options: [
				stackOption(ctx, 'stack', true),
				{
					type: 'dropdown',
					id: 'direction',
					label: 'Direction',
					choices: [
						{ id: 'next', label: 'Next page' },
						{ id: 'previous', label: 'Previous page' },
						{ id: 'standby', label: 'Page with the standby cue' },
					],
					default: 'next',
				},
			],
			callback: (event) => {
				const { ref, stack } = slotStack(event.options)
				const label = stackLabel('Cue List Page', ref)
				// Offline the slots show the offline text, so a page would turn unseen
				if (!ctx.view().online) return commands.notSent(label)
				if (stack === null) return commands.refuse(label, slotStackRefusal(ref))
				const raw = optionText(event.options, 'direction')
				const direction = raw === 'previous' || raw === 'standby' ? raw : 'next'
				ctx.ui.movePage(stack.id, direction)
			},
		},

		// ---------- Focus lock and selection (sent to every connected server) ----------
		lock_transport: onStack(
			'Cue Stack Focus Lock',
			'Lock the Focus actions to this cue stack, whatever is selected',
			async (target, label) => commands.lock(target.stack, label),
		),
		unlock_transport: plain(
			'Cue Stack Focus Unlock',
			'Unlock focus, so the Focus actions follow the selected cue stack again',
			async (label) => commands.unlock(label),
		),
		select_stack: onStack(
			'Select Cue Stack',
			'Select the cue stack the Focus actions drive (when focus is not locked)',
			async (target, label) => commands.select(target.stack, label),
		),

		// ---------- Modules ----------
		module_enable: onModule('Module Enable', 'Turn a module on (only modules your licence includes)', 'enable'),
		module_disable: onModule('Module Disable', 'Turn a module off', 'disable'),
		module_toggle: onModule('Module Enable/Disable', 'Turn a module on if it is off, off if it is on', 'toggle'),

		// ---------- Screens ----------
		volume_set: setLevel('volume', 'Screens: Set Volume', 'Set the volume of a screen group, or of every screen'),
		volume_step: stepLevel('volume', 'Screens: Volume Up/Down', 'Raise or lower the volume by a step'),
		volume_mute: groupMode(
			'Screens: Mute',
			'Mute or unmute. Unmute restores only groups that were muted.',
			{ on: 'Mute', off: 'Unmute' },
			async (group, mode, label) => commands.mute(group, mode, label),
		),
		brightness_set: setLevel(
			'brightness',
			'Screens: Set Brightness',
			'Set the screen brightness (backlight) of a screen group, or of every screen',
		),
		brightness_step: stepLevel('brightness', 'Screens: Brightness Up/Down', 'Raise or lower the brightness by a step'),
		blackout: {
			name: 'Screens: Blackout',
			description:
				'Fade the screens to black, and stop only the timers whose next cues would light them again. A play-next-cue video on a group that goes black never moves on by itself: its stack then waits for GO. Groups locked to or showing a module are left alone. To come back, GO the cue on standby or FIRE the cue that was showing.',
			options: [groupOption(ctx), fadeOption(2, 30)],
			callback: async (event) => {
				const group = optionText(event.options, 'group')
				const label = groupLabel('Screens: Blackout', group)
				if (group === '') return commands.refuse(label, 'Choose the screens')
				await commands.blackout(group, readFade(event.options, 30, 2), label)
			},
		},
		identify: groupMode(
			'Screens: Identify',
			'Show each screen its name, until turned off',
			{ on: 'On', off: 'Off' },
			async (group, mode, label) => commands.identify(group, mode, label),
		),
		set_operator_menu: {
			name: 'Screens: Operator Menu',
			description:
				"Turn the screens' operator menu on or off. Removing its passcode protection is done in the Dashboard.",
			options: [
				modeOption('toggle'),
				{
					type: 'dropdown',
					id: 'passcode',
					label: 'Passcode protection',
					choices: [
						{ id: 'keep', label: 'Leave as it is' },
						{ id: 'on', label: 'Turn on' },
					],
					default: 'keep',
				},
			],
			callback: async (event) => {
				const passcode = optionText(event.options, 'passcode') === 'on' ? 'on' : 'keep'
				await commands.setOperatorMenu(readMode(event.options), passcode, 'Screens: Operator Menu')
			},
		},

		// ---------- Server settings ----------
		set_global_buffer: {
			name: 'Set Global Cue Buffer',
			description: 'How far ahead each cue is sent, so every screen starts it together (200 to 3000 ms)',
			options: [
				{
					type: 'number',
					id: 'ms',
					label: 'Milliseconds (200 to 3000)',
					default: 2000,
					min: 200,
					max: 3000,
					step: 50,
				},
			],
			callback: async (event) => {
				const label = 'Set Global Cue Buffer'
				const ms = readNumber(event.options, 'ms')
				if (ms === null) return commands.refuse(label, 'Enter a buffer between 200 and 3000 ms')
				await commands.setGlobalBuffer(Math.round(ms), label)
			},
			learn: (event) => {
				const ms = state().system.globalCueBufferMs
				return ms !== null ? { ...event.options, ms } : undefined
			},
		},
		set_auto_distribute: {
			name: 'Set Auto-Distribute',
			description: 'Turn automatic content distribution on or off. Mid-show it can load the screens’ network.',
			options: [
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Mode',
					choices: [
						{ id: 'set', label: 'On or off, as ticked below' },
						{ id: 'toggle', label: 'Toggle' },
					],
					default: 'set',
				},
				{
					type: 'checkbox',
					id: 'enabled',
					label: 'Enabled',
					default: false,
					isVisibleExpression: `$(options:mode) != 'toggle'`,
				},
			],
			callback: async (event) => {
				const label = 'Set Auto-Distribute'
				// A button with no `mode` (saved before the option existed) does what its checkbox says.
				if (optionText(event.options, 'mode') === 'toggle') return commands.setAutoDistribute('toggle', label)
				await commands.setAutoDistribute(readFlag(event.options, 'enabled', false) ? 'on' : 'off', label)
			},
		},
	}
	return defs
}
