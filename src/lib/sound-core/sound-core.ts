// Typed wrapper around sound-core.wasm (plain C ABI exports, no bindgen).
// Usable from the main thread, workers and (via the raw exports) the audio worklet.

export const PLANE = { STEREO: 0, SIDE: 1, MID: 2, L: 3, R: 4 } as const;
export const FLAG = { STEREO: 1, SIDE: 2, MID: 4, L: 8, R: 16, F0: 32 } as const;
export const PLANES = 5;

export interface ScExports {
	memory: WebAssembly.Memory;
	sc_alloc(bytes: number): number;
	sc_free(ptr: number, bytes: number): void;
	sc_version(): number;
	sc_analyze(
		pcm: number,
		frames: number,
		ch: number,
		sr: number,
		prm: number,
		a4: number,
		out: number,
		f0: number
	): number;
	sc_analyze_range(
		pcm: number,
		frames: number,
		ch: number,
		sr: number,
		prm: number,
		a4: number,
		t0: number,
		t1: number,
		out: number
	): number;
	sc_transcribe(
		spec: number,
		prm: number,
		planes: number,
		plane: number,
		np: number,
		bpm: number,
		offsetMs: number,
		out: number,
		max: number
	): number;
	sc_chord_count(): number;
	sc_chord_name(idx: number, buf: number, len: number): number;
	sc_chord(
		spec: number,
		prm: number,
		planes: number,
		plane: number,
		f0: number,
		f1: number,
		key: number,
		bonus: number,
		chroma: number,
		scores: number
	): number;
	sc_tempo(
		spec: number,
		prm: number,
		planes: number,
		plane: number,
		fixedBpm: number,
		specOut: number,
		bpmOut: number
	): number;
	sc_tap_tempo(taps: number, n: number, audioSpec: number, beats: number, res: number): number;
}

type TypedArrayCtor =
	| Int16ArrayConstructor
	| Uint16ArrayConstructor
	| Int32ArrayConstructor
	| Float64ArrayConstructor
	| Uint8ArrayConstructor;

export interface AnalysisParams {
	noteLo: number;
	nSemi: number;
	div: number;
	ovs: number;
	flags: number;
	nFrames: number;
	fps: number;
	startSample: number;
	/** 1 = 34-cycle table window, 0 = 26-cycle trapezoid. */
	kernel: number;
	f0Fine: number;
	a4: number;
}

export interface MidiNote {
	startTick: number;
	endTick: number;
	note: number;
	velocity: number;
	channel: number;
}

export interface TranscribeOptions {
	quantize?: number;
	sensitivity?: number;
	lowNote?: number;
	noteCount?: number;
	velocity?: number;
	maxPoly?: number;
	mono?: boolean;
	bpm?: number;
	offsetMs?: number;
}

/** Ticks per quarter note used by transcription output. */
export const TICKS_PER_QUARTER = 960;

export function defaultParams(
	sr: number,
	frames: number,
	channels: number,
	o: Partial<AnalysisParams> = {}
): AnalysisParams {
	const fps = o.fps ?? 100;
	return {
		noteLo: 24,
		nSemi: 84,
		div: 5,
		ovs: 8,
		flags: channels === 2 ? FLAG.STEREO | FLAG.SIDE | FLAG.MID | FLAG.L | FLAG.R : FLAG.L,
		nFrames: Math.floor((frames * fps) / sr),
		fps,
		startSample: 0,
		kernel: 1,
		f0Fine: 0,
		a4: 440,
		...o
	};
}

export async function instantiateSoundCore(bytes: BufferSource): Promise<SoundCore> {
	const { instance } = await WebAssembly.instantiate(bytes, {});
	return new SoundCore(instance.exports as unknown as ScExports);
}

/** A buffer in wasm memory. Always re-read `view()` after any wasm call: memory may grow. */
export class WasmBuf<T extends TypedArrayCtor> {
	constructor(
		private sc: SoundCore,
		private Type: T,
		readonly ptr: number,
		readonly len: number,
		private bytes: number
	) {}
	view(): InstanceType<T> {
		return new this.Type(this.sc.x.memory.buffer, this.ptr, this.len) as InstanceType<T>;
	}
	free() {
		this.sc.x.sc_free(this.ptr, this.bytes);
	}
}

export class SoundCore {
	constructor(readonly x: ScExports) {}

