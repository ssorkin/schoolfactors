<script>
	// One lever for a year's savings from closing schools, and a policy for choosing them. The
	// planner names the campuses, places the students and shows the costs. The player can skip
	// any campus, and the next one in line takes its place.
	import ClosureMap from './ClosureMap.svelte';
	import Num from './Num.svelte';
	import { YEARS, FY, sitesOf, planAmounts } from './engine.js';
	import { POLICIES, consolOf, planClosures, summarize, comparePolicies, isFull } from './consolidate.js';
	import { int, money, pct, LEVELS } from './format.js';
	let { data, schools, game = $bindable(), result, open, turn = false } = $props();
	const sites = sitesOf(schools);
	const siteOf = new Map(sites.flatMap((g) => g.members.map((s) => [s.id, g])));
	const byId = new Map(schools.map((s) => [s.id, s]));
	const byKey = new Map(sites.map((g) => [g.key, g]));
	let pickYear = $state(1);
	let y = $derived(turn ? (open[0] ?? 2) : pickYear);
	let many = $state(12);
	let focus = $state(null);
	let year = $derived(FY[YEARS[y]]);
	let locked = $derived(!open.includes(y));

	let snap = $derived($state.snapshot(game));
	let consol = $derived(consolOf(data, snap));
	let plan = $derived(planClosures(data, schools, snap));
	let here = $derived(plan.years[y]);
	let earlier = $derived(plan.years.slice(0, y).flatMap((v) => v.picks));
	let fx = $derived(summarize(data, schools, snap, here.picks));
	let sofar = $derived(summarize(data, schools, snap, [...earlier, ...here.picks]));
	let later = $derived(plan.years.slice(y + 1).reduce((t, v) => t + v.total, 0));
	let most = $derived(Math.floor(here.max));
	let value = $derived(Math.min(most, Math.round(consol.save[y])));
	let district = $derived.by(() => { const v = planAmounts(data.plan.find((l) => l.id === 'consolidation'), { plan: {}, start: 'district' }); return [v[0], v[1] - v[0], 0]; });
	let target = $derived(value || 30);
	let compared = $derived(comparePolicies(data, schools, snap, y, target));
	let tooFull = $derived(sites.filter((g) => g.seats && !g.members.some((s) => s.special || s.charter) && isFull(g, snap.sites)).length);
	let day = $derived(here.picks.reduce((t, p) => t + p.site.members.reduce((n, s) => n + s.day, 0), 0));
	let skipped = $derived(consol.skip.map((k) => byKey.get(k)).filter(Boolean));
	let manual = $derived([...new Set(game.closures.filter((c) => byId.has(c.id)).map((c) => siteOf.get(c.id)))]);
	// Where a school lands after every closure up to this year, for "how full".
	const fill = (id) => { const a = sofar.after.get(id); return a?.cap ? Math.round((100 * a.students) / a.cap) : null; };

	/** Receiving schools for one campus: [id, {students, student-miles}], largest first. */
	function going(p) {
		const out = new Map();
		for (const c of p.list) for (const [id, w] of c.to) {
			const n = byId.get(c.id).enr28 * w, g = out.get(id) ?? { n: 0, trip: 0 };
			out.set(id, { n: g.n + n, trip: g.trip + n * p.trips[`${c.id}>${id}`] });
		}
		return [...out].sort((a, b) => b[1].n - a[1].n);
	}

	function change(edit) {
		const c = $state.snapshot(consol);
		// Until 2028-29 is set by hand, it stays at what is left of the district's number.
		const rest = game.consol ? game.consol.save[1] : null;
		const next = { policy: [...c.policy], save: [c.save[0], rest, c.save[2]], skip: [...c.skip] };
		edit(next);
		game.consol = next;
	}
	const set = (v) => change((c) => (c.save[y] = Math.max(0, Math.min(most, Math.round(v)))));
	const choose = (id) => change((c) => { for (let i = y; i < 3; i++) c.policy[i] = id; if (!value) c.save[y] = target; });
	const skip = (key) => change((c) => c.skip.push(key));
	const restore = (key) => change((c) => (c.skip = c.skip.filter((k) => k !== key)));
	function click(key) {
		if (locked) return;
		if (consol.skip.includes(key)) restore(key);
		else if (here.picks.some((p) => p.site.key === key)) skip(key);
	}
	// Who is affected: counts are added up, then divided, so big schools weigh more.
	const mix = (set, f) => { let a = 0, b = 0; for (const s of set) { const v = f(s); if (v) { a += v[0]; b += v[1]; } } return b ? (100 * a) / b : null; };
	const poor = (s) => (s.econ == null ? null : [s.econ * s.enr28, s.enr28]);
	const part = (k) => (s) => (s.race?.[k] == null ? null : [s.race[k], s.race.n]);
	const MIX = [['Low-income', poor], ['Latino', part('his')], ['Black', part('blk')], ['English learners', part('el')]];
	const members = (picks) => picks.flatMap((p) => p.site.members);
	const be = (v) => (v == null || v <= 0 ? '—' : v > 100 ? 'over 100%' : pct(v));
	const level = (g) => [...new Set(g.members.map((s) => LEVELS[s.level]))].join(', ');
