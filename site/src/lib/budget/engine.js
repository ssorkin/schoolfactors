// LAUSD budget engine. Pure functions: (data, schools, state) → result. No UI, no I/O.
//
// Everything is a change from the district's First Interim projection, in $ millions, for
// three years: index 0 = 2027-28, 1 = 2028-29, 2 = 2029-30. With nothing touched the result
// is the district's own published balances. 2026-27 is under way and is not adjustable.

export const YEARS = [2028, 2029, 2030];
export const FY = { 2027: '2026-27', 2028: '2027-28', 2029: '2028-29', 2030: '2029-30' };
const zero = () => [0, 0, 0];
const sum = (a) => a.reduce((x, y) => x + y, 0);
const add = (a, b, k = 1) => a.map((v, i) => v + k * b[i]);

export function newState(start = 'district') {
	return {
		start,
		plan: {}, // line id → [amount 2027-28, amount 2028-29]; absent = district's amount
		furlough: { days: start === 'none' ? [0, 0] : [0, 5], school: [0, 0], group: 'all' },
		rif: [true, true, true], // does the board approve the plan's own layoff notices, by year
		more: zero(), // $M a year to cut beyond the plan's layoffs, starting that year; below 0 trims them
		unlock: false, // may the player cut job by job, past what contracts allow
		cuts: [], // {job, fund, scope: {type: 'district'|'region'|'school', key}, save ($M a year) or fte, year}
		seniority: true,
		attrition: 0, // % of positions a year left empty when someone leaves
		classSize: { k3: 0, g46: 0, g68: 0, g912: 0, year: 0 },
		pay: { raise: zero(), health: zero() }, // % beyond the district's projection
		programs: { nonlabor: zero(), transport: zero(), bsap: zero() },
		closures: [], // {id, year, mode: 'close'|'share', to: [[id, share]]}
		sites: { leave: 0, custodians: 25, vacant: 25, moving: 0.5, busMiles: 2, busCost: 3000, lease: 0 },
		revenue: {
			cola: zero(), base: zero(), onetime: zero(), sped: zero(), fedLoss: zero(),
			backfill: 100, parcel: 0
		},
		enrollment: 'report',
		staffFollows: false,
		attendance: 0, // points above/below the plan's 93%
		stress: { gap: false },
		sped: { use: true, growth: 5.4 }, // special education cost growth, % a year; off = the district's transfers
		notices: null // turn mode: [{job: fte} | null, …] caps layoffs by year
	};
}

export const furloughBase = [0, 5, 5];

/** Plan amount for [2027-28, 2028-29, 2029-30]. Recurring lines carry into 2029-30. */
export function planAmounts(line, state) {
	const district = [line.amounts[1], line.amounts[2]];
	let v = state.plan[line.id];
	if (!v) v = state.start === 'none' && line.kind === 'choice' ? [0, 0] : district;
	return [v[0], v[1], line.recurs ? v[1] : 0];
}
/** Without the board's layoff vote a year keeps only what earlier years already cut,
 * starting from `now`, the amount already in place in 2026-27. */
const voted = (v, rif, now = 0) => {
	const out = [...v];
	for (let y = 0; y < 3; y++) if (!rif[y]) out[y] = Math.min(v[y], y ? out[y - 1] : now);
	return out;
};
/** The plan's layoff lines by year, after any trim. A trim takes the same share of every
 * line's new cuts that year, and it lasts. */
function trimmed(data, state) {
	const lines = data.plan.filter((l) => l.auth === 'layoff').map((l) => ({ l, raw: planAmounts(l, state), out: [] }));
	for (let y = 0; y < 3; y++) {
		const step = ({ l, raw }) => raw[y] - (y ? raw[y - 1] : l.amounts[0]);
		const fresh = sum(lines.map((x) => Math.max(0, step(x))));
		const keep = fresh > 0 ? Math.max(0, 1 + Math.min(0, state.more[y]) / fresh) : 1;
		for (const x of lines) x.out[y] = step(x) > 0 ? (y ? x.out[y - 1] : x.l.amounts[0]) + step(x) * keep : Math.min(x.raw[y], y ? x.out[y - 1] : Infinity);
	}
	return new Map(lines.map((x) => [x.l.id, x.out]));
}
const layoffLines = (data, state, levels = trimmed(data, state)) => [
	...data.plan.filter((l) => l.auth === 'layoff').map((l) => ({ id: l.id, label: l.label, raw: levels.get(l.id), now: l.amounts[0], per: data.plan_positions[l.id] })),
	{ id: 'bsapmore', label: 'Rest of the Black Student Achievement Plan', raw: [...state.programs.bsap], now: 0, per: data.plan_positions.bsapmore }
];
/** What the board votes on in year index y: plan cuts that are new that year and need
 * layoffs, in $M, with the estimated positions they close. */
/** SENI dollars that stop buying positions. Part of what is left of SENI goes to campus
 * aides instead of to schools, so schools lose a little more than the net cut. */
const gross = (data, id, v) => (id === 'seni2' && v > 0 ? Math.max(v, Math.min(data.staffing_rules.seni_before, v + data.staffing_rules.supervision)) : v);
export function planLayoffs(data, state, y) {
	const lines = layoffLines(data, state)
		.map((l) => ({ id: l.id, label: l.label, per: l.per, before: y ? voted(l.raw, state.rif, l.now)[y - 1] : l.now, amount: Math.max(0, l.raw[y] - (y ? voted(l.raw, state.rif, l.now)[y - 1] : l.now)) }))
		.filter((l) => l.amount > 0.05)
		.map((l) => {
			const dollars = gross(data, l.id, l.before + l.amount) - gross(data, l.id, l.before);
			return { ...l, jobs: Object.entries(l.per).map(([job, per]) => [job, dollars * per]), positions: dollars * sum(Object.values(l.per)), gross: dollars };
		});
	// Where the dollars go. They add to the year's amount: cuts by job, money that pays no
	// position, and the supervision money the board added back.
	const dollars = {};
	for (const l of lines) for (const [k, share] of Object.entries(data.plan_dollars[l.id])) dollars[k] = (dollars[k] ?? 0) + l.gross * share;
	const back = sum(lines.map((l) => l.gross - l.amount));
	if (back > 0.05) dollars.added_back = -back;
	// Once the plan saves all of SENI, nothing is left to pay for that supervision.
	if (back < -0.05) dollars.not_repeated = -back;
	const jobs = {};
	for (const l of lines) for (const [job, n] of l.jobs) jobs[job] = (jobs[job] ?? 0) + n;
	return { lines, jobs, dollars, amount: sum(lines.map((l) => l.amount)), positions: sum(lines.map((l) => l.positions)) };
}
/** Savings beyond 2026-27 from each plan line that closes positions: the ones that need a
 * vote, plus the rest of the SENI cut adopted in 2025, which the district doesn't mark. */
