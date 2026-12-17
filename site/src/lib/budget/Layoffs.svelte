<script>
	import { YEARS, FY, pool, costPerPosition, augustWindow, cutAt, withCut, cutResult } from './engine.js';
	import { int, money } from './format.js';
	import CostCut from './CostCut.svelte';
	import Unlock from './Unlock.svelte';
	let { data, schools, game = $bindable(), result, open, turns = false } = $props();
	let scopeType = $state('district');
	let region = $state('North');
	let school = $state('');
	let fund = $state('gf_unres');
	let scope = $derived(scopeType === 'region' ? { type: 'region', key: region } : scopeType === 'school' ? { type: 'school', key: school } : { type: 'district' });
	const at = (job) => (job === 'central' ? ['gf_unres', { type: 'district' }] : [fund, $state.snapshot(scope)]);
	const get = (job, y) => cutAt(game.cuts, job, ...at(job), YEARS[y]);
	const set = (job, y, save) => (game.cuts = withCut($state.snapshot(game.cuts), job, ...at(job), YEARS[y], save));
	const cut = (job, y) => cutResult(result, job, ...at(job), YEARS[y])?.applied ?? 0;
	const fte = (n) => (n < 20 ? +n.toFixed(1) : int(n));
	let jobs = $derived(Object.entries(data.jobs).filter(([, j]) => scopeType === 'school' ? fund === 'gf_unres' : j.funds[fund]));
	let named = $derived([...schools].sort((a, b) => a.name.localeCompare(b.name)));
	const BANDS = { k3: ['Grades K-3', 2], g46: ['Grades 4-6', 8], g68: ['Middle school', 8], g912: ['High school', 8] };
	const where = (s) => s.type === 'district' ? 'districtwide' : s.type === 'region' ? `${s.key} region` : schools.find((x) => x.id === s.key)?.name;
	const who = (c) => (c.job === 'central' ? 'Central office' : data.jobs[c.job].label);
	let planYear = $state(0);
</script>

