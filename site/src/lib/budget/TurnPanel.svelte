<script>
	// One turn of the calendar game, playable on its own: winter sends layoff notices,
	// spring makes final layoffs (never more than the notices) and adopts the budget.
	import { YEARS, FY, pool, costPerPosition, cutAt, withCut } from './engine.js';
	import { int, money } from './format.js';
	let { data, schools, game = $bindable(), play = $bindable(), result, needed, august, short, advance, go } = $props();
	const PHASES = [
		['Winter 2027', 'Plan the 2027-28 budget. Layoff notices are due March 15, 2027.'],
		['Spring 2027', 'Make final layoffs, pick fall closures, and adopt the 2027-28 budget by June 30. The test now reaches 2029-30.'],
		['Winter 2028', '2027-28 is locked. Plan 2028-29. Layoff notices are due March 15, 2028.'],
		['Spring 2028', 'Adopt the 2028-29 budget by June 30. Furloughs and premium sharing must be settled by now.'],
		['Winter 2029', '2028-29 is locked. This is the last chance to change 2029-30. Layoff notices are due March 15, 2029.'],
		['Spring 2029', 'Make final layoffs and adopt the 2029-30 budget.']
	];
	const DISTRICT = { type: 'district' };
	let y = $derived(Math.floor(play.turn / 2));
	let winter = $derived(play.turn % 2 === 0);
	let year = $derived(FY[YEARS[y]]);
	let sent = $derived(game.notices?.[y] ?? {});
	let total = $derived(Object.values(needed).reduce((a, b) => a + b, 0));
	let sentTotal = $derived(Object.values(sent).reduce((a, b) => a + b, 0));
	let gone = $derived(y ? result.cuts.fte[y - 1] : {}); // cut in earlier, locked years
	let jobs = $derived(
		[...Object.entries(data.jobs).filter(([, j]) => j.funds.gf_unres).map(([id, j]) => [id, j.label]), ['central', 'Central office']]
			.map(([id, label]) => ({ id, label, have: pool(data, schools, { job: id, fund: 'gf_unres', scope: DISTRICT }) - (gone[id] ?? 0) }))
			.filter((j) => j.have >= 20)
	);
	// Spring lists only jobs that got notices, unless the August window reopens them all.
	let listed = $derived(winter || august ? jobs : jobs.filter((j) => sent[j.id] >= 0.5));
	const inYear = (job) => result.cuts.list.filter((c) => c.year === YEARS[y] && (!job || c.job === job));
	const laid = (job) => inYear(job).reduce((t, c) => t + c.laid, 0);
	let saved = $derived(inYear().reduce((t, c) => t + c.saved, 0));
	const value = (job) => cutAt(game.cuts, job, 'gf_unres', DISTRICT, YEARS[y]);
	const limit = (j) => Math.floor(winter || august ? j.have : Math.min(j.have, sent[j.id] ?? 0));
	function set(j, v) {
		game.cuts = withCut($state.snapshot(game.cuts), j.id, 'gf_unres', DISTRICT, YEARS[y], Math.min(limit(j), Math.max(0, v || 0)));
	}
	const OTHER = $derived(winter
		? [['revenue', 'What the state will do'], ['layoffs', 'Cut by school or region, or raise class sizes'], ['plan', "The district's plan"]]
		: [['closures', 'Close schools'], ['pay', 'Furloughs and pay'], ['plan', "The district's plan"], ['revenue', 'Revenue']]);
</script>

<h3>Turn {play.turn + 1} of 6: {PHASES[play.turn][0]}</h3>
<p>{PHASES[play.turn][1]}</p>
<p class="gap"><b>{short ?? 'You meet the reserve test through 2029-30.'}</b></p>

