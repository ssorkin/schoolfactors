<script>
	// One lever for a year's layoffs, in dollars, starting at the district's number. The engine
	// spreads it over the jobs contracts leave open; the table shows where it lands.
	import { YEARS, FY, planCuts, planLayoffs, planNew, maxMore, neededFrom } from './engine.js';
	import { int, money } from './format.js';
	import Num from './Num.svelte';
	let { data, schools, game = $bindable(), result, y, cap = null, disabled = false, reopened = false } = $props();
	const WHY = {
		teachers: 'Extra teachers and coaches bought by schools. Contract class sizes stay funded.',
		administrators: 'Assistant principals. Every school keeps a principal.',
		counseling: 'Extra positions bought by schools. Required minimums stay.',
		other_classified: 'New staffing rules put some aides and community representatives back.',
		coordinators: 'Schools bought about two-thirds of these with SENI.',
		clerical: 'Extra positions first, then standard staffing. Schools will need more students for each one.',
		custodians: 'Extra positions bought by schools first, then standard staffing.',
		aides: 'Extra aides bought by schools. Transitional kindergarten aides stay.',
		teacher_assistants: 'Mostly bought by schools with SENI.',
		central: "The district hasn't said which jobs.",
		police: "Estimated at the central office's average cost."
	};
	let year = $derived(FY[YEARS[y]]);
	// Limits ignore notices while they can still be sent.
	let free = $derived.by(() => { const s = $state.snapshot(game); if (cap == null && s.notices) s.notices[y] = null; return s; });
	let district = $derived(Math.round(planNew(data, free, y)));
	let room = $derived(maxMore(data, schools, free, y));
	let most = $derived(cap ?? district + room);
	let value = $derived(Math.max(0, Math.min(most, district + game.more[y])));
	let need = $derived(Math.ceil(neededFrom(result, y)));
	let vote = $derived(planLayoffs(data, game, y));
	let mine = $derived(result.cuts.list.filter((c) => c.auto && c.year === YEARS[y]));
	let label = (id) => data.jobs[id]?.label ?? (id === 'police' ? 'School police' : 'Central office');
	function set(v) { game.more[y] = Math.max(0, Math.min(most, Math.round(v))) - district; }
	let rows = $derived.by(() => {
		const cut = { ...(game.rif[y] ? vote.jobs : {}) };
		for (const c of mine) cut[c.job] = (cut[c.job] ?? 0) + c.applied;
		return Object.entries(cut).filter(([, n]) => n >= 0.5).map(([id, n]) => {
			const add = data.required_positions[id]?.[y] ?? 0;
			const have = id === 'police' ? null : y ? result.cuts.staff[y - 1][id]?.left : result.cuts.staff[0][id]?.start;
			return { id, label: label(id), have, n, add };
		}).sort((a, b) => b.n - a.n);
	});
	let closed = $derived(rows.reduce((t, r) => t + r.n, 0));
	let added = $derived(rows.reduce((t, r) => t + r.add, 0));
	// The last step of the SENI cut adopted in 2025 also closes positions, outside this number.
	let earlier = $derived(y === 0 && game.rif[0] ? Object.values(planCuts(data, game)[0]).reduce((a, b) => a + b, 0) - vote.positions : 0);
</script>

