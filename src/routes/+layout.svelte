<script lang="ts">
	import '../app.css';

	let { children } = $props();
</script>

<svelte:head>
	<title>SoundTool</title>
	<meta
		name="description"
		content="Transcription helper: piano-roll spectrum, chords, tempo, slow-down and pitch shift in the browser."
	/>
</svelte:head>

<div class="h-screen bg-neutral-950 text-neutral-200">
	{@render children()}
</div>
