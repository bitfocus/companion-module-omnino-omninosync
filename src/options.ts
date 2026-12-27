// Option fields shared by the actions and feedbacks, and the rules for reading them at press time.
//
// Stack, group and module dropdowns store ids but accept a stored name too (allowCustom): it is looked up as an id
// first, then as a name (state.ts). Numbers that may come from a variable are text fields, and every stored value is
// read through String(…)/Number(…): a button may hold a JSON number where the field expects text. Companion fills in the
// variables of a `useVariables` field before an action runs, so a text that still holds one is refused as not a number.
import type {
	CompanionInputFieldDropdown,
	CompanionInputFieldNumber,
	CompanionInputFieldTextInput,
	CompanionOptionValues,
	DropdownChoice,
} from '@companion-module/base'
import type { Mode, ModuleContext } from './types.js'

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string }

/** `{id:'focus'}`: the value a withFocus dropdown stores for "the focused cue stack". */
export const FOCUS_CHOICE: DropdownChoice = { id: 'focus', label: 'Focused cue stack' }
/** `{id:'all'}`: every screen. Always listed last, so no screen option starts out aimed at the whole room. */
export const ALL_SCREENS_CHOICE: DropdownChoice = { id: 'all', label: 'All screens' }

/** A cue stack dropdown: the show's stacks (ids), optionally led by "Focused cue stack". Default = the first choice. */
export function stackOption(ctx: ModuleContext, id = 'stack', withFocus = false): CompanionInputFieldDropdown {
	const choices: DropdownChoice[] = ctx.view().state.stacks.map((stack) => ({ id: stack.id, label: stack.label }))
	if (withFocus) choices.unshift({ ...FOCUS_CHOICE })
	return {
		type: 'dropdown',
		id,
		label: 'Cue stack',
		choices,
		default: choices[0]?.id ?? '',
		allowCustom: true,
	}
}

/** Every cue of every stack, in stack then position order. By id only: rows shift, and names repeat. */
export function cueOption(ctx: ModuleContext): CompanionInputFieldDropdown {
	const choices: DropdownChoice[] = []
	for (const stack of ctx.view().state.stacks) {
		for (const cue of [...stack.cues].sort((a, b) => a.position - b.position)) {
			if (cue.id === null) continue
			choices.push({ id: cue.id, label: `${stack.label} · Q${cue.position}: ${cue.name}` })
		}
	}
	return {
		type: 'dropdown',
		id: 'cue',
		label: 'Cue',
		choices,
		default: choices[0]?.id ?? '',
		allowCustom: false,
	}
}

/** The screen groups in display order, then "All screens". Default = the first group, or 'all' with none. */
export function groupOption(ctx: ModuleContext): CompanionInputFieldDropdown {
	const choices: DropdownChoice[] = ctx.view().state.groups.map((group) => ({ id: group.id, label: group.label }))
	choices.push({ ...ALL_SCREENS_CHOICE })
	return {
		type: 'dropdown',
		id: 'group',
		label: 'Screens',
		choices,
		default: choices[0].id,
		allowCustom: true,
	}
}

/** The modules the server offers, in any event; with `onlyAvailable` (to turn one on), only those the licence allows. */
export function moduleOption(ctx: ModuleContext, onlyAvailable: boolean): CompanionInputFieldDropdown {
	const choices: DropdownChoice[] = ctx
		.view()
		.state.modules.filter((module) => !onlyAvailable || module.available)
		.map((module) => ({ id: module.id, label: module.label }))
	return {
		type: 'dropdown',
		id: 'module',
		label: 'Module',
		choices,
		default: choices[0]?.id ?? '',
		allowCustom: true,
	}
}

/** A cue number (row), as text so it can hold a variable. Read it with `readCueNumber`. */
export function cueNumberOption(id = 'position', label = 'Cue number'): CompanionInputFieldTextInput {
	return {
		type: 'textinput',
		id,
		label,
		default: '1',
		useVariables: true,
		tooltip: 'The row in the Dashboard: a whole number from 1. It may be a variable.',
	}
}

