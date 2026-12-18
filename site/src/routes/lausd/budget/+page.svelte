<script>
	import { onMount, tick } from 'svelte';
	import { replaceState } from '$app/navigation';
	import * as B from '$lib/budget/engine.js';
	import { checks } from '$lib/budget/realism.js';
	import { money, int, pct } from '$lib/budget/format.js';
	import { getBudgetSchools } from '$lib/district/lausdData.js';
	import BalanceChart from '$lib/budget/BalanceChart.svelte';
	import Contributions from '$lib/budget/Contributions.svelte';
	import TrackRecord from '$lib/budget/TrackRecord.svelte';
	import Lever from '$lib/budget/Lever.svelte';
	import Layoffs from '$lib/budget/Layoffs.svelte';
	import TurnPanel from '$lib/budget/TurnPanel.svelte';
	import Closures from '$lib/budget/Closures.svelte';
	import ColaChoice from '$lib/budget/ColaChoice.svelte';
	import CutsMap from '$lib/budget/CutsMap.svelte';

	let { data: page } = $props();
	const data = $state.snapshot(page.budget); // fixed for the page's life
	const { YEARS, FY } = B;

	const firstTurn = (start) => ({ ...B.newState(start), notices: [null, null, null] });
	let game = $state(firstTurn('district'));
	// Turn mode: the turn on screen, the furthest one reached, and extra notices in percent.
	let play = $state({ turn: 0, max: 0, cushion: 10 });
	let tab = $state('plan');
	let schools = $state.raw([]);
	let failed = $state(false);
	let mounted = $state(false);
	let saved = $state([]);
	let copied = $state('');

	const TABS = [['plan', 'District plan'], ['layoffs', 'Layoffs'], ['pay', 'Pay and furloughs'], ['closures', 'School closures'], ['where', 'Where cuts land'], ['revenue', 'Revenue'], ['check', 'Forecast check'], ['compare', 'Compare']];

	// A layoff year needs March notices, unless low funding growth opens the August window.
	let effective = $derived.by(() => {
		const s = $state.snapshot(game);
		// While you plan a winter, its notices are still a draft.
		const draft = play && play.turn % 2 === 0 ? play.turn / 2 : -1;
		if (s.notices) s.notices = s.notices.map((n, y) => (y === draft || B.augustWindow(data, s, y) ? null : n));
		return s;
	});
	let result = $derived(B.run(data, schools, effective));
	let y0 = $derived(play ? Math.floor(play.turn / 2) : 0);
	let done = $derived(play && play.turn >= 6);
	let open = $derived(done ? [] : [0, 1, 2].filter((y) => y >= y0));
	let rows = $derived(checks(data));
	let tabs = $derived(play ? TABS.filter(([k]) => k !== 'closures' && k !== 'where' && (k !== 'layoffs' || game.unlock)) : TABS); // those are steps in each turn
	$effect(() => { if (!tabs.some(([k]) => k === tab)) tab = 'plan'; });
	let pinned = $state(0);
	let whereYear = $state(0);
	let tall = $state(1000), wide = $state(1200);
	let tight = $derived(tall < 860 || wide < 760);
	let fresh = $derived(B.newState(game.start));

	const PHASES = ['Winter 2027', 'Spring 2027', 'Winter 2028', 'Spring 2028', 'Winter 2029', 'Spring 2029'];

	function begin(start, turns) {
		game = turns ? firstTurn(start) : B.newState(start);
		play = turns ? { turn: 0, max: 0, cushion: 10 } : null;
		tab = 'plan';
	}
	// Switching modes keeps the plan. Turns start from notices that cover what's planned.
	function setMode(turns) {
		if (turns === !!play) return;
		game.notices = turns ? [null, null, null] : null;
		play = turns ? { turn: 0, max: 0, cushion: 10 } : null;
		tab = 'plan';
	}
	let needed = $derived(play && !done && play.turn % 2 === 0 ? B.noticesFor(data, schools, $state.snapshot(game), y0, play.cushion) : {});
	const planNotices = (s, y) => (s.rif[y] ? Math.ceil(B.planLayoffs(data, s, y).positions - 1e-6) : 0);
	const add = (o) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
	let notices = $derived(play && !done ? add(needed) + planNotices(game, y0) : 0);
	/** Move to any turn already reached, or the next one. Leaving a winter sends its notices. */
	function visit(t) {
		if (t === play.turn) return;
		const s = $state.snapshot(game);
		if (!done && play.turn % 2 === 0 && (t > play.turn || s.notices[y0])) s.notices[y0] = { ...$state.snapshot(needed), plan: 0 };
		s.notices.forEach((n, y) => { if (n && (s.rif[y] || y === y0)) n.plan = planNotices(s, y) || (y === y0 && play.turn % 2 ? n.plan : 0); });
		game.notices = s.notices;
		play.turn = t;
		play.max = Math.max(play.max, t);
		tick().then(() => document.querySelector('.turn')?.scrollIntoView({ block: 'start' }));
	}
	// What each turn already reached ended with, always from the plan as it stands now.
	let history = $derived(play ? PHASES.map((_, t) => {
		const y = Math.floor(t / 2);
		if (t > play.max || (t === play.max && !done)) return '';
		if (t % 2) return `${money(result.unassigned[y + 1])} left`;
		const n = t === play.turn ? notices : add(game.notices[y]);
		return n ? `${int(n)} notices` : 'no notices';
	}) : []);

	async function go(k) {
		tab = k;
		await tick();
		document.querySelector('.tabs')?.scrollIntoView({ behavior: 'smooth' });
	}
	// After March 15, cuts that need notices can no longer change for the coming year.
	let noticeOpen = $derived(play && play.turn % 2 === 1 ? open.filter((y) => y !== y0) : open);

	const planNow = (l) => B.planAmounts(l, game);
	function setPlan(l, y, v) {
		const now = planNow(l).slice(0, 2);
		now[y] = v;
		const base = B.planAmounts(l, fresh).slice(0, 2);
		if (now[0] === base[0] && now[1] === base[1]) delete game.plan[l.id]; else game.plan[l.id] = now;
	}
	const arr = (path, k) => (y, v) => (path[k][y] = v);
	const M = (v) => money(v);
	const P = (v) => `${v > 0 ? '+' : ''}${v}%`;

	// Forecast check: measure each row alone against the current game with that row off.
	// Money by the end of 2028-29 from the 2027-28 choice alone, other choices unchanged.
	let colaEffect = $derived.by(() => {
		if (!game.revenue.cola[0]) return 0;
		const s = $state.snapshot(effective);
		s.revenue.cola = [0, s.revenue.cola[1], s.revenue.cola[2]];
		return result.unassigned[2] - B.run(data, schools, s).unassigned[2];
	});
	let spedGap = $derived.by(() => {
		const d = result.effects.find((e) => e.id === 'sped_cost')?.d ?? [0, 0, 0];
		return [d[0] + d[1], d[0] + d[1] + d[2]];
	});
	let sped = $derived(B.spedTransfers(data, game.sped.growth));
	let effects = $derived(Object.fromEntries(rows.filter((r) => r.apply).map((r) => {
		const off = $state.snapshot(game), on = $state.snapshot(game);
		r.apply(off, false); r.apply(on, true);
		return [r.id, B.run(data, schools, on).unassigned[2] - B.run(data, schools, off).unassigned[2]];
	})));
	function stress(v) { for (const r of rows) if (r.lean === 'optimistic') r.apply(game, v); }
	let stressed = $derived(rows.filter((r) => r.lean === 'optimistic').every((r) => r.on(game)));

	let planCut = $derived(B.planPositions(data, game));
	let fteCut = $derived(planCut[2] + Object.values(result.cuts.fte[2]).reduce((a, b) => a + b, 0) + Object.values(result.closures.fte[2]).reduce((a, b) => a + b, 0));
	let gap = $derived([1, 2, 3].map((i) => result.available[i] - result.standard[i]));
	let verdict = $derived.by(() => {
		const miss = [1, 2, 3].filter((i) => !result.pass[i]);
		if (!miss.length) return 'Solvent through 2029-30';
		const w = Math.min(...miss);
		return `Short by ${money(-gap[w - 1])} in ${FY[YEARS[w - 1]]}`;
	});

	// Saved scenarios live in this browser only
	const KEY = 'sf-lausd-budget';
	function save() {
		const name = `Plan ${saved.length + 1}`;
		saved = [...saved, { name, s: B.encode($state.snapshot(game)) }].slice(-4);
		store();
	}
	function store() { try { localStorage.setItem(KEY, JSON.stringify($state.snapshot(saved))); } catch { /* private mode */ } }
	let compared = $derived(saved.map((x) => { const s = B.decode(x.s); return s && { ...x, r: B.run(data, schools, s) }; }).filter(Boolean));

	// Shareable URL
	function readHash() {
		const h = new URLSearchParams(location.hash.slice(1));
		const s = h.get('s') && B.decode(h.get('s'));
		if (s) game = s;
		if (TABS.some(([k]) => k === h.get('tab'))) tab = h.get('tab');
		// A link with a plan but no turn opens the sandbox. A bare link starts at turn 1.
		if (h.has('turn')) {
			const ok = (v) => Math.min(6, Math.max(0, Math.trunc(+v) || 0));
			const t = ok(h.get('turn'));
			play = { turn: t, max: Math.max(t, ok(h.get('max'))), cushion: 10 };
			game.notices ??= [null, null, null];
		} else if (s) play = null;
	}
	let hash = $derived(`#tab=${tab}&s=${B.encode($state.snapshot(game))}${play ? `&turn=${play.turn}&max=${play.max}` : ''}`);
	let timer;
	$effect(() => {
		const next = hash;
		if (!mounted) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			const untouched = next === `#tab=plan&s=${B.encode(firstTurn('district'))}&turn=0&max=0`;
			try { replaceState(location.pathname + (untouched ? '' : next), {}); } catch { /* browsers limit history writes */ }
		}, 400);
		return () => clearTimeout(timer);
	});
	async function share() {
		try { await navigator.clipboard.writeText(location.origin + location.pathname + hash); copied = 'Link copied'; } catch { copied = 'Copy the address bar instead'; }
		setTimeout(() => (copied = ''), 2500);
	}
	onMount(async () => {
		readHash();
		try { const x = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(x)) saved = x.filter((v) => v?.name && B.decode(v.s ?? '')); } catch { /* none saved */ }
		await tick();
		mounted = true;
		try { schools = await getBudgetSchools(); } catch { failed = true; }
	});
