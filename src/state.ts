// The show as the module sees it: views built from a server's `stateUpdate` (protocol.ts), and pure helpers over
// them. No Companion imports.
import {
	CAPABILITY_COMMANDS,
	V1_COMMANDS,
	type WireDistribution,
	type WireOperatorMenu,
	type WireScreens,
} from './protocol.js'

export interface CueView {
	id: string | null
	position: number
	name: string
	type: string
	label: string // "Q3: Keynote"
}
export interface StackView {
	id: string
	name: string
	key: string // unique variable key
	label: string // unique display label (uniqueLabels)
	currentCue: string | null
	currentCueIndex: number | null
	currentCueId: string | null
	standbyCue: string | null
	standbyIndex: number | null
	standbyCueId: string | null
	nextCue: string | null
	nextCueIndex: number | null
	nextCueId: string | null
	runningCueIds: readonly string[]
	atEnd: boolean
	cueCount: number
	cuesTruncated: boolean
	videoTimeRemaining: number | null
	videoDuration: number | null
	videoLoops: boolean
	waitTimeRemaining: number | null
	waitDuration: number | null
	playbackState: 'playing' | 'paused' | 'stopped'
	cues: readonly CueView[]
}
export interface ModuleView {
	id: string
	name: string
	key: string
	label: string
	enabled: boolean
	available: boolean
	requiredLicence: string | null
}
export interface GroupView {
	id: string
	name: string
	key: string
	label: string
	colour: string | null
	lockedStackId: string | null
	lockedToModule: boolean
	volume: number | null
	brightness: number | null
	muted: boolean
	reportedVolume: number | null // screens' own reports; fallback after a restart or failover
	reportedBrightness: number | null
	screens: number
	connected: number
	offline: number
	lowestBattery: number | null
	lowBattery: number
	identifying: number
	showing: string | null
	blackout: boolean
}
export interface SystemView {
	licensesUsed: number
	licensesAvailable: number
	connectedDevices: number
	serverVersion: string
	apiVersion: number // 1 when absent
	role: 'main' | 'backup' | null
	inControl: boolean | null
	controlState: string | null
	controlEpoch: number | null // when two servers claim control, the higher one has it; null when absent
	notInControlReason: string | null
	controlledBy: string | null
	otherMainServer: string | null
	peer: { role: string; connected: boolean; syncStatus: string; lastSyncSecondsAgo: number | null } | null
	globalCueBufferMs: number | null
	autoDistribute: boolean | null
}
export interface TransportView {
	mode: 'locked' | 'following'
	lockedStackId: string | null
	lockedStack: string | null
	selectedStackId: string | null
	selectedStack: string | null
}
export interface ShowState {
	stacks: readonly StackView[]
	modules: readonly ModuleView[]
	groups: readonly GroupView[]
	/** Whether the server lists its modules, its groups, at all. One an older server does not list is not gone. */
	modulesKnown: boolean
	groupsKnown: boolean
	screens: WireScreens | null
	distribution: WireDistribution | null
	operatorMenu: WireOperatorMenu | null
	system: SystemView
	transport: TransportView
	commands: ReadonlySet<string>
	capabilities: ReadonlySet<string>
}

/** The state before any server has sent one: no stacks; commands = V1_COMMANDS; capabilities empty; apiVersion 1. */
export function emptyState(): ShowState {
	return {
		stacks: [],
		modules: [],
		groups: [],
		modulesKnown: false,
		groupsKnown: false,
		screens: null,
		distribution: null,
		operatorMenu: null,
		system: {
			licensesUsed: 0,
			licensesAvailable: 0,
			connectedDevices: 0,
			serverVersion: '',
			apiVersion: 1,
			role: null,
			inControl: null,
			controlState: null,
			controlEpoch: null,
			notInControlReason: null,
			controlledBy: null,
			otherMainServer: null,
			peer: null,
			globalCueBufferMs: null,
			autoDistribute: null,
		},
		transport: {
			mode: 'following',
			lockedStackId: null,
			lockedStack: null,
			selectedStackId: null,
			selectedStack: null,
		},
		commands: new Set<string>(V1_COMMANDS),
		capabilities: new Set<string>(),
	}
}

