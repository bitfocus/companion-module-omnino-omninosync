// Cue-list pages: which rows of a stack's cue list the slot buttons show. Local to the module: nothing here is sent to
// the server.
import type { ModuleConfig } from './config.js'
import type { StackView } from './state.js'
import type { UiStore } from './types.js'

/** After a slot or page press on a stack, its page does not follow standby for this long. */
export const PAGE_HOLD_MS = 3000

interface PageEntry {
	/** First row (0-based) of the page shown; null until the stack is first drawn. */
	start: number | null
	/** Moved by hand (movePage next/previous): stays put until movePage(…, 'standby'). */
	manual: boolean
	/** Time of the last slot press or page move on this stack (monotonic). */
	pressedAt: number
	/** What the last cuePageStart saw, for movePage, which gets only the stack id. */
	rows: number
	standbyRow: number | null
}

/** `now` is a monotonic clock (performance.now): a step of the system clock never stretches or ends the hold. */
export function createUiStore(
	cfg: () => ModuleConfig,
	refresh: () => void,
	now: () => number = () => performance.now(),
): UiStore {
	const pages = new Map<string, PageEntry>()

	const entryFor = (stackId: string): PageEntry => {
		let entry = pages.get(stackId)
		if (!entry) {
			entry = { start: null, manual: false, pressedAt: -Infinity, rows: 0, standbyRow: null }
			pages.set(stackId, entry)
		}
		return entry
	}
	const size = (): number => Math.max(1, Math.round(cfg().cueListPageSize))
	/** The page start holding `row`, clamped to the last page of `rows` rows. */
	const pageOf = (row: number, rows: number): number => {
		const s = size()
		const last = rows > 0 ? Math.floor((rows - 1) / s) * s : 0
		return Math.min(Math.max(0, Math.floor(row / s) * s), last)
	}

	return {
		cuePageStart(stack: StackView): number {
			const entry = entryFor(stack.id)
			entry.rows = stack.cues.length
			// standbyIndex is the 1-based position; the slots index the cues as sent (the first rows when capped).
			entry.standbyRow =
				stack.standbyIndex !== null && stack.standbyIndex >= 1 && stack.standbyIndex <= entry.rows
					? stack.standbyIndex - 1
					: null
			const follow = cfg().cueListFollowStandby
			if (entry.start === null) {
				entry.start = follow && entry.standbyRow !== null ? pageOf(entry.standbyRow, entry.rows) : 0
			} else if (follow && !entry.manual && entry.standbyRow !== null) {
				const s = size()
				const shown = entry.standbyRow >= entry.start && entry.standbyRow < entry.start + s
				if (!shown && now() - entry.pressedAt >= PAGE_HOLD_MS) entry.start = pageOf(entry.standbyRow, entry.rows)
			}
			// A page-size change or a shorter cue list: back onto a page boundary inside the list.
			entry.start = pageOf(entry.start, entry.rows)
			return entry.start
		},

		movePage(stackId: string, direction: 'next' | 'previous' | 'standby'): void {
			const entry = entryFor(stackId)
			const s = size()
			const current = entry.start ?? 0
			if (direction === 'standby') {
				entry.manual = false
				entry.start = entry.standbyRow !== null ? pageOf(entry.standbyRow, entry.rows) : pageOf(current, entry.rows)
			} else {
				entry.manual = true
				entry.start = pageOf(direction === 'next' ? current + s : current - s, entry.rows)
			}
			entry.pressedAt = now()
			refresh()
		},

		notePagePress(stackId: string): void {
			entryFor(stackId).pressedAt = now()
		},
	}
}
