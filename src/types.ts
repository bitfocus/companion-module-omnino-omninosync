import type { LogLevel } from '@companion-module/base'
import type { ShowState, StackView } from './state.js'
import type { ModuleConfig } from './config.js'

// What the core of the module (connection, state, routing, lifecycle) gives its surface: the actions, feedbacks,
// variables and presets.

export type LastResultStatus = 'ok' | 'warning' | 'refused' | 'not supported' | 'not sent' | 'no answer'
export interface LastResult {
	command: string // action label, e.g. "Cue Stack GO (Main)"
	status: LastResultStatus
	message: string
	code: string | null
	at: number // the monotonic clock (performance.now): the Last Command Refused window
}
export type LinkRole = 'main' | 'backup'
export type LinkStatus = 'not configured' | 'connecting' | 'connected' | 'offline' | 'passcode refused'
export interface LinkView {
	role: LinkRole
	status: LinkStatus
	online: boolean // authenticated and live
	inControl: boolean | null // from its last state; null = unknown/v1
	serverVersion: string
	lastStateAt: number | null
}
export interface UiStore {
	/**
	 * 0-based index of the first cue row on the page for this stack. With cueListFollowStandby, it moves to standby's
	 * page only when standby leaves the page shown, never within 3 s of a press on that stack (the cue under the
	 * operator's finger must not change), and not after movePage until movePage(…, 'standby').
	 */
	cuePageStart(stack: StackView): number
	/** Move the page by ±1 (clamped), or back to the standby page ('standby'); calls ctx.refresh(). */
	movePage(stackId: string, direction: 'next' | 'previous' | 'standby'): void
	/** A slot of this stack was pressed: the page does not follow standby for the next 3 s. */
	notePagePress(stackId: string): void
}
export interface View {
	readonly state: ShowState // routed link's last good state; emptyState() before one
	readonly online: boolean
	readonly configured: boolean
	readonly blinkOn: boolean // flips every 500 ms
	readonly now: number // the wall clock (Date.now), for lastStateAt and offlineSince
	readonly monotonicNow: number // the monotonic clock (performance.now), for LastResult.at
	readonly lastStateAt: number | null
	readonly offlineSince: number | null
	readonly lastResult: LastResult | null
	readonly links: readonly LinkView[]
	readonly controlling: LinkRole | null
	readonly conflict: boolean
	readonly cfg: ModuleConfig
}
export type StackTarget = 'global' | 'focus' | { stack: string } // stack = option value: an id, or a stored name
export type FocusOrStack = 'focus' | { stack: string }
export type GroupTarget = string // 'all' | group id | a stored group name
export type Mode = 'on' | 'off' | 'toggle'
export interface CommandsApi {
	go(target: StackTarget, label: string): Promise<void>
	stop(target: StackTarget, label: string): Promise<void>
	pause(target: StackTarget, label: string): Promise<void>
	resume(target: StackTarget, label: string): Promise<void>
	togglePause(target: StackTarget, label: string): Promise<void>
	next(target: StackTarget, label: string): Promise<void>
	previous(target: StackTarget, label: string): Promise<void>
	fire(target: StackTarget, position: number, label: string): Promise<void>
	fireCue(cueId: string, label: string): Promise<void>
	standby(target: FocusOrStack, position: number, label: string): Promise<void>
	standbyCue(cueId: string, label: string): Promise<void>
	reset(target: FocusOrStack, label: string): Promise<void>
	lock(stack: string, label: string): Promise<void>
	unlock(label: string): Promise<void>
	select(stack: string, label: string): Promise<void>
	moduleSet(module: string, mode: 'enable' | 'disable' | 'toggle', label: string): Promise<void>
	setGlobalBuffer(ms: number, label: string): Promise<void>
	setAutoDistribute(mode: Mode, label: string): Promise<void>
	setOperatorMenu(mode: Mode, passcode: 'keep' | 'on', label: string): Promise<void>
	setLevel(
		kind: 'volume' | 'brightness',
		group: GroupTarget,
		level: number,
		fade: number | null,
		label: string,
	): Promise<void>
	stepLevel(
		kind: 'volume' | 'brightness',
		group: GroupTarget,
		delta: number,
		fade: number | null,
		label: string,
	): Promise<void>
	mute(group: GroupTarget, mode: Mode, label: string): Promise<void>
	blackout(group: GroupTarget, fade: number, label: string): Promise<void>
	identify(group: GroupTarget, mode: Mode, label: string): Promise<void>
	/** Local refusal (bad option): records LastResult{status:'refused'}, logs warn, sends nothing. */
	refuse(label: string, message: string): void
	/** The server lacks what the press needs: records LastResult{status:'not supported'} ("… needs a newer …"). */
	unsupported(label: string): void
	/** No server online: records LastResult{status:'not sent'} ("Not connected …"), logs warn, sends nothing. */
	notSent(label: string): void
}
export interface ModuleContext {
	view(): View
	readonly commands: CommandsApi
	readonly ui: UiStore
	refresh(): void // recompute variables + checkFeedbacks()
	log(level: LogLevel, message: string): void
}