{#if !turns}
<div class="bar"><label>Year <select bind:value={planYear}>{#each YEARS as y, i}<option value={i}>{FY[y]}</option>{/each}</select></label> <small>Each year's cuts last, so later years add to earlier ones.</small></div>
{#key planYear}<CostCut {data} {schools} bind:game {result} y={planYear} disabled={!open.includes(planYear)} reopened={game.unlock} />{/key}
<Unlock {data} bind:game />
{/if}
{#if game.unlock}
<h3>Cut by job</h3>
<p>
	Enter how much to save each year, in $ millions. The game shows how many full-time positions that takes. Cuts last from the year you pick. Layoffs go by seniority, so the first to go are the newest and cost less than average. Each teacher saves more as cuts reach people with more years. Only positions paid from unrestricted money, or from special education (which unrestricted money tops up), close this gap.
</p>
<div class="bar">
	<label>Where <select bind:value={scopeType}><option value="district">Whole district</option><option value="region">One region</option><option value="school">One school</option></select></label>
	{#if scopeType === 'region'}<label>Region <select bind:value={region}>{#each ['North', 'East', 'South', 'West'] as r}<option>{r}</option>{/each}</select></label>{/if}
	{#if scopeType === 'school'}<label>School <select bind:value={school}><option value="">Choose…</option>{#each named as s}<option value={s.id}>{s.name}</option>{/each}</select></label>
	{:else}<label>Paid from <select bind:value={fund}><option value="gf_unres">Unrestricted funds</option><option value="sped">Special education</option><option value="title1">Title I (doesn't close the gap)</option></select></label>{/if}
</div>
{#if scopeType !== 'school' || school}
<div class="scroll"><table>
	<thead><tr><th>Job</th><th class="n">Positions</th><th class="n">Saved per position</th>{#each YEARS as y}<th class="n">Save in {FY[y]}, $M</th>{/each}</tr></thead>
	<tbody>
		{#each jobs as [id, j] (id)}
			{@const have = pool(data, schools, { job: id, fund: scopeType === 'school' ? 'gf_unres' : fund, scope })}
			{#if have >= 0.5}
			<tr><th scope="row">{j.label}</th><td class="n">{have < 20 ? have.toFixed(1) : int(have)}</td><td class="n">${int(costPerPosition(data, id, scopeType === 'school' ? 'gf_unres' : fund, game.seniority) * 1000)}K{id === 'teachers' && game.seniority ? ' and up' : ''}</td>
				{#each [0, 1, 2] as y}<td class="n"><input type="number" min="0" step={have > 800 ? 5 : have > 20 ? 1 : 0.05} value={get(id, y)} disabled={!open.includes(y)} aria-label="{j.label}: $ millions to save in {FY[YEARS[y]]}" oninput={(e) => set(id, y, Math.max(0, +e.currentTarget.value || 0))} /><small>{cut(id, y) ? `${fte(cut(id, y))} positions` : ''}</small></td>{/each}
			</tr>{/if}
		{/each}
		{#if scopeType === 'district' && fund === 'gf_unres'}
			{@const have = pool(data, schools, { job: 'central', scope: { type: 'district' } })}
			<tr><th scope="row">Central office, beyond the plan</th><td class="n">~{int(have)}</td><td class="n">${int(costPerPosition(data, 'central') * 1000)}K</td>
				{#each [0, 1, 2] as y}<td class="n"><input type="number" min="0" step="5" value={get('central', y)} disabled={!open.includes(y)} aria-label="Central office: $ millions to save in {FY[YEARS[y]]}" oninput={(e) => set('central', y, Math.max(0, +e.currentTarget.value || 0))} /><small>{cut('central', y) ? `${fte(cut('central', y))} positions` : ''}</small></td>{/each}</tr>
		{/if}
	</tbody>
</table></div>
{/if}

<div class="opts">
	<label><input type="checkbox" bind:checked={game.seniority} disabled={!open.length} /> Lay off the newest employees first (state law)</label>
	<label>Jobs left empty when people leave <input type="number" min="0" max="10" step="0.5" bind:value={game.attrition} disabled={!open.length} /> % a year <small>your setting; these need no layoff</small></label>
</div>

<h3>Larger classes</h3>
<p>Adds students to the average class and removes the teaching positions that are no longer needed, starting in <select bind:value={game.classSize.year} aria-label="First year of larger classes">{#each YEARS as y, i}<option value={i} disabled={!open.includes(i)}>{FY[y]}</option>{/each}</select>. Class sizes are in the teachers' contract.</p>
<div class="sizes">
	{#each Object.entries(BANDS) as [b, [label, max]]}
		<label>{label} <input type="range" min="0" {max} step="1" bind:value={game.classSize[b]} disabled={!open.includes(game.classSize.year)} /> <span>{data.class_size[b]} → <b>{data.class_size[b] + game.classSize[b]}</b></span></label>
	{/each}
</div>

{#if result.cuts.list.some((c) => !c.auto)}
	<h3>Your cuts</h3>
	<ul>
		{#each result.cuts.list.filter((c) => !c.auto) as c}
			<li>
				{#if c.band}{BANDS[c.band][0]} classes +{game.classSize[c.band]}{:else}{who(c)}, {where(c.scope)}{/if}, {FY[c.year]}:
				<b>{int(c.applied)} positions, {money(c.saved)} a year</b>
				{#if c.quiet > 0.5}({int(c.quiet)} through departures){/if}
				{#if c.blocked > 0.05}<em>{int(c.blocked)} blocked: not enough March 15 notices were sent.</em>{/if}
				{#if c.capped}<em>Limited to the positions that exist.</em>{/if}
				{#if c.fund === 'title1'}<em>Title I money stays restricted, so this does not help the gap.</em>{/if}
			</li>
		{/each}
	</ul>
{/if}
{/if}
{#each open as y}{#if augustWindow(data, game, y)}<p class="flag">Funding per student would rise less than 2% in {FY[YEARS[y]]}, so state law opens a second layoff window, until August 15.</p>{/if}{/each}

<style>
	p { max-width: 46rem; font-size: 0.92rem; }
	.bar, .opts { display: flex; flex-wrap: wrap; gap: 0.5rem 1.2rem; margin: 0.6rem 0; font-size: 0.88rem; align-items: center; }
	select, input[type='number'] { font: inherit; padding: 0.2rem 0.3rem; max-width: 100%; }
	input[type='number'] { width: 5.2rem; text-align: right; }
	.opts input[type='number'] { width: 4rem; }
	small { color: #6f6a61; }
	td small { display: block; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; width: 100%; font-size: 0.87rem; }
	th, td { padding: 0.25rem 0.5rem 0.25rem 0; border-bottom: 1px solid #f0eadf; text-align: left; font-weight: 500; }
	thead th { color: #6f6a61; font-size: 0.8rem; }
	.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.sizes { display: grid; gap: 0.2rem; max-width: 34rem; font-size: 0.88rem; }
	.sizes label { display: grid; grid-template-columns: 7.5rem 1fr 6.5rem; gap: 0.6rem; align-items: center; }
	.sizes input { width: 100%; accent-color: #2a78d6; height: 1.8rem; }
	li { font-size: 0.9rem; margin: 0.15rem 0; }
	em, .flag { color: #8c3f1f; font-style: normal; }
</style>