	alloc<T extends TypedArrayCtor>(Type: T, len: number): WasmBuf<T> {
		const bytes = Math.max(8, len * Type.BYTES_PER_ELEMENT);
		return new WasmBuf(this, Type, this.x.sc_alloc(bytes), len, bytes);
	}

	copyIn<T extends TypedArrayCtor>(Type: T, data: ArrayLike<number>): WasmBuf<T> {
		const b = this.alloc(Type, data.length);
		(b.view() as unknown as { set(a: ArrayLike<number>): void }).set(data);
		return b;
	}

	params(p: AnalysisParams): WasmBuf<Int32ArrayConstructor> {
		return this.copyIn(Int32Array, [
			p.noteLo,
			p.nSemi,
			p.div,
			p.ovs,
			p.flags,
			p.nFrames,
			p.fps,
			p.startSample,
			p.kernel,
			p.f0Fine
		]);
	}

	chordName(i: number): string {
		const b = this.alloc(Uint8Array, 16);
		const n = this.x.sc_chord_name(i, b.ptr, 16);
		const s = new TextDecoder().decode(b.view().slice(0, n));
		b.free();
		return s;
	}

	/** Tempo of a 1-plane spectrum already in wasm memory. */
	tempo(
		spec: number,
		p: AnalysisParams,
		fixedBpm = 0
	): { bpm: number; offsetMs: number; spectrum: Float64Array } {
		const prm = this.params(p);
		const sp = this.alloc(Float64Array, 180);
		const bpm = this.alloc(Float64Array, 1);
		const offsetMs = this.x.sc_tempo(spec, prm.ptr, 1, 0, fixedBpm, sp.ptr, bpm.ptr);
		const r = {
			bpm: bpm.view()[0],
			offsetMs,
			spectrum: sp.view().slice(0, fixedBpm ? 101 : 180)
		};
		[prm, sp, bpm].forEach((b) => b.free());
		return r;
	}

	/** Chord name for frames [f0, f1) of a 1-plane spectrum in wasm memory (null if silent). */
	chord(
		spec: number,
		p: AnalysisParams,
		f0: number,
		f1: number,
		key = 0,
		bonus = 0
	): string | null {
		const prm = this.params(p);
		const idx = this.x.sc_chord(spec, prm.ptr, 1, 0, f0, f1, key, bonus, 0, 0);
		prm.free();
		return idx >= 0 ? this.chordName(idx) : null;
	}

	/** Automatic transcription of a 1-plane spectrum in wasm memory. */
	transcribe(spec: number, p: AnalysisParams, o: TranscribeOptions = {}): MidiNote[] {
		const prm = this.params(p);
		const np = this.copyIn(Int32Array, [
			o.quantize ?? 16,
			o.sensitivity ?? 100,
			o.lowNote ?? p.noteLo,
			o.noteCount ?? p.nSemi,
			o.velocity ?? -1,
			o.maxPoly ?? 8,
			o.mono ? 1 : 0,
			0
		]);
		const max = 65536;
		const out = this.alloc(Int32Array, max * 5);
		const n = this.x.sc_transcribe(
			spec,
			prm.ptr,
			1,
			0,
			np.ptr,
			o.bpm ?? 120,
			o.offsetMs ?? 0,
			out.ptr,
			max
		);
		const v = out.view();
		const notes: MidiNote[] = [];
		for (let i = 0; i < n; i++) {
			notes.push({
				startTick: v[i * 5],
				endTick: v[i * 5 + 1],
				note: v[i * 5 + 2],
				velocity: v[i * 5 + 3],
				channel: v[i * 5 + 4]
			});
		}
		[prm, np, out].forEach((b) => b.free());
		return notes;
	}

	/** Tap tempo: tap times in ms → { bpm, offsetMs, tapBpm } or null. */
	tapTempo(
		taps: number[],
		audioSpectrum: Float64Array | null,
		beats = 4
	): { bpm: number; offsetMs: number; tapBpm: number } | null {
		const t = this.copyIn(Int32Array, taps);
		const a = audioSpectrum ? this.copyIn(Float64Array, audioSpectrum) : null;
		const res = this.alloc(Int32Array, 3);
		const fail = this.x.sc_tap_tempo(t.ptr, taps.length, a ? a.ptr : 0, beats, res.ptr);
		const [bpm, offsetMs, tapBpm] = res.view();
		[t, a, res].forEach((b) => b?.free());
		return fail ? null : { bpm, offsetMs, tapBpm };
	}
}