function landed(data, state) {
	const seni = data.plan.find((l) => l.id === 'seni1');
	return [
		...layoffLines(data, state).map((l) => ({ id: l.id, per: l.per, d: voted(l.raw, state.rif, l.now).map((v) => Math.max(0, v - l.now)), buys: voted(l.raw, state.rif, l.now).map((v) => Math.max(0, gross(data, l.id, v) - gross(data, l.id, l.now))) })),
		{ id: 'seni1', per: data.plan_positions.seni1, d: planAmounts(seni, state).map((v) => Math.max(0, v - seni.amounts[0])) }
	];
}
/** Estimated positions the plan closes after 2026-27, by year and job. */
export function planCuts(data, state) {
	const out = YEARS.map(() => ({}));
	for (const l of landed(data, state)) for (const [job, per] of Object.entries(l.per)) (l.buys ?? l.d).forEach((v, i) => (out[i][job] = (out[i][job] ?? 0) + v * per));
	return out;
}
export const planPositions = (data, state) => planCuts(data, state).map((c) => sum(Object.values(c)));
const districtAmounts = (line) => [line.amounts[1], line.amounts[2], line.recurs ? line.amounts[2] : 0];

/** First band containing n in [[lo, hi, fte], …]. */
export function norm(table, n) {
	if (n <= 0) return 0;
	const b = table.find(([lo, hi]) => n >= lo && n <= hi) ?? table[table.length - 1];
	return b[2];
}
const aides = (table, n) => (n <= 0 ? 0 : table.find(([hi]) => n <= hi)[1]);

export function miles(a, b) {
	const r = Math.PI / 180;
	const h =
		Math.sin(((b[0] - a[0]) * r) / 2) ** 2 +
		Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
	return 7917.5 * Math.asin(Math.sqrt(h));
}

/** One entry per site. Schools that share a site carry the same `campus` and close together. */
export function sitesOf(schools) {
	const groups = new Map();
	for (const s of schools) {
		const key = s.campus ?? s.id;
		if (groups.has(key)) groups.get(key).push(s);
		else groups.set(key, [s]);
	}
	return [...groups].map(([key, members]) => {
		const known = members.filter((s) => s.cap);
		return {
			key, members, name: members[0].campus ?? members[0].name,
			enr28: sum(members.map((s) => s.enr28)),
			seats: known.length ? sum(known.map((s) => s.cap[1])) : null,
			ll: [0, 1].map((i) => sum(members.map((s) => s.ll[i])) / members.length),
			also: [...new Set(members.flatMap((s) => s.also ?? []))]
		};
	});
}
const together = (a, b) => a.id === b.id || (a.campus != null && a.campus === b.campus);

/** The receiver enrolls students in grades that cover most of the closing school's students. */
export function serves(s, t) {
	const all = sum(s.grades);
	if (!all) return s.level === t.level;
	return sum(s.grades.map((n, g) => (t.grades[g] > 0 ? n : 0))) / all >= 0.7;
}

/** Nearest open schools of the same level, those with room first. */
export function receivers(school, schools, closing = new Set(), extra = {}, limit = 6) {
	return schools
		.filter((t) => !together(t, school) && !closing.has(t.id) && !t.special && serves(school, t))
		.map((t) => {
			const students = t.enr28 + (extra[t.id] ?? 0);
			const free = t.cap ? t.cap[1] - students : null;
			return { id: t.id, name: t.name, miles: miles(school.ll, t.ll), free, fits: free != null && free >= school.enr28 };
		})
		.sort((a, b) => a.miles - b.miles)
		.slice(0, 25)
		.sort((a, b) => b.fits - a.fits || a.miles - b.miles)
		.slice(0, limit);
}

/** Closures for every school on a site, each with its own receiver. `extra` is students
 * already sent to a school, by id. With `ok`, returns null unless every school gets a
 * receiver that passes it. */
export function closeSite(site, schools, year, closing = new Set(), extra = {}, ok = null) {
	const shut = new Set([...closing, ...site.members.map((s) => s.id)]);
	const load = { ...extra };
	const out = [];
	for (const s of site.members) {
		const r = receivers(s, schools, shut, load).find(ok ?? (() => true));
		if (!r && ok) return null;
		if (r) load[r.id] = (load[r.id] ?? 0) + s.enr28;
		out.push({ id: s.id, year, mode: 'close', to: r ? [[r.id, 1]] : [] });
	}
	return out;
}

/** Close every site whose schools all match a rule, nearest-room receivers first. Size and
 * percent full are for the whole site, and so is the limit. Returns closures by school. */
export function closuresByRule(schools, rule) {
	const pick = sitesOf(schools)
		.filter(
			(c) =>
				c.seats &&
				(100 * c.enr28) / c.seats <= rule.maxFull &&
				c.enr28 <= rule.maxStudents &&
				c.members.every(
					(s) =>
						!s.special &&
						(rule.charters || !s.charter) &&
						(rule.level === 'all' || s.level === rule.level) &&
						(rule.region === 'all' || s.region === rule.region) &&
						!(rule.skipHighNeed && s.quintile && s.quintile <= 2)
				)
		)
		.sort((a, b) => a.enr28 / a.seats - b.enr28 / b.seats);
	const closing = new Set();
	const used = new Set();
	const extra = {};
	const out = [];
	let count = 0;
	for (const c of pick) {
		if (count >= rule.limit) break;
		if (c.members.some((s) => used.has(s.id))) continue; // already taking students from another closure
		const list = closeSite(c, schools, rule.year, closing, extra, (r) => r.fits && r.miles <= rule.maxMiles);
		if (!list) continue;
		count++;
		for (const x of list) {
			closing.add(x.id);
			used.add(x.to[0][0]);
			extra[x.to[0][0]] = (extra[x.to[0][0]] ?? 0) + c.members.find((s) => s.id === x.id).enr28;
			out.push(x);
		}
	}
	return out;
}

function staffNorms(data, s, n) {
	const sec = s.level !== 'e';
	const N = data.norms;
	return {
		administrators: norm(sec ? N.admin_secondary : N.admin_elementary, n),
		clerical: norm(s.level === 'e' ? N.clerical_elementary : s.level === 'm' ? N.clerical_middle : N.clerical_high, n),
		counseling: sec ? norm(s.level === 'm' ? N.counselor_middle : N.counselor_high, n) : 0,
		other_classified: aides(sec ? data.aide_norms.secondary : data.aide_norms.elementary, n)
	};
}

export function costPerPosition(data, job, fund, seniority) {
	if (job === 'central') return data.assumptions.central_position.savings / data.assumptions.central_position.positions;
	const f = data.jobs[job].funds[fund];
	if (!f) return 0;
	if (job === 'teachers') return (f.avg_cost * (seniority ? data.teacher_steps.steps[0].ratio : 1)) / 1e6;
	const entry = data.jobs[job].entry_cost;
	return (seniority && entry ? Math.min(entry, f.avg_cost) : f.avg_cost) / 1e6;
}

