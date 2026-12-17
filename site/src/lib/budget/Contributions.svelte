<script>
	import { money, AUTH } from './format.js';
	/** What each choice does to the 2029-30 ending balance, largest first. */
	let { effects } = $props();
	let rows = $derived(
		effects.map((e) => ({ ...e, total: e.d[0] + e.d[1] + e.d[2] })).filter((e) => Math.abs(e.total) >= 0.05).sort((a, b) => b.total - a.total)
	);
	let max = $derived(Math.max(1, ...rows.map((r) => Math.abs(r.total))));
	let neg = $derived(rows.some((r) => r.total < 0));
	let zero = $derived(neg ? 50 : 0);
</script>

{#if rows.length}
	<table>
		<thead><tr><th>Choice</th><th class="bar">Effect on the 2029-30 balance</th><th>2027-28</th><th>2028-29</th><th>2029-30</th></tr></thead>
		<tbody>
			{#each rows as r (r.id)}
				{@const w = (Math.abs(r.total) / max) * (neg ? 36 : 78)}
				<tr>
					<th scope="row">{r.label}<small>{AUTH[r.auth]}{r.oneTime ? ' · one-time' : ''}</small></th>
					<td class="bar"><div class="track">
						<span class="fill" class:down={r.total < 0} style="width:{w}%;left:{r.total < 0 ? zero - w : zero}%"></span>
						<span class="num" style={r.total < 0 ? `right:${100 - zero + w}%` : `left:${zero + w}%`}>{money(r.total, true)}</span>
					</div></td>
					{#each r.d as v}<td class="yr">{money(v, true)}</td>{/each}
				</tr>
			{/each}
		</tbody>
	</table>
{:else}
	<p>Nothing changed yet. These are the district's own numbers.</p>
{/if}

<style>
	table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
	th { text-align: left; font-weight: 500; padding: 0.3rem 0.4rem 0.3rem 0; }
	thead th { font-size: 0.78rem; color: #6f6a61; border-bottom: 1px solid #d7cfc0; }
	thead th:nth-child(n + 3), .yr { text-align: right; font-variant-numeric: tabular-nums; }
	tbody tr { border-bottom: 1px solid #f0eadf; }
	small { display: block; color: #6f6a61; }
	.bar { width: 42%; }
	.track { position: relative; height: 16px; margin-right: 2.6rem; }
	.fill { position: absolute; top: 2px; height: 12px; background: #2a78d6; border-radius: 0 4px 4px 0; }
	.fill.down { background: #b0552f; border-radius: 4px 0 0 4px; }
	.num { position: absolute; top: -2px; padding: 0 5px; font-weight: 600; white-space: nowrap; }
	@media (max-width: 640px) { .yr, thead th:nth-child(n + 3) { display: none; } .bar { width: 52%; } }
</style>