/** A level in %, as text so it can hold a variable. Read it with `readLevel`: empty or out of range is refused. */
export function levelOption(id = 'level', label = 'Level (0 to 100 %)'): CompanionInputFieldTextInput {
	return {
		type: 'textinput',
		id,
		label,
		default: '',
		useVariables: true,
		tooltip: 'From 0 to 100. It may be a variable. Anything else is refused, never rounded into range.',
	}
}

/** toggle | on | off. `names` relabels on and off (e.g. Mute / Unmute). */
export function modeOption(
	def: Mode = 'toggle',
	names: { on: string; off: string } = { on: 'On', off: 'Off' },
): CompanionInputFieldDropdown {
	return {
		type: 'dropdown',
		id: 'mode',
		label: 'Mode',
		choices: [
			{ id: 'toggle', label: 'Toggle' },
			{ id: 'on', label: names.on },
			{ id: 'off', label: names.off },
		],
		default: def,
	}
}

/** A fade in seconds, 0…max (60 for levels, 30 for blackout). */
export function fadeOption(def: number, max = 60): CompanionInputFieldNumber {
	return {
		type: 'number',
		id: 'fade',
		label: 'Fade (seconds)',
		default: def,
		min: 0,
		max,
		step: 0.1,
	}
}

// ---------------------------------------------------------------------------------------------------------------
// Reading options at press time

/** An option as trimmed text, whatever JSON type it was stored as. */
export function optionText(options: CompanionOptionValues, id: string): string {
	const value = options[id]
	if (value === undefined || value === null) return ''
	return String(value).trim()
}

/**
 * A cue number, a whole one: "1.5" is refused, never rounded to a row (a clear refusal beats a guess). `max` is the
 * resolved stack's cue count, or null for global (and for a stack the state does not know, which commands.ts refuses or
 * sends by name).
 */
export function readCueNumber(options: CompanionOptionValues, id: string, max: number | null): Parsed<number> {
	const raw = optionText(options, id)
	const position = Number(raw)
	if (raw === '' || !Number.isInteger(position)) return { ok: false, message: 'Cue number must be a whole number' }
	if (max === null) {
		return position >= 1 ? { ok: true, value: position } : { ok: false, message: 'Cue number must be 1 or more' }
	}
	if (position < 1 || position > max) return { ok: false, message: `Cue number must be between 1 and ${max}` }
	return { ok: true, value: position }
}

/** A level in %, 0…100, never clamped: a variable that reads 600 must not become a full-volume jump. */
export function readLevel(options: CompanionOptionValues, id: string): Parsed<number> {
	const raw = optionText(options, id)
	const n = Number(raw)
	if (raw === '' || !Number.isFinite(n) || n < 0 || n > 100) {
		return { ok: false, message: 'Enter a level between 0 and 100' }
	}
	return { ok: true, value: n }
}

/** A number option, or null when it is empty or not a number. */
export function readNumber(options: CompanionOptionValues, id: string): number | null {
	const raw = optionText(options, id)
	const n = Number(raw)
	return raw === '' || !Number.isFinite(n) ? null : n
}

/** A fade in seconds clamped to 0…max (a duration, not a level), or `fallback` when missing. */
export function readFade<T extends number | null>(
	options: CompanionOptionValues,
	max: number,
	fallback: T,
): number | T {
	const n = readNumber(options, 'fade')
	return n === null ? fallback : Math.min(max, Math.max(0, n))
}

/** toggle | on | off; anything else is toggle. */
export function readMode(options: CompanionOptionValues, id = 'mode'): Mode {
	const raw = optionText(options, id)
	return raw === 'on' || raw === 'off' ? raw : 'toggle'
}

/** A checkbox, whether it was stored as a boolean or as text. */
export function readFlag(options: CompanionOptionValues, id: string, fallback: boolean): boolean {
	const value = options[id]
	if (typeof value === 'boolean') return value
	if (value === 'true') return true
	if (value === 'false') return false
	return fallback
}
