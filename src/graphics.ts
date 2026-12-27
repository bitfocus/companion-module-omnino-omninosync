// Image buffers for the advanced feedbacks: the countdown bar and the level bar. Each is a full RGBA image of the size
// Companion asks for, transparent apart from the bar, so it lies over the button's own text and colour.
import { combineRgb, splitRgb } from '@companion-module/base'

/** Companion's button size when a feedback is not told one. */
export const DEFAULT_IMAGE_SIZE = { width: 72, height: 72 }

const TRACK = combineRgb(40, 40, 40)
const TRACK_ALPHA = 200

/** The image size Companion passes (`feedback.image`), else 72 × 72. */
export function imageSize(image: { readonly width: number; readonly height: number } | undefined): {
	width: number
	height: number
} {
	const w = Math.round(image?.width ?? 0)
	const h = Math.round(image?.height ?? 0)
	return w > 0 && h > 0 ? { width: w, height: h } : { ...DEFAULT_IMAGE_SIZE }
}

/**
 * How much of the image's height a bar takes. Companion draws the image over the text, so a bar on a button whose text
 * fills it must be thin: a twentieth covers no more than the tails of the letters in the last line. A tenth is for a
 * button that leaves its last line empty for the bar, or shows no text there.
 */
export const THIN_BAR = 1 / 20
export const WIDE_BAR = 1 / 10

/**
 * A horizontal bar across the top or bottom edge, `share` of the image high: the first `fraction` of its width in
 * `colour`, the rest a dark track. RGBA, `width * height * 4` bytes.
 */
export function horizontalBar(
	width: number,
	height: number,
	fraction: number,
	colour: number | string,
	position: 'top' | 'bottom',
	share: number,
): Uint8Array {
	const buffer = new Uint8Array(width * height * 4)
	const barHeight = Math.max(3, Math.round(height * share))
	const top = position === 'top' ? 0 : height - barHeight
	const filled = Math.round(Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0)) * width)
	const fill = rgb(colour)
	const track = rgb(TRACK)
	for (let y = top; y < top + barHeight; y++) {
		for (let x = 0; x < width; x++) {
			const at = (y * width + x) * 4
			const c = x < filled ? fill : track
			buffer[at] = c.r
			buffer[at + 1] = c.g
			buffer[at + 2] = c.b
			buffer[at + 3] = x < filled ? 255 : TRACK_ALPHA
		}
	}
	return buffer
}

function rgb(colour: number | string): { r: number; g: number; b: number } {
	try {
		const c = splitRgb(colour)
		return { r: clampByte(c.r), g: clampByte(c.g), b: clampByte(c.b) }
	} catch {
		return { r: 255, g: 255, b: 255 }
	}
}

function clampByte(x: number): number {
	return Number.isFinite(x) ? Math.min(255, Math.max(0, Math.round(x))) : 255
}