/** $M saved by laying off `n` people in a job after `before` are already gone. Teachers go up
 * the district's own salary steps. Jobs with one pay schedule go up a straight line from the
 * entry rate, set so the whole job adds to its budget. Other jobs use the average. */
export function layoffValue(data, job, fund, before, n, seniority = true) {
	const avg = costPerPosition(data, job, fund, false);
	if (!seniority || n <= 0) return n * avg;
	if (job === 'teachers') return n * avg * layoffRatio(data, before, n);
	const entry = (data.jobs[job]?.entry_cost ?? Infinity) / 1e6;
	if (entry >= avg) return n * avg;
	const total = data.jobs[job].funds[fund].fte;
	const a = Math.min(1, before / total), b = Math.min(1, (before + n) / total);
	return total * (entry * (b - a) + (avg - entry) * (b * b - a * a)) + (before + n > total ? (n - total * (b - a)) * avg : 0);
}
/** Average cost ($M) of the people still in a job after `gone` have been laid off. */
export function averageCost(data, job, gone, seniority = true) {
	const avg = costPerPosition(data, job, 'gf_unres', false);
	if (job === 'central') return avg;
	const total = job === 'teachers' ? sum(Object.values(data.jobs.teachers.funds).map((f) => f.fte)) : data.jobs[job].funds.gf_unres.fte;
	const left = total - gone;
	return left < 1 ? avg : layoffValue(data, job, 'gf_unres', gone, left, seniority) / left;
}

/** Cost of the next `n` teachers in layoff order, after `before` are already gone, as a
 * multiple of the average teacher. Layoffs reach higher-paid steps as they get deeper. */
export function layoffRatio(data, before, n) {
	const total = sum(Object.values(data.jobs.teachers.funds).map((f) => f.fte));
	const a = Math.min(1, before / total), b = Math.min(1, (before + n) / total);
	if (b <= a) return data.teacher_steps.steps[0].ratio;
	let lo = 0, area = 0;
	for (const s of data.teacher_steps.steps) {
		area += Math.max(0, Math.min(b, lo + s.share) - Math.max(a, lo)) * s.ratio;
		lo += s.share;
	}
	return area / (b - a);
}

/** State formula funding (LCFF) in each game year, in the parts that behave differently:
 * `perAda` non-charter and `charter` move with attendance and the cost-of-living adjustment,
 * `transport` with the adjustment only, `tiig` with neither. The first two years are the
 * district's projection, which already counts falling attendance. 2029-30 carries 2028-29
 * forward with lower attendance and the same adjustment. */
export function lcffParts(data, i) {
	const { non_charter: N, charter: C } = data.assumptions.lcff_parts;
	const { tiig, transport } = data.assumptions.lcff_fixed;
	const k = Math.min(i + 1, 2);
	const p = { perAda: N.revenue[k] - tiig - transport, charter: C.revenue[k], transport, tiig, ada: N.ada[i + 1], charterAda: C.ada[i + 1] };
	if (i === 2) {
		const up = 1 + data.assumptions.cola.values[1] / 100;
		p.perAda *= (up * N.ada[3]) / N.ada[2];
		p.charter *= (up * C.ada[3]) / C.ada[2];
		p.transport *= up;
	}
	return p;
}
const lcff = (data, i) => { const p = lcffParts(data, i); return p.perAda + p.charter + p.transport + p.tiig; };

/** Player's changes to the cost-of-living adjustment and base funding, as multipliers. */
export function lcffRates(data, revenue) {
	const A = data.assumptions.cola.values;
	let cola = 1, base = 1;
	return YEARS.map((_, i) => {
		const was = A[Math.min(i, 1)]; // no 2029-30 figure is published
		cola *= (1 + (was + revenue.cola[i]) / 100) / (1 + was / 100);
		base *= 1 + revenue.base[i] / 100;
		return { cola, base };
	});
}

/** LCFF change ($M by year) from a change in attendance (students a day, 2026-27…2029-30),
 * at the rates the player set. Non-charter funding uses the average of the three prior
 * years, the greatest of the three legal options while enrollment falls; affiliated
 * charters use the current year. */
export function lcffFromAda(data, dAda, charterShare = charterShareOf(), rates = null) {
	return YEARS.map((_, i) => {
		const p = lcffParts(data, i);
		const lag = [i, i - 1, i - 2].reduce((t, j) => t + (j >= 0 ? dAda[j] : 0), 0) / 3;
		const up = rates ? rates[i].cola * rates[i].base : 1;
		return up * ((p.perAda / p.ada) * (1 - charterShare) * lag + (p.charter / p.charterAda) * charterShare * dAda[i + 1]);
	});
}
const perStudentRate = (data) => { const p = lcffParts(data, 1); return (p.perAda * 1e6) / p.ada; };
export const charterShareOf = () => 36106 / (335517 + 36106); // report p. 62, 2026-27

