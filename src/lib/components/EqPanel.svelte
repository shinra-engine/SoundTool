<script lang="ts">
	// 10-band graphic equaliser (sound-core Equalizer, applied in the player worklet).
	import { engine, EQ_FREQS } from '$lib/audio/engine.svelte';

	const label = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(Math.round(f)));
</script>

<div class="rounded-lg border border-neutral-700 bg-neutral-900/95 p-3 shadow-xl">
	<div class="mb-2 flex items-center justify-between">
		<span class="text-sm font-medium">Equalizer</span>
		<button
			class="rounded bg-neutral-800 px-2 py-0.5 text-xs hover:bg-neutral-700"
			onclick={() => engine.resetEq()}>Flat</button
		>
	</div>
	<div class="flex gap-2">
		{#each EQ_FREQS as f, i (f)}
			<div class="flex w-8 flex-col items-center gap-1">
				<span class="font-mono text-[10px] text-neutral-400">
					{engine.eqGains[i] > 0 ? '+' : ''}{engine.eqGains[i]}
				</span>
				<input
					type="range"
					min="-24"
					max="24"
					step="1"
					value={engine.eqGains[i]}
					oninput={(e) => engine.setEq(i, +e.currentTarget.value)}
					class="h-32 w-6"
					style="writing-mode: vertical-lr; direction: rtl"
				/>
				<span class="text-[10px] text-neutral-500">{label(f)}</span>
			</div>
		{/each}
	</div>
</div>