/** What `authSuccess` said about the server, for `parseState`. Null before it, or from a v1 server. */
export type Handshake = { commands?: string[]; capabilities?: string[] } | null

/**
 * Checks a received frame and builds the views. A frame that fails is rejected with a reason, and the caller
 * keeps its previous state. `handshake` is what `authSuccess` said (null before it, or from a v1 server).
 *
 * An accepted frame can still have had parts left out (a stack with no id, a cue with no position): each is named in
 * `notes`, so the link can log it. Nothing in a frame is trusted: numbers that are not finite become null, strings
 * that are not strings become null, and an unknown `playbackState` is `'stopped'`.
 */
export function parseState(
	raw: unknown,
	handshake: Handshake,
): { ok: true; state: ShowState; notes: readonly string[] } | { ok: false; reason: string } {
	if (!isRecord(raw)) return { ok: false, reason: 'the frame is not a JSON object' }
	if (raw.type !== 'stateUpdate') return { ok: false, reason: 'the frame is not a stateUpdate' }
	if (!Array.isArray(raw.stacks)) return { ok: false, reason: 'the state has no list of cue stacks' }

	const notes: string[] = []
	const systemRaw = isRecord(raw.system) ? raw.system : {}
	if (!isRecord(raw.system)) notes.push('the state has no system section')
	const transportRaw = isRecord(raw.transport) ? raw.transport : {}

	const stacks = withKeysAndLabels(parseItems(raw.stacks, 'cue stack', notes, parseStack))
	const modules = withKeysAndLabels(
		Array.isArray(raw.modules) ? parseItems(raw.modules, 'module', notes, parseModule) : [],
	)
	const groups = withKeysAndLabels(
		Array.isArray(raw.groups) ? parseItems(raw.groups, 'screen group', notes, parseGroup) : [],
	)

	const system = parseSystem(systemRaw)
	const capabilityList = stringList(handshake?.capabilities) ?? stringList(systemRaw.capabilities) ?? []
	const capabilities = new Set<string>(capabilityList)
	const handshakeCommands = stringList(handshake?.commands)
	const commands = new Set<string>(handshakeCommands ?? V1_COMMANDS)
	if (handshakeCommands === null || handshakeCommands.length === 0) {
		// A lost or missing command list must never make the module refuse a GO: v1 plus what the capabilities imply.
		for (const c of V1_COMMANDS) commands.add(c)
		for (const cap of capabilities) for (const c of CAPABILITY_COMMANDS[cap] ?? []) commands.add(c)
	}

	return {
		ok: true,
		notes,
		state: {
			stacks,
			modules,
			groups,
			modulesKnown: Array.isArray(raw.modules),
			groupsKnown: Array.isArray(raw.groups),
			screens: isRecord(raw.screens) ? parseScreens(raw.screens) : null,
			distribution: isRecord(raw.distribution) ? parseDistribution(raw.distribution) : null,
			operatorMenu: isRecord(raw.operatorMenu)
				? {
						enabled: raw.operatorMenu.enabled === true,
						passcodeProtected: raw.operatorMenu.passcodeProtected === true,
					}
				: null,
			system,
			transport: parseTransport(transportRaw),
			commands,
			capabilities,
		},
	}
}

type Unkeyed<T> = Omit<T, 'key' | 'label'>
type Raw = Record<string, unknown>