export function closureEffects(data, schools, state) {
	const byId = new Map(schools.map((s) => [s.id, s]));
	const set = state.sites;
	const seats = sum(schools.map((s) => (s.cap ? s.cap[1] : 0)));
	const closing = new Map(state.closures.map((c) => [c.id, c]));
	const problems = [];
	const rows = [];
	const out = {
		staff: zero(), site: zero(), moving: zero(), bus: zero(), lease: zero(), leaverAda: zero(), leaverStaff: zero(),
		fte: YEARS.map(() => ({})), rows, problems, moved: zero(), after: new Map(), leavers: zero()
	};
	if (!state.closures.length) return out;
	const perSeat = data.assumptions.utilities.value / seats;
	const att = data.assumptions.attendance.planned / 100;
	const gain = YEARS.map(() => new Map()); // receiver id → added students, by year
	const targets = (c) => c.to.filter(([id]) => byId.has(id) && id !== c.id);
	const fault = (c) => (!targets(c).length ? 'has no receiving school' : targets(c).some(([id]) => closing.has(id)) ? 'sends students to a school that is also closing' : null);
	const site = new Map(sitesOf(schools).flatMap((g) => g.members.map((s) => [s.id, g])));
	// A building empties when the last school on it leaves; until then it is still heated and cleaned.
	const empties = (s) => Math.max(...site.get(s.id).members.map((m) => {
		const c = closing.get(m.id);
		return c && !fault(c) ? YEARS.indexOf(c.year) : 3;
	}));
	for (const c of state.closures) {
		const s = byId.get(c.id);
		if (!s) continue;
		const to = targets(c);
		const bad = fault(c);
		if (bad) {
			problems.push({ id: c.id, text: `${s.name} ${bad}. It is not counted until fixed.` });
			continue;
		}
		const shares = sum(to.map(([, w]) => w)) || 1;
		const y = YEARS.indexOf(c.year);
		const leavers = c.mode === 'share' ? 0 : (s.enr28 * set.leave) / 100;
		const moved = s.enr28 - leavers;
		const dist = sum(to.map(([id, w]) => (w / shares) * miles(s.ll, byId.get(id).ll)));
		const busRiders = sum(to.map(([id, w]) => (miles(s.ll, byId.get(id).ll) > set.busMiles ? (w / shares) * moved : 0)));
		const fte = {};
		let staff = 0;
		const put = (job, n) => {
			fte[job] = n;
			staff += n * costPerPosition(data, job, 'gf_unres', state.seniority);
		};
		const empty = empties(s);
		const custodians = (s.staff.custodians?.[0] ?? 0) * (1 - set.custodians / 100);
		if (c.mode !== 'share') {
			put('health', Math.min(1, s.staff.health?.[0] ?? 0));
			put('librarian', Math.min(1, s.staff.librarian?.[0] ?? 0));
		}
		const utilities = s.cap ? perSeat * s.cap[1] * (1 - (set.lease > 0 ? 0 : set.vacant) / 100) : 0;
		const row = { id: s.id, name: s.name, year: c.year, mode: c.mode, students: s.enr28, moved, leavers, miles: dist, fte, staff, site: utilities, empty, custodians, to: to.map(([id, w]) => [id, w / shares]), noCap: !s.cap };
		rows.push(row);
		for (let i = y; i < 3; i++) {
			if (i >= empty) {
				out.site[i] += utilities;
				out.lease[i] += set.lease / site.get(s.id).members.length;
			}
			out.bus[i] -= (busRiders * set.busCost) / 1e6;
			out.moved[i] += moved;
			out.leavers[i] += leavers;
			out.leaverAda[i] -= leavers * att;
			if (state.staffFollows) out.leaverStaff[i] += (leavers * data.teaching.cost_per_student) / 1e6;
			if (c.mode !== 'share') for (const [id, w] of row.to) gain[i].set(id, (gain[i].get(id) ?? 0) + moved * w);
		}
		out.moving[y] -= set.moving;
	}
	// Staff set by enrollment tables: what the closed schools had, less what receivers gain.
	for (let i = 0; i < 3; i++) {
		const open = rows.filter((r) => YEARS.indexOf(r.year) <= i);
		for (const r of open) {
			for (const [job, n] of Object.entries(r.fte)) out.fte[i][job] = (out.fte[i][job] ?? 0) + n;
			out.staff[i] += r.staff;
			if (i >= r.empty) {
				out.fte[i].custodians = (out.fte[i].custodians ?? 0) + r.custodians;
				out.staff[i] += r.custodians * costPerPosition(data, 'custodians', 'gf_unres', state.seniority);
			}
		}
		const change = { administrators: 0, clerical: 0, counseling: 0, other_classified: 0 };
		for (const r of open) {
			if (r.mode === 'share') continue;
			const s = byId.get(r.id);
			const n = staffNorms(data, s, s.enr28);
			for (const j of Object.keys(change)) {
				const have = s.staff[j]?.[0] ?? 0;
				// aide positions are part-time: scale the table by this school's own FTE
				change[j] += j === 'other_classified' ? have : Math.min(n[j], have);
			}
		}
		for (const [id, g] of gain[i]) {
			const t = byId.get(id);
			const a = staffNorms(data, t, t.enr28);
			const b = staffNorms(data, t, t.enr28 + g);
			for (const j of Object.keys(change)) {
				const scale = j === 'other_classified' ? (t.staff[j]?.[0] ?? 0) / (a[j] || 1) : 1;
				change[j] -= (b[j] - a[j]) * scale;
			}
			if (i === 2) out.after.set(id, { students: t.enr28 + g, cap: t.cap?.[1] ?? null, added: g });
		}
		for (const [j, n] of Object.entries(change)) {
			out.fte[i][j] = (out.fte[i][j] ?? 0) + n;
			out.staff[i] += n * costPerPosition(data, j, 'gf_unres', state.seniority);
		}
	}
	return out;
}

/** Fewest central office positions: the same share of what the plan leaves as other open jobs. */
export function floorFor(data, job, gone = 0) {
	if (job !== 'central') {
		const f = data.floors[job];
		if (job === 'teachers') gone = Math.max(0, gone - data.teaching.fall_drop); // the formula already uses this fall's count
		const keep = f.fixed ? 0 : f.contract ? 1 : 1 - data.staffing_rules.open_job_limit;
		return { ...f, table: f.table - gone, floor: f.floor - keep * gone };
	}
	const line = data.plan.find((l) => l.id === 'central_positions');
	const left = pool(data, [], { job, scope: { type: 'district' } }) - line.amounts[1] * data.plan_positions.central_positions.central;
	return { table: left, floor: left * (1 - data.staffing_rules.open_job_limit), contract: false };
}

/** The most the lever takes from schools' overtime, supplies and contracts ($M a year). */
export const nonstaffLimit = (data) => data.staffing_rules.nonstaff_limit * sum(Object.values(data.school_nonstaff));

/** Spread $M of cuts over the jobs contracts leave open: [[job, positions], …]. Positions
 * above the staffing tables go first, then jobs down to their floors, each in proportion
 * to what it has to give. Room is measured after all of the plan's cuts, in every year, so
 * the same position is never cut twice. */
function allowedCuts(data, schools, state, target, used, plan, y, teachersOut) {
	const jobs = [...Object.keys(data.jobs).filter((j) => data.jobs[j].funds.gf_unres), 'central'].map((job) => {
		const gone = normedOut(data, state, 2)[job] ?? 0;
		const { table, floor } = floorFor(data, job, gone);
		const planned = plan[2][job] ?? 0;
		const left = pool(data, schools, { job, fund: 'gf_unres', scope: { type: 'district' } }) - gone - planned - used(job);
		const before = (plan[y][job] ?? 0) + (job === 'teachers' ? teachersOut : used(job));
		const worth = (k) => layoffValue(data, job, 'gf_unres', before, k, state.seniority);
		const extra = Math.max(0, left - table), all = Math.max(0, left - floor);
		return { job, extra, all, worth };
	});
	const first = sum(jobs.map((j) => j.worth(j.extra)));
	const total = sum(jobs.map((j) => j.worth(j.all)));
	const a = first > 0 ? Math.min(1, target / first) : 1;
	const b = total > first ? Math.min(1, Math.max(0, target - first) / (total - first)) : 0;
	return jobs
		.filter((j) => j.all > 0)
		.map((j) => [j.job, positionsFor(j.worth, a * j.worth(j.extra) + b * (j.worth(j.all) - j.worth(j.extra)), j.all)])
		.filter(([, n]) => n > 1e-6);
}

