import { Regex, type SomeCompanionConfigField } from '@companion-module/base'

export interface ModuleConfig {
	host: string // trimmed; Regex.HOSTNAME-ish; '' = not configured
	port: number // default 8001
	backupHost: string // '' = no backup server
	backupPort: number // default 8001
	livenessSeconds: number // 3..30, default 5
	goGuardMs: number // 0..2000, default 0 (off)
	cueListPageSize: number // 1..32, default 8
	cueListFollowStandby: boolean // default true
	offlineText: string // default 'OFFLINE'
}

/** Kept in Companion's secrets store, not the config, so the passcodes are not sent to the web UI. */
export interface ModuleSecrets {
	passcode?: string
	backupPasscode?: string // '' or undefined = same as passcode
}

const DEFAULT_PORT = 8001
/** The ports the OmninoSync Dashboard accepts for Show Control. */
const MIN_PORT = 1024
const MAX_PORT = 65535
/** Regex.HOSTNAME, or nothing: the backup server is optional, and Companion checks an empty field against its regex too. */
const HOSTNAME_OR_EMPTY = Regex.HOSTNAME.replace('/^', '/^$|^')
const DEFAULTS: ModuleConfig = {
	host: '',
	port: DEFAULT_PORT,
	backupHost: '',
	backupPort: DEFAULT_PORT,
	livenessSeconds: 5,
	goGuardMs: 0,
	cueListPageSize: 8,
	cueListFollowStandby: true,
	offlineText: 'OFFLINE',
}

/**
 * The config with every field present and in range. A field is `undefined` on a connection made before the field
 * existed, and Companion does not fill in defaults, so the rest of the module reads the config only through this.
 */
export function normalizeConfig(raw: Partial<ModuleConfig> | undefined): ModuleConfig {
	const r: Partial<Record<keyof ModuleConfig, unknown>> = raw ?? {}
	return {
		host: text(r.host, DEFAULTS.host).trim(),
		port: whole(r.port, DEFAULTS.port, MIN_PORT, MAX_PORT),
		backupHost: text(r.backupHost, DEFAULTS.backupHost).trim(),
		backupPort: whole(r.backupPort, DEFAULTS.backupPort, MIN_PORT, MAX_PORT),
		livenessSeconds: whole(r.livenessSeconds, DEFAULTS.livenessSeconds, 3, 30),
		goGuardMs: whole(r.goGuardMs, DEFAULTS.goGuardMs, 0, 2000),
		cueListPageSize: whole(r.cueListPageSize, DEFAULTS.cueListPageSize, 1, 32),
		cueListFollowStandby:
			typeof r.cueListFollowStandby === 'boolean' ? r.cueListFollowStandby : DEFAULTS.cueListFollowStandby,
		offlineText: text(r.offlineText, DEFAULTS.offlineText),
	}
}

function text(value: unknown, fallback: string): string {
	return typeof value === 'string' ? value : fallback
}

/** A whole number in min..max. Missing or not a number → fallback; out of range → clamped. */
function whole(value: unknown, fallback: number, min: number, max: number): number {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
	if (!Number.isFinite(n)) return fallback
	return Math.min(max, Math.max(min, Math.round(n)))
}

/**
 * True when saving the config needs the links rebuilt: a server address, port or passcode changed. Every other
 * field (liveness, GO guard, cue-list pages, offline text) is applied live without dropping the connection. Expects
 * normalised configs. The backup's port and passcode count only while a backup server is set.
 */
export function connectionFieldsChanged(
	a: ModuleConfig,
	as: ModuleSecrets,
	b: ModuleConfig,
	bs: ModuleSecrets,
): boolean {
	if (a.host !== b.host || a.port !== b.port) return true
	if ((as?.passcode ?? '') !== (bs?.passcode ?? '')) return true
	if (a.backupHost !== b.backupHost) return true
	if (a.backupHost === '') return false
	return a.backupPort !== b.backupPort || backupPasscodeOf(as) !== backupPasscodeOf(bs)
}

