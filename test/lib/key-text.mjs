// How Companion lays a text on a button, close enough to test that a preset can be read: which size it draws, where
// the lines break, and whether a word is broken in the middle or the text runs out of the key.
//
// The rules, as Companion applies them:
// - the text is trimmed, then every literal \n becomes a line break (so a trailing \n keeps an empty last line);
// - a line wraps after a space, '-', '_', ':' or '~'; a word that is wider than the key breaks in the middle;
// - Companion 5.1 and later: size 'auto' is the largest one at which no word breaks and the lines fit the height. A
//   number n is a fixed n x 2.1 % of the height below the top bar (n / 0.6 % of the whole key without one);
// - Companion 4.2 to 5.0: a number is a fixed size in pixels. 'auto' takes the first size of a list at which the lines
//   fit the height, whether or not a word breaks.
//
// Widths are those of Companion's button font (Arimo, the same as Arial's), in thousandths of the font size.
const WIDTHS = new Map()
for (const [width, chars] of [
	[191, "'"],
	[222, 'ijl'],
	[260, '|'],
	[278, ' !,./:;I[\\]ft'],
	[333, '()-`r'],
	[334, '{}'],
	[355, '"'],
	[389, '*'],
	[469, '^'],
	[500, 'Jcksvxyz'],
	[556, '#$0123456789?L_abdeghnopqu'],
	[584, '+<=>~'],
	[611, 'FTZ'],
	[667, '&ABEKPSVXY'],
	[722, 'CDHNRUw'],
	[778, 'GOQ'],
	[799, '◀▶'],
	[833, 'Mm'],
	[889, '%'],
	[944, 'W'],
	[1000, '…'],
	[1015, '@'],
]) {
	for (const c of chars) WIDTHS.set(c, width / 1000)
}
const LINE_HEIGHT = 1.118
const BREAK_AFTER = new Set([' ', '-', '_', ':', '~'])

/** Any other character counts as a wide one, so a test never calls a text narrower than it is. */
const widthOf = (text) => [...text].reduce((sum, c) => sum + (WIDTHS.get(c) ?? 1), 0)

/** The buttons a text is checked on: name, size in pixels, top bar (14 px on a 72 px key, a fifth of a larger one). */
export const KEYS = {
	key: { width: 72, height: 72, topBar: true },
	keyWithoutTopBar: { width: 72, height: 72, topBar: false },
	dial: { width: 200, height: 100, topBar: true },
}

const lineBreaks = (text) => text.trim().replaceAll('\\n', '\n').replaceAll('\r\n', '\n')

/** The text at one font size (pixels) in a box: its lines, the words broken in the middle, and whether it fits. */
function layOut(text, px, box) {
	const lines = []
	const brokenWords = []
	for (const paragraph of lineBreaks(text).split('\n')) {
		let rest = paragraph
		while (widthOf(rest) * px > box.width) {
			let end = 1
			while (end < rest.length && widthOf(rest.slice(0, end + 1)) * px <= box.width) end++
			// A space at the end of a full line hangs over the edge
			if (rest[end] === ' ') end++
			let cut = end
			while (cut > 0 && !BREAK_AFTER.has(rest[cut - 1])) cut--
			if (cut === 0) {
				brokenWords.push(rest.split(' ')[0])
				cut = end
			}
			lines.push(rest.slice(0, cut).trimEnd())
			rest = rest.slice(cut)
			if (rest.startsWith(' ')) rest = rest.slice(1)
		}
		lines.push(rest)
	}
	return { px, lines, brokenWords, fits: lines.length * LINE_HEIGHT * px <= box.height + 0.1 }
}

/** Companion 5.1 and later. */
export function drawText(text, size, key = KEYS.key) {
	const bar = key.topBar ? Math.max(14, Math.floor(0.2 * key.height)) : 0
	const box = { width: key.width * 0.94, height: (key.height - bar) * 0.97 }
	if (size !== 'auto') {
		const share = key.topBar ? (Number(size) * 2.1) / 100 : Number(size) / 0.6 / 100
		return layOut(text, (Math.min(share, 1) * box.height) / LINE_HEIGHT, box)
	}
	const step = box.height / 72 / 4
	for (let px = box.height / LINE_HEIGHT; px > box.height * 0.1; px -= step) {
		const drawn = layOut(text, px, box)
		if (drawn.fits && drawn.brokenWords.length === 0) return drawn
	}
	return layOut(text, box.height * 0.1, box)
}

/** Companion 4.2 to 5.0, on a key with its top bar. */
export function drawTextBefore51(text, size) {
	const box = { width: 68, height: 57 }
	if (size !== 'auto') return layOut(text, Number(size), box)
	const length = lineBreaks(text).length
	const area = (box.width * box.height) / 5000
	const sizes = [60, 51, 44, 31, 24, 20, 17, 15, 12, 10, 9, 8, 7]
	const from = length < 7 * area ? 60 : length < 30 * area ? 31 : length < 40 * area ? 24 : length < 50 * area ? 17 : 15
	const tried = sizes.filter((s) => s <= from).map((s) => layOut(text, s, box))
	return tried.find((drawn) => drawn.fits) ?? tried.at(-1)
}
