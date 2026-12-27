export * from '@companion-module/base'
// Stand-in for '@companion-module/base' when dist/main.js is loaded without Companion.
// Everything is re-exported from the real package (InstanceStatus, combineRgb, ...); only InstanceBase (which
// talks to Companion over IPC) and runEntrypoint (which starts that IPC) are replaced with recorders.

export class InstanceBase {
	constructor(internal) {
		this.__internal = internal
		this.__calls = {
			setActionDefinitions: 0,
			setFeedbackDefinitions: 0,
			setVariableDefinitions: 0,
			setPresetDefinitions: 0,
			setVariableValues: 0,
			checkFeedbacks: 0,
			updateStatus: 0,
		}
		this.__defs = { actions: null, feedbacks: null, variables: null, presets: null }
		this.__values = {}
		this.__logs = []
		this.__statuses = []
		/** The ids of every checkFeedbacks call, in order: [] is a re-check of every feedback. */
		this.__feedbackChecks = []
	}
	log(level, message) {
		this.__logs.push({ level, message, at: Date.now() })
	}
	updateStatus(status, message) {
		this.__calls.updateStatus++
		this.__statuses.push({ status, message: message ?? null, at: Date.now() })
	}
	setActionDefinitions(defs) {
		this.__calls.setActionDefinitions++
		this.__defs.actions = defs
	}
	setFeedbackDefinitions(defs) {
		this.__calls.setFeedbackDefinitions++
		this.__defs.feedbacks = defs
	}
	setVariableDefinitions(defs) {
		this.__calls.setVariableDefinitions++
		this.__defs.variables = defs
	}
	setPresetDefinitions(defs) {
		this.__calls.setPresetDefinitions++
		this.__defs.presets = defs
	}
	setVariableValues(values) {
		this.__calls.setVariableValues++
		Object.assign(this.__values, values)
	}
	checkFeedbacks(...ids) {
		this.__calls.checkFeedbacks++
		this.__feedbackChecks.push(ids)
	}
}

export function runEntrypoint(moduleClass, upgradeScripts) {
	globalThis.__omninoModuleClass = moduleClass
	globalThis.__omninoUpgradeScripts = upgradeScripts
}
