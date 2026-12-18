<script>
	// The story version of the budget game: one question at a time, on the real calendar.
	// Every number comes from the same engine as the full game.
	import { onMount, tick } from 'svelte';
	import * as B from '$lib/budget/engine.js';
	import * as S from '$lib/budget/story.js';
	import { money, int } from '$lib/budget/format.js';
	import { gameId, recorder } from '$lib/budget/telemetry.js';
	import { getBudgetSchools } from '$lib/district/lausdData.js';
	import StoryChart from '$lib/budget/StoryChart.svelte';
	import Schoolhouse from '$lib/budget/Schoolhouse.svelte';

	let { data: page } = $props();
	const data = $state.snapshot(page.budget);
	const { FY, YEARS } = B;
	const fy = (y) => FY[YEARS[y]];
	const KEY = 'sf-lausd-story';
	const INTRO = 4;

	let schools = $state.raw([]);
	let failed = $state(false);
	let picks = $state({});
	let pos = $state(-1); // -1 = the introduction
	let intro = $state(0);
	let peek = $state(false);
	let saved = $state(null);
	let stage = $state();
	let mounted = $state(false);
	let game = gameId();
	const send = recorder(() => game);

	let ready = $derived(schools.length > 0);
	let steps = $derived(ready ? S.trace(data, schools, $state.snapshot(picks)) : []);
	let step = $derived(pos >= 0 && steps.length ? steps[Math.min(pos, steps.length - 1)] : null);
	let state = $derived(step ? step.after : S.start());
	let result = $derived(B.run(data, schools, state));
	let before = $derived(step ? B.run(data, schools, step.before) : result);
	let ctx = $derived(step && { data, schools, state: step.before, picks });
	let cards = $derived(step?.options ? step.options.map((o) => {
		const r = B.run(data, schools, o.apply(step.before));
		return { o, end: r.available[3], years: S.horizon(r, step.scene.y) };
	}) : []);
	let delta = $derived(result.available[3] - before.available[3]);
	let over = $derived(step?.verdict === 'over');
	let ended = $derived(step?.scene.id === 'adopt2' && !over);
	let progress = $derived(step ? (S.SCENES.indexOf(step.scene) + 1) / S.SCENES.length : 0);
	let y = $derived(step?.scene.y ?? 0);
	// The three years the county will look at next June.
	let years = $derived(S.horizon(result, y));
	let start0 = B.run(data, [], S.start());
	const U = data.baseline.unrestricted;

	const MARK = { ok: '✓', low: '!', out: '✕' };
	const WORD = { ok: 'enough in the bank', low: 'below the legal minimum', out: 'out of money' };

	let rolling = $state(0); // the face showing while the die tumbles
	function choose(o) {
		const id = step.scene.id;
		if (picks[id] === o.id || rolling) return;
		// The die is rolled once a game. Changing an earlier answer doesn't earn another roll.
		if (o.roll && !picks[id + 'Roll']) return throwDie(o, id);
		// A changed answer changes what comes after it.
		for (const sc of S.SCENES.slice(S.SCENES.indexOf(step.scene) + 1)) delete picks[sc.id];
		picks[id] = o.id;
	}
	function throwDie(o, id) {
		const face = () => 1 + Math.floor(Math.random() * o.roll.sides);
		const land = () => { rolling = 0; picks[id + 'Roll'] = face(); choose(o); };
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return land();
		let n = 0;
		rolling = face();
		const t = setInterval(() => { if (++n >= 12) { clearInterval(t); land(); } else rolling = face(); }, 90);
	}
	/** Record the scene just arrived at, if it is a ruling or an ending. */
	function arrived() {
		if (!step || pos < 0) return;
		const s = step.scene;
		if (s.kind !== 'verdict') return;
		send('verdict', { s: s.id, r: step.verdict });
		if (over || ended) send('end', { s: s.id, r: step.verdict, picks: steps.filter((x) => x.pick).map((x) => x.pick.id).join('.'), roll: picks.parcelRoll });
	}
	function go(n) {
		pos = n;
		tick().then(() => {
			arrived();
			stage?.scrollTo(0, 0);
			stage?.querySelector('h1, h2')?.focus({ preventScroll: true });
		});
	}
	function look() { send('peek', { s: step?.scene.id ?? 'intro' }); peek = true; }
	function next() {
		if (step?.pick) send('pick', { s: step.scene.id, o: step.pick.id, roll: step.pick.roll ? picks.parcelRoll : undefined });
		go(pos + 1);
	}
	function back() {
		if (pos <= 0) { intro = INTRO - 1; go(-1); } else go(pos - 1);
	}
	function slide(n) { intro = n; go(-1); }
	/** Back to the last question answered, so the player can try another answer. */
	function rewind() {
		send('rewind', { s: step.scene.id });
		let p = pos - 1;
		while (p > 0 && steps[p].scene.kind !== 'choice') p--;
		go(Math.max(0, p));
	}
	function restart() { send('restart', { s: step?.scene.id }); game = gameId(); picks = {}; intro = 0; go(-1); }
	function resume() { picks = saved.picks; if (saved.id) game = saved.id; saved = null; send('resume'); tick().then(() => go(Math.max(0, steps.length - 1))); }

	// Count day: what the fall looked like.
	let fall = $derived.by(() => {
		if (step?.scene.kind !== 'beat') return null;
		const closed = result.closures.rows.filter((r) => r.year === YEARS[y]);
		const sum = (a) => a.reduce((t, v) => t + v, 0);
		const kids = S.students(data, state)[y + 1] - result.closures.leavers[y];
		const budget = S.students(data, { enrollment: 'report' })[y + 1];
		const jobs = S.positionsCut(data, state, result, y) - (y ? S.positionsCut(data, state, result, y - 1) : 0);
		return {
			kids, short: budget - kids, jobs, closed: closed.length,
			moved: sum(closed.map((r) => r.moved)), left: sum(closed.map((r) => r.leavers)),
			days: [state.furlough.days[0], state.furlough.days[1]][y] ?? 0, school: state.furlough.school[y] ?? 0,
			bigger: state.classSize.k3 > 0 && state.classSize.year <= y,
			bank: result.available[y], year: FY[YEARS[y] - 1]
		};
	});
	// The report card at the end, and the list behind the forecast.
	let card = $derived(ended || over ? {
		jobs: S.positionsCut(data, state, result, 2), closed: result.closures.rows.length,
		moved: result.closures.rows.reduce((t, r) => t + r.moved, 0), days: state.furlough.days[1],
		bigger: state.classSize.k3 > 0, counts: S.countsOn(data, state, result)
	} : null);
	let ledger = $derived(peek ? steps.filter((s) => s.pick).map((s) => ({
		id: s.scene.id, when: s.scene.mon.join(' '), what: s.scene.title, pick: s.pick.title,
		d: B.run(data, schools, s.after).available[3] - B.run(data, schools, s.before).available[3]
	})) : []);
	let simulator = $derived(`/lausd/budget#tab=plan&s=${B.encode(state)}`);
	let failYear = $derived(over ? fy(y) : '');
	let loan = $derived(over ? -result.available[y + 1] : 0);

	$effect(() => {
		const p = $state.snapshot(picks);
		if (!mounted || !Object.keys(p).length) return;
		try { localStorage.setItem(KEY, JSON.stringify({ picks: p, id: game })); } catch { /* private mode */ }
	});
	onMount(() => {
		document.documentElement.style.overflow = 'hidden';
		try {
			const x = JSON.parse(localStorage.getItem(KEY));
			if (x?.picks && typeof x.picks === 'object' && Object.keys(x.picks).length) saved = { picks: x.picks, id: typeof x.id === 'string' && /^[0-9a-f]{12}$/.test(x.id) ? x.id : null };
		} catch { /* nothing saved */ }
		mounted = true;
		send('open');
		getBudgetSchools().then((s) => (schools = s)).catch(() => (failed = true));
		return () => (document.documentElement.style.overflow = '');
	});
	const key = (e) => { if (e.key === 'Escape') peek = false; };
	const CONFETTI = Array.from({ length: 28 }, (_, i) => ({ left: (i * 37) % 100, delay: ((i * 53) % 30) / 10, hue: ['#ffc533', '#4fae7b', '#f3efe2', '#e2604d', '#6fb3e0'][i % 5], spin: i % 2 ? 1 : -1 }));
