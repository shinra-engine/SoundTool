// AudioWorklet player: plays decoded PCM through sound-core.wasm in real time.
// Speed (time stretch), pitch shift, stereo matrix (vocal cut) and 10-band EQ.
// Plain JS (served as-is from static/): worklets cannot use the app bundle.

const BLOCK = 4096; // SpeedPitch block; each call yields BLOCK/2 frames
const HALF = BLOCK / 2;

class Player extends AudioWorkletProcessor {
	constructor(options) {
		super();
		const { wasm } = options.processorOptions;
		const instance = new WebAssembly.Instance(new WebAssembly.Module(wasm), {});
		this.x = instance.exports;
		this.ch = 2;
		this.frames = 0;
		this.src = 0; // wasm ptr of interleaved i16 PCM
		this.srcBytes = 0;
		this.sp = 0;
		this.eq = 0;
		this.out = this.x.sc_alloc(HALF * 2 * 2);
		this.ring = new Float32Array(HALF * 2); // interleaved stereo float
		this.ringLen = 0;
		this.ringPos = 0;
		this.blockStart = 0; // source frame at start of current ring block
		this.blockEnd = 0;
		this.playing = false;
		this.speed = 1;
		this.semitones = 0;
		this.matrix = 0;
		this.loop = null; // [a, b] in source frames
		this.lastReport = 0;
		this.port.onmessage = (e) => this.onMessage(e.data);
	}

	onMessage(m) {
		const x = this.x;
		switch (m.type) {
			case 'load': {
				if (this.src) x.sc_free(this.src, this.srcBytes);
				if (this.sp) x.sc_sp_free(this.sp);
				this.ch = m.channels;
				this.frames = m.pcm.length / m.channels;
				this.srcBytes = Math.max(8, m.pcm.length * 2);
				this.src = x.sc_alloc(this.srcBytes);
				new Int16Array(x.memory.buffer, this.src, m.pcm.length).set(m.pcm);
				this.sp = x.sc_sp_new(BLOCK, this.ch, 2);
				// Output buffer sized for this channel count.
				x.sc_free(this.out, HALF * 2 * 2);
				this.out = x.sc_alloc(HALF * this.ch * 2);
				this.seek(0);
				break;
			}
			case 'play':
				this.playing = true;
				break;
			case 'pause':
				this.playing = false;
				break;
			case 'seek':
				this.seek(m.frame);
				break;
			case 'speed':
				this.speed = m.value;
				break;
			case 'pitch':
				this.semitones = m.value;
				break;
			case 'matrix':
				this.matrix = m.value;
				break;
			case 'loop':
				this.loop = m.value;
				break;
			case 'eq': {
				if (this.eq) x.sc_eq_free(this.eq);
				this.eq = 0;
				if (m.gains.some((g) => g !== 0)) {
					const f = x.sc_alloc(80);
					const g = x.sc_alloc(80);
					new Float64Array(x.memory.buffer, f, 10).set(m.freqs);
					new Float64Array(x.memory.buffer, g, 10).set(m.gains);
					this.eq = x.sc_eq_new(sampleRate, m.bw, f, g, 1.0);
					x.sc_free(f, 80);
					x.sc_free(g, 80);
				}
				break;
			}
		}
	}

	seek(frame) {
		if (!this.sp) return;
		const f = Math.max(0, Math.min(this.frames, frame));
		this.x.sc_sp_set_pos(this.sp, f);
		this.ringLen = 0;
		this.ringPos = 0;
		this.blockStart = this.blockEnd = f;
		this.report(true);
	}

	/** Render the next HALF frames into the ring. */
	refill() {
		const x = this.x;
		const pos = x.sc_sp_pos(this.sp);
		if (this.loop && pos >= this.loop[1]) {
			x.sc_sp_set_pos(this.sp, this.loop[0]);
		} else if (pos >= this.frames) {
			this.playing = false;
			this.port.postMessage({ type: 'ended' });
			return false;
		}
		this.blockStart = x.sc_sp_pos(this.sp);
		x.sc_sp_process(this.sp, this.src, this.frames, this.ch, this.out, HALF, this.speed, this.semitones);
		this.blockEnd = x.sc_sp_pos(this.sp);
		if (this.ch === 2 && this.matrix) x.sc_matrix(this.out, HALF, this.matrix);
		if (this.eq) x.sc_eq_process(this.eq, this.out, HALF, this.ch);
		const pcm = new Int16Array(x.memory.buffer, this.out, HALF * this.ch);
		for (let i = 0; i < HALF; i++) {
			const l = pcm[i * this.ch] / 32768;
			this.ring[i * 2] = l;
			this.ring[i * 2 + 1] = this.ch === 2 ? pcm[i * 2 + 1] / 32768 : l;
		}
		this.ringLen = HALF;
		this.ringPos = 0;
		return true;
	}

	/** Current source position (frames), interpolated inside the playing block. */
	position() {
		const t = this.ringLen ? this.ringPos / this.ringLen : 0;
		return this.blockStart + (this.blockEnd - this.blockStart) * t;
	}

	report(force) {
		if (force || currentTime - this.lastReport > 0.03) {
			this.lastReport = currentTime;
			this.port.postMessage({ type: 'pos', frame: this.position(), playing: this.playing });
		}
	}

	process(_inputs, outputs) {
		const out = outputs[0];
		const n = out[0].length;
		if (!this.playing || !this.sp) {
			this.report(false);
			return true;
		}
		for (let i = 0; i < n; i++) {
			if (this.ringPos >= this.ringLen && !this.refill()) break;
			out[0][i] = this.ring[this.ringPos * 2];
			if (out[1]) out[1][i] = this.ring[this.ringPos * 2 + 1];
			this.ringPos++;
		}
		this.report(false);
		return true;
	}
}

registerProcessor('soundtool-player', Player);
