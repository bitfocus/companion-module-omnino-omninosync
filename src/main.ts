import {
	InstanceBase,
	InstanceStatus,
	runEntrypoint,
	type CompanionVariableValues,
	type SomeCompanionConfigField,
} from '@companion-module/base'
import {
	connectionFieldsChanged,
	getConfigFields,
	normalizeConfig,
	type ModuleConfig,
	type ModuleSecrets,
} from './config.js'
import { ConnectionManager } from './connection-manager.js'
import { createCommands, type Commands } from './commands.js'
import { createUiStore } from './ui-store.js'
import { cuesKey, structureKey, type ShowState } from './state.js'
import type { ModuleContext, View } from './types.js'
import { getActionDefinitions } from './actions.js'
import { FLASHING_FEEDBACK_IDS, getFeedbackDefinitions } from './feedbacks.js'
import { computeVariableValues, getVariableDefinitions } from './variables.js'
import { getPresetDefinitions } from './presets.js'
import { UpgradeScripts } from './upgrades.js'

const BLINK_INTERVAL_MS = 500
const VARIABLE_INTERVAL_MS = 1000
/** The feedbacks that read the last result. */
const LAST_RESULT_FEEDBACK_IDS = ['last_command_refused']

/**
 * The clock for every duration (GO guard, liveness, cue-list page hold, the Last Command Refused window): a step of
 * the system clock moves none.
 */
const monotonic = (): number => performance.now()

/** Companion's status for the connection, the first rule that applies. */
export function connectionStatus(
	cfg: ModuleConfig,
	secrets: ModuleSecrets,
	manager: ConnectionManager,
): { status: InstanceStatus; message: string | null } {
	if (cfg.host === '') return { status: InstanceStatus.BadConfig, message: 'Enter the server IP, port and passcode' }
	// No link is built without one: an empty passcode would only be refused (and counted) by the server.
	if (!secrets?.passcode) return { status: InstanceStatus.BadConfig, message: 'Enter the passcode' }
	const main = manager.link('main')
	const backup = manager.link('backup')
	const routed = manager.routed
	// A passcode fault comes before "not in control": only a person can mend it, by saving the right passcode.
	if (main?.authFailure) {
		const toBackup = routed !== null && routed === backup && routed.online ? '; commands go to the backup' : ''
		return { status: InstanceStatus.AuthenticationFailure, message: `Primary server refused the passcode${toBackup}` }
	}
	if (backup?.authFailure) {
		return { status: InstanceStatus.AuthenticationFailure, message: 'Backup server refused the passcode' }
	}
	if (manager.conflict) return { status: InstanceStatus.UnknownWarning, message: 'Two servers say they are in control' }
	if (routed !== null && routed.online) {
		return routed.inControl === true
			? { status: InstanceStatus.Ok, message: null }
			: { status: InstanceStatus.UnknownWarning, message: 'Connected, but this server is not in control' }
	}
	if (main === null || main.status === 'connecting') return { status: InstanceStatus.Connecting, message: null }
	return { status: InstanceStatus.ConnectionFailure, message: main.statusMessage || null }
}

export class OmninoSyncModule extends InstanceBase<ModuleConfig, ModuleSecrets> {
	private cfg: ModuleConfig = normalizeConfig(undefined)
	private secrets: ModuleSecrets = {}
	private configured = false
	private blinkOn = true
	private blinkTimer: ReturnType<typeof setInterval> | null = null
	private variableTimer: ReturnType<typeof setInterval> | null = null
	private destroyed = false

	private lastStatus = ''
	private shownState: ShowState | null = null
	private shownStructure = ''
	private shownCues = ''
	private sentValues: CompanionVariableValues = {}

	private readonly manager: ConnectionManager = new ConnectionManager({
		log: (level, message) => this.log(level, message),
		changed: () => this.onChange(),
		livenessSeconds: () => this.cfg.livenessSeconds,
		monotonic,
	})
	private readonly commands: Commands = createCommands({
		manager: this.manager,
		cfg: () => this.cfg,
		log: (level, message) => this.log(level, message),
		recorded: () => this.onRecorded(),
		now: monotonic,
	})
	private readonly ctx: ModuleContext = {
		view: () => this.view(),
		commands: this.commands,
		ui: createUiStore(
			() => this.cfg,
			() => this.refresh(),
			monotonic,
		),
		refresh: () => this.refresh(),
		log: (level, message) => this.log(level, message),
	}

	async init(config: ModuleConfig, _isFirstInit: boolean, secrets: ModuleSecrets): Promise<void> {
		this.blinkTimer = setInterval(() => this.blink(), BLINK_INTERVAL_MS)
		this.variableTimer = setInterval(() => this.tick(), VARIABLE_INTERVAL_MS)
		await this.configUpdated(config, secrets)
	}

