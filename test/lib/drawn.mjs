// What Companion draws on a preset's button: its style, then each feedback that is on, in order, with the module's
// variables filled in. Takes the options of makeContext (fake-context.mjs).
import { distUrl } from './paths.mjs'
import { makeContext } from './fake-context.mjs'

const { getFeedbackDefinitions } = await import(distUrl('feedbacks.js'))
const { computeVariableValues } = await import(distUrl('variables.js'))

/**
 * A feedback's options as Companion hands them to a module like this one: it fills in the variables in every text, also
 * in an option that does not ask for it (`useVariables`). `values` are the module's own variables; those of other
 * connections read `12:34` here, and one that is not there `$NA`.
 */
export function optionsFromCompanion(options, values) {
	const fill = (text) =>
		text.replace(/\$\(([^:$)]+):([^)$]+)\)/g, (_, label, id) =>
			label === 'omninosync' ? String(values[id] ?? '$NA') : '12:34',
		)
	return Object.fromEntries(Object.entries(options).map(([k, v]) => [k, typeof v === 'string' ? fill(v) : v]))
}

/** `{ text, size, color, bgcolor, bar }`; `bar` is true when a feedback draws an image over the button. */
export function drawnStyle(preset, contextOptions) {
	const { ctx } = makeContext(contextOptions)
	const definitions = getFeedbackDefinitions(ctx)
	const values = computeVariableValues(ctx)
	const drawn = { ...preset.style, bar: false }
	for (const f of preset.feedbacks ?? []) {
		const definition = definitions[f.feedbackId]
		const result = definition.callback({
			id: 'f',
			controlId: 'c',
			feedbackId: f.feedbackId,
			type: definition.type,
			options: optionsFromCompanion(f.options, values),
		})
		if (definition.type === 'boolean') {
			if (result) Object.assign(drawn, f.style)
		} else {
			const { imageBuffer, imageBufferEncoding: _encoding, ...style } = result
			Object.assign(drawn, style)
			if (imageBuffer !== undefined) drawn.bar = true
		}
	}
	drawn.text = drawn.text.replace(/\$\(omninosync:([^)]+)\)/g, (_, id) => String(values[id] ?? ''))
	return drawn
}
