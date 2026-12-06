<script lang="ts">
	// Piano-roll spectrum view: pitch on the vertical axis (keyboard on the left),
	// time on the horizontal axis, with chords, beat grid, transcribed notes,
	// loop region and playhead.
	import { engine } from '$lib/audio/engine.svelte';
	import { BLACK_KEY, PAL_BLACK, PAL_WHITE, frameIndices } from '$lib/utils/palette';

	let { gain = 64, contrast = 0 }: { gain?: number; contrast?: number } = $props();

	const KEY_W = 56;
	const TOP = 40; // chord strip (20) + ruler (20)

	let host: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let width = $state(800);
	let height = $state(500);

	// View: seconds at left edge, pixels per second, pixels per semitone, vertical scroll (px from top).
	let scrollSec = $state(0);
	let pxPerSec = $state(120);
	let rowH = $state(9);
	let scrollY = $state(-1); // -1: centre on first layout
	let follow = $state(true);

	const p = $derived(engine.params);
	const nSemi = $derived(p?.nSemi ?? 84);
	const noteLo = $derived(p?.noteLo ?? 24);
	const rollH = $derived(nSemi * rowH);
	const viewH = $derived(height - TOP);
	const viewW = $derived(width - KEY_W);

	const off = document.createElement('canvas');
	const offCtx = off.getContext('2d')!;

	$effect(() => {
		const ro = new ResizeObserver(() => {
			width = host.clientWidth;
			height = host.clientHeight;
		});
		ro.observe(host);
		return () => ro.disconnect();
	});

	$effect(() => {
		if (scrollY < 0 && viewH > 0) scrollY = Math.max(0, (rollH - viewH) / 2);
	});

	// Page the view to keep the playhead visible while playing.
	$effect(() => {
		const t = engine.position / engine.sr;
		if (!follow || !engine.playing) return;
		const span = viewW / pxPerSec;
		if (t < scrollSec || t > scrollSec + span * 0.9) scrollSec = Math.max(0, t - span * 0.1);
	});

	const clampY = (y: number) => Math.max(0, Math.min(Math.max(0, rollH - viewH), y));
	/** y (px inside the roll area) of the top edge of MIDI note n. */
	const noteY = (n: number) => (noteLo + nSemi - 1 - n) * rowH - scrollY;
	const secX = (s: number) => KEY_W + (s - scrollSec) * pxPerSec;

	function drawSpectrum(ctx: CanvasRenderingContext2D) {
		const spec = engine.spec;
		if (!p || !spec) return;
		const nb = p.nSemi * p.div;
		const f0 = Math.max(0, Math.floor(scrollSec * p.fps));
		const f1 = Math.min(
			engine.analyzedFrames,
			Math.ceil((scrollSec + viewW / pxPerSec) * p.fps) + 1
		);
		const n = f1 - f0;
		if (n <= 0) return;
		if (off.width !== n || off.height !== nb) {
			off.width = n;
			off.height = nb;
		}
		const img = offCtx.createImageData(n, nb);
		const px = new Uint32Array(img.data.buffer);
		const v = new Int32Array(nb);
		for (let t = 0; t < n; t++) {
			frameIndices(spec.subarray((f0 + t) * nb, (f0 + t + 1) * nb), gain, contrast, v);
			for (let b = 0; b < nb; b++) {
				const semi = (Math.floor(b / p.div) + noteLo) % 12;
				const pal = BLACK_KEY[semi] ? PAL_BLACK : PAL_WHITE;
				px[(nb - 1 - b) * n + t] = pal[v[b]]; // high bins at the top
			}
		}
		offCtx.putImageData(img, 0, 0);
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(off, 0, 0, n, nb, secX(f0 / p.fps), TOP - scrollY, (n / p.fps) * pxPerSec, rollH);
	}

	function draw() {
		const dpr = devicePixelRatio || 1;
		if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
			canvas.width = width * dpr;
			canvas.height = height * dpr;
		}
		const ctx = canvas.getContext('2d')!;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = '#0b0b0f';
		ctx.fillRect(0, 0, width, height);

		// Roll area clip
		ctx.save();
		ctx.beginPath();
		ctx.rect(KEY_W, TOP, viewW, viewH);
		ctx.clip();
		// Row backgrounds where nothing is analysed yet
		for (let s = 0; s < nSemi; s++) {
			const note = noteLo + s;
			const y = TOP + noteY(note);
			if (y > height || y + rowH < TOP) continue;
			ctx.fillStyle = BLACK_KEY[note % 12] ? '#0a0a0e' : '#18181e';
			ctx.fillRect(KEY_W, y, viewW, rowH);
		}
		drawSpectrum(ctx);

		// Octave lines
		ctx.strokeStyle = 'rgba(255,255,255,0.12)';
		ctx.lineWidth = 1;
		for (let s = 0; s < nSemi; s++) {
			const note = noteLo + s;
			if (note % 12) continue;
			const y = Math.round(TOP + noteY(note) + rowH) + 0.5;
			ctx.beginPath();
			ctx.moveTo(KEY_W, y);
			ctx.lineTo(width, y);
			ctx.stroke();
		}

		// Beat grid
		if (engine.tempoKnown) {
			const beat = 60 / engine.bpm;
			const t0 = engine.offsetMs / 1000;
			let k = Math.floor((scrollSec - t0) / beat);
			for (let t = t0 + k * beat; t < scrollSec + viewW / pxPerSec; t += beat, k++) {
				const x = Math.round(secX(t)) + 0.5;
				ctx.strokeStyle = k % 4 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.08)';
				ctx.beginPath();
				ctx.moveTo(x, TOP);
				ctx.lineTo(x, height);
				ctx.stroke();
			}
		}

		// Transcribed notes
		if (engine.notes.length) {
			ctx.lineWidth = 1.5;
			for (const nt of engine.notes) {
				const x0 = secX(engine.tickToSec(nt.startTick));
				const x1 = secX(engine.tickToSec(nt.endTick));
				if (x1 < KEY_W || x0 > width) continue;
				const y = TOP + noteY(nt.note);
				ctx.fillStyle = `rgba(255,255,255,${0.15 + (nt.velocity / 127) * 0.35})`;
				ctx.fillRect(x0, y + 1, Math.max(2, x1 - x0), rowH - 2);
				ctx.strokeStyle = '#ffffff';
				ctx.strokeRect(x0 + 0.5, y + 1.5, Math.max(2, x1 - x0) - 1, rowH - 3);
			}
		}

		// Loop region
		if (engine.loopA !== null) {
			const xa = secX(engine.loopA);
			const xb = engine.loopB !== null ? secX(engine.loopB) : xa + 1;
			ctx.fillStyle = engine.loopOn ? 'rgba(56,189,248,0.14)' : 'rgba(148,163,184,0.10)';
			ctx.fillRect(xa, TOP, Math.max(1, xb - xa), viewH);
		}
		ctx.restore();

		// Ruler + chord strip
		ctx.fillStyle = '#16161c';
		ctx.fillRect(KEY_W, 0, viewW, TOP);
		ctx.save();
		ctx.beginPath();
		ctx.rect(KEY_W, 0, viewW, TOP);
		ctx.clip();
		ctx.font = '11px system-ui, sans-serif';
		ctx.textBaseline = 'middle';
		if (engine.tempoKnown) {
			const beat = 60 / engine.bpm;
			const t0 = engine.offsetMs / 1000;
			let bar = Math.floor((scrollSec - t0) / (beat * 4));
			for (let t = t0 + bar * beat * 4; t < scrollSec + viewW / pxPerSec; t += beat * 4, bar++) {
				const x = Math.round(secX(t)) + 0.5;
				ctx.strokeStyle = '#555';
				ctx.beginPath();
				ctx.moveTo(x, 20);
				ctx.lineTo(x, TOP);
				ctx.stroke();
				ctx.fillStyle = '#aaa';
				ctx.fillText(String(bar + 1), x + 3, 30);
			}
		} else {
			const step = pxPerSec > 60 ? 1 : pxPerSec > 15 ? 5 : 15;
			for (
				let s = Math.floor(scrollSec / step) * step;
				s < scrollSec + viewW / pxPerSec;
				s += step
			) {
				const x = Math.round(secX(s)) + 0.5;
				ctx.strokeStyle = '#555';
				ctx.beginPath();
				ctx.moveTo(x, 20);
				ctx.lineTo(x, TOP);
				ctx.stroke();
				ctx.fillStyle = '#aaa';
				ctx.fillText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, x + 3, 30);
			}
		}
		if (p) {
			for (const c of engine.chords) {
				if (!c.name) continue;
				const x0 = secX(c.f0 / p.fps);
				const x1 = secX(c.f1 / p.fps);
				if (x1 < KEY_W || x0 > width) continue;
				ctx.fillStyle = '#2a2140';
				ctx.fillRect(x0 + 1, 2, x1 - x0 - 2, 16);
				ctx.fillStyle = '#f0abfc';
				ctx.fillText(c.name, x0 + 5, 10);
			}
		}
		ctx.restore();

		// Keyboard
		ctx.save();
		ctx.beginPath();
		ctx.rect(0, TOP, KEY_W, viewH);
		ctx.clip();
		for (let s = 0; s < nSemi; s++) {
			const note = noteLo + s;
			const y = TOP + noteY(note);
			if (y > height || y + rowH < TOP) continue;
			const black = BLACK_KEY[note % 12];
			ctx.fillStyle = black ? '#1c1c1c' : '#f4f4f5';
			ctx.fillRect(0, y, black ? KEY_W * 0.62 : KEY_W, rowH);
			ctx.fillStyle = '#a1a1aa';
			ctx.fillRect(0, y + rowH - 1, KEY_W, 1);
			if (note % 12 === 0 && rowH >= 7) {
				ctx.fillStyle = '#18181b';
				ctx.font = `${Math.min(11, rowH + 1)}px system-ui, sans-serif`;
				ctx.textBaseline = 'middle';
				ctx.fillText(`C${Math.floor(note / 12) - 1}`, KEY_W - 22, y + rowH / 2);
			}
		}
		ctx.restore();
		ctx.fillStyle = '#16161c';
		ctx.fillRect(0, 0, KEY_W, TOP);

		// Playhead
		const xp = secX(engine.position / engine.sr);
		if (xp >= KEY_W && xp <= width) {
			ctx.fillStyle = '#f43f5e';
			ctx.fillRect(Math.round(xp), 0, 2, height);
		}

		// Analysis progress
		if (engine.analyzing && p) {
			ctx.fillStyle = 'rgba(56,189,248,0.8)';
			ctx.fillRect(KEY_W, TOP - 2, (viewW * engine.analyzedFrames) / p.nFrames, 2);
		}
	}

	let raf = 0;
	$effect(() => {
		// Track everything draw() reads.
		void [
			width,
			height,
			scrollSec,
			pxPerSec,
			rowH,
			scrollY,
			gain,
			contrast,
			engine.specVersion,
			engine.position,
			engine.notes,
			engine.chords,
			engine.loopA,
			engine.loopB,
			engine.loopOn,
			engine.tempoKnown,
			engine.bpm,
			engine.offsetMs,
			engine.analyzing,
			p
		];
		cancelAnimationFrame(raf);
		raf = requestAnimationFrame(draw);
	});

	let audio: AudioContext | null = null;
	function playKey(note: number) {
		audio ??= new AudioContext();
		const o = audio.createOscillator();
		const g = audio.createGain();
		o.frequency.value = 440 * 2 ** ((note - 69) / 12);
		o.type = 'triangle';
		g.gain.setValueAtTime(0.25, audio.currentTime);
		g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.6);
		o.connect(g).connect(audio.destination);
		o.start();
		o.stop(audio.currentTime + 0.6);
	}

	let drag: { x: number; sec: number; mode: 'loop' | 'pan'; y: number; scrollY: number } | null =
		null;

	function onDown(e: PointerEvent) {
		const r = canvas.getBoundingClientRect();
		const x = e.clientX - r.left;
		const y = e.clientY - r.top;
		const sec = scrollSec + (x - KEY_W) / pxPerSec;
		if (x < KEY_W && y > TOP) {
			const note = noteLo + nSemi - 1 - Math.floor((y - TOP + scrollY) / rowH);
			playKey(note);
			return;
		}
		canvas.setPointerCapture(e.pointerId);
		if (y < TOP || e.shiftKey) {
			drag = { x, sec, mode: 'loop', y, scrollY };
			engine.loopA = Math.max(0, sec);
			engine.loopB = null;
			engine.loopOn = false;
		} else {
			drag = { x, sec, mode: 'pan', y, scrollY };
		}
	}

	function onMove(e: PointerEvent) {
		if (!drag) return;
		const r = canvas.getBoundingClientRect();
		const x = e.clientX - r.left;
		const y = e.clientY - r.top;
		if (drag.mode === 'loop') {
			const sec = scrollSec + (x - KEY_W) / pxPerSec;
			const [a, b] = sec < drag.sec ? [sec, drag.sec] : [drag.sec, sec];
			engine.loopA = Math.max(0, a);
			engine.loopB = b;
		} else if (Math.abs(x - drag.x) > 3 || Math.abs(y - drag.y) > 3) {
			follow = false;
			scrollSec = Math.max(0, drag.sec - (x - KEY_W) / pxPerSec);
			scrollY = clampY(drag.scrollY - (y - drag.y));
		}
	}

	function onUp(e: PointerEvent) {
		if (!drag) return;
		const r = canvas.getBoundingClientRect();
		const x = e.clientX - r.left;
		const y = e.clientY - r.top;
		const moved = Math.abs(x - drag.x) > 3 || Math.abs(y - drag.y) > 3;
		if (drag.mode === 'loop') {
			if (!moved) {
				engine.loopA = engine.loopB = null;
				engine.loopOn = false;
				engine.seekSec(drag.sec);
			} else {
				engine.loopOn = true;
				engine.seekSec(engine.loopA ?? 0);
			}
			engine.syncLoop();
		} else if (!moved) {
			engine.seekSec(drag.sec);
			follow = true;
		}
		drag = null;
	}

	function onWheel(e: WheelEvent) {
		e.preventDefault();
		if (e.ctrlKey || e.metaKey) {
			const r = canvas.getBoundingClientRect();
			const x = e.clientX - r.left;
			const at = scrollSec + (x - KEY_W) / pxPerSec;
			if (e.altKey) {
				rowH = Math.max(3, Math.min(30, rowH * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
				scrollY = clampY(scrollY);
			} else {
				pxPerSec = Math.max(5, Math.min(2000, pxPerSec * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
				scrollSec = Math.max(0, at - (x - KEY_W) / pxPerSec);
			}
		} else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
			follow = false;
			scrollSec = Math.max(0, scrollSec + (e.shiftKey ? e.deltaY : e.deltaX) / pxPerSec);
		} else {
			scrollY = clampY(scrollY + e.deltaY);
		}
	}

	export function zoom(f: number) {
		pxPerSec = Math.max(5, Math.min(2000, pxPerSec * f));
	}
	export function followPlayhead() {
		follow = true;
	}
</script>

<div bind:this={host} class="relative h-full w-full overflow-hidden select-none">
	<canvas
		bind:this={canvas}
		style="width:{width}px;height:{height}px"
		class="block cursor-crosshair touch-none"
		onpointerdown={onDown}
		onpointermove={onMove}
		onpointerup={onUp}
		onwheel={onWheel}
	></canvas>
	{#if !engine.fileName}
		<div class="pointer-events-none absolute inset-0 grid place-items-center text-neutral-400">
			<div class="text-center">
				<p class="text-lg">Drop an audio file here, or use <b>Open</b>.</p>
				<p class="mt-2 text-sm text-neutral-500">
					WAV, MP3, AAC, OGG, FLAC… (whatever your browser decodes)
				</p>
			</div>
		</div>
	{/if}
	<div class="pointer-events-none absolute right-2 bottom-2 text-[11px] text-neutral-500">
		Drag: scroll · Shift/ruler drag: A–B loop · Ctrl+wheel: zoom time · Ctrl+Alt+wheel: zoom pitch
	</div>
</div>