<div class="lever">
	<label for="cut-{y}">Cost cut from layoffs, {year}</label>
	<div class="row">
		<input id="cut-{y}" type="range" min="0" max={Math.max(most, 1)} step="1" {value} disabled={disabled || !most} oninput={(e) => set(+e.currentTarget.value)} />
		<span>$<Num {value} step={5} label="Cost cut in {year}, $ millions a year" {disabled} live={set} done={set} />M a year</span>
	</div>
	<p class="say" aria-live="polite">
		{#if value === district}This is the district's own number.{:else if value > district}<b>{money(value - district)} more</b> than the district's {money(district)}.{:else}<b>{money(district - value)} less</b> than the district's {money(district)}.{/if}
		{#if cap != null}You can't go above what you sent notices for.{:else if value >= most && room > 0}That is the most the contracts and our limits allow.{:else}Contracts and our limits allow up to {money(most)}.{/if}
		{#if value !== district && district <= most && !disabled}<button type="button" onclick={() => set(district)}>Back to the district's number</button>{/if}
	</p>
	{#if !game.rif[y]}<p class="say flag">The board's vote below is set to reject the district's part of this, so only what you added counts.</p>{/if}
	{#if need && cap == null && !disabled}
		<p class="say">
			{#if value + need <= most}Cutting {money(need)} more would close the gap. <button type="button" onclick={() => set(value + need)}>Cut that much</button>
			{:else}Closing the gap with layoffs alone would take {money(need)} more. {value < most ? `Contracts leave room for ${money(most - value)}.` : 'Contracts leave no more room.'} The rest has to come from somewhere else. {#if value < most}<button type="button" onclick={() => set(most)}>Cut to the limit</button>{/if}{/if}
		</p>
	{/if}
</div>

{#if rows.length}
	<details open>
		<summary>Where it lands: about {int(closed)} positions</summary>
		<div class="scroll"><table>
			<thead><tr><th>Job</th><th class="n">Positions now</th><th class="n">Closed</th><th class="n">Added by new rules</th><th class="n">Net loss</th></tr></thead>
			<tbody>
				{#each rows as r (r.id)}
					<tr><th scope="row">{r.label}<small>{WHY[r.id] ?? ''}</small></th><td class="n">{r.have == null ? '—' : int(r.have)}</td><td class="n">{int(r.n)}{#if r.have}<small>{Math.round((100 * r.n) / r.have)}%</small>{/if}</td><td class="n">{r.add ? `+${int(r.add)}` : '—'}</td><td class="n"><b>{int(r.n - r.add)}</b></td></tr>
				{/each}
				<tr class="sum"><th scope="row">Total</th><td></td><td class="n">{int(closed)}</td><td class="n">{added ? `+${int(added)}` : '—'}</td><td class="n">{int(closed - added)}</td></tr>
			</tbody>
		</table></div>
		<p class="note">This is our estimate; the district hasn't published a list by job. {reopened ? 'This lever' : 'It'} never cuts required class sizes, counselors, nurses, secondary school librarians or transitional kindergarten aides. Beyond the district's plan, jobs with no contract minimum we could find, like custodians and office staff, lose at most a quarter of their standard staffing. Every school keeps a principal.</p>
		<p class="note">Closed positions are not the same as people laid off. Some are vacant, and people with more seniority can move into other jobs. The game assumes the district's forecast already pays for the added positions.{#if earlier > 0.5}{' '}The last part of a SENI cut adopted in 2025 closes about {int(earlier)} more positions. It is in the game's totals but not in this number.{/if} <a href="/lausd/budget/method">How we estimate this</a></p>
	</details>
{/if}

<style>
	.lever { margin: 0.5rem 0 0.8rem; max-width: 48rem; }
	label { font-weight: 600; font-size: 0.95rem; }
	.row { display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; align-items: center; }
	.row input[type='range'] { flex: 1 1 14rem; min-width: 0; accent-color: #2a78d6; height: 2rem; }
	.row span { white-space: nowrap; }
	.flag { color: #8c3f1f; }
	.say { font-size: 0.93rem; margin: 0.2rem 0; }
	button { font: inherit; border: 0; background: none; color: #1c5cab; text-decoration: underline; padding: 0; cursor: pointer; }
	details { margin: 0.6rem 0 0.9rem; }
	summary { cursor: pointer; font-weight: 600; font-size: 0.93rem; }
	.note { margin: 0.4rem 0; max-width: 48rem; font-size: 0.86rem; color: #52514e; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; width: 100%; max-width: 48rem; font-size: 0.88rem; }
	th, td { padding: 0.3rem 0.5rem 0.3rem 0; border-bottom: 1px solid #f0eadf; text-align: left; font-weight: 500; vertical-align: top; }
	thead th { color: #6f6a61; font-size: 0.8rem; }
	.n { text-align: right; font-variant-numeric: tabular-nums; }
	.sum > * { font-weight: 700; border-top: 1px solid #b9b2a5; }
	small { display: block; color: #6f6a61; font-size: 0.76rem; font-weight: 400; }
	a { color: #1c5cab; }
	@media (max-width: 560px) { th small { display: none; } }
</style>
