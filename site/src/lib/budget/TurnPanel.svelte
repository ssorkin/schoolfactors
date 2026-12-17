<script>
	// One turn of the calendar game, playable on its own: winter sends layoff notices,
	// spring makes final layoffs (never more than the notices) and adopts the budget. The board
	// also votes on the notices the plan itself needs.
	import Closures from './Closures.svelte';
	import CutsMap from './CutsMap.svelte';
	import Num from './Num.svelte';
	import CostCut from './CostCut.svelte';
	import Unlock from './Unlock.svelte';
	import { YEARS, FY, layoffValue, cutsBySchool, cutAt, withCut, cutResult, maxSaving, neededFrom, planLayoffs, planNew, planCovered, maxMore, run } from './engine.js';
	import { int, money } from './format.js';
	let { data, schools, game = $bindable(), play = $bindable(), result, needed, august, short, notices, forward, go } = $props();
	const PHASES = [
		'Plan the 2027-28 budget. Layoff notices are due March 15, 2027.',
		'Make final layoffs and closures, and adopt the 2027-28 budget by June 30. The test now reaches 2029-30.',
		'Plan the 2028-29 budget. Layoff notices are due March 15, 2028.',
		'Adopt the 2028-29 budget by June 30. Furloughs and premium sharing must be settled by now.',
		'This is the last chance to change 2029-30. Layoff notices are due March 15, 2029.',
		'Make final layoffs and adopt the 2029-30 budget.'
	];
	let step = $state('layoffs');
	$effect(() => { play.turn; step = 'layoffs'; });
	const STEPS = [['layoffs', 'Layoffs'], ['closures', 'School closures'], ['where', 'Where cuts land']];
	const DISTRICT = { type: 'district' };
	let y = $derived(Math.floor(play.turn / 2));
	let winter = $derived(play.turn % 2 === 0);
	let year = $derived(FY[YEARS[y]]);
	let sent = $derived(game.notices?.[y] ?? {});
	let sentTotal = $derived(Object.entries(sent).reduce((a, [k, n]) => a + (k === 'plan' ? 0 : n), 0));
	let vote = $derived(planLayoffs(data, game, y)); // the plan's own cuts up for a board vote
	let planNotices = $derived(game.rif[y] ? Math.ceil(vote.positions - 1e-6) : 0);
	// Cuts here are yearly savings in $M; the engine turns them into positions.
	const at = (job) => [job, 'gf_unres', DISTRICT, YEARS[y]];
	const now = () => { const s = $state.snapshot(game); if (august && s.notices) s.notices[y] = null; return s; };
	let staff = $derived(result.cuts.staff[y]);
	let jobs = $derived(
		[...Object.entries(data.jobs).map(([id, j]) => [id, j.label]), ['central', 'Central office']]
			.filter(([id]) => staff[id]?.start >= 20)
			.map(([id, label]) => {
				const s = staff[id], before = y ? result.cuts.staff[y - 1][id] : { left: s.start, avg: s.was };
				const out = s.start - s.left - s.byNorm;
				return {
					id, label, left: s.left, avg: s.avg, from: before.left, was: before.avg,
					cut: cutResult(result, ...at(id))?.applied ?? 0,
					next: id === 'central' ? s.avg : layoffValue(data, id, 'gf_unres', out, 1, game.seniority)
				};
			})
	);
	let central = $derived(staff.central);
	// In spring the lever stops at what the winter notices cover.
	let ceiling = $derived.by(() => {
		if (winter || august || !schools.length) return null;
		const full = planNew(data, now(), y), covered = planCovered(data, now(), y, sent.plan ?? 0);
		return Math.round(covered) + (covered > full - 0.01 ? maxMore(data, schools, now(), y) : 0);
	});
	let spots = $derived(step === 'where' ? cutsBySchool(data, schools, now(), result, y) : null);
	// Spring lists only jobs that got notices, unless the August window reopens them all.
	let listed = $derived(winter || august ? jobs : jobs.filter((j) => sent[j.id] >= 0.5));
	let mine = $derived(result.cuts.list.filter((c) => !c.auto && c.year === YEARS[y]));
	let saved = $derived(mine.reduce((t, c) => t + c.saved, 0));
	let positions = $derived(mine.reduce((t, c) => t + c.applied, 0));
	const value = (job) => cutAt(game.cuts, ...at(job));
	function live(job, v) { game.cuts = withCut($state.snapshot(game.cuts), ...at(job), v); }
	function set(job, v) {
		const s = now();
		game.cuts = withCut(s.cuts, ...at(job), v > 0 ? Math.min(v, maxSaving(data, schools, s, ...at(job))) : 0);
	}
	// What it would take to close the rest with layoffs alone, and the same in teachers.
	let need = $derived(game.unlock && winter && schools.length ? Math.ceil(neededFrom(result, y)) : 0);
	let teachers = $derived.by(() => {
		if (!need) return null;
		const s = now(), had = value('teachers');
		const r = cutResult(run(data, schools, { ...s, cuts: withCut(s.cuts, ...at('teachers'), had + need) }), ...at('teachers'));
		return r.capped ? null : r.applied - (cutResult(result, ...at('teachers'))?.applied ?? 0);
	});
	let room = $derived(need ? jobs.map((j) => [j.id, Math.max(0, maxSaving(data, schools, now(), ...at(j.id)) - value(j.id))]) : []);
	let roomTotal = $derived(room.reduce((t, [, v]) => t + v, 0));
	function spread() {
		const share = Math.min(1, need / roomTotal);
		for (const [id, v] of room.map((r) => [...r])) if (v > 0) set(id, Math.ceil((value(id) + v * share) * 10) / 10);
	}
	const OTHER = $derived(winter
		? [['revenue', 'What the state will do'], ...(game.unlock ? [['layoffs', 'Cut by school or region, or raise class sizes']] : []), ['plan', "The district's plan"]]
		: [['pay', 'Furloughs and pay'], ['plan', "The district's plan"], ['revenue', 'Revenue']]);