function isRecord(v: unknown): v is Raw {
	return typeof v === 'object' && v !== null && !Array.isArray(v)
}
/** A finite number, else null (JSON's 1e999 parses as Infinity). */
function num(v: unknown): number | null {
	return typeof v === 'number' && Number.isFinite(v) ? v : null
}
function count(v: unknown): number {
	return num(v) ?? 0
}
function str(v: unknown): string | null {
	return typeof v === 'string' ? v : null
}
function bool(v: unknown): boolean | null {
	return typeof v === 'boolean' ? v : null
}
function stringList(v: unknown): string[] | null {
	return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null
}

/** Items need a string id and name; one without, or one repeating an id, is left out and named in `notes`. */
function parseItems<T extends { id: string; name: string }>(
	list: readonly unknown[],
	what: string,
	notes: string[],
	parse: (raw: Raw, notes: string[]) => T,
): T[] {
	const out: T[] = []
	const ids = new Set<string>()
	list.forEach((item, i) => {
		if (!isRecord(item) || typeof item.id !== 'string' || item.id === '' || typeof item.name !== 'string') {
			notes.push(`${what} ${i + 1} has no id or name, so it was left out`)
			return
		}
		if (ids.has(item.id)) {
			notes.push(`${what} ${i + 1} repeats the id of another ${what}, so it was left out`)
			return
		}
		ids.add(item.id)
		out.push(parse(item, notes))
	})
	return out
}

/** A name as the pickers and the buttons show it. */
export function shownName(name: string): string {
	return name === '' ? '(no name)' : name
}

/** Adds the unique variable key (uniqueKeys) and display label (uniqueLabels) to each item. */
function withKeysAndLabels<T extends { id: string; name: string }>(items: T[]): (T & { key: string; label: string })[] {
	const keys = uniqueKeys(items)
	const labels = uniqueLabels(items)
	return items.map((item) => ({ ...item, key: keys.get(item.id) ?? '', label: labels.get(item.id) ?? '' }))
}

function parseStack(r: Raw, notes: string[]): Unkeyed<StackView> {
	const name = r.name as string
	const cues: CueView[] = []
	if (Array.isArray(r.cues)) {
		let dropped = false
		for (const c of r.cues) {
			const position = isRecord(c) ? num(c.position) : null
			if (!isRecord(c) || position === null || typeof c.name !== 'string') {
				dropped = true
				continue
			}
			cues.push({
				id: str(c.id),
				position,
				name: c.name,
				type: str(c.type) ?? '',
				label: `Q${position}: ${c.name}`,
			})
		}
		if (dropped) notes.push(`a cue of '${name}' has no position or name, so it was left out`)
	}
	const standbyIndex = num(r.standbyIndex)
	const cueCount = num(r.cueCount) ?? cues.length
	const playbackState = r.playbackState === 'playing' || r.playbackState === 'paused' ? r.playbackState : 'stopped'
	return {
		id: r.id as string,
		name,
		currentCue: str(r.currentCue),
		currentCueIndex: num(r.currentCueIndex),
		currentCueId: str(r.currentCueId),
		standbyCue: str(r.standbyCue),
		standbyIndex,
		standbyCueId: str(r.standbyCueId),
		nextCue: str(r.nextCue),
		nextCueIndex: num(r.nextCueIndex),
		nextCueId: str(r.nextCueId),
		runningCueIds: stringList(r.runningCueIds) ?? [],
		// A v1 server has no atEnd: at the end of a cue list it sends no standby cue.
		atEnd: bool(r.atEnd) ?? (standbyIndex === null && cueCount > 0),
		cueCount,
		cuesTruncated: r.cuesTruncated === true,
		videoTimeRemaining: num(r.videoTimeRemaining),
		videoDuration: num(r.videoDuration),
		videoLoops: r.videoLoops === true,
		waitTimeRemaining: num(r.waitTimeRemaining),
		waitDuration: num(r.waitDuration),
		playbackState,
		cues,
	}
}

function parseModule(r: Raw): Unkeyed<ModuleView> {
	return {
		id: r.id as string,
		name: r.name as string,
		enabled: r.enabled === true,
		available: bool(r.available) ?? true,
		requiredLicence: str(r.requiredLicence),
	}
}

