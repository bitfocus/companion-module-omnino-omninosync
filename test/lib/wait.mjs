// Small timing helpers for the socket tests.
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Polls `predicate` until it returns something truthy, or throws after `timeout` ms. */
export async function waitFor(predicate, { timeout = 3000, interval = 10, label = 'condition' } = {}) {
	const start = Date.now()
	for (;;) {
		const value = predicate()
		if (value) return value
		if (Date.now() - start > timeout) throw new Error(`Timed out after ${timeout} ms waiting for ${label}`)
		await sleep(interval)
	}
}

/** The kinds of active handles and requests Node reports, counted (e.g. { Timeout: 2, TCPSocketWrap: 1 }). */
export function activeResources() {
	const counts = {}
	for (const kind of process.getActiveResourcesInfo()) counts[kind] = (counts[kind] ?? 0) + 1
	return counts
}