</script>

<p class="lead">{PHASES[play.turn]} <b>{short ?? 'You meet the reserve test through 2029-30.'}</b></p>
<div class="steps" role="tablist" aria-label="This turn">
	{#each STEPS as [k, l]}<button type="button" role="tab" aria-selected={step === k} class:on={step === k} onclick={() => (step = k)}>{l}{k === 'closures' && result.closures.rows.length ? ` (${result.closures.rows.length})` : ''}</button>{/each}
</div>

{#if step === 'closures'}
	{#if schools.length}
		<p>Schools you pick now close before the {year} school year. Closures from other turns stay in place, and you can change them by going back to that year.</p>
		<Closures {data} {schools} bind:game {result} open={[y]} turn />
	{:else}<p>Loading schools…</p>{/if}
{:else if step === 'where'}
	{#if schools.length}<CutsMap {schools} cuts={spots} {year} />{:else}<p>Loading schools…</p>{/if}
{:else}
<h4>{winter ? `Layoffs for ${year}` : `Final layoffs for ${year}`}</h4>
{#if !schools.length}<p>Loading schools…</p>{:else}
<CostCut {data} {schools} bind:game {result} {y} cap={ceiling} reopened={game.unlock} />
{/if}
<p class="note"><b>Central office:</b> the district says it is cutting {int(data.assumptions.central_two_year.positions)}+ positions over two years. About 600 were cut for 2026-27 and are already in these numbers. {#if central.byPlan < 0.5}The other 400 are not in your plan.{:else if y === 0}The other 400 or so, including school police, are in the district's number for this year.{:else}The other 400 or so were in the 2027-28 number. The district lists no new central office positions for {year}, so any more are yours to add.{/if}</p>

<Unlock {data} bind:game />
{#if game.unlock}
{#if winter ? vote.amount : sent.plan || (vote.amount && august)}
	<h4>The board's vote on the plan's layoffs</h4>
	{#if winter}
		<p>{game.start === 'district' ? "The district's plan" : 'Your plan'} counts on {money(vote.amount)} of new cuts for {year} that need layoff notices. That is about <b>{int(vote.positions)} positions</b>. Some will be vacant, so fewer people would lose jobs.</p>
		<details><summary>Where the cuts fall</summary>
			<table><tbody>{#each vote.lines as l (l.id)}<tr><th scope="row">{l.label}</th><td class="n">{money(l.amount)}</td><td class="n">about {int(l.positions)} positions</td></tr>{/each}</tbody></table>
		</details>
	{:else}
		<p>The board makes the final decision in May.{sent.plan ? ` It approved about ${int(sent.plan)} notices for the plan's cuts in March.` : ''}</p>
	{/if}
	<div class="vote" role="radiogroup" aria-label="Plan layoffs for {year}">
		<label><input type="radio" name="rif" checked={game.rif[y]} onchange={() => (game.rif[y] = true)} /> {winter ? 'Approve the notices' : 'Make the layoffs final'}</label>
		<label><input type="radio" name="rif" checked={!game.rif[y]} onchange={() => (game.rif[y] = false)} /> {winter ? 'Reject them' : 'Cancel them'} and lose {money(vote.amount)} a year</label>
	</div>
{:else if !winter && vote.amount}
	<p class="flag">The board rejected the plan's layoff notices, so {money(vote.amount)} of its cuts won't happen in {year}.</p>
{/if}

<h4>{winter ? `Layoffs by job for ${year}` : `Final layoffs for ${year}`}{vote.amount && !winter ? ', beyond the plan' : ''}</h4>
{#if winter}
	{#if need}
		<p>Closing the rest of the gap with layoffs alone, starting in {year}, would take about <b>{money(need)} a year</b>{#if teachers}. That's about <b>{int(teachers)} teachers</b>, newest first{/if}.
			{#if roomTotal > need}<button type="button" class="link" onclick={spread}>Spread it across all jobs</button>{/if}</p>
	{/if}
	<p>Enter how much to save each year in each job, in $ millions. In spring you can cut less, but not more than you send notices for.</p>
{:else if august}
	<p>Funding per student would rise less than 2%, so state law opens a second layoff window until August 15. You can lay off people who didn't get a March notice.</p>
{:else if sentTotal < 0.5}
	<p>You sent no {vote.amount ? 'extra ' : ''}notices, so you can't lay off {vote.amount ? 'anyone else' : 'anyone'} for {year}.{y < 2 ? ` Your next chance is the ${FY[YEARS[y + 1]]} budget.` : ''}</p>
{:else}
	<p>You sent {int(sentTotal)} {vote.amount ? 'extra ' : ''}notices. Lower an amount to cancel some of them.</p>
{/if}

{#if listed.length}
	<div class="scroll"><table>
		<thead><tr><th>Job</th><th class="n">Save, $M a year</th><th class="n">Positions cut</th><th class="n">Staff left</th><th class="n">Average cost</th></tr></thead>
		<tbody>
			{#each listed as j (j.id)}
				<tr>
					<th scope="row">{j.label}<small>next to go: ${int(j.next * 1000)}K each</small></th>
					<td class="n"><Num value={value(j.id)} step={j.from > 800 ? 5 : 1} label="{j.label}: $ millions to save, {year}" live={(v) => live(j.id, v)} done={(v) => set(j.id, v)} /></td>
					<td class="n">{int(j.cut)}<small>{int((winter ? needed : sent)[j.id] ?? 0)} notices</small></td>
					<td class="n">{int(j.left)}<small>from {int(j.from)}</small></td>
					<td class="n">${int(j.avg * 1000)}K<small>from ${int(j.was * 1000)}K</small></td>
				</tr>
			{/each}
		</tbody>
	</table></div>
	<p class="note">Staff left are the positions paid from unrestricted money, including SENI. The count drops with the plan's cuts, your layoffs and closures. Average cost is for the people who stay. It rises because the newest, lowest-paid people go first. Jobs without one clear pay schedule stay at their average.</p>
	<p>These layoffs would save <b>{money(saved)}</b> a year and cut <b>{int(positions)} positions</b>.{#if winter}{' '}Notices include <input class="small" type="number" min="0" max="100" step="5" bind:value={play.cushion} aria-label="Extra notices, percent" />% extra, so you have room to change your mind.{/if}</p>
{/if}

{/if}
{/if}

<p class="other">Also this turn: {#each OTHER as [k, l]}<button type="button" class="link" onclick={() => go(k)}>{l}</button>{/each}</p>

<div class="act">
	{#if winter}
		{#if notices >= 0.5}
			<button type="button" onclick={forward} disabled={!schools.length}>Send {planNotices ? 'about ' : ''}{int(notices)} notices and go to spring</button>
		{:else}
			<button type="button" class="plain" onclick={forward} disabled={!schools.length}>Send no notices and go to spring</button>
			<span>{august ? 'A summer layoff window would still be open.' : `You won't be able to lay anyone off for ${year}.`}</span>
		{/if}
	{:else}
		<button type="button" onclick={forward} disabled={!schools.length}>Adopt the {year} budget</button>
	{/if}
</div>

<style>
	p { margin: 0.4rem 0; max-width: 48rem; font-size: 0.93rem; }
	h4 { margin: 0.9rem 0 0.2rem; }
	.flag { color: #8c3f1f; }
	.vote { display: flex; flex-wrap: wrap; gap: 0.3rem 1.4rem; font-size: 0.93rem; margin: 0.5rem 0; }
	summary { cursor: pointer; font-size: 0.88rem; color: #52514e; }
	small { display: block; color: #6f6a61; font-size: 0.76rem; font-weight: 400; }
	.note { font-size: 0.86rem; color: #52514e; }
	.steps { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0.6rem 0; }
	.steps button { background: #fff; color: #52514e; border-color: #d7cfc0; }
	.steps button.on { background: #f3e6dd; color: #8c3f1f; border-color: #b0552f; font-weight: 600; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; width: 100%; max-width: 48rem; font-size: 0.88rem; }
	th, td { padding: 0.2rem 0.45rem 0.2rem 0; border-bottom: 1px solid #f0eadf; text-align: left; font-weight: 500; }
	thead th { color: #6f6a61; font-size: 0.8rem; }
	.n { text-align: right; font-variant-numeric: tabular-nums; }
	input[type='number'] { font: inherit; width: 5rem; text-align: right; padding: 0.15rem 0.3rem; }
	input.small[type='number'] { width: 3.6rem; }
	button { font: inherit; font-size: 0.9rem; border: 1px solid #b0552f; background: #b0552f; color: #fff; border-radius: 7px; padding: 0.4rem 0.9rem; cursor: pointer; }
	button:disabled { opacity: 0.5; cursor: default; }
	.plain { background: #fff; color: #52514e; border-color: #d7cfc0; }
	@media (max-width: 560px) {
		table { font-size: 0.8rem; }
		th, td { padding-right: 0.25rem; }
		small { font-size: 0.7rem; }
		td :global(input) { width: 3.3rem; }
	}
	.link { background: none; border: 0; color: #1c5cab; text-decoration: underline; padding: 0 0.9rem 0 0; }
	.act { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-top: 0.7rem; font-size: 0.88rem; color: #52514e; }
</style>