function parseGroup(r: Raw): Unkeyed<GroupView> {
	return {
		id: r.id as string,
		name: r.name as string,
		colour: str(r.colour),
		lockedStackId: str(r.lockedStackId),
		lockedToModule: r.lockedToModule === true,
		volume: num(r.volume),
		brightness: num(r.brightness),
		muted: r.muted === true,
		reportedVolume: num(r.reportedVolume),
		reportedBrightness: num(r.reportedBrightness),
		screens: count(r.screens),
		connected: count(r.connected),
		offline: count(r.offline),
		lowestBattery: num(r.lowestBattery),
		lowBattery: count(r.lowBattery),
		identifying: count(r.identifying),
		showing: str(r.showing),
		blackout: r.blackout === true,
	}
}

function parseSystem(r: Raw): SystemView {
	const peer = isRecord(r.peer) ? r.peer : null
	return {
		licensesUsed: count(r.licensesUsed),
		licensesAvailable: count(r.licensesAvailable),
		connectedDevices: count(r.connectedDevices),
		serverVersion: str(r.serverVersion) ?? '',
		apiVersion: num(r.apiVersion) ?? 1,
		role: r.role === 'main' || r.role === 'backup' ? r.role : null,
		inControl: bool(r.inControl),
		controlState: str(r.controlState),
		controlEpoch: num(r.controlEpoch),
		notInControlReason: str(r.notInControlReason),
		controlledBy: str(r.controlledBy),
		otherMainServer: str(r.otherMainServer),
		peer:
			peer === null
				? null
				: {
						role: str(peer.role) ?? '',
						connected: peer.connected === true,
						syncStatus: str(peer.syncStatus) ?? '',
						lastSyncSecondsAgo: num(peer.lastSyncSecondsAgo),
					},
		globalCueBufferMs: num(r.globalCueBufferMs),
		autoDistribute: bool(r.autoDistribute),
	}
}

function parseTransport(r: Raw): TransportView {
	const locked = r.mode === 'locked'
	return {
		mode: locked ? 'locked' : 'following',
		lockedStackId: locked ? str(r.targetId) : null,
		lockedStack: locked ? str(r.target) : null,
		selectedStackId: str(r.focusedStackId),
		selectedStack: str(r.focusedStack),
	}
}

function parseScreens(r: Raw): WireScreens {
	return {
		total: count(r.total),
		connected: count(r.connected),
		offline: count(r.offline),
		ungrouped: count(r.ungrouped),
		lowestBattery: num(r.lowestBattery),
		lowestBatteryScreen: str(r.lowestBatteryScreen),
		lowBattery: count(r.lowBattery),
		criticalBattery: count(r.criticalBattery),
		identifying: count(r.identifying),
		...(typeof r.allMuted === 'boolean' ? { allMuted: r.allMuted } : {}),
	}
}

function parseDistribution(r: Raw): WireDistribution {
	return {
		active: r.active === true,
		files: count(r.files),
		receiving: count(r.receiving),
		waiting: count(r.waiting),
		done: count(r.done),
		failed: count(r.failed),
		total: count(r.total),
		progress: num(r.progress),
		autoDistributeRunning: r.autoDistributeRunning === true,
	}
}

/**
 * The item an option value names: its id first, then its exact name. A name is used only when exactly one item has it:
 * of two stacks with one name neither is guessed, so the caller sends the name and the server answers
 * `ambiguousStack`. Null for an empty value.
 */
function findByRef<T extends { id: string; name: string }>(
	items: readonly T[],
	ref: string | null | undefined,
): T | null {
	if (typeof ref !== 'string' || ref === '') return null
	const byId = items.find((item) => item.id === ref)
	if (byId) return byId
	return findByName(items, ref)
}

