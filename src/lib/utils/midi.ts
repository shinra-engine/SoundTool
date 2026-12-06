// Standard MIDI File (format 0) writer for transcribed notes.
import type { MidiNote } from '$lib/sound-core/sound-core';
import { TICKS_PER_QUARTER } from '$lib/sound-core/sound-core';

function vlq(n: number): number[] {
	const out = [n & 0x7f];
	while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
	return out;
}

/** Notes (960 ticks/quarter) → .mid bytes. A tempo event and a leading rest for `offsetMs` are added. */
export function toMidi(notes: MidiNote[], bpm: number, offsetMs = 0): Uint8Array {
	const ev: { t: number; d: number[] }[] = [];
	const lead = Math.max(0, Math.round((offsetMs / 1000) * (bpm / 60) * TICKS_PER_QUARTER));
	for (const n of notes) {
		if (n.endTick <= n.startTick) continue;
		const ch = n.channel & 0x0f;
		ev.push({
			t: n.startTick + lead,
			d: [0x90 | ch, n.note & 0x7f, Math.max(1, Math.min(127, n.velocity))]
		});
		ev.push({ t: n.endTick + lead, d: [0x80 | ch, n.note & 0x7f, 0] });
	}
	// Note-offs before note-ons at the same tick.
	ev.sort((a, b) => a.t - b.t || (a.d[0] & 0xf0) - (b.d[0] & 0xf0));

	const us = Math.round(60_000_000 / bpm);
	const trk: number[] = [0, 0xff, 0x51, 3, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff];
	let last = 0;
	for (const e of ev) {
		trk.push(...vlq(e.t - last), ...e.d);
		last = e.t;
	}
	trk.push(0, 0xff, 0x2f, 0);

	const u32 = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
	const bytes = [
		...[0x4d, 0x54, 0x68, 0x64], // MThd
		...u32(6),
		0,
		0, // format 0
		0,
		1, // one track
		(TICKS_PER_QUARTER >> 8) & 0xff,
		TICKS_PER_QUARTER & 0xff,
		...[0x4d, 0x54, 0x72, 0x6b], // MTrk
		...u32(trk.length),
		...trk
	];
	return new Uint8Array(bytes);
}
