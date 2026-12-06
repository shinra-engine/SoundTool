<script lang="ts">
	import PianoRoll from '$lib/components/PianoRoll.svelte';
	import EqPanel from '$lib/components/EqPanel.svelte';
	import { engine, MATRIX_NAMES, PLANE_NAMES } from '$lib/audio/engine.svelte';
	import { toMidi } from '$lib/utils/midi';

	let fileInput: HTMLInputElement;
	let roll: ReturnType<typeof PianoRoll>;
	let gain = $state(64);
	let contrast = $state(0);
	let showEq = $state(false);
	let dragOver = $state(false);

	const fmt = (s: number) => {
		if (!isFinite(s)) return '0:00.0';
		const m = Math.floor(s / 60);
		return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
	};
	const now = $derived(engine.position / engine.sr);

	function pick(e: Event) {
		const f = (e.target as HTMLInputElement).files?.[0];
		if (f) engine.open(f);
	}

	function drop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		const f = e.dataTransfer?.files?.[0];
		if (f) engine.open(f);
	}

	function exportMidi() {
		const bytes = toMidi(engine.notes, engine.bpm, engine.offsetMs);
		const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'audio/midi' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = (engine.fileName.replace(/\.[^.]+$/, '') || 'soundtool') + '.mid';
		a.click();
		URL.revokeObjectURL(url);
	}

	function onKey(e: KeyboardEvent) {
		const t = e.target as HTMLElement;
		if (t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
		const k = e.key.toLowerCase();
		if (k === ' ') {
			e.preventDefault();
			engine.toggle();
		} else if (k === 'arrowleft') engine.seekSec(now - (e.shiftKey ? 10 : 2));
		else if (k === 'arrowright') engine.seekSec(now + (e.shiftKey ? 10 : 2));
		else if (k === 'home')
			engine.seekSec(engine.loopOn && engine.loopA !== null ? engine.loopA : 0);
		else if (k === 'a') engine.markA();
		else if (k === 'b') engine.markB();
		else if (k === 'l') engine.toggleLoop();
		else if (k === 't') engine.tap();
		else if (k === '[')
			engine.setSpeed(Math.max(0.25, Math.round((engine.speed - 0.05) * 100) / 100));
		else if (k === ']') engine.setSpeed(Math.min(2, Math.round((engine.speed + 0.05) * 100) / 100));
		else if (k === '-') engine.setPitch(Math.max(-24, engine.semitones - 1));
		else if (k === '=' || k === '+') engine.setPitch(Math.min(24, engine.semitones + 1));
		else if (k === 'f') roll?.followPlayhead();
	}

	const btn = 'rounded px-2.5 py-1 text-sm bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40';
	const label = 'text-xs text-neutral-400';
</script>

<svelte:window onkeydown={onKey} />

<div
	class="flex h-full flex-col"
	role="application"
	ondragover={(e) => {
		e.preventDefault();
		dragOver = true;
	}}
	ondragleave={() => (dragOver = false)}
	ondrop={drop}
>
	<!-- Toolbar -->
	<header class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-800 px-3 py-2">
		<div class="flex items-center gap-2">
			<span class="font-semibold tracking-wide text-fuchsia-300">SoundTool</span>
			<button class={btn} onclick={() => fileInput.click()}>Open</button>
			<input
				bind:this={fileInput}
				type="file"
				accept="audio/*,video/*"
				class="hidden"
				onchange={pick}
			/>
			<span class="max-w-56 truncate text-xs text-neutral-400" title={engine.fileName}>
				{engine.fileName || 'No file'}
			</span>
		</div>

		<div class="flex items-center gap-1.5">
			<button class={btn} disabled={!engine.fileName} onclick={() => engine.seekSec(0)} title="Home"
				>⏮</button
			>
			<button
				class="{btn} w-16"
				disabled={!engine.fileName}
				onclick={() => engine.toggle()}
				title="Space"
			>
				{engine.playing ? '❚❚ Pause' : '▶ Play'}
			</button>
			<span class="w-32 text-center font-mono text-sm tabular-nums">
				{fmt(now)} / {fmt(engine.duration)}
			</span>
		</div>

		<div class="flex items-center gap-1.5">
			<button class={btn} disabled={!engine.fileName} onclick={() => engine.markA()} title="A"
				>A</button
			>
			<button class={btn} disabled={!engine.fileName} onclick={() => engine.markB()} title="B"
				>B</button
			>
			<button
				class="{btn} {engine.loopOn ? 'bg-sky-700 hover:bg-sky-600' : ''}"
				disabled={engine.loopA === null || engine.loopB === null}
				onclick={() => engine.toggleLoop()}
				title="L">⟲ Loop</button
			>
		</div>

		<label class="flex items-center gap-2">
			<span class={label}>Speed</span>
			<input
				type="range"
				min="0.25"
				max="2"
				step="0.05"
				value={engine.speed}
				oninput={(e) => engine.setSpeed(+e.currentTarget.value)}
				class="w-24"
			/>
			<span class="w-10 font-mono text-xs">{engine.speed.toFixed(2)}×</span>
		</label>

		<label class="flex items-center gap-2">
			<span class={label}>Pitch</span>
			<input
				type="range"
				min="-12"
				max="12"
				step="1"
				value={engine.semitones}
				oninput={(e) => engine.setPitch(+e.currentTarget.value)}
				class="w-24"
			/>
			<span class="w-8 font-mono text-xs">{engine.semitones > 0 ? '+' : ''}{engine.semitones}</span>
		</label>

		<label class="flex items-center gap-2">
			<span class={label}>Filter</span>
			<select
				class="rounded bg-neutral-800 px-1.5 py-1 text-sm"
				value={engine.matrix}
				disabled={engine.channels !== 2}
				onchange={(e) => engine.setMatrix(+e.currentTarget.value)}
			>
				{#each MATRIX_NAMES as n, i (n)}<option value={i}>{n}</option>{/each}
			</select>
		</label>

		<button class="{btn} {showEq ? 'bg-neutral-600' : ''}" onclick={() => (showEq = !showEq)}
			>EQ</button
		>

		<label class="flex items-center gap-2">
			<span class={label}>Vol</span>
			<input
				type="range"
				min="0"
				max="1.5"
				step="0.01"
				value={engine.volume}
				oninput={(e) => engine.setVolume(+e.currentTarget.value)}
				class="w-20"
			/>
		</label>
	</header>

	<!-- Analysis bar -->
	<div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-800 px-3 py-1.5">
		<label class="flex items-center gap-2">
			<span class={label}>Channel</span>
			<select
				class="rounded bg-neutral-800 px-1.5 py-1 text-sm"
				value={engine.plane}
				disabled={engine.channels !== 2}
				onchange={(e) => engine.setPlane(+e.currentTarget.value)}
			>
				{#each PLANE_NAMES as n, i (n)}<option value={i}>{n}</option>{/each}
			</select>
		</label>

		<label class="flex items-center gap-2">
			<span class={label}>Gain</span>
			<input type="range" min="4" max="1024" step="1" bind:value={gain} class="w-24" />
		</label>
		<label class="flex items-center gap-2">
			<span class={label}>Contrast</span>
			<input type="range" min="0" max="99" step="1" bind:value={contrast} class="w-20" />
		</label>

		<div class="flex items-center gap-2">
			<span class={label}>Tempo</span>
			<input
				type="number"
				min="30"
				max="300"
				step="0.01"
				bind:value={engine.bpm}
				onchange={() => engine.detectChords()}
				class="w-20 rounded bg-neutral-800 px-1.5 py-0.5 text-sm"
			/>
			<button
				class={btn}
				disabled={!engine.params || engine.analyzing}
				onclick={() => engine.detectTempo()}>Detect</button
			>
			<button class={btn} disabled={!engine.params} onclick={() => engine.tap()} title="T"
				>Tap</button
			>
		</div>

		<div class="flex items-center gap-2">
			<span class={label}>Sensitivity</span>
			<input
				type="range"
				min="10"
				max="1000"
				step="10"
				bind:value={engine.sensitivity}
				class="w-20"
			/>
			<select class="rounded bg-neutral-800 px-1.5 py-1 text-sm" bind:value={engine.quantize}>
				<option value={4}>♩ 1/4</option>
				<option value={8}>♪ 1/8</option>
				<option value={16}>1/16</option>
				<option value={32}>1/32</option>
			</select>
			<button
				class={btn}
				disabled={!engine.params || engine.analyzing}
				onclick={() => engine.transcribe()}>Transcribe</button
			>
			<button class={btn} disabled={!engine.notes.length} onclick={exportMidi}>Export MIDI</button>
			{#if engine.notes.length}
				<button class={btn} onclick={() => (engine.notes = [])}>Clear</button>
			{/if}
		</div>

		<div class="ml-auto flex items-center gap-2 text-xs text-neutral-400">
			{#if engine.analyzing && engine.params}
				Analyzing {Math.round((100 * engine.analyzedFrames) / engine.params.nFrames)}%
			{:else if engine.busy}
				{engine.busy}
			{/if}
			<button class={btn} onclick={() => roll?.zoom(1 / 1.5)}>−</button>
			<button class={btn} onclick={() => roll?.zoom(1.5)}>+</button>
		</div>
	</div>

	{#if engine.error}
		<div class="bg-red-950 px-3 py-1.5 text-sm text-red-200">{engine.error}</div>
	{/if}

	<main class="relative min-h-0 flex-1">
		<PianoRoll bind:this={roll} {gain} {contrast} />
		{#if showEq}
			<div class="absolute top-2 right-2"><EqPanel /></div>
		{/if}
		{#if dragOver}
			<div
				class="pointer-events-none absolute inset-0 grid place-items-center border-4 border-dashed border-fuchsia-400/60 bg-black/50 text-xl"
			>
				Drop to open
			</div>
		{/if}
	</main>

	<footer class="border-t border-neutral-800 px-3 py-1 text-[11px] text-neutral-500">
		Space play/pause · ←/→ seek · A/B/L loop · [ ] speed · −/+ pitch · T tap tempo · F follow · DSP:
		sound-core (Rust → WebAssembly)
	</footer>
</div>