function findByName<T extends { name: string }>(items: readonly T[], name: string): T | null {
	const named = items.filter((item) => item.name === name)
	return named.length === 1 ? named[0] : null
}

/** id first, then exact name */
export function findStack(state: ShowState, ref: string | null | undefined): StackView | null {
	return findByRef(state.stacks, ref)
}

/** The cue with this id, and the stack it is in. */
export function findCue(state: ShowState, cueId: string): { stack: StackView; cue: CueView } | null {
	if (typeof cueId !== 'string' || cueId === '') return null
	for (const stack of state.stacks) {
		const cue = stack.cues.find((c) => c.id !== null && c.id === cueId)
		if (cue) return { stack, cue }
	}
	return null
}

/** id first, then name; 'all' (every screen) → null */
export function findGroup(state: ShowState, ref: string | null | undefined): GroupView | null {
	if (ref === 'all') return null
	return findByRef(state.groups, ref)
}

/** id first, then name */
export function findModule(state: ShowState, ref: string | null | undefined): ModuleView | null {
	return findByRef(state.modules, ref)
}

/**
 * All screens are muted, as Mute All leaves them: the server's `screens.allMuted`. An older server does not send it:
 * then every group with screens is muted (a group with none is never muted by the server, and counts for nothing),
 * and there is at least one.
 */
export function allScreensMuted(state: ShowState): boolean {
	const reported = state.screens?.allMuted
	if (typeof reported === 'boolean') return reported
	const withScreens = state.groups.filter((g) => g.screens > 0)
	return withScreens.length > 0 && withScreens.every((g) => g.muted)
}

/**
 * The stack the Focus commands drive, as the server works it out: the locked stack when focus is locked,
 * otherwise the selected one; each by id, then by name. Null when neither is set or it is not in the show.
 */
export function focusTarget(state: ShowState): StackView | null {
	const t = state.transport
	if (t.mode === 'locked' && (t.lockedStackId !== null || t.lockedStack !== null)) {
		return resolveFocusEntry(state, t.lockedStackId, t.lockedStack)
	}
	return resolveFocusEntry(state, t.selectedStackId, t.selectedStack)
}

function resolveFocusEntry(state: ShowState, id: string | null, name: string | null): StackView | null {
	if (id !== null) {
		const byId = state.stacks.find((s) => s.id === id)
		if (byId) return byId
	}
	return name !== null ? findByName(state.stacks, name) : null
}

/** The lower-case hex digits of an id (a UUID's dashes dropped). */
function idHex(id: string): string {
	const hex = id.toLowerCase().replace(/[^0-9a-f]/g, '')
	return hex !== '' ? hex : id.replace(/[^A-Za-z0-9]/g, '_').toLowerCase()
}

/**
 * A unique variable key per item (id → key); the same function keys stacks, groups and modules.
 *
 * A key may disappear, but it never moves to another item: nothing depends on list order.
 * - base = the name with every character other than A-Z, a-z, 0-9 replaced by `_`; a name with none of them gives
 *   `id_<first 8 hex of the id>`;
 * - a base used by exactly one item is its key;
 * - when several items share a base, every one of them gets `<base>_<first 6 hex of its id>`;
 * - a key built that way that still equals another item's key (a stack literally named `Lobby _ Bar 8f2a1c`) makes
 *   both use `<base>_<all hex of the id>`.
 */
