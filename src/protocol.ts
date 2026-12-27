// The OmninoSync Control API on the wire (ws://<host>:<port>/control), as the server sends and accepts it: the messages,
// then the state. Pure types and constants: no Companion imports.
//
// An absent key and a JSON null mean the same thing, so every optional field is typed `?: T | null`. These types
// describe what a well-formed frame looks like; nothing received is trusted to match them until `parseState` (state.ts)
// has checked it.

/** Every command type the module sends, not counting `authenticate` and `ping`. */
export type CommandType =
	// v1: every server
	| 'globalGo'
	| 'globalStop'
	| 'globalPause'
	| 'globalResume'
	| 'globalNext'
	| 'globalPrevious'
	| 'globalFire'
	| 'stackGo'
	| 'stackStop'
	| 'stackPause'
	| 'stackResume'
	| 'stackNext'
	| 'stackPrevious'
	| 'stackFire'
	| 'focusGo'
	| 'focusStop'
	| 'focusPause'
	| 'focusResume'
	| 'focusNext'
	| 'focusPrevious'
	| 'focusFire'
	| 'lockTransport'
	| 'unlockTransport'
	| 'selectStack'
	| 'moduleEnable'
	| 'moduleDisable'
	| 'setGlobalBuffer'
	| 'setAutoDistribute'
	// v2
	| 'stackStandby'
	| 'focusStandby'
	| 'stackReset'
	| 'focusReset'
	| 'setVolume'
	| 'setBrightness'
	| 'stepVolume'
	| 'stepBrightness'
	| 'setMute'
	| 'blackout'
	| 'identify'
	| 'setOperatorMenu'

/** What an API v1 server (no `commands`, no `capabilities`) accepts. */
export const V1_COMMANDS: readonly CommandType[] = [
	'globalGo',
	'globalStop',
	'globalPause',
	'globalResume',
	'globalNext',
	'globalPrevious',
	'globalFire',
	'stackGo',
	'stackStop',
	'stackPause',
	'stackResume',
	'stackNext',
	'stackPrevious',
	'stackFire',
	'focusGo',
	'focusStop',
	'focusPause',
	'focusResume',
	'focusNext',
	'focusPrevious',
	'focusFire',
	'lockTransport',
	'unlockTransport',
	'selectStack',
	'moduleEnable',
	'moduleDisable',
	'setGlobalBuffer',
	'setAutoDistribute',
]

/**
 * The commands each capability implies. Used only when a v2 server's command list is missing (`parseState`): the
 * module then assumes `V1_COMMANDS` plus these, never an empty list.
 */
export const CAPABILITY_COMMANDS: Readonly<Record<string, readonly CommandType[]>> = {
	standby: ['stackStandby', 'focusStandby'],
	reset: ['stackReset', 'focusReset'],
	levels: ['setVolume', 'stepVolume', 'setMute', 'setBrightness', 'stepBrightness'],
	blackout: ['blackout'],
	identify: ['identify'],
	operatorMenu: ['setOperatorMenu'],
}

// ---------------------------------------------------------------------------------------------------------------
// Client → server. One shape for every command; the server ignores fields a command does not use.

export interface WireCommand {
	type: CommandType
	requestId?: string // decimal counter per link
	stackId?: string // stack UUID; sent together with `stack`
	stack?: string // stack's current name
	cueId?: string // cue UUID
	position?: number // 1-based cue row, an integer
	moduleId?: string
	module?: string
	groupId?: string // 'all' or a group UUID
	group?: string // group name (or 'all')
	level?: number // 0…1
	delta?: number // -1…1, not 0
	fade?: number // seconds
	ms?: number // integer milliseconds (setGlobalBuffer)
	enabled?: boolean
	passcodeProtected?: boolean // setOperatorMenu
}

// ---------------------------------------------------------------------------------------------------------------
// Server → client: handshake and replies

export interface WireAuthSuccess {
	type: 'authSuccess'
	apiVersion?: number | null // 2 on a v2 server
	serverVersion?: string | null
	role?: string | null // 'main' | 'backup'
	commands?: string[] | null
	capabilities?: string[] | null
}

export interface WireAuthFailed {
	type: 'authFailed'
	message: string
	code?: string | null // missingPasscode | invalidPasscode | rateLimited | noPasscode | passcodeChanged
	retryAfter?: number | null // seconds; rateLimited only
}

export interface WireCommandResult {
	type: 'commandResult'
	success: boolean
	message?: string | null
	command?: string | null // the request's type
	requestId?: string | null // echo of the request's requestId
	code?: string | null // set on every failure; on success only 'partial'
	warning?: string | null
}

export interface WireError {
	type: 'error'
	message: string
	requestId?: string | null
	code?: string | null // badMessage | authRequired | notAvailable
}

