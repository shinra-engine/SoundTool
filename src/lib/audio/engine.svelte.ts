// App engine: decodes audio, drives the playback worklet and the analysis worker,
// and holds all reactive state the UI reads.
import { asset } from '$app/paths';
import { defaultParams, type AnalysisParams, type MidiNote } from '$lib/sound-core/sound-core';
import type { ChordSegment, WorkerRequest, WorkerResponse } from '$lib/workers/protocol';

export const EQ_FREQS = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const PLANE_NAMES = ['Stereo', 'L−R', 'L+R', 'L', 'R'];
export const MATRIX_NAMES = ['Normal', 'Vocal cut (L−R)', 'Mono', 'Left only', 'Right only'];

class Engine {
	// File
	fileName = $state('');
	sr = $state(44100);
	channels = $state(2);
	frames = $state(0);
	error = $state('');

	// Playback
	playing = $state(false);
	position = $state(0); // source frame
	speed = $state(1);
	semitones = $state(0);
	matrix = $state(0);
	volume = $state(0.8);
	eqGains = $state(EQ_FREQS.map(() => 0));
	loopA = $state<number | null>(null);
	loopB = $state<number | null>(null);
	loopOn = $state(false);

	// Analysis
	plane = $state(0);
	params = $state<AnalysisParams | null>(null);
	spec = $state.raw<Uint16Array | null>(null); // [frame][nSemi*div] of the current plane
	specVersion = $state(0); // bumps as rows arrive
	analyzedFrames = $state(0);
	analyzing = $state(false);
	bpm = $state(120);
	offsetMs = $state(0);
	tempoKnown = $state(false);
	tempoSpectrum = $state.raw<Float64Array | null>(null);
	chords = $state.raw<ChordSegment[]>([]);
	notes = $state.raw<MidiNote[]>([]);
	sensitivity = $state(100);
	quantize = $state(16);
	busy = $state('');
	taps: number[] = [];

	private ctx: AudioContext | null = null;
	private node: AudioWorkletNode | null = null;
	private gain: GainNode | null = null;
	private worker: Worker | null = null;
	private wasm: ArrayBuffer | null = null;
	private pcm: Int16Array | null = null;
	private job = 0;
	private waiters = new Map<string, (m: WorkerResponse) => void>();

	get duration() {
		return this.frames / this.sr;
	}

	private async ensureAudio() {
		if (this.ctx) return;
		this.wasm ??= await (await fetch(asset('/sound-core.wasm'))).arrayBuffer();
		this.ctx = new AudioContext();
		await this.ctx.audioWorklet.addModule(asset('/player-worklet.js'));
		this.node = new AudioWorkletNode(this.ctx, 'soundtool-player', {
			numberOfInputs: 0,
			outputChannelCount: [2],
			processorOptions: { wasm: this.wasm }
		});
		this.gain = this.ctx.createGain();
		this.gain.gain.value = this.volume;
		this.node.connect(this.gain).connect(this.ctx.destination);
		this.node.port.onmessage = (e) => {
			const m = e.data;
			if (m.type === 'pos') {
				this.position = m.frame;
				this.playing = m.playing;
			} else if (m.type === 'ended') {
				this.playing = false;
			}
		};
	}

	private ensureWorker() {
		if (this.worker) return;
		this.worker = new Worker(new URL('../workers/analysis.worker.ts', import.meta.url), {
			type: 'module'
		});
		this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => this.onWorker(e.data);
		this.send({ type: 'init', wasmUrl: new URL(asset('/sound-core.wasm'), location.href).href });
	}

	private send(m: WorkerRequest, transfer: Transferable[] = []) {
		this.worker!.postMessage(m, transfer);
	}

	private request<T extends WorkerResponse['type']>(
		m: WorkerRequest,
		reply: T
	): Promise<Extract<WorkerResponse, { type: T }>> {
		return new Promise((resolve) => {
			this.waiters.set(reply, resolve as (m: WorkerResponse) => void);
			this.send(m);
		});
	}

	private onWorker(m: WorkerResponse) {
		if (m.type === 'rows') {
			if (m.id !== this.job || !this.spec || !this.params) return;
			const nb = this.params.nSemi * this.params.div;
			this.spec.set(m.rows, m.t0 * nb);
			this.analyzedFrames = m.t0 + m.rows.length / nb;
			this.specVersion++;
			return;
		}
		if (m.type === 'analyzed') {
			if (m.id !== this.job) return;
			this.analyzing = false;
			this.analyzedFrames = m.params.nFrames;
			this.specVersion++;
			this.detectTempo();
			return;
		}
		if (m.type === 'error') {
			this.error = m.message;
			this.busy = '';
			this.analyzing = false;
		}
		const w = this.waiters.get(m.type);
		if (w) {
			this.waiters.delete(m.type);
			w(m);
		}
	}

	async open(file: File) {
		this.error = '';
		this.busy = 'Decoding…';
		try {
			await this.ensureAudio();
			this.ensureWorker();
			const buf = await this.ctx!.decodeAudioData(await file.arrayBuffer());
			const ch = Math.min(2, buf.numberOfChannels);
			const n = buf.length;
			const pcm = new Int16Array(n * ch);
			for (let c = 0; c < ch; c++) {
				const d = buf.getChannelData(c);
				for (let i = 0; i < n; i++) {
					const v = Math.max(-1, Math.min(1, d[i]));
					pcm[i * ch + c] = Math.round(v * 32767);
				}
			}
			this.pause();
			this.fileName = file.name;
			this.sr = buf.sampleRate;
			this.channels = ch;
			this.frames = n;
			this.pcm = pcm;
			this.position = 0;
			this.loopA = this.loopB = null;
			this.loopOn = false;
			this.notes = [];
			this.chords = [];
			this.tempoKnown = false;
			this.plane = ch === 2 ? 0 : 3;
			this.node!.port.postMessage({ type: 'load', pcm, channels: ch });
			this.analyze();
		} catch (e) {
			this.error = `Could not open ${file.name}: ${e instanceof Error ? e.message : e}`;
		} finally {
			this.busy = '';
		}
	}