/** New layoff savings in the district's own plan for year index y, before any trim. */
export const planNew = (data, state, y) => planLayoffs(data, { ...state, more: state.more.map((v, i) => (i === y ? 0 : v)) }, y).amount;
/** The plan's layoff savings ($M) in year index y that a number of notices covers. */
export function planCovered(data, state, y, notices) {
	const at = (m) => planLayoffs(data, { ...state, rif: [true, true, true], more: state.more.map((v, i) => (i === y ? m : v)) }, y);
	const full = at(0);
	if (Math.ceil(full.positions - 1e-6) <= notices) return full.amount;
	let lo = -full.amount, hi = 0;
	for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (Math.ceil(at(mid).positions - 1e-6) <= notices) lo = mid; else hi = mid; }
	return at(lo).amount;
}
/** The most that can be added in year index y without breaking a contract. */
export function maxMore(data, schools, state, y) {
	const r = run(data, schools, { ...state, more: state.more.map((v, i) => (i === y ? 1e6 : v)) });
	return Math.floor(sum(r.cuts.list.filter((c) => c.auto && c.year === YEARS[y]).map((c) => c.saved)));
}
/** Turning the lock back on drops every choice that can break a contract. */
export function setUnlock(data, state, on) {
	if (on) return { unlock: true };
	const base = newState(state.start);
	// A plan vote the board rejected stays rejected: the lever goes to zero for that year.
	const more = state.more.map((v, y) => (state.rif[y] ? v : -planNew(data, state, y)));
	return { unlock: false, more, cuts: [], classSize: base.classSize, rif: base.rif, attrition: 0, programs: { ...state.programs, bsap: zero() } };
}

/** Positions that go away because enrollment falls, by job, through year index i. The
 * district's pay forecast already counts them, so they save nothing more. Teachers also drop
 * by what Norm Day found this fall. */
export function normedOut(data, state, i) {
	const A = data.assumptions;
	const E = A.enrollment_report.values, S = A.enrollment_slides.values;
	const report = [E[0], E[1], E[2], (E[2] * S[3]) / S[2]];
	const path = state.enrollment === 'slides' && state.staffFollows ? S : report;
	return Object.fromEntries(Object.entries(data.normed_jobs).map(([job, per]) =>
		[job, job === 'teachers' ? data.teaching.fall_drop + per * (E[0] - path[i + 1]) : per * (E[0] - report[i + 1])]));
}

/** Special education: the general fund transfer we expect, against the one in the report.
 * State aid is about flat (its 3% a year increase offsets falling attendance), so the general
 * fund pays for all the growth. Past 2028-29 the report's last yearly step repeats. */
export function spedTransfers(data, growth) {
	const { transfers: t, y2027: cost } = data.special_education;
	return {
		district: [t[1], t[2], t[2] + (t[2] - t[1])],
		expected: YEARS.map((_, i) => t[0] + cost * ((1 + growth / 100) ** (i + 1) - 1))
	};
}

/** Positions in 2026-27 for one cut's scope, before any cuts. */
export function pool(data, schools, cut) {
	if (cut.job === 'central') {
		// At most: the 2025-26 budget in average positions, less those cut for 2026-27
		const A = data.assumptions;
		return A.central_budget.value / costPerPosition(data, 'central') - (A.central_two_year.positions - A.central_two_year.this_year);
	}
	if (cut.scope.type === 'school') return schools.find((s) => s.id === cut.scope.key)?.staff[cut.job]?.[0] ?? 0;
	const f = data.jobs[cut.job]?.funds[cut.fund];
	if (!f) return 0;
	return cut.scope.type === 'region' ? f.regions[cut.scope.key] : f.fte;
}

/** Positions that add up to `target` $M, given what the first k positions are worth. */
function positionsFor(worth, target, avail) {
	if (worth(avail) <= target) return avail;
	let lo = 0, hi = avail;
	for (let i = 0; i < 45; i++) {
		const mid = (lo + hi) / 2;
		if (worth(mid) < target) lo = mid; else hi = mid;
	}
	return hi;
}

