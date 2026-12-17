<script>
	import { money } from './format.js';
	/** Each fiscal year's balance as successive reports forecast it: one small panel per year. */
	let { reports } = $props();
	const years = [2026, 2027, 2028, 2029, 2030];
	const fy = (y) => `${y - 1}-${String(y).slice(2)}`;
	const all = $derived(reports.flatMap((r) => Object.values(r.values)));
	const W = 190, H = 150, m = { l: 8, r: 8, t: 26, b: 28 };
	let hi = $derived(Math.max(...all)), lo = $derived(Math.min(...all));
	const x = (i) => m.l + 14 + (i / (reports.length - 1)) * (W - m.l - m.r - 28);
	let y = $derived((v) => m.t + ((hi - v) / (hi - lo)) * (H - m.t - m.b));
	let tip = $state(null);
</script>

<div class="panels">
	{#each years as yr}
		{@const pts = reports.map((r, i) => ({ i, v: r.values[yr], r })).filter((p) => p.v != null)}
		<figure>
			<figcaption>{fy(yr)}</figcaption>
			<svg viewBox="0 0 {W} {H}" role="img" aria-label="{fy(yr)}: {pts.map((p) => `${p.r.name} ${money(p.v)}`).join('; ')}">
				<line x1={m.l} x2={W - m.r} y1={y(0)} y2={y(0)} stroke="#8d867a" />
				<polyline fill="none" stroke="#b0552f" stroke-width="2" stroke-linejoin="round" points={pts.map((p) => `${x(p.i)},${y(p.v)}`).join(' ')} />
				{#each pts as p, k}
					<circle cx={x(p.i)} cy={y(p.v)} r="4.5" fill={p.r.plan === 'FSP 1' ? '#fff' : '#b0552f'} stroke={p.r.plan === 'FSP 1' ? '#b0552f' : '#fff'} stroke-width="2" />
					{#if k === 0 || k === pts.length - 1}
						<text x={x(p.i)} y={y(p.v) + (k === 0 && !(pts[1]?.v > p.v + 100) ? -10 : 18)} text-anchor={k === 0 && p.i < 2 ? 'start' : 'end'}>{money(p.v)}</text>
					{/if}
					<circle role="presentation" cx={x(p.i)} cy={y(p.v)} r="13" fill="transparent" onpointerenter={() => (tip = { yr, p })} onpointerleave={() => (tip = null)} />
				{/each}
			</svg>
			<div class="say">{#if tip?.yr === yr}{tip.p.r.name}: <b>{money(tip.p.v)}</b>{/if}</div>
		</figure>
	{/each}
</div>
<details>
	<summary>Show as a table</summary>
	<div class="scroll"><table>
		<thead><tr><th>Report</th><th>Counts on</th>{#each years as yr}<th>{fy(yr)}</th>{/each}</tr></thead>
		<tbody>{#each reports as r}<tr><td>{r.name} ({r.date})</td><td>{r.plan}</td>{#each years as yr}<td class="n">{r.values[yr] == null ? '' : money(r.values[yr])}</td>{/each}</tr>{/each}</tbody>
	</table></div>
</details>

<style>
	.panels { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 0.6rem; }
	figure { margin: 0; }
	figcaption { font-weight: 600; font-size: 0.85rem; }
	svg { width: 100%; display: block; }
	text { font-size: 12px; fill: #211d18; }
	.say { font-size: 0.76rem; min-height: 2.2em; color: #52514e; line-height: 1.3; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; font-size: 0.82rem; }
	th, td { text-align: left; padding: 0.25rem 0.7rem 0.25rem 0; border-bottom: 1px solid #f0eadf; }
	.n { text-align: right; font-variant-numeric: tabular-nums; }
	summary { cursor: pointer; font-size: 0.85rem; color: #1c5cab; }
</style>
