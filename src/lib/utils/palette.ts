// Spectrum colour mapping, after DrawGraph5: magnitude → palette index 0..191,
// with separate palettes for white-key and black-key rows.

export const PAL_SIZE = 192;
/** Semitone 0 = C. */
export const BLACK_KEY = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];

function lerp(a: number[], b: number[], t: number) {
	return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}

function ramp(stops: number[][], n: number): Uint32Array {
	const out = new Uint32Array(n);
	for (let i = 0; i < n; i++) {
		const x = (i / (n - 1)) * (stops.length - 1);
		const k = Math.min(stops.length - 2, Math.floor(x));
		const [r, g, b] = lerp(stops[k], stops[k + 1], x - k);
		out[i] = (255 << 24) | (b << 16) | (g << 8) | r; // RGBA little-endian
	}
	return out;
}

const STOPS = [
	[0, 0, 0],
	[20, 10, 90],
	[0, 110, 200],
	[0, 200, 160],
	[230, 220, 40],
	[255, 120, 20],
	[255, 255, 255]
];

/** Background of white-key rows is slightly lighter than black-key rows */
export const PAL_WHITE = ramp([[24, 24, 30], ...STOPS.slice(1)], PAL_SIZE);
export const PAL_BLACK = ramp([[10, 10, 14], ...STOPS.slice(1)], PAL_SIZE);

/**
 * Palette indices for one frame (`v.length` bins). `gain` is ×/1024 as in the original;
 * `contrast` 0..99 sharpens peaks (`r` in DrawGraph5, with spectrum B = A).
 */
export function frameIndices(a: Uint16Array, gain: number, contrast: number, v: Int32Array) {
	const n = v.length;
	if (contrast <= 0) {
		for (let i = 0; i < n; i++) v[i] = Math.min((a[i] * gain) >> 10, PAL_SIZE - 1);
		return;
	}
	let mx = 1;
	for (let i = 0; i < n; i++) if (a[i] > mx) mx = a[i];
	const t = Math.max(1, Math.floor((mx * 75) / 100));
	const bb = Math.floor((contrast * 256) / 49);
	const g2 = Math.floor(((contrast + 100) * gain) / 100);
	for (let i = 0; i < n; i++) {
		const x = a[i];
		const y = (((((x * x) / t) | 0) * bb + x * (256 - bb)) >> 8) * g2;
		v[i] = Math.max(0, Math.min(PAL_SIZE - 1, Math.floor(y / 1024)));
	}
}