</script>

<svelte:window onhashchange={readHash} bind:innerHeight={tall} bind:innerWidth={wide} />
<svelte:head>
	<title>LAUSD budget game — SchoolFactors</title>
	<meta name="description" content="Balance LAUSD's budget through 2029-30: layoffs, furloughs, school closures and new revenue, using the district's own figures." />
</svelte:head>

<h2>Keep LAUSD solvent</h2>
<p class="lede">
	California requires a school district to show it can pay its bills this year and for two more. LAUSD's December 2026 report says it can't: with every planned cut in place, it ends 2028-29 {money(-data.baseline.unrestricted.unassigned[2])} short, and 2029-30 {money(-data.baseline.next_year.unassigned)} short. Change the plan and see if you can close the gap.
</p>

<p class="story"><a href="/lausd/budget/story"><b>New here? Play the story version →</b></a> One question at a time, about ten minutes.</p>

<div class="start">
	<div role="group" aria-label="Mode"><button class:on={!!play} onclick={() => setMode(true)}>Turn by turn</button><button class:on={!play} onclick={() => setMode(false)}>Sandbox</button></div>
	<div role="group" aria-label="Starting point"><button class:on={game.start === 'district'} onclick={() => begin('district', !!play)}>Start from the district's plan</button><button class:on={game.start === 'none'} onclick={() => begin('none', !!play)}>Start with no plan</button></div>
	<button class="plain" onclick={share}>{copied || 'Copy link'}</button>
	<a href="/lausd/budget/method">Sources and method</a>