	async configUpdated(config: ModuleConfig, secrets: ModuleSecrets): Promise<void> {
		if (this.destroyed) return
		const previous = this.cfg
		const previousSecrets = this.secrets
		this.cfg = normalizeConfig(config)
		this.secrets = { passcode: secrets?.passcode ?? '', backupPasscode: secrets?.backupPasscode ?? '' }
		const reconnect = !this.configured || connectionFieldsChanged(previous, previousSecrets, this.cfg, this.secrets)
		this.configured = true
		if (reconnect) {
			// Only a changed address, port or passcode drops a connection, and only that server's.
			this.manager.configure(this.cfg, this.secrets)
		} else {
			// A save retries a link stopped by a passcode refusal.
			this.manager.retryRefused()
		}
		// Liveness, GO guard and the page settings are read live; a new page size changes the definitions.
		this.onChange()
	}

	getConfigFields(): SomeCompanionConfigField[] {
		return getConfigFields()
	}

	async destroy(): Promise<void> {
		this.destroyed = true
		if (this.blinkTimer !== null) clearInterval(this.blinkTimer)
		if (this.variableTimer !== null) clearInterval(this.variableTimer)
		this.blinkTimer = null
		this.variableTimer = null
		this.commands.destroy()
		this.manager.destroy()
	}

	private view(): View {
		return {
			state: this.manager.state,
			online: this.manager.online,
			configured: this.cfg.host !== '' && !!this.secrets.passcode,
			blinkOn: this.blinkOn,
			now: Date.now(),
			monotonicNow: monotonic(),
			lastStateAt: this.manager.lastStateAt,
			offlineSince: this.manager.offlineSince,
			lastResult: this.commands.lastResult,
			links: this.manager.linkViews(),
			controlling: this.manager.controlling,
			conflict: this.manager.conflict,
			cfg: this.cfg,
		}
	}

	/** A link's status, the routing or the shown state changed, or the config was saved. */
	private onChange(): void {
		if (this.destroyed) return
		this.applyStatus()
		const state = this.manager.state
		const structure = structureKey(state, this.cfg.cueListPageSize)
		if (structure !== this.shownStructure) {
			this.shownStructure = structure
			this.shownCues = cuesKey(state)
			this.setDefinitions('all')
		} else if (state !== this.shownState) {
			const cues = cuesKey(state)
			if (cues !== this.shownCues) {
				this.shownCues = cues
				this.setDefinitions('cues')
			}
		}
		this.shownState = state
		this.refresh()
	}

	/** 'cues': only a cue list changed. The cue pickers of the actions and feedbacks and the cue presets hold cue names. */
	private setDefinitions(which: 'all' | 'cues'): void {
		this.setActionDefinitions(getActionDefinitions(this.ctx))
		this.setFeedbackDefinitions(getFeedbackDefinitions(this.ctx))
		if (which === 'all') {
			this.setVariableDefinitions(getVariableDefinitions(this.ctx))
			this.sentValues = {} // a variable defined again has no value until it is set again
		}
		this.setPresetDefinitions(getPresetDefinitions(this.ctx))
	}

	private applyStatus(): void {
		const { status, message } = connectionStatus(this.cfg, this.secrets, this.manager)
		const key = `${status}\u0000${message ?? ''}`
		if (key === this.lastStatus) return
		this.lastStatus = key
		this.updateStatus(status, message)
	}

	private refresh(): void {
		if (this.destroyed) return
		this.updateVariables()
		this.checkFeedbacks()
	}

	/** A command result was recorded: only the last-result variables and feedbacks can have changed. */
	private onRecorded(): void {
		if (this.destroyed) return
		this.updateVariables()
		this.checkFeedbacks(...LAST_RESULT_FEEDBACK_IDS)
	}

	/** Sends only the values that changed since the last call. */
	private updateVariables(): void {
		if (this.destroyed) return
		const values = computeVariableValues(this.ctx)
		const changed: CompanionVariableValues = {}
		let any = false
		for (const [id, value] of Object.entries(values)) {
			if (this.sentValues[id] !== value) {
				changed[id] = value
				this.sentValues[id] = value
				any = true
			}
		}
		if (any) this.setVariableValues(changed)
	}

	/**
	 * Every second: the variables (seconds_since_update, the offline display). While no state arrives, the feedbacks
	 * too, so time-limited ones (Last Command Refused) still go out.
	 */
	private tick(): void {
		if (this.destroyed) return
		this.updateVariables()
		if (!this.manager.online) this.checkFeedbacks()
	}

	private blink(): void {
		this.blinkOn = !this.blinkOn
		if (FLASHING_FEEDBACK_IDS.length > 0) this.checkFeedbacks(...FLASHING_FEEDBACK_IDS)
	}
}

runEntrypoint(OmninoSyncModule, UpgradeScripts)
