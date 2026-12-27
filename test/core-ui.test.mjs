// ui-store.ts: the cue-list pages.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { distUrl } from './lib/paths.mjs'

const { createUiStore } = await import(distUrl('ui-store.js'))
const { normalizeConfig } = await import(distUrl('config.js'))

/** A stack view with `count` cues and standby on 1-based `standby` (null = at the end). */
function stack(count, standby, id = 'S1') {
	const cues = Array.from({ length: count }, (_, i) => ({
		id: `C${i + 1}`,
		position: i + 1,
		name: `Cue ${i + 1}`,
		type: 'playback',
		label: `Q${i + 1}: Cue ${i + 1}`,
	}))
	return { id, name: id, standbyIndex: standby, cues, cueCount: count }
}

function setup(cfg = {}) {
	let now = 100000
	let refreshes = 0
	let config = normalizeConfig({ host: '10.0.0.1', cueListPageSize: 4, ...cfg })
	const ui = createUiStore(
		() => config,
		() => refreshes++,
		() => now,
	)
	return {
		ui,
		advance: (ms) => (now += ms),
		setConfig: (c) => (config = normalizeConfig({ ...config, ...c })),
		get refreshes() {
			return refreshes
		},
	}
}

test('with follow on, the page follows standby only when standby leaves the page shown', () => {
	const t = setup()
	assert.equal(t.ui.cuePageStart(stack(10, 1)), 0)
	assert.equal(t.ui.cuePageStart(stack(10, 3)), 0, 'standby still on the page shown')
	assert.equal(t.ui.cuePageStart(stack(10, 4)), 0)
	assert.equal(t.ui.cuePageStart(stack(10, 5)), 4, 'standby left the page')
	assert.equal(t.ui.cuePageStart(stack(10, 9)), 8)
	// Back to cue 2 (Previous): it left the page shown, so the page follows.
	assert.equal(t.ui.cuePageStart(stack(10, 2)), 0)
	// Standby at the end (null): the page stays.
	assert.equal(t.ui.cuePageStart(stack(10, null)), 0)
	// The first page drawn is standby's own.
	assert.equal(setup().ui.cuePageStart(stack(10, 6)), 4)
})

test('within 3 s of notePagePress the page holds; after that it follows again', () => {
	const t = setup()
	assert.equal(t.ui.cuePageStart(stack(10, 4)), 0)
	t.ui.notePagePress('S1')
	t.advance(1000)
	assert.equal(t.ui.cuePageStart(stack(10, 5)), 0, 'held within 3 s of the press')
	t.advance(1900)
	assert.equal(t.ui.cuePageStart(stack(10, 5)), 0, 'still held at 2.9 s')
	t.advance(200)
	assert.equal(t.ui.cuePageStart(stack(10, 5)), 4, 'follows once 3 s have passed')
	// a press on another stack does not hold this one
	t.ui.notePagePress('S2')
	assert.equal(t.ui.cuePageStart(stack(10, 9)), 8)
})

test("after movePage('next') the page stays until movePage(…, 'standby')", () => {
	const t = setup()
	assert.equal(t.ui.cuePageStart(stack(10, 1)), 0)
	t.ui.movePage('S1', 'next')
	assert.equal(t.refreshes, 1, 'movePage refreshes')
	assert.equal(t.ui.cuePageStart(stack(10, 1)), 4)
	t.advance(10000)
	assert.equal(t.ui.cuePageStart(stack(10, 2)), 4, 'standby moved, but the page was put here by hand')
	t.ui.movePage('S1', 'previous')
	t.ui.movePage('S1', 'previous')
	assert.equal(t.ui.cuePageStart(stack(10, 2)), 0, 'clamped at the first page')
	t.ui.movePage('S1', 'next')
	t.advance(10000)
	assert.equal(t.ui.cuePageStart(stack(10, 10)), 4)
	t.ui.movePage('S1', 'standby')
	assert.equal(t.ui.cuePageStart(stack(10, 10)), 8, 'back to the standby page')
	t.advance(10000)
	assert.equal(t.ui.cuePageStart(stack(10, 1)), 0, 'and following again')
})

test('page starts are multiples of the page size and clamp at the end', () => {
	const t = setup()
	assert.equal(t.ui.cuePageStart(stack(10, 1)), 0)
	for (let i = 0; i < 5; i++) t.ui.movePage('S1', 'next')
	assert.equal(t.ui.cuePageStart(stack(10, 1)), 8, 'the last page of 10 cues in pages of 4 starts at row 8')
	t.setConfig({ cueListPageSize: 3 })
	const start = t.ui.cuePageStart(stack(10, 1))
	assert.equal(start % 3, 0)
	assert.equal(start, 6)
	// the cue list got shorter: back inside it
	assert.equal(t.ui.cuePageStart(stack(4, 1)), 3)
	assert.equal(t.ui.cuePageStart(stack(0, null)), 0)
})

test('with follow off, the page stays where the operator put it', () => {
	const t = setup({ cueListFollowStandby: false })
	assert.equal(t.ui.cuePageStart(stack(10, 6)), 0, 'not drawn at standby')
	t.advance(10000)
	assert.equal(t.ui.cuePageStart(stack(10, 9)), 0)
	t.ui.movePage('S1', 'standby')
	assert.equal(t.ui.cuePageStart(stack(10, 9)), 8)
	t.advance(10000)
	assert.equal(t.ui.cuePageStart(stack(10, 1)), 8)
})