<h4>{winter ? `Layoff notices for ${year}` : `Final layoffs for ${year}`}</h4>
{#if winter}
	<p>Enter the positions you may cut. You can lay off fewer people in spring, but not more than you notify.{game.start === 'district' ? " These are on top of the cuts already in the district's plan." : ''}</p>
{:else if august}
	<p>Funding per student would rise less than 2%, so state law opens a second layoff window until August 15. You can lay off people who didn't get a March notice.</p>
{:else if sentTotal < 0.5}
	<p>You sent no notices, so you can't lay anyone off for {year}. Your next chance is the {y < 2 ? `${FY[YEARS[y + 1]]} budget` : 'next game'}.</p>
{:else}
	<p>You sent {int(sentTotal)} notices. Lower a number to cancel some of them.</p>
{/if}

{#if listed.length}
	<div class="scroll"><table>
		<thead><tr><th>Job</th>{#if winter}<th class="n">Positions</th>{/if}<th class="n">Saves each</th>{#if !winter}<th class="n">Notices sent</th>{/if}<th class="n">{winter ? 'May cut' : 'Cut'}</th><th class="n">{winter ? 'Notices' : 'Laid off'}</th></tr></thead>
		<tbody>
			{#each listed as j (j.id)}
				<tr>
					<th scope="row">{j.label}</th>
					{#if winter}<td class="n">{int(j.have)}</td>{/if}
					<td class="n">${int(costPerPosition(data, j.id, 'gf_unres', game.seniority) * 1000)}K{j.id === 'teachers' && game.seniority ? '+' : ''}</td>
					{#if !winter}<td class="n">{int(sent[j.id] ?? 0)}</td>{/if}
					<td class="n"><input type="number" min="0" max={limit(j)} step={j.have > 200 ? 25 : 5} value={value(j.id)} aria-label="{j.label}: {winter ? 'positions you may cut' : 'final layoffs'}, {year}" onchange={(e) => { set(j, +e.currentTarget.value); e.currentTarget.value = value(j.id); }} /></td>
					<td class="n">{int(winter ? (needed[j.id] ?? 0) : laid(j.id))}</td>
				</tr>
			{/each}
		</tbody>
	</table></div>
	<p>These layoffs would save <b>{money(saved)}</b> a year.{#if winter}{' '}Notices include <input class="small" type="number" min="0" max="100" step="5" bind:value={play.cushion} aria-label="Extra notices, percent" />% extra, so you have room to change your mind.{/if}</p>
{/if}

<p class="other">Also this turn: {#each OTHER as [k, l]}<button type="button" class="link" onclick={() => go(k)}>{l}</button>{/each}</p>

<div class="act">
	{#if winter}
		{#if total >= 0.5}
			<button type="button" onclick={() => advance(true)} disabled={!schools.length}>Send {int(total)} notices and go to spring</button>
		{:else}
			<button type="button" class="plain" onclick={() => advance(false)} disabled={!schools.length}>Send no notices and go to spring</button>
			<span>{august ? 'A summer layoff window would still be open.' : `You won't be able to lay anyone off for ${year}.`}</span>
		{/if}
	{:else}
		<button type="button" onclick={() => advance(true)} disabled={!schools.length}>Adopt the {year} budget</button>
	{/if}
</div>

<style>
	p { margin: 0.4rem 0; max-width: 48rem; font-size: 0.93rem; }
	h4 { margin: 0.9rem 0 0.2rem; }
	.gap { color: #52514e; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; width: 100%; max-width: 48rem; font-size: 0.88rem; }
	th, td { padding: 0.2rem 0.6rem 0.2rem 0; border-bottom: 1px solid #f0eadf; text-align: left; font-weight: 500; }
	thead th { color: #6f6a61; font-size: 0.8rem; }
	.n { text-align: right; font-variant-numeric: tabular-nums; }
	input { font: inherit; width: 5rem; text-align: right; padding: 0.15rem 0.3rem; }
	.small { width: 3.6rem; }
	button { font: inherit; font-size: 0.9rem; border: 1px solid #b0552f; background: #b0552f; color: #fff; border-radius: 7px; padding: 0.4rem 0.9rem; cursor: pointer; }
	button:disabled { opacity: 0.5; cursor: default; }
	.plain { background: #fff; color: #52514e; border-color: #d7cfc0; }
	.link { background: none; border: 0; color: #1c5cab; text-decoration: underline; padding: 0 0.9rem 0 0; }
	.act { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-top: 0.7rem; font-size: 0.88rem; color: #52514e; }
</style>
