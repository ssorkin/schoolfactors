<script>
	// Money in the bank at the end of each school year. One bar a year, each labeled with its
	// amount and what it means, so color is never the only signal.
	import { money } from './format.js';
	let { result, height = 230 } = $props();
	const YEARS = ['2026-27', '2027-28', '2028-29', '2029-30'];
	const WORD = { now: 'this year', ok: 'enough', low: 'below minimum', out: 'out of money' };
	const FILL = { now: '#9fb0a8', ok: '#4fae7b', low: '#e9a92b', out: '#e2604d' };
	let width = $state(520);
	const m = { t: 26, b: 44 };
	let v = $derived(result.available);
	let kind = $derived(v.map((x, i) => (i === 0 ? 'now' : x < 0 ? 'out' : x < result.standard[i] ? 'low' : 'ok')));
	let hi = $derived(Math.max(200, ...v));
	let lo = $derived(Math.min(0, ...v));
	// Room for the label that sits beyond each bar's end.
	let span = $derived(height - m.t - m.b - (lo < 0 ? 18 : 0));
	let y = $derived((x) => m.t + ((hi - x) / (hi - lo)) * span);
	let band = $derived(width / 4);
	let bar = $derived(Math.min(64, band * 0.56));
</script>

<div class="chart" bind:clientWidth={width}>
	<svg {width} {height} role="img" aria-label="Money left at the end of each school year. {YEARS.map((l, i) => `${l}: ${money(v[i])}, ${WORD[kind[i]]}`).join('; ')}">
		{#each YEARS as l, i}
			{@const x = band * i + (band - bar) / 2}
			{@const top = Math.min(y(0), y(v[i]))}
			{@const h = Math.max(2, Math.abs(y(v[i]) - y(0)))}
			<rect {x} y={top} width={bar} height={h} rx="4" fill={FILL[kind[i]]} />
			<text class="v" x={x + bar / 2} y={v[i] >= 0 ? top - 7 : top + h + 16} text-anchor="middle">{money(v[i])}</text>
			<text x={x + bar / 2} y={height - 24} text-anchor="middle">{l}</text>
			<text class="w" x={x + bar / 2} y={height - 8} text-anchor="middle">{WORD[kind[i]]}</text>
		{/each}
		<line x1="0" x2={width} y1={y(0)} y2={y(0)} />
	</svg>
</div>

<style>
	.chart { min-width: 0; }
	svg { display: block; overflow: visible; }
	rect { transition: y 0.5s ease, height 0.5s ease, fill 0.3s; }
	line { stroke: currentColor; stroke-width: 1.5; opacity: 0.7; }
	text { font-size: 12.5px; fill: currentColor; opacity: 0.85; }
	.v { font-size: 15px; font-weight: 700; opacity: 1; }
	.w { font-size: 11.5px; font-style: italic; }
	@media (prefers-reduced-motion: reduce) { rect { transition: none; } }
</style>