function cutEffects(data, schools, state, closures) {
	const d = zero();
	const fte = YEARS.map(() => ({}));
	const layoffs = zero();
	const list = [];
	const used = {};
	const attritionLeft = {};
	const plan = planCuts(data, state);
	let teachersOut = 0; // laid off so far, all funds: layoffs run down one seniority list
	const own = YEARS.map(() => ({})); // the player's layoffs from unrestricted jobs, to date
	const noticeLeft = (state.notices ?? []).map((n) => (n ? { ...n } : null));
	const bands = state.classSize;
	const manual = [...state.cuts];
	for (const b of ['k3', 'g46', 'g68', 'g912']) {
		if (bands[b] > 0)
			manual.push({
				job: 'teachers', fund: 'gf_unres', scope: { type: 'district' }, band: b, year: YEARS[bands.year],
				fte: data.teaching.bands[b] * (bands[b] / (data.class_size[b] + bands[b]))
			});
	}
	const apply = (c) => {
		const y = YEARS.indexOf(c.year);
		const key = `${c.job}:${c.fund}`;
		const closed = c.fund === 'gf_unres' ? (closures.fte[2][c.job] ?? 0) + (normedOut(data, state, 2)[c.job] ?? 0) : 0;
		const all = pool(data, schools, { ...c, scope: { type: 'district' } });
		const planned = c.fund === 'gf_unres' ? (plan[y][c.job] ?? 0) : 0;
		const avail = Math.max(0, Math.min(pool(data, schools, c), all - planned - closed - (used[key] ?? 0)));
		// The plan's layoffs reach the newest people first too, so these start after them.
		const before = c.job === 'teachers' ? (plan[y].teachers ?? 0) + teachersOut : planned + (used[key] ?? 0);
		// attrition first: jobs left empty need no notice and save the average cost
		attritionLeft[key] ??= { y: -1, n: 0 };
		const a = attritionLeft[key];
		while (a.y < y) {
			a.y++;
			a.n += (all * state.attrition) / 100;
		}
		const avg = costPerPosition(data, c.job, c.fund, false);
		const layoffCost = (k) => layoffValue(data, c.job, c.fund, before, k, state.seniority);
		const worth = (k) => Math.min(k, a.n) * avg + layoffCost(Math.max(0, k - a.n));
		const n = c.save == null ? Math.min(c.fte, avail) : positionsFor(worth, c.save, avail);
		const capped = c.save == null ? c.fte - n > 0.05 : c.save - worth(avail) > 0.005;
		used[key] = (used[key] ?? 0) + n;
		const quiet = Math.min(n, a.n);
		a.n -= quiet;
		let laid = n - quiet;
		let blocked = 0;
		const cap = noticeLeft[y];
		if (cap) {
			const ok = Math.min(laid, cap[c.job] ?? 0);
			cap[c.job] = (cap[c.job] ?? 0) - ok;
			blocked = laid - ok;
			laid = ok;
		}
		const counts = c.fund !== 'title1';
		const saved = counts ? quiet * avg + layoffCost(laid) : 0;
		if (c.job === 'teachers') teachersOut += laid;
		for (let i = y; i < 3; i++) {
			d[i] += saved;
			fte[i][c.job] = (fte[i][c.job] ?? 0) + quiet + laid;
			if (c.fund === 'gf_unres') own[i][c.job] = (own[i][c.job] ?? 0) + quiet + laid;
		}
		layoffs[y] += laid;
		list.push({ ...c, applied: quiet + laid, laid, quiet, blocked, capped, saved });
	};
	YEARS.forEach((year, y) => {
		manual.filter((c) => c.year === year).forEach(apply);
		if (state.more[y] <= 0) return;
		// Overtime, supplies and contracts at schools go before any job, and need no notice.
		const loose = Math.min(state.more[y], nonstaffLimit(data) - (used.nonstaff ?? 0));
		if (loose > 1e-6) {
			used.nonstaff = (used.nonstaff ?? 0) + loose;
			for (let i = y; i < 3; i++) d[i] += loose;
			list.push({ job: 'nonstaff', fund: 'gf_unres', scope: { type: 'district' }, year, auto: true, applied: 0, laid: 0, quiet: 0, blocked: 0, capped: false, saved: loose });
		}
		const rest = state.more[y] - Math.max(0, loose);
		if (rest > 1e-6) allowedCuts(data, schools, state, rest, (job) => used[`${job}:gf_unres`] ?? 0, plan, y, teachersOut).forEach(([job, n]) => apply({ job, fund: 'gf_unres', scope: { type: 'district' }, year, fte: n, auto: true }));
	});
	// Who is left in each unrestricted job after the plan, closures and these cuts
	const staff = YEARS.map((_, i) => Object.fromEntries([...Object.keys(data.jobs).filter((j) => data.jobs[j].funds.gf_unres), 'central'].map((job) => {
		const start = pool(data, schools, { job, fund: 'gf_unres', scope: { type: 'district' } });
		const byPlan = plan[i][job] ?? 0, byYou = own[i][job] ?? 0, byClosures = closures.fte[i][job] ?? 0, byNorm = normedOut(data, state, i)[job] ?? 0;
		const out = byPlan + (job === 'teachers' ? (fte[i].teachers ?? 0) : byYou);
		return [job, { start, byPlan, byYou, byClosures, byNorm, left: Math.max(0, start - byNorm - byPlan - byYou - byClosures), was: averageCost(data, job, 0, state.seniority), avg: averageCost(data, job, out, state.seniority) }];
	})));
	return { d, fte, layoffs, list, staff };
}