/** The passcode the backup link sends: its own, or the main one when it has none. */
function backupPasscodeOf(secrets: ModuleSecrets | undefined): string {
	const own = secrets?.backupPasscode ?? ''
	return own !== '' ? own : (secrets?.passcode ?? '')
}

export function getConfigFields(): SomeCompanionConfigField[] {
	return [
		{
			type: 'static-text',
			id: 'info',
			label: 'Before you start',
			width: 12,
			value:
				'In the OmninoSync Dashboard, open Settings > Show Control, turn on Companion API and set a passcode. ' +
				'The connection is not encrypted, so keep Companion on the show-control network.',
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'Server IP',
			width: 8,
			default: '',
			regex: Regex.HOSTNAME,
			tooltip:
				"The OmninoSync server's address on the show-control network (the interface chosen in Dashboard > Settings > Show Control)",
		},
		{
			type: 'number',
			id: 'port',
			label: 'WebSocket Port',
			width: 4,
			default: DEFAULT_PORT,
			min: MIN_PORT,
			max: MAX_PORT,
			tooltip: 'The WebSocket port in Dashboard > Settings > Show Control (default 8001)',
		},
		{
			type: 'secret-text',
			id: 'passcode',
			label: 'Passcode',
			width: 12,
			default: '',
			tooltip: 'The Companion passcode set in Dashboard > Settings > Show Control',
		},
		{
			type: 'static-text',
			id: 'backupInfo',
			label: 'Backup server (optional)',
			width: 12,
			value:
				'If you run a backup OmninoSync server, enter it here. Companion connects to both and sends show ' +
				'commands only to the server in control.',
		},
		{
			type: 'textinput',
			id: 'backupHost',
			label: 'Backup server IP',
			width: 8,
			default: '',
			regex: HOSTNAME_OR_EMPTY,
			tooltip: "The backup server's address on the show-control network. Leave empty with no backup server.",
		},
		{
			type: 'number',
			id: 'backupPort',
			label: 'Backup WebSocket Port',
			width: 4,
			default: DEFAULT_PORT,
			min: MIN_PORT,
			max: MAX_PORT,
			tooltip: "The WebSocket port in the backup server's Dashboard > Settings > Show Control (default 8001)",
		},
		{
			type: 'secret-text',
			id: 'backupPasscode',
			label: 'Backup passcode',
			width: 12,
			default: '',
			tooltip: "The backup server's Companion passcode. Leave empty when it is the same as the primary server's.",
		},
		{
			type: 'number',
			id: 'livenessSeconds',
			label: 'Offline after (seconds without state)',
			width: 6,
			default: DEFAULTS.livenessSeconds,
			min: 3,
			max: 30,
			step: 1,
			tooltip:
				'The server sends its state every second. With none for this long, the connection counts as lost and ' +
				'the buttons show the offline display.',
		},
		{
			type: 'number',
			id: 'goGuardMs',
			label: 'GO guard (ms, 0 = off)',
			width: 6,
			default: DEFAULTS.goGuardMs,
			min: 0,
			max: 2000,
			step: 50,
			tooltip:
				'Ignore a second GO, FIRE or Go Cue on the same cue stack within this time, and any GO this close to a ' +
				'Global GO. 0 turns the guard off.',
		},
		{
			type: 'number',
			id: 'cueListPageSize',
			label: 'Cue list page size',
			width: 6,
			default: DEFAULTS.cueListPageSize,
			min: 1,
			max: 32,
			step: 1,
			tooltip: 'How many cue-list slot buttons make one page',
		},
		{
			type: 'checkbox',
			id: 'cueListFollowStandby',
			label: 'Cue list pages follow standby',
			width: 6,
			default: DEFAULTS.cueListFollowStandby,
			tooltip: 'Turn to the page with the standby cue when standby moves off the page shown',
		},
		{
			type: 'textinput',
			id: 'offlineText',
			label: 'Offline text',
			width: 6,
			default: DEFAULTS.offlineText,
			tooltip: 'Shown instead of cue names while the connection to OmninoSync is lost',
		},
	]
}