	analyze() {
		if (!this.pcm) return;
		const p = defaultParams(this.sr, this.frames, this.channels);
		this.params = p;
		this.spec = new Uint16Array(p.nFrames * p.nSemi * p.div);
		this.analyzedFrames = 0;
		this.analyzing = true;
		this.notes = [];
		this.chords = [];
		this.job++;
		// The worker gets its own copy; the worklet keeps the original.
		const pcm = this.pcm.slice();
		this.send(
			{
				type: 'analyze',
				id: this.job,
				pcm,
				channels: this.channels,
				sr: this.sr,
				plane: this.plane,
				params: p
			},
			[pcm.buffer]
		);
	}

	setPlane(p: number) {
		if (p === this.plane) return;
		this.plane = p;
		this.analyze();
	}

	async detectTempo() {
		this.busy = 'Detecting tempo…';
		const r = await this.request({ type: 'tempo' }, 'tempo');
		this.bpm = Math.round(r.bpm * 100) / 100;
		this.offsetMs = r.offsetMs;
		this.tempoSpectrum = r.spectrum;
		this.tempoKnown = true;
		await this.detectChords();
		this.busy = '';
	}

	async detectChords() {
		this.busy = 'Detecting chords…';
		const r = await this.request(
			{ type: 'chords', bpm: this.bpm, offsetMs: this.offsetMs, beatsPerChord: 2 },
			'chords'
		);
		this.chords = r.chords;
		this.busy = '';
	}

	async transcribe() {
		this.busy = 'Transcribing…';
		const r = await this.request(
			{
				type: 'transcribe',
				options: {
					bpm: this.bpm,
					offsetMs: this.offsetMs,
					sensitivity: this.sensitivity,
					quantize: this.quantize
				}
			},
			'notes'
		);
		this.notes = r.notes;
		this.busy = '';
	}

	async tap() {
		const now = performance.now();
		if (this.taps.length && now - this.taps[this.taps.length - 1] > 3000) this.taps = [];
		this.taps.push(now);
		if (this.taps.length < 4) return;
		const t0 = this.taps[0];
		const r = await this.request(
			{
				type: 'tap',
				taps: this.taps.map((t) => Math.round(t - t0)),
				audioSpectrum: this.tempoSpectrum ?? undefined,
				beats: 4
			},
			'tap'
		);
		if (r.result) this.bpm = r.result.bpm;
	}

	/** Tick (960/quarter) → seconds, using the detected tempo. */
	tickToSec(tick: number) {
		return this.offsetMs / 1000 + (tick / 960) * (60 / this.bpm);
	}

	// ---------------------------------------------------------------- transport

	async play() {
		if (!this.pcm) return;
		await this.ctx!.resume();
		this.node!.port.postMessage({ type: 'play' });
		this.playing = true;
	}

	pause() {
		this.node?.port.postMessage({ type: 'pause' });
		this.playing = false;
	}

	toggle() {
		if (this.playing) this.pause();
		else this.play();
	}

	seekSec(sec: number) {
		const f = Math.max(0, Math.min(this.frames, Math.round(sec * this.sr)));
		this.position = f;
		this.node?.port.postMessage({ type: 'seek', frame: f });
	}

	setSpeed(v: number) {
		this.speed = v;
		this.node?.port.postMessage({ type: 'speed', value: v });
	}

	setPitch(v: number) {
		this.semitones = v;
		this.node?.port.postMessage({ type: 'pitch', value: v });
	}

	setMatrix(v: number) {
		this.matrix = v;
		this.node?.port.postMessage({ type: 'matrix', value: v });
	}

	setVolume(v: number) {
		this.volume = v;
		if (this.gain) this.gain.gain.value = v;
	}

	setEq(i: number, db: number) {
		this.eqGains[i] = db;
		this.node?.port.postMessage({
			type: 'eq',
			freqs: EQ_FREQS,
			gains: $state.snapshot(this.eqGains),
			bw: 4
		});
	}

	resetEq() {
		for (let i = 0; i < this.eqGains.length; i++) this.eqGains[i] = 0;
		this.node?.port.postMessage({
			type: 'eq',
			freqs: EQ_FREQS,
			gains: EQ_FREQS.map(() => 0),
			bw: 4
		});
	}

	markA() {
		this.loopA = this.position / this.sr;
		this.syncLoop();
	}

	markB() {
		this.loopB = this.position / this.sr;
		if (this.loopA !== null) this.loopOn = true;
		this.syncLoop();
	}

	toggleLoop() {
		this.loopOn = !this.loopOn;
		this.syncLoop();
	}

	syncLoop() {
		const a = this.loopA,
			b = this.loopB;
		const on = this.loopOn && a !== null && b !== null && b > a;
		this.node?.port.postMessage({
			type: 'loop',
			value: on ? [Math.round(a! * this.sr), Math.round(b! * this.sr)] : null
		});
	}
}

export const engine = new Engine();