</script>

<p>
	Closing a campus saves its principal, office, custodian, nurse and library positions, less what the receiving schools gain, plus utilities. Teachers move with their students, so they don't count as savings.
</p>

{#if !turn}<label class="pickyear">Close before <select bind:value={pickYear}>{#each YEARS as v, i}<option value={i}>{FY[v]}</option>{/each}</select></label>{/if}

<div class="lever">
	<label for="close-{y}">Savings from closing schools, {year}</label>
	<div class="row">
		<input id="close-{y}" type="range" min="0" max={Math.max(most, 1)} step="1" {value} disabled={locked || !most} oninput={(e) => set(+e.currentTarget.value)} />
		<span>$<Num {value} step={1} label="Savings from closing schools in {year}, $ millions a year" disabled={locked} live={set} done={set} />M a year</span>
	</div>
	<p class="say" aria-live="polite">
		{#if here.picks.length}<b>{int(fx.campuses)} {fx.campuses === 1 ? 'campus' : 'campuses'}</b>{fx.schools !== fx.campuses ? ` (${fx.schools} schools)` : ''}, <b>{int(fx.students)} students</b>.{:else}No schools close before {year}.{/if}
		This policy can save up to {money(most)}{earlier.length ? ` more, after the ${earlier.length} campuses you close earlier` : ''}.
	</p>
	{#if game.consol}
		{#if game.start === 'district'}<p class="say">This replaces the district's flat {money(district[1])} a year from 2028-29, which names no schools.{#if later >= 0.5}{' '}Your plan closes more schools later, to save another {money(later)} a year.{/if} <button type="button" class="link" onclick={() => (game.consol = null)} disabled={!open.includes(0) && turn}>Go back to it</button></p>{/if}
	{:else if game.start === 'district'}
		<p class="say">The district counts on {money(district[1])} a year starting in 2028-29 and hasn't named schools. Your balance uses that number until you change something here.{#if here.picks.length}{' '}The schools below show what it could take. <button type="button" class="link" onclick={() => change(() => {})} disabled={locked}>Use these schools</button>{/if}</p>
	{/if}
</div>

<h3>What {money(target)} a year looks like</h3>
<div class="scroll"><table class="policies">
	<thead><tr><th>Policy</th><th class="n">Campuses</th><th class="n">Students moved</th><th class="n">Average trip</th><th class="n">Seats filled now</th><th class="n">Low-income</th><th class="n">One-time cost</th><th class="n">Loses money if this many leave</th></tr></thead>
	<tbody>{#each compared as c (c.id)}
		<tr class:on={consol.policy[y] === c.id}>
			<th scope="row"><label><input type="radio" name="policy-{y}" checked={consol.policy[y] === c.id} disabled={locked} onchange={() => choose(c.id)} /> <span>{POLICIES[c.id].label}<small>{POLICIES[c.id].note}{c.annual < target - 1 ? ` Can only save ${money(c.max)}.` : ''}</small></span></label></th>
			<td class="n">{int(c.campuses)}</td><td class="n">{int(c.students)}</td><td class="n">{c.miles.toFixed(1)} mi</td><td class="n">{pct(c.full)}</td><td class="n">{pct(mix(members(c.picks), poor))}</td><td class="n">{money(c.moving)}</td><td class="n">{be(c.breakEven)}</td>
		</tr>{/each}
	</tbody>
</table></div>
<p class="note">Across the district, {pct(mix(schools, poor))} of students are low-income. No student moves more than {game.sites.maxMiles} miles, measured in a straight line. No school goes over the most students it has held since 2016, or the district's 2022 seat count if that is higher. Only a primary center's partner can add more kindergarten classes than it has had since 2005, by converting rooms. {tooFull} campuses are too full to close.</p>

{#if here.picks.length}
	<h3>Costs and savings, {year} closures</h3>
	<table class="ledger"><tbody>
		<tr><th scope="row">School staff</th><td class="n">{money(fx.staff)}</td></tr>
		<tr><th scope="row">Utilities</th><td class="n">{money(fx.site)}</td></tr>
		{#if fx.lease}<tr><th scope="row">Lease income</th><td class="n">{money(fx.lease)}</td></tr>{/if}
		{#if fx.bus > 0.05}<tr><th scope="row">Added busing</th><td class="n">{money(-fx.bus)}</td></tr>{/if}
		<tr><th scope="row"><label class="leave">State funding lost if <input type="range" min="0" max="50" step="1" bind:value={game.sites.leave} disabled={!open.length} aria-label="Percent of moved students who leave the district" /> {game.sites.leave}% of these students leave the district</label></th><td class="n">{money(-fx.lost)}</td></tr>
		<tr class="sum"><th scope="row">Saved a year</th><td class="n">{money(fx.net)}</td></tr>
		<tr><th scope="row">One-time costs: moving{fx.rooms ? ` and ${fx.rooms} kindergarten ${fx.rooms === 1 ? 'room' : 'rooms'}` : ''}</th><td class="n">{money(-fx.moving)}</td></tr>
	</tbody></table>
	<p class="note">0% is the best case. A Stanford study of California closures from 2011 to 2019 found that spending and revenue per student both fell by about ${data.assumptions.closure_study.per_pupil}, so closures didn't improve district budgets on average. It also found no drop in the number of principals or other staff. These savings happen only if the positions really close. Nobody publishes how many students would leave, so it's yours to set.</p>
{/if}

<h3>{here.picks.length ? `Campuses that close before ${year}` : 'Map'}</h3>
<ClosureMap {sites} picks={here.picks} {earlier} skip={consol.skip} after={sofar.after} ontoggle={click} {focus} />
{#if here.picks.length}
	<div class="scroll"><table class="list">
		<thead><tr><th>Campus</th><th>Students go to</th><th class="n">Saves a year</th><th></th></tr></thead>
		<tbody>{#each here.picks.slice(0, many) as p (p.site.key)}<tr>
			<th scope="row"><button type="button" class="link" onclick={() => (focus = [...p.site.ll])}>{p.site.name}</button><small>{level(p.site)}, {int(p.site.enr28)} students, {pct((100 * p.site.enr28) / p.site.seats)} full</small>{#if p.site.also.length}<small>{p.site.also.join(', ')} stays here, so the building stays open.</small>{/if}</th>
			<td>{#each going(p) as [id, g]}<div>{byId.get(id).name}<small>{int(g.n)} students, {(g.trip / g.n).toFixed(1)} mi{fill(id) == null ? '' : `, ${fill(id)}% full after`}</small></div>{/each}</td>
			<td class="n">${p.save.toFixed(1)}M</td>
			<td><button type="button" class="link" disabled={locked} aria-label="Skip {p.site.name}" onclick={() => skip(p.site.key)}>Skip</button></td>
		</tr>{/each}</tbody>
	</table></div>
	{#if here.picks.length > many}<button type="button" class="plain" onclick={() => (many = 999)}>Show all {here.picks.length}</button>{/if}
	{#if day}<p class="note">About {int(day)} of these students are in special day classes or special education preschool. Each group of 10 is given a whole room at the new school.</p>{/if}
	<p class="note">"Full" compares students with the most the school has held since 2016, or the district's 2022 seat count if that is higher. We don't use that count alone because the district lowers it as enrollment falls, so it can call a half-empty building full.</p>
	<p class="note">Skip a campus and the next one on the policy's list takes its place. This is our estimate. The district hasn't named any schools.</p>
{/if}
{#if skipped.length}<p class="say"><b>Skipped:</b> {#each skipped as g, i}{i ? ', ' : ''}{g.name} <button type="button" class="link" disabled={!open.length} onclick={() => restore(g.key)}>(put back)</button>{/each}</p>{/if}
{#if manual.length}<p class="say"><b>Also closing, from an older link:</b> {#each manual as g, i}{i ? ', ' : ''}{g.name} <button type="button" class="link" disabled={!open.length} onclick={() => (game.closures = game.closures.filter((c) => siteOf.get(c.id) !== g))}>(keep open)</button>{/each}</p>
	{#each result.closures.problems as p}<p class="flag">{p.text}</p>{/each}{/if}

{#if here.picks.length}
	<details><summary>Who is affected</summary>
	<table class="mix"><thead><tr><th></th><th class="n">Closing schools</th><th class="n">All schools</th></tr></thead><tbody>
		{#each MIX as [label, f]}<tr><th scope="row">{label}</th><td class="n">{pct(mix(members(here.picks), f))}</td><td class="n">{pct(mix(schools, f))}</td></tr>{/each}
	</tbody></table></details>
{/if}

<details><summary>Closure settings</summary>
<p>The district doesn't publish these, so they are yours to set.{#if turn && earlier.length}{' '}Settings that change which schools close are locked, because some already have.{/if}</p>
<div class="set">
	{#snippet field(label, key, max, step, before, unit, picks)}<label>{label} <span>{before}<input type="number" min="0" {max} {step} bind:value={game.sites[key]} disabled={!open.length || (picks && turn && earlier.length > 0)} /> {unit}</span></label>{/snippet}
	{@render field('Farthest a student can move', 'maxMiles', 10, 0.5, '', 'miles', true)}
	{@render field('Bus students when the new school is farther than', 'busMiles', 10, 0.5, '', 'miles', true)}
	{@render field('Bus cost per student', 'busCost', 20000, 250, '$', 'a year', true)}
	{@render field('Custodian jobs that move to the receiving school', 'custodians', 100, 5, '', '%', true)}
	{@render field('Utilities an empty building still uses', 'vacant', 100, 5, '', '%', true)}
	{@render field('Lease income per closed campus', 'lease', 10, 0.1, '$', 'M a year', true)}
	{@render field('One-time moving cost for each school', 'moving', 20, 0.1, '$', 'M', false)}
	{@render field('Cost to convert a room for kindergarten', 'rooms', 5, 0.05, '$', 'M', false)}
	{@render field('Never close a campus fuller than', 'maxFull', 100, 5, '', '%', true)}
	<label>Also keep campuses over the district's 2022 seat count <span><input type="checkbox" bind:checked={game.sites.roomsFull} disabled={!open.length || (turn && earlier.length > 0)} /></span></label>
</div>
<p>Special education schools and affiliated charters never close here, and neither does a campus that would save less than $100,000 a year. Schools that share a campus close together. Money from selling a site generally has to go to buildings or major maintenance, so it isn't counted. State closure-review rules (AB 1912) bind districts under state loans or trustees. They don't bind LAUSD now.</p>
</details>

<style>
	p { max-width: 48rem; font-size: 0.92rem; }
	h3 { margin: 1.1rem 0 0.4rem; font-size: 1.05rem; }
	.lever { margin: 0.5rem 0 0.8rem; max-width: 48rem; }
	.lever label, .pickyear { font-weight: 600; font-size: 0.95rem; }
	.row { display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; align-items: center; }
	.row input[type='range'] { flex: 1 1 14rem; min-width: 0; accent-color: #2a78d6; height: 2rem; }
	.row span { white-space: nowrap; }
	.say { margin: 0.25rem 0; }
	.note { margin: 0.4rem 0; font-size: 0.86rem; color: #52514e; }
	.flag { color: #8c3f1f; }
	summary { cursor: pointer; font-weight: 600; margin: 0.8rem 0 0.4rem; }
	input, select, button { font: inherit; max-width: 100%; }
	.set input[type='number'] { width: 4.8rem; text-align: right; }
	.plain { background: #fff; color: #52514e; border: 1px solid #d7cfc0; border-radius: 7px; padding: 0.4rem 0.8rem; cursor: pointer; margin: 0.4rem 0; }
	.link { background: none; border: 0; color: #1c5cab; padding: 0; text-align: left; text-decoration: underline; cursor: pointer; }
	button:disabled { opacity: 0.5; cursor: default; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; width: 100%; font-size: 0.87rem; }
	.mix, .ledger { width: auto; min-width: 20rem; max-width: 100%; }
	th, td { padding: 0.35rem 0.8rem 0.35rem 0; border-bottom: 1px solid #f0eadf; text-align: left; font-weight: 500; vertical-align: top; }
	thead th { color: #6f6a61; font-size: 0.78rem; vertical-align: bottom; }
	.policies tbody th { min-width: 15rem; max-width: 22rem; }
	.policies label { display: flex; gap: 0.5rem; align-items: baseline; cursor: pointer; }
	.policies .on { background: #f3e6dd; }
	.sum > * { font-weight: 700; border-top: 1px solid #b9b2a5; }
	.leave { display: flex; flex-wrap: wrap; gap: 0.3rem 0.5rem; align-items: center; }
	.leave input { width: 8rem; accent-color: #2a78d6; }
	.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
	thead .n { white-space: normal; max-width: 7rem; }
	small { display: block; color: #6f6a61; font-size: 0.78rem; font-weight: 400; }
	.set { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 0.35rem 2rem; font-size: 0.88rem; max-width: 60rem; }
	.set label { display: flex; justify-content: space-between; gap: 0.6rem; align-items: center; }
	.set span { white-space: nowrap; }
	@media (max-width: 760px) { .set { grid-template-columns: minmax(0, 1fr); } .policies small { display: none; } .policies tbody th { min-width: 9rem; } table { font-size: 0.82rem; } th, td { padding-right: 0.55rem; } }
</style>
