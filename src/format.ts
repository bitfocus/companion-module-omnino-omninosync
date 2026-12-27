// Small formatting helpers shared by the variables, feedbacks and presets.
import { combineRgb, type DropdownChoice } from '@companion-module/base'
import type { CueView, GroupView, StackView } from './state.js'

const OTHER_CUE_TYPE_COLOUR = combineRgb(60, 60, 60)

/** Every cue type a server reports, in the order the OmninoSync Dashboard lists them. */
export const CUE_TYPES: readonly string[] = [
	'playback',
	'image',
	'audio',
	'colour',
	'stop',
	'pause',
	'resume',
	'seek',
	'volume',
	'brightness',
	'special',
	'syncReporting',
	'wait',
	'goto',
	'module',
	'liveSync',
	'fadeToIdle',
]

const CUE_TYPE_NAMES: Readonly<Record<string, string>> = {
	playback: 'Playback',
	image: 'Image',
	audio: 'Audio',
	colour: 'Colour',
	stop: 'Stop',
	pause: 'Pause',
	resume: 'Resume',
	seek: 'Seek',
	volume: 'Volume',
	brightness: 'Brightness',
	special: 'Special',
	syncReporting: 'Sync Reporting',
	wait: 'Wait',
	goto: 'Goto',
	module: 'Module',
	liveSync: 'LiveSync',
	fadeToIdle: 'Fade to Idle',
}

/** The cue-type dropdown of `cue_type_is`. */
export const CUE_TYPE_CHOICES: DropdownChoice[] = CUE_TYPES.map((t) => ({ id: t, label: CUE_TYPE_NAMES[t] ?? t }))

/** A button colour per cue type; the types not named here share a dark grey. */
export const CUE_TYPE_COLOURS: Record<string, number> = {
	...Object.fromEntries(CUE_TYPES.map((t) => [t, OTHER_CUE_TYPE_COLOUR])),
	playback: combineRgb(0, 90, 200),
	image: combineRgb(0, 140, 140),
	audio: combineRgb(200, 110, 0),
	colour: combineRgb(120, 0, 160),
	wait: combineRgb(80, 80, 80),
	module: combineRgb(170, 0, 120),
	liveSync: combineRgb(190, 0, 0),
	fadeToIdle: combineRgb(40, 40, 40),
}

/** The colour of a cue type; an unknown type gets the "every other type" colour. */
export function cueTypeColour(type: string): number {
	return Object.hasOwn(CUE_TYPE_COLOURS, type) ? CUE_TYPE_COLOURS[type] : OTHER_CUE_TYPE_COLOUR
}

/** `Q<pos> <name>`: one line, for variables (coming up, slots). */
export function cueLine(cue: CueView): string {
	return `Q${cue.position} ${cue.name}`
}

/**
 * A name as plain text. Companion fills in every `$(connection:variable)` it finds in a button's text, in the values of
 * the variables in it, and in the text options of its feedbacks (since version 5 also in an option without
 * `useVariables`), and writes a connection's new label into the texts and options when the connection is renamed. A name
 * that holds one would turn into something else.
 */
export function plainText(name: string): string {
	return name.replaceAll('$(', '$ (')
}

/** About how wide a word is in Companion's button font, as a multiple of the font size. */
function wordWidth(word: string): number {
	const width = (c: string): number =>
		/[ijlftI]/.test(c) ? 0.26 : c === 'r' ? 0.33 : /[mwMW]/.test(c) ? 0.84 : /\p{Lu}/u.test(c) ? 0.7 : 0.55
	return [...word].reduce((sum, c) => sum + width(c), 0)
}

/**
 * Two lines for a key, one of them with a word that sets the text's size. Companion 4.2 to 5.0 takes the first size at
 * which the lines fit the key, and breaks a word that is too wide for it ("Feedbac/k"): empty lines between the two make
 * it go on to a size at which the word is whole. From 5.1 on no word is broken, and such a word sets the size anyway.
 * `reads` is the widest text that a variable in the second line stands for.
 */
export function twoLines(first: string, second: string, reads = second): string[] {
	const widest = Math.max(...`${first} ${reads}`.split(' ').map(wordWidth))
	return [first, ...(widest > 5.5 ? ['', ''] : widest > 3.9 ? [''] : []), second]
}

/** A line over a name on a key. A name of several words has lines enough. */
export function headed(line: string, name: string): string {
	return (name.includes(' ') ? [line, name] : twoLines(line, name)).join('\n')
}

/**
 * `Q<pos>\n<name>`, for a cue's own button. `before` goes in front of the number (`GO Q3`), and `stack`, the name of
 * the cue stack, on a line of its own above the cue's name.
 */
export function cueButtonText(cue: CueView, { before = '', stack = null as string | null } = {}): string {
	const number = `${before.trim()} Q${cue.position}`.trimStart()
	const name = plainText(cue.name)
	return stack === null ? headed(number, name) : [number, plainText(stack), name].join('\n')
}

/** A 0…1 value as a whole percentage. */
export function percent(fraction: number): number {
	return Math.round(fraction * 100)
}

/** `*_time_s`: whole seconds rounded up, so 0 means finished; '' with no countdown. */
export function ceilSeconds(seconds: number | null): number | '' {
	return seconds === null || !Number.isFinite(seconds) ? '' : Math.max(0, Math.ceil(seconds))
}

/** Elapsed share of a countdown, 0…1, or null without both numbers or with no total. */
export function elapsedFraction(remaining: number | null, total: number | null): number | null {
	if (remaining === null || total === null || !Number.isFinite(remaining) || !Number.isFinite(total)) return null
	if (total <= 0) return null
	return Math.min(1, Math.max(0, 1 - remaining / total))
}

/** The stack's standby cue, by id, else by its row. */
export function standbyCueOf(stack: StackView): CueView | null {
	return cueByIdOrIndex(stack, stack.standbyCueId, stack.standbyIndex)
}

/** The stack's current (last fired) cue, by id, else by its row. */
export function currentCueOf(stack: StackView): CueView | null {
	return cueByIdOrIndex(stack, stack.currentCueId, stack.currentCueIndex)
}

function cueByIdOrIndex(stack: StackView, id: string | null, index: number | null): CueView | null {
	if (id !== null) {
		const byId = stack.cues.find((c) => c.id === id)
		if (byId) return byId
	}
	if (index !== null) return stack.cues.find((c) => c.position === index) ?? null
	return null
}

/** The row (0-based array index) of the standby cue in `stack.cues`, or -1. */
export function standbyRow(stack: StackView): number {
	const cue = standbyCueOf(stack)
	return cue ? stack.cues.indexOf(cue) : -1
}

/** The cues after standby ("coming up"); none when there is no standby cue. */
export function comingUp(stack: StackView, count: number): CueView[] {
	const row = standbyRow(stack)
	return row < 0 ? [] : stack.cues.slice(row + 1, row + 1 + count)
}

/**
 * A group's volume or brightness: the level the server keeps for the group, else what its screens report (all the
 * server knows after a restart or a failover); null when neither.
 */
export function groupLevel(group: GroupView, kind: 'volume' | 'brightness'): number | null {
	return kind === 'volume' ? (group.volume ?? group.reportedVolume) : (group.brightness ?? group.reportedBrightness)
}

/** The mean level of the groups that have one (All screens), or null. */
export function meanLevel(groups: readonly GroupView[], kind: 'volume' | 'brightness'): number | null {
	const levels = groups.map((g) => groupLevel(g, kind)).filter((x): x is number => x !== null)
	if (levels.length === 0) return null
	return levels.reduce((a, b) => a + b, 0) / levels.length
}
