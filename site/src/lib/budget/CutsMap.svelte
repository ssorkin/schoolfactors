<script>
	// Where the cuts land: a smoothed map of dollars cut, with details for the campus
	// nearest the pointer.
	import { onMount } from 'svelte';
	import 'leaflet/dist/leaflet.css';
	import { int, money, LEVELS } from './format.js';
	let { schools, cuts, year } = $props();
	let el, L, map, heat, dots, ring;
	let near = $state(null); // campus under the pointer
	let held = $state(null); // campus kept open by a click, tap or search
	let ready = $state(false);
	let layer = $state('all');
	let metric = $state('total');
	let peak = $state(0);
	const RAMP = [[253, 226, 205], [240, 160, 110], [200, 92, 48], [122, 40, 16]];
	const NEED = ['Highest', 'High', 'Moderate', 'Low', 'Lowest'];
	let picked = $derived(cuts.layers.some((l) => l.id === layer) ? layer : 'all');
	let used = $derived(cuts.layers.filter((l) => picked === 'all' || l.id === picked));
	let by = $derived.by(() => {
		const m = new Map();
		for (const l of used) for (const [id, v] of l.by) m.set(id, (m.get(id) ?? 0) + v);
		return m;
	});
	let off = $derived(used.reduce((t, l) => t + l.off, 0));
	// Dollars and students are added up first, then divided.
	const group = (name, test) => {
		const set = schools.filter(test);
		const total = (f) => set.reduce((t, s) => t + f(s), 0);
		const cut = total((s) => by.get(s.id) ?? 0), students = total((s) => s.enr27), budget = total((s) => s.total);
		return { name, students, cut, before: budget / students, after: (budget - cut * 1e6) / students };
	};
	let needs = $derived(NEED.map((n, i) => group(n, (s) => s.quintile === i + 1)));
	let regions = $derived(['North', 'East', 'South', 'West'].map((r) => group(r, (s) => s.region === r)));

	// The card always counts every cut, whichever layer the map is showing.
	let named = $derived([...schools].sort((a, b) => a.name.localeCompare(b.name)));
	let card = $derived.by(() => {
		const s = schools.find((x) => x.id === (held ?? near));
		if (!s) return null;
		const parts = cuts.layers.map((l) => [l.label, l.by.get(s.id) ?? 0, l.id]).filter(([, v]) => v > 0.0005);
		const cut = parts.reduce((t, [, v]) => t + v, 0);
		return { s, parts, cut, closing: parts.some(([, , id]) => id === 'closures'), before: s.total / s.enr27, after: (s.total - cut * 1e6) / s.enr27 };
	});
	const SOURCES = [['gf_unres', 'General purpose'], ['sped', 'Special education'], ['seni', 'SENI (student need)'], ['gf_res', 'Other restricted'], ['title1', 'Title I (federal)'], ['bsap_heet', 'BSAP and HEET']];
	const CENTRAL = [['admin', 'General administration'], ['support', 'Teacher and curriculum support'], ['buildings', 'Building operations, maintenance'], ['busing', 'Busing, mostly magnet'], ['sped', 'Special education busing, support']];
	const centralOf = (s) => Object.values(s.central).reduce((t, v) => t + v, 0);
	const signed = (v) => (v == null ? '—' : v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0');
	// Small trend line: points from the state average, with breaks where a year has no test.
	const W = 92, H = 26;
	function trend(rows, k) {
		const all = rows.flatMap((r) => [r[1], r[2]]).filter((v) => v != null);
		const hi = Math.max(10, ...all), lo = Math.min(-10, ...all), y0 = rows[0][0], span = Math.max(1, rows.at(-1)[0] - y0);
		const x = (y) => 3 + ((W - 6) * (y - y0)) / span, y = (v) => 3 + ((H - 6) * (hi - v)) / (hi - lo);
		let d = '', last = null;
		for (const r of rows) {
			if (r[k] == null) continue;
			d += `${last != null && r[0] - last === 1 ? 'L' : 'M'}${x(r[0]).toFixed(1)} ${y(r[k]).toFixed(1)}`;
			last = r[0];
		}
		const dots = rows.filter((r) => r[k] != null).map((r) => [x(r[0]), y(r[k]), r[0], r[k]]);
		return { d, zero: y(0), dots };
	}
	function closest(e, reach) {
		let best = null, d = reach;
		for (const s of schools) {
			const k = map.latLngToContainerPoint(s.ll).distanceTo(e.containerPoint);
			if (k < d) { d = k; best = s.id; }
		}
		return best;
	}

	onMount(() => {
		let gone = false;
		import('leaflet').then((mod) => {
			if (gone) return;
			L = mod.default;
			map = L.map(el, { preferCanvas: true }).fitBounds(L.latLngBounds(schools.map((s) => s.ll)), { padding: [12, 12] });
			L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, className: 'muted', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
			dots = L.layerGroup().addTo(map);
			ring = L.circleMarker([34, -118], { radius: 9, color: '#211d18', weight: 3, fillColor: '#fff', fillOpacity: 0.35, interactive: false });
			map.on('zoomend', () => dots.eachLayer((d) => d.setRadius(size())));
			map.on('mousemove', (e) => { near = held ? null : closest(e, 45); });
			map.on('mouseout', () => { near = null; });
			map.on('click', (e) => { const id = closest(e, 45); if (id) held = id; near = null; });
			map.on('keydown', (e) => { if (e.originalEvent.key === 'Escape') held = null; });
			el._leafletMap = map; // test hook, as in DistrictMap
			ready = true;
		});
		return () => { gone = true; map?.remove(); };
	});

	const N = 230; // grid cells each way
	const SIGMA = 0.0125; // degrees of longitude, about 0.7 miles
	const size = () => Math.max(1.3, Math.min(7, 2.5 + 1.2 * (map.getZoom() - 10)));
	function draw() {
		const pts = schools.map((s) => ({ s, p: L.CRS.EPSG3857.project(L.latLng(s.ll)), v: by.get(s.id) ?? 0 }));
		const deg = L.CRS.EPSG3857.project(L.latLng(0, 1)).x;
		const sig = SIGMA * deg, pad = 4 * sig;
		const x0 = Math.min(...pts.map((a) => a.p.x)) - pad, x1 = Math.max(...pts.map((a) => a.p.x)) + pad;
		const y0 = Math.min(...pts.map((a) => a.p.y)) - pad, y1 = Math.max(...pts.map((a) => a.p.y)) + pad;
		const dx = (x1 - x0) / N, dy = (y1 - y0) / N;
		const cut = new Float64Array(N * N), kids = new Float64Array(N * N);
		const rx = Math.ceil((3.2 * sig) / dx), ry = Math.ceil((3.2 * sig) / dy);
		for (const { s, p, v } of pts) {
			const cx = (p.x - x0) / dx, cy = (y1 - p.y) / dy;
			for (let j = Math.max(0, Math.floor(cy) - ry); j <= Math.min(N - 1, cy + ry); j++)
				for (let i = Math.max(0, Math.floor(cx) - rx); i <= Math.min(N - 1, cx + rx); i++) {
					const k = Math.exp(-(((i + 0.5 - cx) * dx) ** 2 + ((j + 0.5 - cy) * dy) ** 2) / (2 * sig * sig));
					cut[j * N + i] += v * k;
					kids[j * N + i] += s.enr27 * k;
				}
		}
		// projected meters shrink by cos(latitude); 2.59e6 square meters in a square mile
		const perMile = 2.59e6 / (2 * Math.PI * (sig * Math.cos((34.05 * Math.PI) / 180)) ** 2);
		const val = metric === 'total' ? cut.map((v) => v * perMile) : cut.map((v, i) => (kids[i] > 60 ? (v * 1e6) / kids[i] : 0));
		const sorted = [...val].filter((v) => v > 0).sort((a, b) => a - b);
		const max = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
		peak = max;
		const c = document.createElement('canvas');
		c.width = c.height = N;
		const g = c.getContext('2d'), img = g.createImageData(N, N);
		for (let i = 0; i < N * N; i++) {
			const t = max ? Math.min(1, val[i] / max) : 0;
			const q = t * (RAMP.length - 1), a = Math.min(RAMP.length - 2, Math.floor(q)), f = q - a;
			for (let k = 0; k < 3; k++) img.data[4 * i + k] = RAMP[a][k] + f * (RAMP[a + 1][k] - RAMP[a][k]);
			const edge = metric === 'total' ? Math.min(1, t * 5) : Math.min(1, kids[i] / 600);
			img.data[4 * i + 3] = max ? 205 * edge : 0;
		}
		g.putImageData(img, 0, 0);
		heat?.remove();
		const back = (x, y) => L.CRS.EPSG3857.unproject(L.point(x, y));
		heat = L.imageOverlay(c.toDataURL(), L.latLngBounds(back(x0, y0), back(x1, y1)), { interactive: false }).addTo(map);
		dots.clearLayers();
		for (const { s, v } of pts) {
			L.circleMarker(s.ll, { radius: size(), color: '#fff', weight: 0.5, fillColor: '#4a443b', fillOpacity: v > 0.0005 ? 0.9 : 0.35, interactive: false }).addTo(dots);
		}
	}
	const dollars = (v) => (v >= 1 ? money(v) : `$${int(v * 1000)}K`);
	$effect(() => { by; metric; if (ready) draw(); });
	$effect(() => { const s = card?.s; if (!ready) return; if (s) ring.setLatLng(s.ll).addTo(map).bringToFront(); else ring.remove(); });
</script>

<div class="bar">
	<label>Show <select bind:value={layer}><option value="all">All cuts at schools</option>{#each cuts.layers as l (l.id)}<option value={l.id}>{l.label} ({money(l.total)})</option>{/each}</select></label>
	<label>Shaded by <select bind:value={metric}><option value="total">Dollars cut per square mile</option><option value="each">Dollars cut per student nearby</option></select></label>
	<label>School <select value={held ?? ''} onchange={(e) => { held = e.currentTarget.value || null; near = null; const s = schools.find((x) => x.id === held); if (s && ready) map.panTo(s.ll); }}><option value="">Choose or point at the map…</option>{#each named as s (s.id)}<option value={s.id}>{s.name}</option>{/each}</select></label>
</div>
<div class="key"><span>$0</span><i></i><span>{metric === 'total' ? `${dollars(peak)} a square mile` : `$${int(peak)} a student`} or more</span></div>
<div class="two">
	<div class="map" bind:this={el}></div>
	<aside>
		{#if card}
			{@const s = card.s}
			<div class="top">
				<h4>{#if s.cds}<a href="/school/{s.cds}">{s.name}</a>{:else}{s.name}{/if}</h4>
				{#if held}<button onclick={() => { held = null; near = null; }}>Unpin</button>{:else}<small>Click to pin</small>{/if}
			</div>
			<p>{LEVELS[s.level]}{s.charter ? ', affiliated charter' : ''}, {int(s.enr27)} students{s.econ == null ? '' : `, ${Math.round(100 * s.econ)}% low-income`}</p>
			{#if s.scores}
				<table class="money tests">
					<thead><tr><th colspan="2">Test scores vs. state average</th><th>{s.scores.trend.length > 1 ? `${s.scores.trend[0][0]}–${s.scores.year}` : ''}</th><th class="n">Met standard</th></tr></thead>
					<tbody>
						{#each [['English', s.scores.ela, 1], ['Math', s.scores.math, 2]] as [label, [gap, met], k]}
							{@const t = trend(s.scores.trend, k)}
							<tr>
								<th scope="row">{label}</th><td class="n"><b>{signed(gap)}</b></td>
								<td><svg width={W} height={H} role="img" aria-label="{label}, points from the state average: {s.scores.trend.filter((r) => r[k] != null).map((r) => `${r[0]} ${signed(r[k])}`).join(', ')}"><line x1="0" x2={W} y1={t.zero} y2={t.zero} /><path d={t.d} />{#each t.dots as [x, y, year, v], i}<circle cx={x} cy={y} r={i === t.dots.length - 1 ? 2.6 : 1.5}><title>{year}: {signed(v)}</title></circle>{/each}</svg></td>
								<td class="n">{met == null ? '—' : `${met}%`}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{:else}<p>No test scores reported.</p>{/if}
			<h5>The school's own budget, per student</h5>
			{#if card.closing}
				<p><b>${int(card.before)}</b> in 2026-27. This school closes.</p>

			{:else}
				<p class="ba"><span><b>${int(card.before)}</b><small>2026-27</small></span><span>→</span><span><b>${int(card.after)}</b><small>{year}</small></span><span><b>{card.cut ? `−${Math.round((100 * card.cut * 1e6) / s.total)}%` : 'No change'}</b><small>{card.cut ? `−$${int(card.before - card.after)}` : ''}</small></span></p>
			{/if}
			{#if s.central}<p class="central"><b>+ ${int(centralOf(s))}</b> per student in central costs <small>(our 2024-25 estimate; LAUSD reports a nearly flat ${int(s.reported[1])})</small></p>{/if}
			{#if card.parts.length}<h5>Cuts in {year}</h5><ul>{#each card.parts as [label, v]}<li><span>{label}</span><span>{dollars(v)}</span></li>{/each}</ul>{/if}
			<table class="money">
				<thead><tr><th>What's in it, 2026-27</th><th class="n">Total</th><th class="n">Per student</th></tr></thead>
				<tbody>
					{#each SOURCES.filter(([k]) => s.sources[k]) as [k, label]}<tr><th scope="row">{label}</th><td class="n">{dollars(s.sources[k] / 1e6)}</td><td class="n">${int(s.sources[k] / s.enr27)}</td></tr>{/each}
					<tr class="sum"><th scope="row">School budget</th><td class="n">{dollars(s.total / 1e6)}</td><td class="n">${int(card.before)}</td></tr>
				</tbody>
			</table>
			<small>This is the money assigned to the school for its staff, supplies and contracts. Special education is {Math.round((100 * (s.sources.sped ?? 0)) / s.total)}% of it, averaged here over all students.</small>
			{#if s.reported}
				<table class="money">
					<thead><tr><th>Reported spending, 2024-25</th><th class="n">Per student</th></tr></thead>
					<tbody>
						<tr><th scope="row">Spent at the school</th><td class="n">${int(s.reported[0])}</td></tr>
						<tr><th scope="row">Share of central costs</th><td class="n">${int(s.reported[1])}</td></tr>
						<tr class="sum"><th scope="row">Total, as on the school page</th><td class="n">${int(s.reported[0] + s.reported[1])}</td></tr>
					</tbody>
				</table>
				<small>An older year and a wider measure, so it won't match the budget above. LAUSD reports nearly the same central share for every school, so here is our estimate of this one's.</small>
				{#if s.central}
					<table class="money">
						<thead><tr><th>Central costs, our estimate</th><th class="n">Per student</th></tr></thead>
						<tbody>
							{#each CENTRAL as [k, label]}<tr><th scope="row">{label}</th><td class="n">${int(s.central[k])}</td></tr>{/each}
							<tr class="sum"><th scope="row">Estimated central costs</th><td class="n">${int(centralOf(s))}</td></tr>
						</tbody>
					</table>
				{/if}
			{/if}
		{:else}
			<p>Point at the map to see the nearest school, and click or tap to pin it. You'll see its students, its budget per student before and after, what that money is for, and its test scores.</p>
		{/if}
	</aside>
</div>
<p>
	Yearly cuts in {year}, compared with 2026-27. SENI follows the district's published amounts for each school in both years. The plan's other cuts and your districtwide layoffs are spread by what each school has now, because nobody has named the people yet. Not on the map: {money(cuts.central)} at the central office{off > 0.05 ? ` and ${money(off)} at independent study and other programs without a campus` : ''}.
</p>
<p>
	Budget per student is the money assigned to the school itself in 2026-27, divided by this fall's students. It leaves out central costs and the cafeteria. The second number takes out only the cuts shown here. It leaves out rising costs, enrollment changes and students who arrive from closing schools. Test scores are average scale scores compared with the state average for the same grades.
</p>
<details>
	<summary>Are central costs just overhead?</summary>
	<p>
		No. They are whatever the district couldn't tie to one school. The state's examples are student transportation, food services, building operations and maintenance, support for teachers and students, and general administration such as the superintendent's and finance offices. LAUSD also runs school police, gardeners and pool custodians centrally.
	</p>
	<p>
		LAUSD doesn't publish the split. Its accounts put a ceiling on overhead: all general administration came to $764M in 2024-25, about $1,900 per student. So even if every dollar of that is in the roughly $5,000 central share, about $3,100 is something else. Those services reach schools unevenly, but the district reports nearly the same amount for each one.
	</p>
	<p>
		Our estimate divides the same total by what drives each cost. Administration and teacher support go by students, buildings by seats, regular busing by magnet students, and special education services by each school's special education budget. A half-empty school therefore carries more building cost per student. It is an estimate, not a record of what each school received.
	</p>
</details>

<div class="tables">
	{#each [['SENI need group', needs], ['Region', regions]] as [title, rows]}
		<div class="scroll"><table>
			<thead><tr><th>{title}</th><th class="n">Students</th><th class="n">Cut</th><th class="n">School budget per student, 2026-27</th><th class="n">{year}</th><th class="n">Change</th></tr></thead>
			<tbody>{#each rows as r (r.name)}<tr><th scope="row">{r.name}</th><td class="n">{int(r.students)}</td><td class="n">{money(r.cut)}</td><td class="n">${int(r.before)}</td><td class="n">${int(r.after)}</td><td class="n">{r.cut ? `−${((100 * (r.before - r.after)) / r.before).toFixed(1)}%` : '0%'}</td></tr>{/each}</tbody>
		</table></div>
	{/each}
</div>

<style>
	p { max-width: 48rem; font-size: 0.88rem; color: #52514e; }
	.bar { display: flex; flex-wrap: wrap; gap: 0.4rem 1.2rem; font-size: 0.88rem; margin: 0.5rem 0; }
	select { font: inherit; max-width: min(100%, 19rem); }
	.bar label { min-width: 0; max-width: 100%; }
	.key { display: flex; align-items: center; gap: 0.5rem; font-size: 0.8rem; color: #52514e; margin-bottom: 0.3rem; }
	.key i { width: 9rem; height: 10px; border-radius: 3px; background: linear-gradient(90deg, rgb(253 226 205), rgb(240 160 110), rgb(200 92 48), rgb(122 40 16)); }
	.map { height: min(80vh, 620px); border: 1px solid #e8e1d5; border-radius: 10px; isolation: isolate; }
	.map :global(.muted) { filter: grayscale(0.85) opacity(0.75); }
	.scroll { overflow-x: auto; max-width: 100%; }
	.two { display: grid; grid-template-columns: minmax(0, 1fr) 21rem; gap: 1rem; }
	aside { background: #fff; border: 1px solid #e8e1d5; border-radius: 10px; padding: 0.7rem 0.9rem; font-size: 0.88rem; min-height: 19rem; }
	aside p { margin: 0.2rem 0; font-size: inherit; }
	h4 { margin: 0; font-size: 1rem; }
	h5 { margin: 0.7rem 0 0.1rem; font-size: 0.8rem; color: #6f6a61; }
	.money { width: 100%; font-size: 0.82rem; margin: 0.7rem 0 0.2rem; }
	.money th, .money td { padding: 0.15rem 0 0.15rem 0.5rem; }
	.money th:first-child { padding-left: 0; }
	.money .sum > * { font-weight: 700; border-bottom: 0; border-top: 1px solid #b9b2a5; }
	details { font-size: 0.88rem; margin-bottom: 1rem; }
	summary { cursor: pointer; font-weight: 600; }
	.top { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.6rem; position: sticky; top: -0.7rem; background: #fff; padding: 0.7rem 0 0.3rem; margin-top: -0.7rem; z-index: 1; }
	.top > small { white-space: nowrap; padding-top: 0.15rem; }
	button { font: inherit; font-size: 0.78rem; white-space: nowrap; border: 1px solid #b9b2a5; border-radius: 6px; background: #fff; padding: 0.15rem 0.55rem; cursor: pointer; }
	.tests { margin: 0.4rem 0 0; }
	.tests th, .tests td { vertical-align: middle; }
	svg { display: block; overflow: visible; }
	svg line { stroke: #b9b2a5; stroke-width: 1; }
	svg path { fill: none; stroke: #2a78d6; stroke-width: 1.75; stroke-linejoin: round; }
	svg circle { fill: #2a78d6; }
	.central b { color: #211d18; }
	.ba { display: flex; gap: 0.6rem; align-items: baseline; }
	.ba b { font-size: 1.05rem; color: #211d18; }
	.ba small { display: block; }
	small { color: #6f6a61; font-size: 0.76rem; }
	ul { list-style: none; padding: 0; margin: 0.3rem 0; }
	li { display: flex; justify-content: space-between; gap: 0.6rem; }
	a { color: #1c5cab; }
	.map { cursor: crosshair; }
	@media (max-width: 560px) { table { font-size: 0.78rem; } th, td { padding-right: 0.45rem; } }
	@media (min-width: 761px) { aside { height: min(80vh, 620px); overflow-y: auto; box-sizing: border-box; } }
	@media (max-width: 760px) { .two { grid-template-columns: minmax(0, 1fr); } .map { height: 55vh; } aside { min-height: 17rem; } }
	.tables { display: flex; flex-wrap: wrap; gap: 1rem 2.5rem; }
	table { border-collapse: collapse; font-size: 0.87rem; }
	th, td { padding: 0.25rem 0.9rem 0.25rem 0; border-bottom: 1px solid #f0eadf; text-align: left; font-weight: 500; }
	thead th { color: #6f6a61; font-size: 0.8rem; }
	.n { text-align: right; font-variant-numeric: tabular-nums; }
</style>
