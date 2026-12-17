<script>
	import { money } from './format.js';
	/** Year-end balances: the district's projection beside the player's, per year. */
	let { official, yours, pass, height = 210 } = $props();
	const labels = ['2026-27', '2027-28', '2028-29', '2029-30'];
	let width = $state(640);
	let hover = $state(null);
	const m = { l: 56, r: 10, t: 18, b: 26 };
	let top = $derived(Math.max(500, ...official, ...yours));
	let bottom = $derived(Math.min(-500, ...official, ...yours));
	let step = $derived([250, 500, 1000, 2000, 5000].find((s) => (top - bottom) / s <= 6) ?? 10000);
	let hi = $derived(Math.ceil(top / step) * step);
	let lo = $derived(Math.floor(bottom / step) * step);
	let y = $derived((v) => m.t + ((hi - v) / (hi - lo)) * (height - m.t - m.b));
	let band = $derived((width - m.l - m.r) / 4);
	let bar = $derived(Math.min(24, band / 3));
	let ticks = $derived(Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step));
	// rounded at the data end, square at zero
	function col(x, v) {
		const a = y(0), b = y(v), h = Math.abs(a - b), r = Math.min(4, h), d = v >= 0 ? 1 : -1;
		return `M${x},${a}V${b + d * r}Q${x},${b} ${x + r},${b}H${x + bar - r}Q${x + bar},${b} ${x + bar},${b + d * r}V${a}Z`;
	}
	const tick = (v) => (v === 0 ? '$0' : `${v < 0 ? '−' : ''}$${Math.abs(v) / 1000}B`);
</script>

<div class="chart" bind:clientWidth={width}>
	<div class="legend"><span><i style="background:#b0552f"></i>District projection</span><span><i style="background:#2a78d6"></i>Your plan</span></div>
	<svg {width} {height} role="img" aria-label="Unassigned General Fund balance by year. {labels.map((l, i) => `${l}: district ${money(official[i])}, yours ${money(yours[i])}`).join('; ')}">
		{#each ticks as t}
			<line x1={m.l} x2={width - m.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#8d867a' : '#ece6da'} />
			<text x={m.l - 8} y={y(t) + 4} text-anchor="end">{tick(t)}</text>
		{/each}
		{#each labels as l, i}
			{@const x = m.l + band * i + band / 2}
			<path d={col(x - bar - 1, official[i])} fill="#b0552f" />
			<path d={col(x + 1, yours[i])} fill="#2a78d6" />
			<text x={x} y={height - 8} text-anchor="middle">{l}</text>
			<text class="v" x={x + 1 + bar / 2} y={yours[i] >= 0 ? y(yours[i]) - 5 : Math.min(y(yours[i]) + 14, height - m.b)} text-anchor="middle">{money(yours[i])}</text>
			<rect role="presentation" x={m.l + band * i} y={m.t} width={band} height={height - m.t - m.b} fill="transparent" onpointerenter={() => (hover = i)} onpointerleave={() => (hover = null)} />
		{/each}
	</svg>
	{#if hover != null}
		<div class="tip" style="left:{Math.min(Math.max(m.l + band * hover + band / 2, 90), width - 90)}px">
			<b>{labels[hover]}</b><br />District {money(official[hover])}<br />Yours {money(yours[hover])} ({money(yours[hover] - official[hover], true)})<br />{pass[hover] ? 'Meets the 1% reserve' : 'Below the 1% reserve'}
		</div>
	{/if}
</div>

<style>
	.chart { position: relative; min-width: 0; }
	svg { display: block; }
	text { font-size: 12px; fill: #6f6a61; }
	.v { fill: #211d18; font-weight: 600; }
	.legend { display: flex; gap: 1rem; font-size: 0.8rem; color: #52514e; }
	i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 0.35rem; }
	.tip { position: absolute; top: 24px; transform: translateX(-50%); background: #fff; border: 1px solid #d7cfc0; border-radius: 6px; padding: 0.4rem 0.6rem; font-size: 0.8rem; line-height: 1.4; pointer-events: none; white-space: nowrap; box-shadow: 0 2px 6px rgb(0 0 0 / 0.1); z-index: 3; }
</style>
