<script>
	// A chalk drawing of a school. The doors stand open, or are chained shut.
	let { locked = false } = $props();
</script>

<svg viewBox="0 0 260 190" class:locked aria-hidden="true">
	<g fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
		<path d="M8 176h244" />
		<path d="M34 176V92h192v84" />
		<path d="M24 94l106-52 106 52" />
		<path d="M112 51V22h36v29M106 22l24-14 24 14" />
		<path d="M130 26v10m-5 0h10" />
		<path d="M226 60V20m0 2l22 7-22 8" />
		<rect x="50" y="112" width="30" height="30" rx="2" /><path d="M65 112v30M50 127h30" />
		<rect x="180" y="112" width="30" height="30" rx="2" /><path d="M195 112v30M180 127h30" />
		<path d="M104 176v-58a26 26 0 0 1 52 0v58" />
	</g>
	{#if locked}
		<g fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
			<path d="M130 94v82" />
			<path d="M100 132l60 22M100 154l60-22" stroke-dasharray="5 5" />
		</g>
		<rect x="120" y="138" width="20" height="16" rx="3" fill="#ff8f7d" /><path d="M124 138v-5a6 6 0 0 1 12 0v5" fill="none" stroke="#ff8f7d" stroke-width="3" />
	{:else}
		<path class="glow" d="M108 176v-58a22 22 0 0 1 44 0v58z" />
		<g fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round">
			<path d="M104 176l-14 8v-64l14-6M156 176l14 8v-64l-14-6" />
		</g>
	{/if}
</svg>

<style>
	svg { width: min(100%, 17rem); height: auto; color: #f3efe2; opacity: 0.92; filter: drop-shadow(0 0 1px rgb(255 255 255 / 0.4)); }
	.glow { fill: #ffc533; animation: glow 3s ease-in-out infinite alternate; }
	@keyframes glow { from { opacity: 0.65; } to { opacity: 1; } }
	.locked { color: #e8c9c4; }
	@media (prefers-reduced-motion: reduce) { .glow { animation: none; } }
</style>
