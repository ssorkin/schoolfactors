<script>
	import ClosureMap from './ClosureMap.svelte';
	import { YEARS, FY, receivers, closuresByRule, closeSite, sitesOf, breakEven } from './engine.js';
	import { int, money, pct, LEVELS } from './format.js';
	let { data, schools, game = $bindable(), result, open, turn = false } = $props();
	let byId = $derived(new Map(schools.map((s) => [s.id, s])));
	let level = $state('all');
	let query = $state('');
	let sort = $state('full');
	let many = $state(25);
	let focus = $state(null);
	let rule = $state({ level: 'e', region: 'all', maxFull: 60, maxStudents: 400, maxMiles: 1.5, skipHighNeed: true, charters: false, limit: 10 });
	let ruleYear = $state(0);
	let ruleNote = $state('');
	let year = $derived(open.includes(ruleYear) ? ruleYear : (open[0] ?? 2));

	// Everything here works by site: schools that share a campus close together.
	const sites = sitesOf(schools);
	const siteOf = new Map(sites.flatMap((c) => c.members.map((s) => [s.id, c])));
	const full = (c) => (c.seats ? (100 * c.enr28) / c.seats : null);
	const site = (c) => c.members.reduce((t, s) => t + ['administrators', 'clerical', 'custodians', 'health', 'librarian'].reduce((t, j) => t + (s.staff[j]?.[1] ?? 0), 0), 0) / c.enr28;
	const SORT = { full: ['Percent full', (s) => full(s) ?? 999], enr: ['Students', (s) => s.enr28], cost: ['Site staff per student', (s) => -site(s)], name: ['Name', (s) => s.name] };
	let shown = $derived(sites.filter((c) => c.enr28 > 0 && (level === 'all' || c.members.some((s) => s.level === level)) && [c.name, ...c.members.map((s) => s.name)].some((n) => n.toLowerCase().includes(query.toLowerCase()))));
	let list = $derived([...shown].sort((a, b) => { const f = SORT[sort][1], x = f(a), y = f(b); return x < y ? -1 : x > y ? 1 : 0; }));
	let closing = $derived(new Map(game.closures.map((c) => [c.id, c])));
	let rows = $derived(result.closures.rows);
	// One row per site being closed, with the closures of its schools.
	let groups = $derived([...new Set(game.closures.filter((c) => byId.has(c.id)).map((c) => siteOf.get(c.id)))].map((g) => ({ g, list: game.closures.filter((c) => siteOf.get(c.id) === g) })));
	let partly = $derived(groups.filter(({ g, list }) => list.length < g.members.length));
	let fixed = $derived((c) => !open.includes(YEARS.indexOf(c.year)));

	function load(skip) {
		const extra = {};
		for (const c of game.closures) if (c.id !== skip) for (const [id, w] of c.to) extra[id] = (extra[id] ?? 0) + (byId.get(c.id)?.enr28 ?? 0) * w;
		return extra;
	}
	const options = (s) => receivers(s, schools, new Set(closing.keys()), load(s.id));
	function toggle(id) {
		const g = siteOf.get(id);
		const here = game.closures.filter((c) => siteOf.get(c.id) === g);
		if (here.some(fixed)) return;
		const rest = game.closures.filter((c) => siteOf.get(c.id) !== g);
		if (here.length) { game.closures = rest; return; }
		if (!open.length) return;
		game.closures = [...rest, ...closeSite(g, schools, YEARS[year], new Set(closing.keys()), load(null))];
	}
	const editSite = (g, change) => (game.closures = game.closures.map((c) => (siteOf.get(c.id) === g ? { ...c, ...change } : c)));
	function edit(id, change) { game.closures = game.closures.map((c) => (c.id === id ? { ...c, ...change } : c)); }
	function receiver(c, slot, id) {
		const first = slot === 0 ? id : c.to[0]?.[0];
		const second = slot === 1 ? id : c.to[1]?.[0];
		const w = c.to[1] ? c.to[0][1] : 0.5;
		edit(c.id, { to: second && second !== first ? [[first, w], [second, +(1 - w).toFixed(2)]] : [[first, 1]] });
	}
	function applyRule() {
		const keep = game.closures.filter(fixed);
		const taken = new Set(keep.flatMap((c) => [c.id, ...c.to.map(([i]) => i)]));
		const found = closuresByRule(sites.filter((c) => !c.members.some((s) => taken.has(s.id))).flatMap((c) => c.members), { ...rule, year: YEARS[year] });
		game.closures = [...keep, ...found];
		const n = new Set(found.map((c) => siteOf.get(c.id))).size;
		ruleNote = `${n} ${n === 1 ? 'campus matches and has' : 'campuses match and have'} room nearby, within ${rule.maxMiles} miles.`;
	}
	// Who is affected: counts are added up, then divided, so big schools weigh more.
	const mix = (set, f) => { let a = 0, b = 0; for (const s of set) { const v = f(s); if (v) { a += v[0]; b += v[1]; } } return b ? (100 * a) / b : null; };
	const MIX = [['Low-income', (s) => (s.econ == null ? null : [s.econ * s.enr28, s.enr28])], ['Latino', (s) => (s.race?.his == null ? null : [s.race.his, s.race.n])], ['Black', (s) => (s.race?.blk == null ? null : [s.race.blk, s.race.n])], ['English learners', (s) => (s.race?.el == null ? null : [s.race.el, s.race.n])]];
	let closed = $derived(rows.map((r) => byId.get(r.id)));
	let crowded = $derived([...result.closures.after].filter(([, a]) => a.cap && a.students > a.cap));
	let annual = $derived(result.closures.staff[2] + result.closures.site[2] + result.closures.bus[2] + result.closures.lease[2]);
	const S = $derived(game.sites);