</script>

<svelte:window onkeydown={key} />
<svelte:head>
	<title>Keep the Doors Open: an LAUSD budget story — SchoolFactors</title>
	<meta name="description" content="You're the Los Angeles school board. Make the real decisions at the real deadlines, and try to keep the district out of county hands." />
</svelte:head>

<div class="stage" class:over bind:this={stage}>
	<header class="hud">
		<a class="exit" href="/lausd/budget">← Full simulator</a>
		{#if pos >= 0}
			<div class="road" role="progressbar" aria-label="Progress through the story" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(progress * 100)}>
				<span class="bus" style="left:{progress * 100}%" aria-hidden="true">🚌</span>
				{#each ['2027', '2028', '2029'] as l, i}<span class="post" style="left:{(i * 100) / 3}%">{l}</span>{/each}
				<span class="post end" aria-hidden="true">🏁</span>
			</div>
		{:else}<span class="road none"></span>{/if}
		<button type="button" class="bank" onclick={() => look()} aria-label="Peek at the forecast. {years.map((w) => `${w.fy}: ${money(w.value)}, ${WORD[w.level]}`).join('. ')}">
			{#each years as w (w.fy)}<span class="chip {w.level}"><small>{w.short}</small>{MARK[w.level]}</span>{/each}
			<span class="peek">Peek at the forecast</span>
		</button>
	</header>

	<main>
	{#if pos < 0}
		<section class="intro">
			{#if intro === 0}
				<div class="art"><Schoolhouse /></div>
				<p class="kicker">Los Angeles Unified · a budget story</p>
				<h1 tabindex="-1">Keep the Doors Open</h1>
				<p class="big">You are the Los Angeles school board. The district is spending more than it takes in, and its savings are running out.</p>
				<p class="big">You have three budgets to fix it. Fail, and the county takes over.</p>
				<div class="row">
					<button type="button" class="go" onclick={() => slide(1)}>Start →</button>
					{#if saved}<button type="button" class="ghost" onclick={resume} disabled={!ready}>Continue your last game</button>{/if}
				</div>
				<p class="fine">About ten minutes. Every number comes from the district's own reports. <a href="/lausd/budget/method">Sources and method</a></p>
			{:else if intro === 1}
				<p class="kicker">The problem</p>
				<h1 tabindex="-1">The savings account is draining</h1>
				<p>This year LAUSD's main fund will spend about <b>{money(U.total_expenditure[0] - U.total_revenue[0])}</b> more than it takes in. It covers the gap from savings.</p>
				<div class="board"><StoryChart result={start0} /></div>
				<p>The bars show money left in the bank at the end of each school year, if the district carries out every cut it has planned. Enrollment keeps falling, and state money falls with it. Special education costs have been growing about {data.special_education.growth}% a year.</p>
				<div class="row"><button type="button" class="ghost" onclick={() => slide(0)}>← Back</button><button type="button" class="go" onclick={() => slide(2)}>Next →</button></div>
			{:else if intro === 2}
				<p class="kicker">The rule</p>
				<h1 tabindex="-1">Three years, or else</h1>
				<p>California makes every school district show it can pay its bills this year and for the next two, with a cushion of at least 1% of its spending left over. For LAUSD that is about <b>{money(result.standard[1])}</b>.</p>
				<ul class="ladder">
					<li><span class="chip low">!</span><span><b>Fall below the cushion</b> and the county office of education steps in. It can rewrite the budget and cancel board decisions.</span></li>
					<li><span class="chip out">✕</span><span><b>Run out of money</b> and the district needs an emergency state loan. With a big enough loan, the county superintendent takes over every power of the school board and appoints an administrator. The elected board can only give advice.</span></li>
				</ul>
				<p class="fine">Education Code <a href={data.sources.ec42131.url}>42131</a>{#if data.sources.ec42127_6}, <a href={data.sources.ec42127_6.url}>42127.6</a> and <a href={data.sources.ec41326.url}>41326</a>{/if}.</p>
				<div class="row"><button type="button" class="ghost" onclick={() => slide(1)}>← Back</button><button type="button" class="go" onclick={() => slide(3)}>Next →</button></div>
			{:else}
				<p class="kicker">Your job</p>
				<h1 tabindex="-1">Real decisions, real deadlines</h1>
				<p>You'll face the decisions the real board faces, on the real deadlines: layoff notices by March 15, a budget every June.</p>
				<p>The district already has a plan, with layoffs, unpaid days and one-time money. Even if all of it happens, the money runs out in 2028-29.</p>
				<p>Two things aren't up to you: what the state pays, and whether families stay. You'll choose which future to test.</p>
				<p>The three boxes at the top show where each year ends. Tap them any time to see the forecast.</p>
				<div class="row">
					<button type="button" class="ghost" onclick={() => slide(2)}>← Back</button>
					<button type="button" class="go" onclick={() => { send('start'); go(0); }} disabled={!ready}>{ready ? 'Take your seat →' : failed ? 'Could not load the schools' : 'Loading the schools…'}</button>
				</div>
			{/if}
			<div class="dots" aria-hidden="true">{#each Array(INTRO) as _, i}<i class:on={i === intro}></i>{/each}</div>
		</section>
	{:else if step}
		{#key step.scene.id}
		<section class="scene">
			<div class="when"><div class="cal" aria-hidden="true"><b>{step.scene.mon[0]}</b><span>{step.scene.mon[1]}</span></div><span class="sr">{step.scene.mon.join(' ')}</span></div>

			{#if step.scene.kind === 'choice'}
				<h2 tabindex="-1">{step.scene.title}</h2>
				{#each step.scene.body(ctx) as p}<p>{p}</p>{/each}
				<div class="cards" role="group" aria-label="Your choices">
					{#each cards as c (c.o.id)}
						<button type="button" class="card" class:picked={step.pick?.id === c.o.id} aria-pressed={step.pick?.id === c.o.id} onclick={() => choose(c.o)}>
							<b>{c.o.title}</b>
							<span class="tag">{c.o.tag}</span>
							<span class="text">{c.o.text}</span>
							{#if c.o.roll}{@const face = rolling || picks[step.scene.id + 'Roll']}<span class="die" class:rolling={rolling > 0} class:won={!rolling && face >= c.o.roll.need} aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M24 2 45 18 37 44H11L3 18Z" /><path class="edge" d="M24 2v12M45 18 33 22M37 44 30 33M11 44 18 33M3 18 15 22M24 14 33 22 30 33H18L15 22Z" /></svg><b>{face || '?'}</b></span>{/if}
							<span class="ends">
								<span class="pips" aria-label={c.years.map((w) => `${w.fy}: ${WORD[w.level]}`).join(', ')}>{#each c.years as w (w.fy)}<span class="chip {w.level}"><small>{w.short}</small>{MARK[w.level]}</span>{/each}</span>
								<span>2029-30 ends at <b>{money(c.end)}</b></span>
							</span>
						</button>
					{/each}
				</div>
				<p class="legend"><span class="chip ok">✓</span> enough in the bank <span class="chip low">!</span> below the legal minimum <span class="chip out">✕</span> out of money, at the end of each school year{y ? `. Nobody has published figures past 2029-30, so later years repeat that year's gap.` : ''}</p>
				<p class="said" aria-live="polite">
					{#if step.pick}{Math.abs(delta) < 0.5 ? 'That leaves 2029-30 where it was.' : `That ${delta > 0 ? 'adds' : 'takes'} ${money(Math.abs(delta))} ${delta > 0 ? 'to' : 'from'} where 2029-30 ends.`}{:else}&nbsp;{/if}
				</p>
				<div class="row"><button type="button" class="ghost" onclick={back}>← Back</button><button type="button" class="go" onclick={next} disabled={!step.pick}>Continue →</button></div>

			{:else if step.scene.kind === 'beat'}
				<h2 tabindex="-1">{step.scene.title}</h2>
				<p><b>{int(fall.kids)} students</b> show up this fall{fall.short > 50 ? `, about ${int(fall.short)} fewer than the budget was built on` : ''}.</p>
				<ul class="facts">
					<li><span aria-hidden="true">🏦</span><span>The district ended {fall.year} with <b>{money(fall.bank)}</b> in the bank.</span></li>
					<li><span aria-hidden="true">✂️</span><span>{fall.jobs >= 1 ? `About ${int(fall.jobs)} positions were cut for this school year.` : 'No positions were cut for this school year.'}</span></li>
					<li><span aria-hidden="true">🏫</span><span>{#if fall.closed}{int(fall.closed)} schools didn't reopen. {int(fall.moved)} students started at a new school{fall.left >= 1 ? `, and about ${int(fall.left)} left the district` : ''}.{:else}Every school reopened.{/if}</span></li>
					{#if fall.days}<li><span aria-hidden="true">📅</span><span>Every employee takes {fall.days} unpaid days this year.{fall.school ? ` The school year is ${180 - fall.school} days.` : ''}</span></li>{/if}
					{#if fall.bigger}<li><span aria-hidden="true">🪑</span><span>Classes have two more students each.</span></li>{/if}
				</ul>
				<p>{y === 0 ? 'Next up: the unions.' : 'One budget left.'}</p>
				<div class="row"><button type="button" class="ghost" onclick={back}>← Back</button><button type="button" class="go" onclick={next}>Continue →</button></div>

			{:else if over}
				<div class="art"><Schoolhouse locked /></div>
				<p class="stamp out">Game over</p>
				<h2 tabindex="-1">The county takes over</h2>
				<p>Your {failYear} budget ends the year <b>{money(loan)} in the red</b>. The district can't pay its bills without an emergency loan from the state, and a state loan comes with outside control.</p>
				<p>When the loan is more than twice the district's required cushion, about {money(2 * result.standard[y + 1])}, state law hands every power of the school board to the county superintendent, who appoints an administrator to run the district. The elected board can only give advice. The district's superintendent loses the job.{#if loan > 2 * result.standard[y + 1]}{' '}Your loan would be well past that line.{/if}</p>
				<p class="fine">Education Code <a href={data.sources.ec41326?.url ?? data.sources.ec42131.url}>41326</a>.</p>
				<div class="row">
					<button type="button" class="go" onclick={rewind}>↩ Take back your last decision</button>
					<button type="button" class="ghost" onclick={restart}>Start over</button>
					<button type="button" class="ghost" onclick={() => look()}>See what went wrong</button>
				</div>

			{:else if ended}
				{#if step.verdict === 'positive'}
					<p class="stamp ok">Solvent</p>
					<h2 tabindex="-1">The doors stay open</h2>
					<p>Your 2029-30 budget ends with <b>{money(result.available[3])}</b> in the bank, and the county sees enough for the two years after that. The board keeps its gavel.</p>
				{:else if step.verdict === 'qualified'}
					<p class="stamp low">Qualified</p>
					<h2 tabindex="-1">Open, with a warning</h2>
					<p>Your budget works for {years[0].fy} and {years[1].fy}. But the county looks three years out, and in {years[2].fy} the district {years[2].level === 'out' ? `runs out of money, ${money(-years[2].value)} short` : 'drops below its legal minimum'}. The county puts its doubts in writing, and the next board inherits the problem.</p>
				{:else}
					<p class="stamp out">County steps in</p>
					<h2 tabindex="-1">Open, but on a short leash</h2>
					<p>{#if years[0].level === 'low'}You end {years[0].fy} with <b>{money(years[0].value)}</b> in the bank, less than the {money(years[0].min)} the state requires.{:else}You end {years[0].fy} with <b>{money(years[0].value)}</b> in the bank. But the county looks three years out, and in {years[1].fy} the district {years[1].level === 'out' ? `runs out of money, ${money(-years[1].value)} short` : 'drops below its legal minimum'}.{/if} The county superintendent can rewrite parts of your budget and cancel board decisions that cost money.</p>
				{/if}
				<div class="statement" aria-label="Where each year ends">
					{#each years as w (w.fy)}<div class={w.level}><small>{w.fy}{w.projected ? ', if the gap repeats' : ''}</small><b>{money(w.value)}</b><span>{MARK[w.level]} {WORD[w.level]}</span></div>{/each}
				</div>
				{#if step.verdict !== 'positive'}<p>The gap between money in and money out in 2029-30 is {money(-S.outlook(result).step)} a year. Nobody has published figures for later years, so the story repeats it.</p>{/if}
				{#if step.verdict === 'positive' && S.outlook(result).step < -100}<p>One warning: you still spend {money(-S.outlook(result).step)} a year more than you take in. Your savings cover it through 2031-32, and not forever.</p>{/if}
				<div class="report">
					<h3>What it took</h3>
					<dl>
						<div><dt>Jobs cut</dt><dd>{int(card.jobs)}</dd></div>
						<div><dt>Schools closed</dt><dd>{int(card.closed)}</dd></div>
						<div><dt>Students moved</dt><dd>{int(card.moved)}</dd></div>
						<div><dt>Unpaid days a year</dt><dd>{card.days}</dd></div>
						{#if state.furlough.school[1]}<div><dt>School days a year</dt><dd>{180 - state.furlough.school[1]}</dd></div>{/if}
						<div><dt>Class sizes</dt><dd>{card.bigger ? '+2' : 'same'}</dd></div>
					</dl>
					{#if card.counts.length}
						<h3>What your plan counts on</h3>
						<ul>{#each card.counts as c}<li>{c}</li>{/each}</ul>
						<p class="fine">None of these is the board's to decide alone.</p>
					{/if}
				</div>
				<div class="row">
					<button type="button" class="go" onclick={restart}>Play again</button>
					<button type="button" class="ghost" onclick={back}>← Back</button>
					<a class="ghost" href={simulator}>Open this plan in the full simulator</a>
				</div>

			{:else}
				<p class="stamp {step.verdict === 'positive' ? 'ok' : step.verdict === 'qualified' ? 'low' : 'out'}">{step.verdict === 'positive' ? 'Approved' : step.verdict === 'qualified' ? 'Qualified' : 'County steps in'}</p>
				<h2 tabindex="-1">{step.scene.title}</h2>
				<p>The budget goes to the county office of education, which checks whether the district can pay its bills.</p>
				{#if step.verdict === 'positive'}
					<p>It can. Your budget keeps enough in the bank in every year the county looks at.</p>
				{:else if step.verdict === 'qualified'}
					<p>{years[0].fy} and {years[1].fy} work. In {years[2].fy} the district {years[2].level === 'out' ? `runs out of money, ${money(-years[2].value)} short` : 'drops below its legal minimum'}. The county puts its doubts in writing and can send in a fiscal expert.</p>
					<p>You have {y ? 'one more budget' : 'two more budgets'} to fix it.</p>
				{:else}
					<p>{#if years[0].level === 'low'}{years[0].fy} ends with {money(years[0].value)}, less than the {money(years[0].min)} the state requires.{:else}{years[0].fy} works. {years[1].fy} doesn't: the district {years[1].level === 'out' ? `runs out of money, ${money(-years[1].value)} short` : 'drops below its legal minimum'}.{/if}</p>
					<p>The county superintendent can now rewrite parts of your budget and cancel board decisions that cost money. You still hold the gavel. {years[1].level === 'out' ? `If ${years[1].fy} still runs dry when you adopt next June's budget, you won't.` : ''}</p>
				{/if}
				<div class="statement" aria-label="Where each year ends">
					{#each years as w (w.fy)}<div class={w.level}><small>{w.fy}{w.projected ? ', if the gap repeats' : ''}</small><b>{money(w.value)}</b><span>{MARK[w.level]} {WORD[w.level]}</span></div>{/each}
				</div>
				<div class="row"><button type="button" class="ghost" onclick={back}>← Back</button><button type="button" class="go" onclick={next}>Continue →</button></div>
			{/if}
		</section>
		{/key}
	{/if}
	</main>
	<!-- Outside the scene: its entrance animation would pin a fixed layer to the scene's box. -->
	{#if ended && step.verdict === 'positive' && pos >= 0}
		<div class="confetti" aria-hidden="true">{#each CONFETTI as c}<i style="left:{c.left}%;animation-delay:{c.delay}s;background:{c.hue};--spin:{c.spin}"></i>{/each}</div>
	{/if}

	{#if peek}
		<div class="veil" role="presentation" onclick={(e) => e.target === e.currentTarget && (peek = false)}>
			<div class="drawer" role="dialog" aria-modal="true" aria-label="The forecast">
				<button type="button" class="x" onclick={() => (peek = false)} aria-label="Close the forecast">✕</button>
				<h3>The forecast{ledger.length ? ', with your choices so far' : ''}</h3>
				<StoryChart {result} />
				<p>Money left in the bank at the end of each school year. The state requires at least {money(result.standard[1])}.</p>
				<p>The county looks three years ahead, and nobody has published figures past 2029-30. If that year's gap of {money(-S.outlook(result).step)} repeats, 2030-31 ends at <b>{money(S.outlook(result).available[3])}</b> and 2031-32 at <b>{money(S.outlook(result).available[4])}</b>.</p>
				{#if ledger.length}
					<h4>Your choices</h4>
					<table>
						<thead><tr><th>When</th><th>You chose</th><th class="n">Change by 2029-30</th></tr></thead>
						<tbody>{#each ledger as l (l.id)}<tr><td>{l.when}</td><td>{l.pick}<small>{l.what}</small></td><td class="n">{Math.abs(l.d) < 0.5 ? '—' : money(l.d, true)}</td></tr>{/each}</tbody>
					</table>
				{/if}
				<p class="fine">This starts from the district's December 2026 forecast, with one change: special education costs keep growing {data.special_education.growth}% a year, as they have, which is faster than the district assumes. <a href="/lausd/budget/method">Sources and method</a> · <a href={simulator}>Open in the full simulator</a></p>
			</div>
		</div>
	{/if}
</div>

<style>
	.stage {
		position: fixed; inset: 0; z-index: 100; overflow: hidden auto; color: #f3efe2;
		background: radial-gradient(120% 90% at 50% 0%, #24493f 0%, #17332d 55%, #10241f 100%);
		font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; line-height: 1.55;
		transition: background 0.6s;
	}
	.stage.over { background: radial-gradient(120% 90% at 50% 0%, #4a1c1a 0%, #2a1110 60%, #170909 100%); }
	.stage :global(a) { color: #ffd766; }
	h1, h2, h3 { font-family: Rockwell, 'Roboto Slab', 'Zilla Slab', Georgia, serif; color: #fffbea; line-height: 1.15; outline: none; }
	h1 { font-size: clamp(2rem, 6.5vw, 3.4rem); margin: 0.3rem 0 1rem; letter-spacing: -0.01em; text-shadow: 0 2px 0 rgb(0 0 0 / 0.25); }
	h2 { font-size: clamp(1.5rem, 4.6vw, 2.2rem); margin: 0.2rem 0 0.8rem; }
	p { margin: 0.6rem 0; max-width: 40rem; }
	.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

	.hud {
		position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 1rem;
		padding: 0.5rem 1rem; background: #5b3d24; border-bottom: 4px solid #3d2816;
		box-shadow: 0 3px 10px rgb(0 0 0 / 0.35);
	}
	.exit { color: #f3e2c5; font-size: 0.82rem; text-decoration: none; white-space: nowrap; }
	.exit:hover { text-decoration: underline; }
	.road { position: relative; flex: 1; height: 1.9rem; min-width: 4rem; border-bottom: 3px dashed #c9a877; }
	.road.none { border: 0; }
	.bus { position: absolute; bottom: -0.2rem; font-size: 1.25rem; transform: translateX(-50%) scaleX(-1); transition: left 0.7s cubic-bezier(0.3, 1.3, 0.5, 1); }
	.post { position: absolute; top: 0; font-size: 0.68rem; color: #e6cfa6; font-weight: 700; }
	.post.end { right: 0; font-size: 0.8rem; }
	.bank { display: flex; align-items: center; gap: 0.3rem; background: #3d2816; border: 0; border-radius: 10px; padding: 0.3rem 0.6rem 0.3rem 0.35rem; color: #fff3d6; font: inherit; font-size: 0.82rem; cursor: pointer; }
	.bank:hover .peek { text-decoration: underline; }
	.peek { margin-left: 0.3rem; font-weight: 600; }
	.chip { display: inline-flex; flex-direction: column; align-items: center; justify-content: center; min-width: 1.7rem; height: 1.9rem; border-radius: 6px; font-weight: 800; font-size: 0.85rem; line-height: 1; color: #14221d; }
	.chip small { font-size: 0.58rem; font-weight: 700; opacity: 0.8; }
	.chip.ok { background: #6fcf97; }
	.chip.low { background: #f4bd4a; }
	.chip.out { background: #f08573; }

	main { max-width: 52rem; margin: 0 auto; padding: 1.6rem 1.1rem 4rem; }
	.intro, .scene { animation: rise 0.45s ease both; }
	@keyframes rise { from { opacity: 0; transform: translateY(14px); } }
	.art { margin: 0.4rem 0 0.2rem; }
	.scene .art :global(svg) { width: 9rem; float: right; margin-left: 1rem; }
	.kicker { text-transform: uppercase; letter-spacing: 0.14em; font-size: 0.78rem; color: #ffd766; font-weight: 700; margin: 1.2rem 0 0; }
	.big { font-size: 1.25rem; }
	.fine { font-size: 0.84rem; opacity: 0.85; }
	.board { margin: 1rem 0; padding: 0.9rem 0.6rem 0.5rem; border: 2px dashed rgb(255 255 255 / 0.3); border-radius: 12px; max-width: 36rem; }
	.ladder { list-style: none; padding: 0; margin: 1rem 0; max-width: 40rem; display: grid; gap: 0.8rem; }
	.ladder li { display: flex; gap: 0.8rem; align-items: flex-start; }
	.ladder .chip { flex: none; margin-top: 0.15rem; }
	.dots { display: flex; gap: 0.4rem; margin-top: 1.6rem; }
	.dots i { width: 0.55rem; height: 0.55rem; border-radius: 50%; background: rgb(255 255 255 / 0.25); }
	.dots i.on { background: #ffd766; }

	.row { display: flex; flex-wrap: wrap; gap: 0.7rem; align-items: center; margin-top: 1.3rem; }
	button { font: inherit; }
	.go {
		background: #ffc533; color: #2a2110; border: 0; border-radius: 12px; padding: 0.7rem 1.4rem; font-weight: 800; font-size: 1.05rem;
		cursor: pointer; box-shadow: 0 5px 0 #b98300; transition: transform 0.08s, box-shadow 0.08s;
	}
	.go:hover:not(:disabled) { background: #ffd15c; }
	.go:active:not(:disabled) { transform: translateY(4px); box-shadow: 0 1px 0 #b98300; }
	.go:disabled { opacity: 0.45; cursor: default; }
	.ghost { background: none; color: #f3efe2; border: 2px solid rgb(243 239 226 / 0.45); border-radius: 12px; padding: 0.6rem 1.1rem; font-weight: 600; cursor: pointer; text-decoration: none; font-size: 0.95rem; }
	.stage a.ghost { color: #f3efe2; }
	.ghost:hover:not(:disabled) { border-color: #f3efe2; }
	.ghost:disabled { opacity: 0.45; cursor: default; }
	:is(.go, .ghost, .card, .bank, .x):focus-visible { outline: 3px solid #fff; outline-offset: 3px; }

	.when { margin-bottom: 0.6rem; }
	.cal { display: inline-flex; flex-direction: column; width: 4.1rem; border-radius: 8px; overflow: hidden; background: #fbf6e9; color: #2a2620; text-align: center; transform: rotate(-4deg); box-shadow: 0 4px 10px rgb(0 0 0 / 0.35); }
	.cal b { background: #c8442f; color: #fff; font-size: 0.8rem; letter-spacing: 0.12em; padding: 0.15rem 0; }
	.cal span { font: 800 1.15rem Rockwell, Georgia, serif; padding: 0.2rem 0 0.3rem; }

	.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: 0.9rem; margin: 1.2rem 0 0.6rem; }
	.card {
		position: relative; display: flex; flex-direction: column; gap: 0.4rem; align-items: flex-start; text-align: left; cursor: pointer;
		background: linear-gradient(#fbf6e9, #fbf6e9) padding-box, #fbf6e9; color: #2a2620; border: 3px solid transparent; border-radius: 10px;
		padding: 0.9rem 1rem 0.8rem; box-shadow: 0 4px 0 rgb(0 0 0 / 0.3); border-top: 3px solid #e7a59b;
		background-image: repeating-linear-gradient(#fbf6e9 0 1.55rem, #dfe7ee 1.55rem calc(1.55rem + 1px));
		transition: transform 0.12s, box-shadow 0.12s;
	}
	.card:hover { transform: translateY(-3px) rotate(-0.4deg); box-shadow: 0 8px 0 rgb(0 0 0 / 0.3); }
	.card.picked { border-color: #ffc533; box-shadow: 0 0 0 3px #ffc533, 0 8px 18px rgb(0 0 0 / 0.4); transform: translateY(-3px); }
	.card.picked::after { content: '✓'; position: absolute; top: -0.7rem; right: -0.6rem; width: 1.9rem; height: 1.9rem; border-radius: 50%; background: #ffc533; color: #2a2110; font-weight: 900; display: grid; place-items: center; box-shadow: 0 2px 4px rgb(0 0 0 / 0.4); }
	.card > b { font: 800 1.12rem Rockwell, 'Roboto Slab', Georgia, serif; }
	.tag { background: #ffe58a; padding: 0.05rem 0.45rem; border-radius: 3px; font-size: 0.84rem; font-weight: 700; transform: rotate(-1deg); }
	.text { font-size: 0.93rem; }
	.ends { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-top: auto; padding-top: 0.4rem; font-size: 0.82rem; color: #4b463c; }
	.pips { display: inline-flex; gap: 0.2rem; }
	.pips .chip { min-width: 1.45rem; height: 1.7rem; font-size: 0.75rem; }
	.legend { font-size: 0.8rem; opacity: 0.9; display: flex; flex-wrap: wrap; gap: 0.3rem 0.5rem; align-items: center; max-width: none; }
	.legend .chip { min-width: 1.2rem; height: 1.2rem; font-size: 0.7rem; }
	.die { position: relative; align-self: center; width: 4rem; height: 4rem; display: grid; place-items: center; margin: 0.2rem 0; }
	.die svg { position: absolute; inset: 0; fill: #2f6f9e; stroke: #173e5c; stroke-width: 1.5; stroke-linejoin: round; filter: drop-shadow(0 3px 0 rgb(0 0 0 / 0.25)); }
	.die .edge { fill: rgb(255 255 255 / 0.14); stroke: rgb(255 255 255 / 0.45); stroke-width: 1; }
	.die b { position: relative; color: #fff; font: 800 1.25rem Rockwell, Georgia, serif; font-variant-numeric: tabular-nums; }
	.die.won svg { fill: #2f8f5e; stroke: #175c38; }
	.die.rolling { animation: tumble 0.36s linear infinite; }
	@keyframes tumble { 25% { transform: rotate(14deg) translateY(-4px); } 75% { transform: rotate(-14deg) translateY(2px); } }
	.said { min-height: 1.6rem; font-weight: 600; color: #ffe9a8; }

	.facts { list-style: none; padding: 0; margin: 1rem 0; display: grid; gap: 0.55rem; max-width: 40rem; }
	.facts li { background: rgb(255 255 255 / 0.07); border-radius: 10px; padding: 0.6rem 0.8rem; display: flex; gap: 0.7rem; }

	.stamp {
		display: inline-block; margin: 0.4rem 0 1rem; padding: 0.3rem 1rem; border: 5px double currentColor; border-radius: 8px;
		font: 900 clamp(1.5rem, 6vw, 2.5rem) Rockwell, 'Roboto Slab', Georgia, serif; text-transform: uppercase; letter-spacing: 0.08em;
		transform: rotate(-6deg); animation: thump 0.5s cubic-bezier(0.2, 1.6, 0.4, 1) both;
	}
	.stamp.ok { color: #7fe0a8; }
	.stamp.low { color: #f8c75c; }
	.stamp.out { color: #ff8f7d; }
	@keyframes thump { from { opacity: 0; transform: rotate(-14deg) scale(2.6); } }
	.statement { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.6rem; margin: 1.2rem 0; max-width: 40rem; }
	.statement div { background: #fbf6e9; color: #2a2620; border-radius: 10px; padding: 0.6rem 0.7rem; border-bottom: 6px solid; display: flex; flex-direction: column; }
	.statement .ok { border-color: #4fae7b; }
	.statement .low { border-color: #e9a92b; }
	.statement .out { border-color: #e2604d; }
	.statement b { font: 800 1.25rem Rockwell, Georgia, serif; }
	.statement span { font-size: 0.78rem; }

	.report { background: #fbf6e9; color: #2a2620; border-radius: 12px; padding: 1rem 1.2rem; margin: 1.2rem 0; max-width: 40rem; box-shadow: 0 6px 0 rgb(0 0 0 / 0.3); }
	.report h3 { color: #2a2620; margin: 0.2rem 0 0.6rem; font-size: 1.1rem; }
	.report dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr)); gap: 0.7rem; margin: 0 0 1rem; }
	.report dt { font-size: 0.78rem; color: #6a6355; }
	.report dd { margin: 0; font: 800 1.4rem Rockwell, Georgia, serif; }
	.report ul { margin: 0; padding-left: 1.2rem; font-size: 0.93rem; }
	.report .fine { color: #6a6355; }

	.confetti { position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 4; }
	.confetti i { position: absolute; top: -1rem; width: 0.55rem; height: 0.9rem; border-radius: 2px; animation: fall 3.4s linear both; }
	@keyframes fall { 80% { opacity: 0.9; } to { transform: translateY(110vh) rotate(calc(var(--spin) * 720deg)); opacity: 0; } }

	.veil { position: fixed; inset: 0; z-index: 20; background: rgb(0 0 0 / 0.55); display: flex; justify-content: flex-end; }
	.drawer { position: relative; width: min(34rem, 100%); height: 100%; overflow-y: auto; background: #fbf6e9; color: #2a2620; padding: 1.2rem 1.2rem 2rem; animation: slide 0.3s ease both; box-shadow: -8px 0 24px rgb(0 0 0 / 0.4); }
	@keyframes slide { from { transform: translateX(100%); } }
	.drawer h3, .drawer h4 { color: #2a2620; margin: 0.2rem 2rem 0.8rem 0; }
	.drawer h4 { margin-top: 1.2rem; font-size: 1rem; }
	.drawer :global(a) { color: #1c5cab; }
	.drawer .fine { opacity: 1; color: #5c5648; }
	.x { position: absolute; top: 0.7rem; right: 0.7rem; width: 2.2rem; height: 2.2rem; border-radius: 50%; border: 0; background: #e9e1cd; cursor: pointer; font-size: 1rem; }
	table { border-collapse: collapse; width: 100%; font-size: 0.86rem; }
	th, td { text-align: left; padding: 0.35rem 0.5rem 0.35rem 0; border-bottom: 1px solid #e6dcc6; vertical-align: top; }
	th { font-size: 0.76rem; color: #6a6355; }
	td small { display: block; color: #6a6355; font-size: 0.76rem; }
	td:first-child { white-space: nowrap; }
	.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }

	@media (max-width: 560px) {
		.hud { gap: 0.5rem; padding: 0.4rem 0.6rem; flex-wrap: wrap; }
		.road { order: 3; flex-basis: 100%; height: 1.6rem; }
		.road.none { display: none; }
		.bank { margin-left: auto; }
		.big { font-size: 1.1rem; }
		.statement b { font-size: 1.05rem; }
	}
	@media (prefers-reduced-motion: reduce) {
		.intro, .scene, .stamp, .drawer { animation: none; }
		.confetti { display: none; }
		.die.rolling { animation: none; }
		.bus, .card, .go { transition: none; }
	}
</style>
