// Analysis worker: runs sound-core.wasm off the main thread.
// The spectrum of one plane is kept here (in wasm memory) for tempo, chords and transcription.
import {
	FLAG,
	PLANES,
	instantiateSoundCore,
	type AnalysisParams,
	type SoundCore,
	type TranscribeOptions,
	type WasmBuf
} from '$lib/sound-core/sound-core';
import type { WorkerRequest, WorkerResponse, ChordSegment } from './protocol';

let sc: SoundCore | null = null;
let spec: WasmBuf<Uint16ArrayConstructor> | null = null;
let params: AnalysisParams | null = null;
let job = 0;

const post = (m: WorkerResponse, transfer: Transferable[] = []) =>
	(self as unknown as Worker).postMessage(m, transfer);

const CHUNK = 400; // frames per sc_analyze_range call

async function analyze(
	id: number,
	pcm: Int16Array,
	channels: number,
	sr: number,
	plane: number,
	p: AnalysisParams
) {
	if (!sc) throw new Error('sound-core not loaded');
	spec?.free();
	spec = null;
	const nb = p.nSemi * p.div;
	// Only the planes needed for `plane` (F0 off: not drawn).
	const flagFor = [FLAG.STEREO, FLAG.SIDE, FLAG.MID, FLAG.L, FLAG.R][plane];
	params = { ...p, flags: channels === 2 ? flagFor : FLAG.L };
	const frames = pcm.length / channels;
	const src = sc.copyIn(Int16Array, pcm);
	const prm = sc.params(params);
	const out = sc.alloc(Uint16Array, CHUNK * PLANES * nb);
	const all = new Uint16Array(params.nFrames * nb);
	const srcPlane = channels === 2 ? plane : 3;
	for (let t0 = 0; t0 < params.nFrames; t0 += CHUNK) {
		if (id !== job) break; // superseded
		const t1 = Math.min(params.nFrames, t0 + CHUNK);
		sc.x.sc_analyze_range(src.ptr, frames, channels, sr, prm.ptr, params.a4, t0, t1, out.ptr);
		const v = out.view();
		const rows = new Uint16Array((t1 - t0) * nb);
		for (let t = 0; t < t1 - t0; t++) {
			const s = t * PLANES * nb + srcPlane * nb;
			rows.set(v.subarray(s, s + nb), t * nb);
		}
		all.set(rows, t0 * nb);
		post({ type: 'rows', id, t0, rows }, [rows.buffer]);
		// Let queued messages (cancel / new job) arrive.
		await new Promise((r) => setTimeout(r, 0));
	}
	[src, prm, out].forEach((b) => b.free());
	if (id !== job) return;
	spec = sc.copyIn(Uint16Array, all);
	post({ type: 'analyzed', id, params });
}

function chords(bpm: number, offsetMs: number, beatsPerChord: number): ChordSegment[] {
	if (!sc || !spec || !params) return [];
	const fps = params.fps;
	const seg = (beatsPerChord * 60 * fps) / bpm; // frames per segment
	const first = ((offsetMs / 1000) * fps) % seg;
	const out: ChordSegment[] = [];
	let prev: string | null = null;
	for (let f = first - seg; f < params.nFrames; f += seg) {
		const f0 = Math.max(0, Math.round(f));
		const f1 = Math.min(params.nFrames, Math.round(f + seg));
		if (f1 - f0 < 2) continue;
		const name = sc.chord(spec.ptr, params, f0, f1);
		if (name && name === prev && out.length) out[out.length - 1].f1 = f1;
		else out.push({ f0, f1, name });
		prev = name;
	}
	return out;
}

// Requests can arrive while the wasm is still loading; every handler waits for it.
let ready: Promise<void> | null = null;

async function init(url: string) {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`sound-core.wasm: HTTP ${res.status}`);
	sc = await instantiateSoundCore(await res.arrayBuffer());
	post({ type: 'ready', version: sc.x.sc_version() });
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
	const m = e.data;
	try {
		if (m.type === 'init') {
			ready = init(m.wasmUrl);
			await ready;
			return;
		}
		if (!ready) throw new Error('sound-core: init was not sent');
		await ready;
		switch (m.type) {
			case 'analyze':
				job = m.id;
				await analyze(m.id, m.pcm, m.channels, m.sr, m.plane, m.params);
				break;
			case 'tempo': {
				if (!sc || !spec || !params) break;
				const coarse = sc.tempo(spec.ptr, params, 0);
				const fine = sc.tempo(spec.ptr, params, Math.round(coarse.bpm));
				post({ type: 'tempo', bpm: fine.bpm, offsetMs: fine.offsetMs, spectrum: coarse.spectrum });
				break;
			}
			case 'chords':
				post({ type: 'chords', chords: chords(m.bpm, m.offsetMs, m.beatsPerChord) });
				break;
			case 'transcribe': {
				if (!sc || !spec || !params) break;
				const o: TranscribeOptions = m.options;
				post({ type: 'notes', notes: sc.transcribe(spec.ptr, params, o) });
				break;
			}
			case 'tap': {
				if (!sc) break;
				const r = sc.tapTempo(m.taps, m.audioSpectrum ?? null, m.beats);
				post({ type: 'tap', result: r });
				break;
			}
		}
	} catch (err) {
		post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
	}
};