export function uniqueKeys(items: readonly { id: string; name: string }[]): Map<string, string> {
	const bases = new Map<string, string>()
	const uses = new Map<string, number>()
	for (const item of items) {
		const base = /[A-Za-z0-9]/.test(item.name)
			? item.name.replace(/[^A-Za-z0-9]/g, '_')
			: `id_${idHex(item.id).slice(0, 8)}`
		bases.set(item.id, base)
		uses.set(base, (uses.get(base) ?? 0) + 1)
	}

	const keys = new Map<string, string>()
	for (const item of items) {
		const base = bases.get(item.id) ?? ''
		keys.set(item.id, (uses.get(base) ?? 0) > 1 ? `${base}_${idHex(item.id).slice(0, 6)}` : base)
	}

	const keyUses = new Map<string, number>()
	for (const key of keys.values()) keyUses.set(key, (keyUses.get(key) ?? 0) + 1)
	for (const item of items) {
		const key = keys.get(item.id) ?? ''
		if ((keyUses.get(key) ?? 0) > 1) keys.set(item.id, `${bases.get(item.id) ?? ''}_${idHex(item.id)}`)
	}
	return keys
}

/**
 * A unique display label per item (id → label), for the pickers, the presets and the buttons.
 *
 * Like a key, a label may change, but it never moves to another item: nothing depends on list order.
 * - a name only one item has is its label;
 * - when several items have one name, every one of them gets the start of its id as well, as its key does:
 *   `Main (8f2a1c)`. A name that looks the same on a button is the same name here;
 * - so does an item whose name reads like the label another one gets that way: a button made while there were two of a
 *   name still shows it;
 * - labels that are equal even then (two ids that start alike) get all of the id.
 */
function uniqueLabels(items: readonly { id: string; name: string }[]): Map<string, string> {
	const look = (text: string): string => text.normalize('NFC').replace(/\s+/g, ' ').trim()
	const withId = (item: { id: string; name: string }, digits?: number): string =>
		`${shownName(item.name)} (${idHex(item.id).slice(0, digits)})`
	const countLooks = (texts: Iterable<string>): Map<string, number> => {
		const uses = new Map<string, number>()
		for (const text of texts) uses.set(look(text), (uses.get(look(text)) ?? 0) + 1)
		return uses
	}

	const names = countLooks(items.map((item) => shownName(item.name)))
	const longNames = countLooks(items.map((item) => withId(item, 6)))
	const labels = new Map<string, string>()
	for (const item of items) {
		const name = shownName(item.name)
		const own = names.get(look(name)) === 1 && !longNames.has(look(name))
		labels.set(item.id, own ? name : withId(item, 6))
	}

	const uses = countLooks(labels.values())
	for (const item of items) if ((uses.get(look(labels.get(item.id) ?? '')) ?? 0) > 1) labels.set(item.id, withId(item))
	return labels
}

/**
 * Changes when the dropdowns, variable list or presets must be rebuilt: the ids, names, keys and labels of the stacks,
 * modules and groups; the modules' availability and required licence; the server's commands and capabilities; the page
 * size. A countdown tick or a cue moving to standby leaves it unchanged.
 */
export function structureKey(state: ShowState, pageSize: number): string {
	return JSON.stringify([
		state.stacks.map((s) => [s.id, s.name, s.key, s.label]),
		state.modules.map((m) => [m.id, m.name, m.key, m.label, m.available, m.requiredLicence]),
		state.groups.map((g) => [g.id, g.name, g.key, g.label]),
		[...state.commands].sort(),
		[...state.capabilities].sort(),
		pageSize,
	])
}

/** Changes when any stack's cue list changes: ids, positions, names, types, or whether the server left some out. */
export function cuesKey(state: ShowState): string {
	return JSON.stringify(
		state.stacks.map((s) => [s.id, s.cuesTruncated, s.cues.map((c) => [c.id, c.position, c.name, c.type])]),
	)
}

/** A countdown rounded up, so 00:00 means finished; "--:--" for null; H:MM:SS from one hour. */
export function formatCountdown(seconds: number | null): string {
	if (seconds === null || !Number.isFinite(seconds)) return '--:--'
	const total = Math.max(0, Math.ceil(seconds))
	const h = Math.floor(total / 3600)
	const m = Math.floor((total % 3600) / 60)
	const s = String(total % 60).padStart(2, '0')
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${String(m).padStart(2, '0')}:${s}`
}