// ---------------------------------------------------------------------------------------------------------------
// Server → client: state

/** `cues[]` of a stack. */
export interface WireCue {
	id?: string | null
	position: number // 1-based
	name: string
	type: string // playback, image, audio, colour, stop, pause, resume, seek, volume, …
}

/** `stacks[]`: the cue stacks. */
export interface WireStack {
	id: string
	name: string
	currentCue?: string | null
	currentCueIndex?: number | null // 1-based
	standbyCue?: string | null
	standbyIndex?: number | null // 1-based
	nextCue?: string | null
	nextCueIndex?: number | null // 1-based
	videoTimeRemaining?: number | null // s, unrounded; frozen while paused
	waitTimeRemaining?: number | null // s
	playbackState: 'playing' | 'paused' | 'stopped'
	cues: WireCue[]
	// v2
	currentCueId?: string | null
	standbyCueId?: string | null
	nextCueId?: string | null
	runningCueIds?: string[] | null
	atEnd?: boolean | null
	cueCount?: number | null // before capping
	videoDuration?: number | null // s
	waitDuration?: number | null // s
	videoLoops?: boolean | null
	cuesTruncated?: boolean | null
}

/** `modules[]`: the event's modules. */
export interface WireModule {
	id: string
	name: string
	enabled: boolean
	available: boolean
	requiredLicence?: string | null // v2; the licence it needs, when not available
}

/** `system.peer`: the partner server. */
export interface WirePeer {
	role: 'backup' | 'main'
	connected: boolean
	syncStatus: 'synced' | 'syncing' | 'mainEmpty' | 'disconnected'
	lastSyncSecondsAgo?: number | null
	pendingContent?: number | null // backup only
}

/** `system`: the server itself, and who is in control. */
export interface WireSystem {
	licensesUsed: number
	licensesAvailable: number
	connectedDevices: number
	serverVersion: string
	// v2
	apiVersion?: number | null
	capabilities?: string[] | null
	role?: 'main' | 'backup' | null
	inControl?: boolean | null
	controlState?: string | null // main: inControl | yielded; backup: standby | takingControl | inControl | releasing
	controlEpoch?: number | null // 0 = never claimed
	notInControlReason?: string | null
	controlledBy?: string | null
	otherMainServer?: string | null
	peer?: WirePeer | null
	globalCueBufferMs?: number | null
	autoDistribute?: boolean | null
}

/** `transport`: the focus lock and the selected stack. */
export interface WireTransport {
	mode: 'locked' | 'following'
	target?: string | null // the locked stack's current name
	focusedStack?: string | null // the selected stack's current name
	// v2
	targetId?: string | null
	focusedStackId?: string | null
}

/** `groups[]`: the screen groups. */
export interface WireGroup {
	id: string
	name: string
	displayOrder: number
	colour?: string | null
	lockedStackId?: string | null
	lockedToModule: boolean
	volume?: number | null // 0…1
	brightness?: number | null // 0…1
	muted: boolean
	reportedVolume?: number | null // 0…1, mean of the connected screens' reports
	reportedBrightness?: number | null
	screens: number
	connected: number
	offline: number
	lowestBattery?: number | null // 0…1
	lowBattery: number
	identifying: number
	showing?: string | null // cue type
	blackout: boolean
}

/** `screens`: the totals over all screens. */
export interface WireScreens {
	total: number
	connected: number
	offline: number
	ungrouped: number
	lowestBattery?: number | null // 0…1
	lowestBatteryScreen?: string | null
	lowBattery: number
	criticalBattery: number
	identifying: number
	/**
	 * Every screen is muted as Mute All leaves it: at least one group with registered screens or one connected screen
	 * in no group; every group with registered screens muted; every connected screen in no group under a Companion
	 * mute. Absent from an older server.
	 */
	allMuted?: boolean
}

/** `distribution`: content on its way to the screens. receiving/waiting count screens; done/failed/total transfers. */
export interface WireDistribution {
	active: boolean
	files: number
	receiving: number
	waiting: number
	done: number
	failed: number
	total: number
	progress?: number | null // 0…1; absent when total is 0
	autoDistributeRunning: boolean
}

/** `operatorMenu`: the menu an operator can open on a screen. */
export interface WireOperatorMenu {
	enabled: boolean
	passcodeProtected: boolean
}

/** A `stateUpdate` frame. Each frame is complete; there are no deltas. */
export interface WireState {
	type: 'stateUpdate'
	stacks: WireStack[]
	modules: WireModule[]
	system: WireSystem
	transport: WireTransport
	// v2
	groups?: WireGroup[] | null
	screens?: WireScreens | null
	distribution?: WireDistribution | null
	operatorMenu?: WireOperatorMenu | null
}