</div>

<section class="score" aria-label="Results" bind:clientHeight={pinned}>
	<div class="verdict" class:bad={!result.pass.every(Boolean)}>
		<span class="big" aria-live="polite">{result.pass.every(Boolean) ? '✓' : '✕'} {verdict}</span>
		<span>Today's rating: <b>{result.cert}</b>. {#if result.certNext !== result.cert}For the 2027-28 budget: <b>{result.certNext}</b>.{/if}</span>
	</div>
	<BalanceChart official={result.official} yours={result.unassigned} pass={result.pass} height={tight ? 128 : 190} />
	<dl>
		<div><dt>Balance change in 2029-30</dt><dd>{money(result.annual2030, true)}</dd></div>
		<div><dt>Positions cut, estimated</dt><dd>{int(fteCut)}</dd></div>
		<div><dt>Schools closed</dt><dd>{int(result.closures.rows.length)}</dd></div>
		<div><dt>One-time money, net</dt><dd>{money(result.oneTime)}</dd></div>
	</dl>
</section>
{#if game.sped.use}<p class="expect">We expect special education to cost the general fund {money(-spedGap[0])} more than the district assumes by the end of 2028-29, and {money(-spedGap[1])} more by the end of 2029-30. Your plan starts with that included. <button class="link" onclick={() => go('check')}>Why, and how to change it</button></p>{/if}
<ColaChoice {data} bind:game effect={colaEffect} disabled={!open.includes(0)} />
{#if result.pass.every(Boolean) && result.annual2030 < -100}<p class="flag">You pass, but you still spend {money(-result.annual2030)} more than you take in during 2029-30. The gap returns after that.</p>{/if}

{#if play}
	<section class="turn" style="scroll-margin-top:{pinned + 8}px">
		<nav aria-label="Turns">
			{#each [...PHASES, 'Final report'] as p, t}
				<button type="button" class:on={play.turn === t} aria-current={play.turn === t ? 'step' : undefined} disabled={t > play.max} onclick={() => visit(t)}><b>{p}</b><small>{history[t] ?? ''}</small></button>
			{/each}
		</nav>
		{#if done}
			<h3>Final report</h3>
			<p>{result.pass.every(Boolean) ? 'The district meets its reserve in every year.' : 'The district misses its reserve.'} You ended 2029-30 with {money(result.unassigned[3])}, against {money(result.official[3])} in the district's projection. You cut about {int(fteCut)} positions{planCut[2] >= 0.5 ? `, including about ${int(planCut[2])} in the plan's own cuts,` : ''} and moved {int(result.closures.moved[2])} students.</p>
			<p>Pick any turn above to go back and change it. Later decisions stay in place.</p>
			<button onclick={() => begin(game.start, true)}>Play again</button>
		{:else}
			<h3>Turn {play.turn + 1} of 6: {PHASES[play.turn]}</h3>
			<TurnPanel {data} {schools} bind:game bind:play {result} {needed} {notices} august={B.augustWindow(data, game, y0)}
				short={result.pass.every(Boolean) ? null : `${verdict}.`} forward={() => visit(play.turn + 1)} {go} />
		{/if}
	</section>
	<h3>Other decisions</h3>
{/if}

<div class="tabs" role="tablist" aria-label="Decisions" style="scroll-margin-top:{pinned + 8}px">
	{#each tabs as [k, l]}<button role="tab" id="tab-{k}" aria-selected={tab === k} aria-controls="panel" class:on={tab === k} onclick={() => (tab = k)}>{l}</button>{/each}
</div>

<div id="panel" role="tabpanel" aria-labelledby="tab-{tab}">
	{#if failed && ['layoffs', 'closures', 'where'].includes(tab)}
		<p class="flag">The school data didn't load. Reload the page to try again.</p>
	{:else if tab === 'plan'}
		{#if noticeOpen.length < open.length}<p class="flag">Cuts marked "Needs layoff notices" are locked for {FY[YEARS[y0]]}, because the March 15 deadline has passed.</p>{/if}
		{#if play && game.rif.some((v) => !v)}<p class="flag">The board rejected layoff notices for {game.rif.map((v, i) => v ? null : FY[YEARS[i]]).filter(Boolean).join(' and ')}. New cuts marked "Needs layoff notices" save nothing in {game.rif.filter((v) => !v).length > 1 ? 'those years' : 'that year'}, whatever the sliders show.</p>{/if}
		<p>These are the cuts and transfers the district already counts on. Lower one and the balance drops. Most are already at the most they can save. Items marked "Not a decision" or "State or federal decision" stay on when you start with no plan.</p>
		{#each data.plan.filter((l) => (l.amounts[1] || l.amounts[2]) && !['furlough', 'consolidation'].includes(l.id)) as l (l.id)}
			<Lever label={l.label} auth={l.auth} tag={l.status} values={planNow(l)} years={[0, 1]} open={l.auth === 'layoff' ? noticeOpen : open} district={l.amounts.slice(1)}
				max={l.cap ?? Math.max(l.amounts[1], l.amounts[2])} step={1} fmt={M} set={(y, v) => setPlan(l, y, v)}
				note={l.id === 'fund17' ? 'This money counts as a reserve wherever it sits, so moving it does not change the legal test.' : ''} />
		{/each}
		<p><b>School consolidation:</b> {game.consol || game.closures.length ? 'your plan closes the schools under School closures' : `${money(planNow(data.plan.find((l) => l.id === 'consolidation'))[1])} a year from 2028-29, with no schools named`}. {#if play}Change it in the School closures step of each turn.{:else}<button class="link" onclick={() => (tab = 'closures')}>Change it</button>{/if}</p>
		<h3>Cut more</h3>
		<Lever label="Central contracts and supplies" auth="board" note="The district says {money(data.assumptions.central_nonlabor_left.value)} is left after its own cuts, outside utilities, insurance and required services." values={game.programs.nonlabor} max={data.assumptions.central_nonlabor_left.value} step={5} fmt={M} {open} set={arr(game.programs, 'nonlabor')} />
		<Lever label="Transportation" auth="board" note="The 2025-26 budget was {money(data.assumptions.transportation.value)}. Much of it is required for students with disabilities, and the district does not say how much." values={game.programs.transport} max={data.assumptions.transportation.value} step={5} fmt={M} {open} set={arr(game.programs, 'transport')} />
		{#if game.unlock}
			<Lever label="Rest of the Black Student Achievement Plan" auth="layoff" note="About {money(data.assumptions.bsap_left.value)} remains after the district's cut." values={game.programs.bsap} max={data.assumptions.bsap_left.value} step={5} fmt={M} open={noticeOpen} set={arr(game.programs, 'bsap')} />
		{/if}
	{:else if tab === 'layoffs'}
		{#if schools.length}<Layoffs {data} {schools} bind:game {result} {open} turns={!!play} />{:else}<p>Loading schools…</p>{/if}
	{:else if tab === 'pay'}
		<Lever label="Furlough days" auth="bargaining" note="Each day saves {money(data.assumptions.furlough_day.value)} if every employee takes it. The district counts on five in 2028-29." values={game.furlough.days} years={[0, 1]} {open} max={15} fmt={(v) => `${v} days`} district={[0, 5]} set={(y, v) => (game.furlough.days[y] = v)} />
		<label class="row">Who takes them <select bind:value={game.furlough.group} disabled={!open.includes(1)}><option value="all">Everyone</option><option value="certificated">Teachers and other certificated staff</option><option value="classified">Classified staff</option></select></label>
		<Lever label="How many of those are school days" auth="state" note="Going below 180 school days costs 0.56% of state formula funding per day for the first five days: about {money(data.assumptions.day_penalty.rate * data.baseline.unrestricted.lcff[1])} each, and more if the state raises funding. Each day below 175 costs about twice that. That is more than a furlough day saves. Teachers have {data.assumptions.teacher_work_year.pupil_free} paid days without students, so more furlough days than that either cut school days or come out of paid holidays." values={game.furlough.school} years={[0, 1]} {open} max={15} fmt={(v) => `${v} days`} set={(y, v) => (game.furlough.school[y] = v)} />
		<Lever label="Raises beyond the projection" auth="bargaining" note="Each year's raise stays in pay after that. Unrestricted payroll only, so the true cost is higher. Negative is a pay cut." values={game.pay.raise} {open} min={-5} max={8} step={0.5} fmt={P} set={arr(game.pay, 'raise')} />
		<Lever label="Health premiums paid by employees" auth="bargaining" note="Share of the ${int(data.assumptions.benefit_rates.health_per_fte)} premium per school position. This adds to the plan's $100M line." values={game.pay.health} {open} max={30} fmt={(v) => `${v}%`} set={arr(game.pay, 'health')} />
	{:else if tab === 'closures'}
		{#if schools.length}<Closures {data} {schools} bind:game {result} {open} />{:else}<p>Loading schools…</p>{/if}
	{:else if tab === 'where'}
		<label class="row">Year <select bind:value={whereYear}>{#each YEARS as y, i}<option value={i}>{FY[y]}</option>{/each}</select></label>
		{#if schools.length}<CutsMap {schools} cuts={B.cutsBySchool(data, schools, $state.snapshot(game), result, whereYear)} year={FY[YEARS[whereYear]]} />{:else}<p>Loading schools…</p>{/if}
	{:else if tab === 'revenue'}
		<p>The district doesn't control most of these. Set them to see what would have to happen.</p>
		<Lever label="State cost-of-living increase" auth="state" note="Points above or below the district's 3.30% and 3.09%. It publishes no 2029-30 figure, so the game starts from 3.09%. The Legislative Analyst estimates {data.assumptions.lao_cola.value}% for 2027-28." values={game.revenue.cola} {open} min={-4} max={6} step={0.1} fmt={(v) => `${v > 0 ? '+' : ''}${v} pts`} set={arr(game.revenue, 'cola')} />
		<Lever label="Increase to base funding" auth="state" note="A permanent raise to the state formula on top of cost of living." values={game.revenue.base} {open} max={15} step={0.5} fmt={P} set={arr(game.revenue, 'base')} />
		<Lever label="One-time state money" auth="state" values={game.revenue.onetime} {open} max={1500} step={25} fmt={M} set={arr(game.revenue, 'onetime')} />
		<Lever label="Special education funding rate" auth="state" values={game.revenue.sped} {open} max={100} step={5} fmt={P} set={arr(game.revenue, 'sped')} />
		<Lever label="Federal money lost" auth="state" note="Share of about $700M a year in restricted federal funds." values={game.revenue.fedLoss} {open} max={100} step={5} fmt={(v) => `${v}%`} set={arr(game.revenue, 'fedLoss')} />
		<label class="row">How much of the loss the district replaces <input type="range" min="0" max="100" step="10" bind:value={game.revenue.backfill} disabled={!open.length} /> {game.revenue.backfill}%</label>
		<div class="lever"><b>Parcel tax</b> <small>· Needs two-thirds of voters · first money in 2028-29</small>
			<p>Cents per square foot of building. In 2019 the district estimated that 16 cents would raise $500M a year. {data.assumptions.parcel_tax.yes_pct}% of voters said yes.</p>
			<label class="row"><input type="range" min="0" max="32" step="1" bind:value={game.revenue.parcel} disabled={!open.includes(1)} aria-label="Parcel tax, cents per square foot" /> {game.revenue.parcel}¢, {money((game.revenue.parcel * 500) / 16)} a year</label></div>
		<div class="lever"><b>Students</b>
			<label class="row">Enrollment <select bind:value={game.enrollment} disabled={!open.includes(0)}><option value="report">As in the budget report (351,022 in 2028-29)</option><option value="slides">As in the district's slides (340,280)</option></select></label>
			<label class="row"><input type="checkbox" bind:checked={game.staffFollows} disabled={!open.includes(0)} /> Cut teaching positions when enrollment falls (these need layoffs or departures)</label>
			<label class="row">Attendance <input type="range" min="-3" max="4" step="0.1" bind:value={game.attendance} disabled={!open.includes(0)} aria-label="Attendance, points from 93%" /> {(93 + game.attendance).toFixed(1)}%</label></div>
	{:else if tab === 'check'}
		<h3>What special education will cost</h3>
		<p>General fund transfers to special education, in the district's forecast and in ours. State aid is about flat, so the general fund pays for the growth.</p>
		<div class="scroll"><table class="sped">
			<thead><tr><th></th><th>2026-27</th>{#each YEARS as yr}<th>{FY[yr]}</th>{/each}</tr></thead>
			<tbody>
				<tr><th scope="row">District</th><td>{money(data.special_education.transfers[0])}</td>{#each sped.district as v, i}<td>{money(v)}{i === 2 ? '*' : ''}</td>{/each}</tr>
				<tr><th scope="row">Ours</th><td>{money(data.special_education.transfers[0])}</td>{#each sped.expected as v}<td>{money(v)}</td>{/each}</tr>
			</tbody>
		</table></div>
		<p><small>* The district gives no figure for 2029-30. This repeats its increase for the year before.</small></p>
		<label class="row"><input type="checkbox" bind:checked={game.sped.use} disabled={!open.includes(0)} /> Use our estimate</label>
		<label class="row">Costs grow <input type="range" min="0" max="15" step="0.1" bind:value={game.sped.growth} disabled={!open.includes(0) || !game.sped.use} /> {game.sped.growth.toFixed(1)}% a year <small>(5.4% is the average from 2018-19 to 2025-26)</small></label>
		<p>This year's restricted spending is {money(data.fall_changes.restricted.expenditure[1] - data.fall_changes.restricted.expenditure[0])} over the June budget. Much of that is one-time state grant money, including about $378M of ordinary costs the district moved onto grants. Those costs return to the general fund next year, and the district's plan already counts that. Special education is the part that keeps growing.</p>
		<p>The district's class sizes call for roughly {int(data.sped_staffing.total[0])} to {int(data.sped_staffing.total[1])} special education teachers at these schools. Their budgets have {int(data.sped_staffing.budgeted)}. The range is wide because the state doesn't report which program each student is in. District-run schools had {int(data.sped_staffing.trend[0][1])} special education students in {data.sped_staffing.trend[0][0]} and {int(data.sped_staffing.trend.at(-1)[1])} in {data.sped_staffing.trend.at(-1)[0]}, with almost no change in the last year.</p>
		<h3>Is the district's forecast realistic?</h3>
		<p>Each row tests one assumption against other evidence. Turn it on to use the replacement in your game. Dollar effects are on the 2028-29 balance, one at a time.</p>
		<label class="row stress"><input type="checkbox" checked={stressed} disabled={!open.includes(0)} onchange={(e) => stress(e.currentTarget.checked)} /> <b>Stress test: replace every optimistic assumption</b></label>
		{#each rows as r (r.id)}
			<div class="lever check">
				<label>{#if r.apply}<input type="checkbox" checked={r.on(game)} disabled={!open.includes(0)} onchange={(e) => r.apply(game, e.currentTarget.checked)} aria-label="Use the replacement for: {r.title}" />{/if}</label>
				<div><b>{r.title}</b> {#if r.lean}<small>· {r.lean}</small>{/if}
					<p>{r.text}</p>
					<small>{#each r.src as [id, p], i}{i ? '; ' : ''}<a href={data.sources[id].url}>{data.sources[id].title}</a>{p ? `, ${['slides'].includes(id) ? (/-/.test(p) ? 'slides' : 'slide') : 'p.'} ${p}` : ''}{/each}</small></div>
				<div class="eff">{r.apply ? money(effects[r.id], true) : 'no effect'}</div>
			</div>
		{/each}
		<h3>How the forecasts have moved</h3>
		<p>Each panel is one year's ending balance as later reports changed it. Hollow points count on the 2025 plan. Solid points count on both plans, so only compare points of the same kind.</p>
		<TrackRecord reports={data.track_record} />
		<p>2025-26 ended better than first budgeted: {money(1606)}, against {money(1450)}. The later years have moved down since June.</p>
		<details>
			<summary>LAUSD's actual restricted spending since 2011-12</summary>
			<div class="scroll"><table>
				<thead><tr><th>Year</th><th class="n">Spending</th><th class="n">Salaries</th><th class="n">Benefits</th><th class="n">Transfers in</th><th class="n">Special education transfer</th></tr></thead>
				<tbody>{#each data.history as h}<tr><th scope="row">{h.year - 1}-{String(h.year).slice(2)}</th>{#each ['spending', 'salaries', 'benefits', 'transfers', 'sped'] as k}<td class="n">{money(h[k])}</td>{/each}</tr>{/each}</tbody>
			</table></div>
			<p><small>General Fund, from <a href={data.sources.sacs.url}>the state's accounting files</a>. Charter schools that report separately are not included.</small></p>
		</details>
	{:else if tab === 'compare'}
		<p>Save up to four plans and compare them. They stay in this browser.</p>
		<button onclick={save}>Save this plan</button>
		{#if compared.length}
			<div class="scroll"><table>
				<thead><tr><th></th><th class="n">District</th>{#each compared as c, i}<th class="n"><input value={c.name} aria-label="Name of plan {i + 1}" onchange={(e) => { saved[i].name = e.currentTarget.value; store(); }} /></th>{/each}</tr></thead>
				<tbody>
					{#each [1, 2, 3] as i}<tr><th scope="row">{FY[YEARS[i - 1]]} balance</th><td class="n">{money(result.official[i])}</td>{#each compared as c}<td class="n">{c.r.pass[i] ? '✓' : '✕'} {money(c.r.unassigned[i])}</td>{/each}</tr>{/each}
					<tr><th scope="row">Positions cut, estimated</th><td class="n">{int(B.planPositions(data, B.newState())[2])}</td>{#each compared as c}<td class="n">{int([c.r.cuts, c.r.closures].flatMap((x) => Object.values(x.fte[2])).reduce((a, b) => a + b, B.planPositions(data, B.decode(c.s))[2]))}</td>{/each}</tr>
					<tr><th scope="row">Schools closed</th><td class="n">—</td>{#each compared as c}<td class="n">{c.r.closures.rows.length}</td>{/each}</tr>
					<tr><th scope="row">Students moved</th><td class="n">—</td>{#each compared as c}<td class="n">{int(c.r.closures.moved[2])}</td>{/each}</tr>
					<tr><th scope="row">One-time money, net</th><td class="n">—</td>{#each compared as c}<td class="n">{money(c.r.oneTime)}</td>{/each}</tr>
					<tr><th></th><td></td>{#each compared as c, i}<td class="n"><button class="plain" onclick={() => { play = null; game = B.decode(c.s); }}>Load</button> <button class="plain" onclick={() => { saved = saved.filter((_, k) => k !== i); store(); }}>Remove</button></td>{/each}</tr>
				</tbody>
			</table></div>
		{/if}
	{/if}
</div>

<section>
	<h3>What your choices add up to</h3>
	<Contributions effects={result.effects} />
</section>

<style>
	.story { background: #fdf3d2; border: 1px solid #ecd58a; border-radius: 8px; padding: 0.5rem 0.8rem; max-width: 48rem; }
	.lede, #panel > p { max-width: 48rem; }
	h2 { margin-top: 0; }
	button { font: inherit; font-size: 0.88rem; border: 1px solid #b0552f; background: #b0552f; color: #fff; border-radius: 7px; padding: 0.35rem 0.8rem; cursor: pointer; }
	button:disabled { opacity: 0.5; cursor: default; }
	.plain, .start [role='group'] button { background: #fff; color: #52514e; border-color: #d7cfc0; }
	.start { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; font-size: 0.88rem; margin: 1rem 0; }
	.start [role='group'] { display: inline-flex; }
	.start [role='group'] button { border-radius: 0; }
	.start [role='group'] button:first-child { border-radius: 7px 0 0 7px; border-right: 0; }
	.start [role='group'] button:last-child { border-radius: 0 7px 7px 0; }
	.start [role='group'] button.on { background: #b0552f; color: #fff; border-color: #b0552f; }
	.score { position: sticky; top: 0; z-index: 10; background: #faf7f2; border-bottom: 1px solid #d7cfc0; padding: 0.6rem 0; display: grid; grid-template-columns: 13rem minmax(0, 1fr) 11rem; gap: 0.4rem 1.4rem; align-items: center; }
	.verdict { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.87rem; }
	.big { font-size: 1.35rem; font-weight: 700; line-height: 1.2; color: #1e6b2d; }
	.bad .big { color: #a32a1c; }
	dl { margin: 0; display: grid; gap: 0.3rem; }
	dt { font-size: 0.76rem; color: #6f6a61; line-height: 1.2; }
	dd { margin: 0; font-weight: 650; }
	.score .flag { grid-column: 1 / -1; margin: 0; }
	.flag { color: #8c3f1f; font-size: 0.9rem; }
	.turn { background: #fff; border: 1px solid #d7cfc0; border-radius: 10px; padding: 0.4rem 1rem 1rem; margin: 1rem 0; }
	.turn nav { display: grid; grid-template-columns: repeat(7, minmax(6.2rem, 1fr)); gap: 0.25rem; overflow-x: auto; margin: 0.5rem 0 0.8rem; }
	.turn nav button { background: #fff; color: #52514e; border-color: #d7cfc0; border-radius: 6px; padding: 0.3rem 0.4rem; display: flex; flex-direction: column; text-align: left; font-size: 0.82rem; min-height: 2.9rem; }
	.turn nav b { font-weight: 600; }
	.turn nav button.on { background: #f3e6dd; border-color: #b0552f; color: #8c3f1f; }
	.turn h3 { margin: 0.4rem 0; }
	.tabs { display: flex; flex-wrap: wrap; gap: 0.2rem; margin: 1.2rem 0 0.8rem; border-bottom: 1px solid #d7cfc0; }
	.tabs button { background: none; border: 0; border-bottom: 2px solid transparent; border-radius: 0; color: #52514e; font-weight: 550; }
	.tabs button.on { color: #b0552f; border-bottom-color: #b0552f; }
	.lever { border-top: 1px solid #e8e1d5; padding: 0.7rem 0; }
	.lever p { margin: 0.15rem 0 0.3rem; font-size: 0.88rem; color: #52514e; max-width: 46rem; }
	small { color: #6f6a61; font-size: 0.78rem; }
	.expect { font-size: 0.93rem; max-width: 48rem; }
	.link { border: 0; background: none; color: #1c5cab; text-decoration: underline; padding: 0; font-size: inherit; text-align: left; }
	.scroll { overflow-x: auto; }
	.sped { border-collapse: collapse; font-size: 0.88rem; }
	.sped th, .sped td { padding: 0.3rem 1rem 0.3rem 0; border-bottom: 1px solid #f0eadf; text-align: right; font-weight: 500; font-variant-numeric: tabular-nums; }
	.sped th:first-child { text-align: left; }
	.row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; font-size: 0.88rem; margin: 0.4rem 0; }
	.row select { font: inherit; max-width: 100%; }
	.row input[type='range'] { width: 14rem; accent-color: #2a78d6; }
	.check { display: grid; grid-template-columns: 1.4rem minmax(0, 1fr) 5.5rem; gap: 0.6rem; }
	.eff { text-align: right; font-weight: 650; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; font-size: 0.88rem; margin-top: 0.8rem; }
	th, td { padding: 0.35rem 0.9rem 0.35rem 0; border-bottom: 1px solid #f0eadf; text-align: left; font-weight: 500; }
	th input { width: 8rem; font: inherit; text-align: right; }
	.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
	@media (max-height: 859px) { .score { padding: 0.3rem 0; } dl { grid-template-columns: 1fr 1fr; } .big { font-size: 1.15rem; } }
	@media (max-width: 760px) {
		.score { grid-template-columns: minmax(0, 1fr); gap: 0.1rem; padding: 0.3rem 0; }
		.score dl { display: none; }
		.verdict { gap: 0; font-size: 0.8rem; }
		.big { font-size: 1.05rem; }
	}
</style>