export function run(data, schools, state) {
	const A = data.assumptions;
	const U = data.baseline.unrestricted;
	const effects = [];
	let fund17 = zero();
	const push = (id, group, label, d, o = {}) => {
		if (d.some((v) => Math.abs(v) > 1e-9)) effects.push({ id, group, label, d, spending: o.spending ?? true, oneTime: !!o.oneTime, auth: o.auth ?? 'board' });
	};

	// 1. The district's own plan lines
	const levels = trimmed(data, state);
	for (const line of data.plan) {
		if (line.id === 'furlough') continue;
		let now = planAmounts(line, state);
		if (line.id === 'consolidation' && state.closures.length && !state.plan.consolidation) now = zero();
		if (line.auth === 'layoff') now = voted(levels.get(line.id), state.rif, line.amounts[0]);
		const d = add(now, districtAmounts(line), -1);
		push(`plan:${line.id}`, 'plan', line.label, d, {
			spending: !['fund17', 'state_budget', 'attendance93', 'opeb_withdraw', 'federal_release', 'earmarks', 'carryover'].includes(line.id),
			oneTime: !line.recurs, auth: line.auth
		});
		if (line.kept_in === 'fund17') fund17 = [-d[0], -d[0] - d[1], -d[0] - d[1]];
	}

	// 2. Furlough days. A school day below 180 also costs the state's penalty.
	const certShare = U.certificated[1] / (U.certificated[1] + U.classified[1]);
	const share = { all: 1, certificated: certShare, classified: 1 - certShare }[state.furlough.group];
	const days = [state.furlough.days[0], state.furlough.days[1], state.furlough.days[1]];
	const school = [state.furlough.school[0], state.furlough.school[1], state.furlough.school[1]].map((n, i) => Math.min(n, days[i], A.day_penalty.max_days));
	push('furlough', 'pay', 'Furlough days', days.map((n, i) => A.furlough_day.value * (n * share - furloughBase[i])), { auth: 'bargaining' });
	push('penalty', 'pay', 'State penalty for days below 180', school.map((n, i) => -n * A.day_penalty.rate * lcff(data, i)), { spending: false, auth: 'state' });

	// 3. Pay and health premiums
	const B = A.benefit_rates;
	const payroll = [0, 1, 2].map((i) => {
		const k = Math.min(i + 1, 2);
		return U.certificated[k] * (1 + B.certificated / 100) + U.classified[k] * (1 + B.classified / 100);
	});
	let level = 1;
	push('raise', 'pay', 'Raises beyond the projection', state.pay.raise.map((p, i) => {
		level *= 1 + p / 100;
		return -(level - 1) * payroll[i];
	}), { auth: 'bargaining' });
	const covered = sum(Object.values(data.jobs).map((j) => (j.funds.gf_unres?.fte ?? 0) + (j.funds.sped?.fte ?? 0)));
	push('premium', 'pay', 'Extra employee share of premiums', state.pay.health.map((p) => (p / 100) * covered * B.health_per_fte / 1e6), { auth: 'bargaining' });

	// 4. Programs
	push('nonlabor', 'programs', 'More central contracts and supplies cuts', [...state.programs.nonlabor]);
	push('transport', 'programs', 'Transportation', [...state.programs.transport]);
	push('bsapmore', 'programs', 'Remaining Black Student Achievement Plan', voted(state.programs.bsap, state.rif), { auth: 'layoff' });

	// 5. Closures, then position cuts from what remains
	const closures = closureEffects(data, schools, state);
	push('close:staff', 'closures', 'Closures: site positions, net of receivers', closures.staff, { auth: 'layoff' });
	push('close:site', 'closures', 'Closures: utilities', closures.site);
	push('close:lease', 'closures', 'Closures: lease income', closures.lease, { spending: false });
	push('close:bus', 'closures', 'Closures: added transportation', closures.bus);
	push('close:moving', 'closures', 'Closures: moving costs', closures.moving, { oneTime: true });
	const cuts = cutEffects(data, schools, state, closures);
	push('cuts', 'layoffs', 'Position cuts', cuts.d, { auth: 'layoff' });

	// 6. Enrollment and attendance, through the three-year average
	const E = A.enrollment_report.values;
	const S = A.enrollment_slides.values;
	const reportPath = [E[0], E[1], E[2], (E[2] * S[3]) / S[2]]; // 2029-30: the slides' rate of decline
	const path = state.enrollment === 'slides' ? S : reportPath;
	const rates = lcffRates(data, state.revenue);
	const ada = (d, share) => lcffFromAda(data, d, share, rates);
	const att = A.attendance.planned / 100;
	const fewer = path.map((v, i) => v - reportPath[i]);
	push('enroll', 'forecast', 'Enrollment follows the slides', ada(fewer.map((v) => v * att)), { spending: false, auth: 'none' });
	if (state.staffFollows) push('enroll:staff', 'forecast', 'Fewer teachers for fewer students', fewer.slice(1).map((v) => (-v * data.teaching.cost_per_student) / 1e6), { auth: 'layoff' });
	push('attendance', 'forecast', 'Attendance rate', ada(path.map((v) => (v * state.attendance) / 100)), { spending: false, auth: 'none' });
	push('close:lcff', 'closures', 'Closures: funding lost with students who leave', ada([0, ...closures.leaverAda]), { spending: false, auth: 'none' });
	push('close:leaverstaff', 'closures', 'Closures: fewer teachers for students who leave', closures.leaverStaff, { auth: 'layoff' });

	// 7. Revenue what-ifs
	const R = state.revenue;
	push('cola', 'revenue', 'Cost-of-living adjustment', rates.map((r, i) => {
		const p = lcffParts(data, i);
		return (r.cola - 1) * (p.perAda + p.charter + p.transport);
	}), { spending: false, auth: 'state' });
	push('cola_sped', 'revenue', 'Cost-of-living adjustment on special education aid', rates.map((r, i) =>
		((r.cola - 1) * A.sped_rate.values[Math.min(i, 1)] * A.funded_ada.values[Math.min(i + 1, 2)]) / 1e6), { spending: false, auth: 'state' });
	push('base', 'revenue', 'Increase to base funding', rates.map((r, i) => {
		const p = lcffParts(data, i);
		return (r.base - 1) * r.cola * (p.perAda + p.charter);
	}), { spending: false, auth: 'state' });
	push('onetime', 'revenue', 'One-time state money', [...R.onetime], { spending: false, oneTime: true, auth: 'state' });
	push('sped', 'revenue', 'Special education rate', R.sped.map((p, i) => ((p / 100) * A.sped_rate.values[Math.min(i, 1)] * A.funded_ada.values[Math.min(i + 1, 2)]) / 1e6), { spending: false, auth: 'state' });
	push('federal', 'revenue', 'Replacing lost federal money', R.fedLoss.map((p, i) => -(p / 100) * (R.backfill / 100) * data.baseline.restricted.revenue_federal[Math.min(i + 1, 2)]), { auth: 'state' });
	push('parcel', 'revenue', 'Parcel tax', [0, 1, 1].map((on) => (on * R.parcel * A.parcel_tax.yield) / A.parcel_tax.cents), { spending: false, auth: 'voters' });

	// 8. Restricted programs: special education growth, and grant-paid costs that don't end
	if (state.sped.use) {
		const t = spedTransfers(data, state.sped.growth);
		push('sped_cost', 'forecast', 'Special education grows faster than the district assumes', t.district.map((v, i) => v - t.expected[i]), { auth: 'none' });
	}
	const left = restrictedGap(data).unexplained;
	if (state.stress.gap) push('gap', 'forecast', 'Grant-paid costs that continue', [-left, -left, -left], { auth: 'none' });

	// Balances and the legal test
	const inYear = effects.reduce((t, e) => add(t, e.d), zero());
	const start = [U.unassigned[1], U.unassigned[2], data.baseline.next_year.unassigned];
	let c = 0;
	const change = inYear.map((v) => (c += v));
	const unassigned = [U.unassigned[0], ...start.map((v, i) => v + change[i])];
	const spend = effects.filter((e) => e.spending).reduce((t, e) => add(t, e.d, -1), zero());
	const std = data.baseline.standard;
	const standard = [std[0], std[1] + spend[0] / 100, std[2] + spend[1] / 100, std[2] + spend[2] / 100];
	const reserve = [...U.reserve, U.reserve[2]];
	const f17 = [data.baseline.fund17[0], ...fund17];
	const available = unassigned.map((v, i) => v + reserve[i] + f17[i]);
	const pass = available.map((v, i) => v >= standard[i]);
	const official = [...U.unassigned, data.baseline.next_year.unassigned];
	const oneTime = sum(effects.filter((e) => e.oneTime).map((e) => sum(e.d)));
	return {
		effects, inYear, change, unassigned, official, available, standard, pass, closures, cuts, oneTime,
		annual2030: unassigned[3] - unassigned[2],
		cert: certify(pass, 0), certNext: certify(pass, 1)
	};
}

/** Positive / Qualified / Negative for the budget year at index i and the two after it. */
export function certify(pass, i) {
	if (pass[i] === false || pass[i + 1] === false) return 'Negative';
	if (pass[i + 2] === false) return 'Qualified';
	return 'Positive';
}

/** How much of the 2027-28 drop in restricted spending is matched by revenue ending. */
export function restrictedGap(data) {
	const r = data.baseline.restricted;
	const drop = (a) => a[0] - a[1];
	const spending = drop(r.expenditure_total);
	const ending = drop(r.revenue_federal) + drop(r.revenue_state) + drop(r.revenue_local);
	return { spending, ending, unexplained: spending - ending };
}

/** Share of students who could leave before closing a site stops saving money, in a steady
 * year. Takes the closures of every school on the site. */
export function breakEven(data, schools, state, closures) {
	const one = { ...state, closures: closures.map((c) => ({ ...c, year: 2028 })), sites: { ...state.sites, leave: 0 } };
	const e = closureEffects(data, schools, one);
	if (!e.rows.length) return null;
	const annual = e.staff[2] + e.site[2] + e.bus[2] + e.lease[2];
	const perStudent = ((data.assumptions.attendance.planned / 100) * perStudentRate(data) - (state.staffFollows ? data.teaching.cost_per_student : 0)) / 1e6;
	return { annual, bus: -e.bus[2], pct: (100 * annual) / (sum(e.rows.map((r) => r.students)) * perStudent) };
}