</script>

<p>
	Closing a school saves its principal, office, custodian, nurse and library positions, less what the receiving school gains under the district's staffing tables, plus utilities. Teachers move with students, so they are not counted as savings. Schools that share a campus close together, because the building costs the same until the last one leaves. Your closures replace the district's $30M placeholder.
</p>

<div class="totals">
	<div><b>{groups.length}</b> {groups.length === 1 ? 'campus' : 'campuses'}{rows.length !== groups.length ? ` (${rows.length} schools)` : ''}</div><div><b>{int(result.closures.moved[2])}</b> students moved</div>
	<div><b>{money(annual)}</b> saved a year, before any students leave</div>
	<div><b>{money(annual && groups.length ? annual / groups.length : 0)}</b> per campus</div>
</div>
{#if rows.length && annual < 30}<p>That is less than the $30M the district expects from consolidation in 2028-29, so your balance goes down.</p>{/if}
{#each result.closures.problems as p}<p class="flag">{p.text}</p>{/each}
{#each partly as { g, list }}<p class="flag">{g.name} stays open, because {g.members.filter((s) => !list.some((c) => c.id === s.id)).map((s) => s.name).join(', ')} is still there. Its utilities and custodians are not counted as saved.</p>{/each}
{#if crowded.length}<p class="flag">Over capacity: {crowded.map(([id, a]) => `${byId.get(id).name} (${Math.round((100 * a.students) / a.cap)}%)`).join(', ')}.</p>{/if}

<div class="two">
	<div>
		<div class="bar">
			<label>Level <select bind:value={level}><option value="all">All</option>{#each Object.entries(LEVELS) as [k, v]}<option value={k}>{v}</option>{/each}</select></label>
			{#if !turn}<label>Close in <select bind:value={ruleYear}>{#each YEARS as y, i}<option value={i} disabled={!open.includes(i)}>{FY[y]}</option>{/each}</select></label>{/if}
		</div>
		<ClosureMap {sites} {shown} {rows} after={result.closures.after} ontoggle={toggle} {focus} />
	</div>
	<fieldset>
		<legend>Close by rule</legend>
		<label>Level <select bind:value={rule.level}><option value="all">All</option>{#each Object.entries(LEVELS) as [k, v]}<option value={k}>{v}</option>{/each}</select></label>
		<label>Region <select bind:value={rule.region}><option value="all">All</option>{#each ['North', 'East', 'South', 'West'] as r}<option>{r}</option>{/each}</select></label>
		<label>At most <span><input type="number" min="10" max="100" bind:value={rule.maxFull} /> % full</span></label>
		<label>At most <span><input type="number" min="50" max="3000" step="50" bind:value={rule.maxStudents} /> students on campus</span></label>
		<label>Receiver within <span><input type="number" min="0.5" max="10" step="0.5" bind:value={rule.maxMiles} /> miles</span></label>
		<label>No more than <span><input type="number" min="1" max="300" bind:value={rule.limit} /> campuses</span></label>
		<label class="chk"><input type="checkbox" bind:checked={rule.skipHighNeed} /> Skip the two highest-need SENI groups</label>
		<label class="chk"><input type="checkbox" bind:checked={rule.charters} /> Include affiliated charters</label>
		<button type="button" onclick={applyRule} disabled={!open.length}>Apply rule</button>
		<button type="button" class="plain" onclick={() => { game.closures = game.closures.filter(fixed); ruleNote = ''; }}>Clear all</button>
		{#if ruleNote}<p aria-live="polite">{ruleNote}</p>{/if}
	</fieldset>
</div>

{#if game.closures.length}
	<h3>Your closures</h3>
	<div class="scroll"><table>
		<thead><tr><th>Campus</th><th>Year</th><th>What happens</th><th>Students go to</th><th class="n">Miles</th><th class="n">Saves a year</th><th class="n" title="Share of students who could leave the district before the closure stops saving money">Break-even departures</th><th></th></tr></thead>
		<tbody>
			{#each groups as { g, list } (g.key)}
				{@const be = breakEven(data, schools, game, list)}
				{@const lock = list.some(fixed)}
				{@const here = rows.filter((x) => list.some((c) => c.id === x.id))}
				{@const moved = here.reduce((t, x) => t + x.students, 0)}
				<tr>
					<th scope="row"><button type="button" class="link" onclick={() => (focus = g.ll)}>{g.name}</button><small>{g.members.length > 1 ? `${list.length === g.members.length ? g.members.length : `${list.length} of ${g.members.length}`} schools, ` : ''}{int(g.enr28)} students{full(g) == null ? '' : `, ${pct(full(g))} full`}</small>{#if g.also.length}<small>Also here: {g.also.join(', ')}. The game doesn't move or count {g.also.length > 1 ? 'them' : 'it'}.</small>{/if}</th>
					<td><select value={list[0].year} disabled={lock} aria-label="Year for {g.name}" onchange={(e) => editSite(g, { year: +e.currentTarget.value })}>{#each YEARS as y, i}<option value={y} disabled={!open.includes(i)}>{FY[y]}</option>{/each}</select></td>
					<td><select value={list[0].mode} disabled={lock} aria-label="Type for {g.name}" onchange={(e) => editSite(g, { mode: e.currentTarget.value })}><option value="close">Close and merge</option><option value="share">Move, share a campus</option></select></td>
					<td>
						{#each list as c (c.id)}
							{@const s = byId.get(c.id)}
							{@const opts = options(s)}
							{#if g.members.length > 1}<small class="who">{s.name}, {int(s.enr28)} students</small>{/if}
							{#each [0, 1] as slot}
								<select value={c.to[slot]?.[0] ?? ''} disabled={lock} aria-label="{slot ? 'Second' : 'First'} receiving school for {s.name}" onchange={(e) => receiver(c, slot, e.currentTarget.value)}>
									{#if slot}<option value="">No second school</option>{:else if !c.to[0]}<option value="">Pick a school</option>{/if}
									{#if c.to[slot] && !opts.some((o) => o.id === c.to[slot][0])}<option value={c.to[slot][0]}>{byId.get(c.to[slot][0])?.name}</option>{/if}
									{#each opts as o}<option value={o.id}>{o.name} ({o.miles.toFixed(1)} mi, {o.free == null ? 'room unknown' : o.free >= 0 ? `${int(o.free)} seats` : 'full'})</option>{/each}
								</select>
							{/each}
							{#if c.to[1]}<label class="split">{Math.round(c.to[0][1] * 100)}% to the first <input type="range" min="0.1" max="0.9" step="0.1" value={c.to[0][1]} disabled={lock} oninput={(e) => edit(c.id, { to: [[c.to[0][0], +e.currentTarget.value], [c.to[1][0], +(1 - e.currentTarget.value).toFixed(2)]] })} /></label>{/if}
						{/each}
					</td>
					<td class="n">{moved ? (here.reduce((t, x) => t + x.miles * x.students, 0) / moved).toFixed(1) : '—'}</td>
					<td class="n">{be ? money(be.annual) : '—'}{#if be?.bus > 0.05}<small>after {money(be.bus)} of busing</small>{/if}</td>
					<td class="n">{be && be.pct > 0 ? (be.pct > 100 ? 'over 100%' : pct(be.pct)) : '—'}</td>
					<td><button type="button" class="link" disabled={lock} onclick={() => toggle(list[0].id)}>Keep open</button></td>
				</tr>
			{/each}
		</tbody>
	</table></div>
	<h3>Who is affected</h3>
	<table class="mix"><thead><tr><th></th><th class="n">Closing schools</th><th class="n">All schools</th></tr></thead><tbody>
		{#each MIX as [label, f]}<tr><th scope="row">{label}</th><td class="n">{pct(mix(closed, f))}</td><td class="n">{pct(mix(schools, f))}</td></tr>{/each}
	</tbody></table>
{/if}

<details open={!turn}><summary>Your closure settings</summary>
<p>The district doesn't publish these, so they are yours to set.</p>
<div class="set">
	<label>Students who leave the district <span><input type="number" min="0" max="100" bind:value={game.sites.leave} disabled={!open.length} /> %</span></label>
	<label>Custodian jobs that move to the receiving school <span><input type="number" min="0" max="100" step="5" bind:value={game.sites.custodians} disabled={!open.length} /> %</span></label>
	<label>Utilities an empty building still uses <span><input type="number" min="0" max="100" step="5" bind:value={game.sites.vacant} disabled={!open.length} /> %</span></label>
	<label>One-time moving cost for each school <span>$<input type="number" min="0" max="20" step="0.1" bind:value={game.sites.moving} disabled={!open.length} /> M</span></label>
	<label>Bus students when the new school is farther than <span><input type="number" min="0" max="10" step="0.5" bind:value={game.sites.busMiles} disabled={!open.length} /> miles</span></label>
	<label>Bus cost per student <span>$<input type="number" min="0" max="20000" step="250" bind:value={game.sites.busCost} disabled={!open.length} /> a year</span></label>
	<label>Lease income per closed site <span>$<input type="number" min="0" max="10" step="0.1" bind:value={game.sites.lease} disabled={!open.length} /> M a year</span></label>
</div>
<p>Money from selling a site generally has to go to buildings or major maintenance, so the game does not add it to this balance. A Stanford study of 2011 to 2019 closures found spending per student and revenue per student both fell about ${data.assumptions.closure_study.per_pupil}. State closure-review rules (AB 1912) bind districts under state loans or trustees. They don't bind LAUSD now.</p>
</details>

<details open={!turn}><summary>All schools</summary>
<div class="bar">
	<label>Find <input type="search" bind:value={query} placeholder="School name" /></label>
	<label>Sort by <select bind:value={sort}>{#each Object.entries(SORT) as [k, [l]]}<option value={k}>{l}</option>{/each}</select></label>
</div>
<div class="scroll"><table>
	<thead><tr><th>Close</th><th>Campus</th><th>Level</th><th>Region</th><th class="n">Students 2027-28</th><th class="n">Seats ({schools[0]?.cap?.[0] ?? 2022})</th><th class="n">Full</th><th class="n">Site staff per student</th></tr></thead>
	<tbody>{#each list.slice(0, many) as g (g.key)}
		{@const on = g.members.some((s) => closing.has(s.id))}
		<tr>
		<td><input type="checkbox" checked={on} disabled={g.members.some((s) => closing.has(s.id) && fixed(closing.get(s.id)))} aria-label="Close {g.name}" onchange={() => toggle(g.members[0].id)} /></td>
		<th scope="row">{#if g.members.length > 1}{g.name}{/if}{#each g.members as s}<svelte:element this={g.members.length > 1 ? 'small' : 'span'}>{#if s.cds}<a href="/school/{s.cds}">{s.name}</a>{:else}{s.name}{/if}{s.charter ? ' (affiliated charter)' : ''}</svelte:element>{/each}</th><td>{[...new Set(g.members.map((s) => LEVELS[s.level]))].join(', ')}</td><td>{g.members[0].region}</td><td class="n">{int(g.enr28)}</td><td class="n">{int(g.seats)}</td><td class="n">{pct(full(g))}</td><td class="n">${int(site(g))}</td>
	</tr>{/each}</tbody>
</table></div>
{#if list.length > many}<button type="button" class="plain" onclick={() => (many += 50)}>Show 50 more of {list.length}</button>{/if}
</details>

<style>
	p { max-width: 46rem; font-size: 0.92rem; }
	summary { cursor: pointer; font-weight: 600; font-size: 1.05rem; margin: 1rem 0 0.4rem; }
	.totals { display: flex; flex-wrap: wrap; gap: 0.4rem 1.6rem; margin: 0.6rem 0; font-size: 0.9rem; color: #52514e; }
	.totals b { font-size: 1.15rem; color: #211d18; }
	.two { display: grid; grid-template-columns: minmax(0, 1fr) 250px; gap: 1rem; }
	fieldset { border: 1px solid #e8e1d5; border-radius: 10px; background: #fff; display: flex; flex-direction: column; gap: 0.45rem; font-size: 0.87rem; align-self: start; margin: 0; }
	legend { font-weight: 600; }
	fieldset label { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
	fieldset .chk { justify-content: flex-start; }
	.bar { display: flex; flex-wrap: wrap; gap: 0.4rem 1.2rem; margin: 0.5rem 0; font-size: 0.88rem; }
	input, select, button { font: inherit; max-width: 100%; }
	input[type='number'] { width: 4.8rem; text-align: right; }
	button { background: #b0552f; color: #fff; border: 0; border-radius: 7px; padding: 0.4rem 0.8rem; cursor: pointer; }
	button:disabled { opacity: 0.5; cursor: default; }
	.plain { background: #fff; color: #52514e; border: 1px solid #d7cfc0; }
	.link { background: none; color: #1c5cab; padding: 0; text-align: left; text-decoration: underline; font-weight: 500; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; width: 100%; font-size: 0.85rem; }
	.mix { width: auto; min-width: 20rem; }
	th, td { padding: 0.3rem 0.7rem 0.3rem 0; border-bottom: 1px solid #f0eadf; text-align: left; font-weight: 500; vertical-align: top; }
	thead th { color: #6f6a61; font-size: 0.78rem; }
	td select { display: block; width: 15rem; margin-bottom: 0.2rem; font-size: 0.82rem; }
	td:nth-child(2) select, td:nth-child(3) select { width: auto; }
	small { display: block; color: #6f6a61; }
	.split { font-size: 0.78rem; }
	.who:not(:first-child) { margin-top: 0.4rem; }
	.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.set { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 0.35rem 2rem; font-size: 0.88rem; }
	.set label { display: flex; justify-content: space-between; gap: 0.6rem; align-items: center; }
	.flag { color: #8c3f1f; }
	@media (max-width: 760px) { .two { grid-template-columns: minmax(0, 1fr); } .set { grid-template-columns: minmax(0, 1fr); } }
</style>