const sameCut = (c, job, fund, scope, year) => c.job === job && c.fund === fund && c.year === year && c.scope.type === scope.type && c.scope.key === scope.key;
/** Yearly savings asked of one job, fund, scope and year; and the list with that replaced. */
export const cutAt = (cuts, ...at) => cuts.find((c) => sameCut(c, ...at))?.save ?? 0;
export function withCut(cuts, job, fund, scope, year, save) {
	const rest = cuts.filter((c) => !sameCut(c, job, fund, scope, year));
	return save > 0 ? [...rest, { job, fund, scope, save, year }] : rest;
}
/** What one cut does: {applied, laid, saved, …}, or null. */
export const cutResult = (result, ...at) => result.cuts.list.find((c) => !c.band && !c.auto && sameCut(c, ...at)) ?? null;
/** The most one cut can save: every position there is, or every position given notice. */
export function maxSaving(data, schools, state, ...at) {
	const r = run(data, schools, { ...state, cuts: withCut(state.cuts, ...at, 1e6) });
	return Math.floor((cutResult(r, ...at)?.saved ?? 0) * 10) / 10;
}

/** Yearly savings, starting in year index y, that would meet the reserve test every year
 * from then on. The 1% reserve itself shrinks with spending. */
export const neededFrom = (result, y) =>
	Math.max(0, ...YEARS.map((_, i) => (i < y ? 0 : (result.standard[i + 1] - result.available[i + 1]) / (i - y + 1.01))));

/** Notices needed in year index y for the cuts now planned, with a cushion in percent. */
export function noticesFor(data, schools, state, y, cushion = 0) {
	const r = run(data, schools, { ...state, notices: state.notices?.map((n, i) => (i === y ? null : n)) ?? null });
	const out = {};
	for (const c of r.cuts.list) if (c.year === YEARS[y]) out[c.job] = (out[c.job] ?? 0) + c.laid * (1 + cushion / 100);
	for (const j of Object.keys(out)) out[j] = Math.ceil(out[j] - 1e-6);
	return out;
}
export const augustWindow = (data, state, y) => [...data.assumptions.cola.values, data.assumptions.cola.values[1]][y] + state.revenue.cola[y] + state.revenue.base[y] < 2;

// Shareable state: only what differs from a fresh start, URL-safe.
export function encode(state) {
	const base = newState(state.start);
	const diff = { start: state.start, v: 2 };
	for (const k of Object.keys(base)) if (JSON.stringify(state[k]) !== JSON.stringify(base[k])) diff[k] = state[k];
	const bytes = new TextEncoder().encode(JSON.stringify(diff));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decode(text) {
	try {
		const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
		const diff = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
		const base = newState(diff.start === 'none' ? 'none' : 'district');
		for (const k of Object.keys(base)) {
			if (!(k in diff) || k === 'start') continue;
			const same = k === 'notices' ? Array.isArray(diff[k]) : Array.isArray(base[k]) === Array.isArray(diff[k]) && typeof base[k] === typeof diff[k];
			if (same) base[k] = base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? { ...base[k], ...diff[k] } : diff[k];
		}
		// Older links used the district's special education transfers unless told otherwise.
		if (!diff.v && !('sped' in diff)) base.sped.use = diff.stress?.contrib != null;
		delete base.stress.contrib;
		// Links made before the lock existed keep working.
		if (base.cuts.length || ['k3', 'g46', 'g68', 'g912'].some((b) => base.classSize[b] > 0) || base.rif.includes(false) || base.programs.bsap.some(Boolean) || base.attrition) base.unlock = true;
		return base;
	} catch {
		return null;
	}
}

/** Yearly savings ($M) by campus in year index y, split by where the money is cut. SENI uses
 * each school's published 2026-27 and 2027-28 allocations; other plan cuts and districtwide
 * layoffs are spread by what each school has now, since nobody has named the people yet. */
export function cutsBySchool(data, schools, state, result, y) {
	const F = data.school_funds;
	const amount = Object.fromEntries(landed(data, state).map((l) => [l.id, l.d[y]]));
	const staffed = (job) => (s) => (job ? (s.staff[job]?.[0] ?? 0) : sum(Object.values(s.staff).map((v) => v[0])));
	const layers = [];
	const spread = (id, label, parts) => {
		const by = new Map();
		let off = 0;
		for (const { v, weight, only = () => true, total = null } of parts) {
			if (v <= 0) continue;
			const w = schools.map((s) => (only(s) ? Math.max(0, weight(s)) : 0));
			const all = total ?? sum(w);
			if (!all) { off += v; continue; }
			schools.forEach((s, i) => w[i] && by.set(s.id, (by.get(s.id) ?? 0) + (v * w[i]) / all));
			off += v * (1 - sum(w) / all);
		}
		layers.push({ id, label, by, off, total: sum([...by.values()]) + off });
	};
	const seni = (amount.seni1 ?? 0) + (amount.seni2 ?? 0);
	const known = (F.seni27 - F.seni28) / 1e6;
	spread('seni', 'SENI', [
		{ v: Math.min(seni, known), weight: (s) => s.seni27 - s.seni28, total: F.seni27 - F.seni28 },
		{ v: seni - known, weight: (s) => s.seni28, total: F.seni28 }
	]);
	spread('bsap', 'BSAP and HEET', [{ v: amount.bsap + amount.heet + amount.bsapmore, weight: (s) => s.bsap27, total: F.bsap27 }]);
	spread('other', 'Norm positions and charter grant', [
		{ v: amount.norm, weight: (s) => staffed('administrators')(s) + staffed('clerical')(s) },
		{ v: amount.charter_grant, weight: (s) => s.enr28, only: (s) => s.charter }
	]);
	spread('own', 'Your layoffs', result.cuts.list.filter((c) => c.job !== 'central' && c.year <= YEARS[y]).map((c) => ({
		v: c.saved,
		weight: c.job === 'nonstaff' ? (s) => s.enr28 : c.fund === 'sped' ? (s) => s.sped_fte : staffed(c.job),
		only: c.scope.type === 'school' ? (s) => s.id === c.scope.key : c.scope.type === 'region' ? (s) => s.region === c.scope.key : undefined
	})));
	spread('closures', 'School closures', result.closures.rows.filter((r) => r.year <= YEARS[y]).map((r) => ({ v: 1, weight: () => 1, only: (s) => s.id === r.id })));
	const last = layers[layers.length - 1]; // closures: scale the marks to the net saving
	const net = Math.max(0, result.closures.staff[y] + result.closures.site[y]);
	const seats = (id) => schools.find((s) => s.id === id)?.enr28 ?? 0;
	const students = sum([...last.by.keys()].map(seats));
	for (const id of last.by.keys()) last.by.set(id, students ? (net * seats(id)) / students : 0);
	last.total = last.by.size ? net : 0;
	const central = (amount.central_positions ?? 0) + (amount.police ?? 0) + sum(result.cuts.list.filter((c) => c.job === 'central' && c.year <= YEARS[y]).map((c) => c.saved));
	return { layers: layers.filter((l) => l.total > 0.005), central };
}
