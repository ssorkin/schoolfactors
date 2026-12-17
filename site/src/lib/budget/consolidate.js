// Which campuses to close for a given amount of savings. Each policy is an order: the plan
// goes down the list until the year's savings are met, so raising the target only adds
// campuses. Students go to the nearest schools with room.
import { YEARS, sitesOf, serves, miles, staffNorms, costPerPosition, planAmounts, closureEffects, breakEven, perStudentRate } from './engine.js';

const sum = (a) => a.reduce((t, v) => t + v, 0);
const MIN_SAVE = 0.1; // $M a year; closures that save less are left out
const NORMED = ['administrators', 'clerical', 'counseling', 'other_classified'];
const highNeed = (g) => g.members.some((s) => s.quintile && s.quintile <= 2);

export const POLICIES = {
	students: { label: 'Fewest students moved', note: 'The most savings for each student moved. Mostly very small elementary schools.', key: (g, p) => -p.save / g.enr28 },
	empty: { label: 'Emptiest campuses', note: 'The lowest share of seats filled.', key: (g) => g.enr28 / g.seats },
	value: { label: 'Fewest campuses', note: 'The most savings per campus. Mostly middle and high schools.', key: (g, p) => -p.save },
	near: { label: 'Shortest trips', note: 'The closest schools with room.', key: (g, p) => p.trip / g.enr28 },
	need: { label: 'Spare the highest-need schools', note: 'Fewest students moved, leaving out the two highest-need SENI groups.', ok: (g) => !highNeed(g), key: (g, p) => -p.save / g.enr28 }
};

/** The player's consolidation plan, or the district's dollars with no schools named. A null
 * in `save` for 2028-29 means whatever the first year leaves of the plan's amount, so closing
 * schools early counts toward the district's number instead of adding to it. */
export function consolOf(data, state) {
	const v = planAmounts(data.plan.find((l) => l.id === 'consolidation'), state);
	const c = state.consol ?? { policy: ['students', 'students', 'students'], save: [v[0], null, 0], skip: [] };
	return { ...c, save: [c.save[0], c.save[1] ?? Math.max(0, v[1] - c.save[0]), c.save[2]] };
}

const nearby = new WeakMap(); // schools → id → other schools serving the same grades, nearest first
function candidates(schools, s) {
	if (!nearby.has(schools)) nearby.set(schools, new Map());
	const memo = nearby.get(schools);
	if (!memo.has(s.id))
		memo.set(s.id, schools
			.filter((t) => t.cap && !t.special && t.id !== s.id && !(s.campus && t.campus === s.campus) && serves(s, t))
			.map((t) => ({ t, mi: miles(s.ll, t.ll) }))
			.filter((c) => c.mi <= 10)
			.sort((a, b) => a.mi - b.mi));
	return memo.get(s.id);
}

/** Where one campus's students would go and what closing it would save, given the students
 * receivers already have coming. Null if there isn't room nearby. */
function place(ctx, g, load, shut) {
	const { data, schools, set, cost, perSeat } = ctx;
	const next = new Map(load);
	const list = [];
	const trips = {}; // 'from>to' → miles
	let save = 0, trip = 0;
	for (const s of g.members) {
		const near = candidates(schools, s)
			.filter((c) => c.mi <= set.maxMiles && !shut.has(c.t.id))
			.map((c) => ({ ...c, free: c.t.cap[1] - c.t.enr28 - (next.get(c.t.id) ?? 0) }))
			.filter((c) => c.free > 0);
		const one = near.find((c) => c.free >= s.enr28);
		let to = one && [[one, 1]];
		// No single school has room: split between two of the four nearest.
		for (let i = 0; i < 3 && !to; i++)
			for (let k = i + 1; k < Math.min(4, near.length) && !to; k++)
				if (near[i].free + near[k].free >= s.enr28) {
					const w = Math.min(near[i].free / s.enr28, Math.max(0.5, 1 - near[k].free / s.enr28));
					to = [[near[i], w], [near[k], 1 - w]];
				}
		if (!to) return null;
		const had = staffNorms(data, s, s.enr28);
		for (const j of NORMED) save += (j === 'other_classified' ? (s.staff[j]?.[0] ?? 0) : Math.min(had[j], s.staff[j]?.[0] ?? 0)) * cost(j);
		for (const j of ['health', 'librarian']) save += Math.min(1, s.staff[j]?.[0] ?? 0) * cost(j);
		if (!g.also.length) save += (s.staff.custodians?.[0] ?? 0) * (1 - set.custodians / 100) * cost('custodians') + (s.cap ? perSeat * s.cap[1] * (1 - (set.lease > 0 ? 0 : set.vacant) / 100) : 0);
		for (const [c, w] of to) {
			const t = c.t, before = next.get(t.id) ?? 0, n = s.enr28 * w;
			const now = staffNorms(data, t, t.enr28), a = staffNorms(data, t, t.enr28 + before), b = staffNorms(data, t, t.enr28 + before + n);
			for (const j of NORMED) save -= (b[j] - a[j]) * (j === 'other_classified' ? (t.staff[j]?.[0] ?? 0) / (now[j] || 1) : 1) * cost(j);
			if (c.mi > set.busMiles) save -= (n * set.busCost) / 1e6;
			next.set(t.id, before + n);
			trip += n * c.mi;
			trips[`${s.id}>${t.id}`] = c.mi;
		}
		list.push({ id: s.id, to: to.map(([c, w]) => [c.t.id, w]) });
	}
	if (!g.also.length) save += set.lease;
	return { site: g, list, load: next, save, trip, trips };
}

const memo = new Map();
/** The whole plan: per year the campuses chosen, what they save and the most the policy could
 * save; and the closures for the engine. */
export function planClosures(data, schools, state, consol = consolOf(data, state)) {
	const key = JSON.stringify([schools.length, consol, state.closures, state.sites, state.seniority]);
	if (memo.has(key)) return memo.get(key);
	const sites = sitesOf(schools);
	const seats = sum(schools.map((s) => (s.cap ? s.cap[1] : 0)));
	const costs = {};
	const ctx = {
		data, schools, set: state.sites, perSeat: data.assumptions.utilities.value / seats,
		cost: (j) => (costs[j] ??= costPerPosition(data, j, 'gf_unres', state.seniority))
	};
	let load = new Map();
	let shut = new Set();
	// Closures picked by hand in older links come first.
	const byId = new Map(schools.map((s) => [s.id, s]));
	const manual = new Set(state.closures.map((c) => c.id));
	for (const c of state.closures) for (const [id, w] of c.to) load.set(id, (load.get(id) ?? 0) + (byId.get(c.id)?.enr28 ?? 0) * w);
	const skip = new Set(consol.skip);
	let pool = sites.filter((g) => {
		if (g.members.some((s) => manual.has(s.id))) { for (const s of g.members) shut.add(s.id); return false; }
		return g.seats && g.enr28 > 0 && !skip.has(g.key) && !g.members.some((s) => s.special || s.charter);
	});
	const alone = new Map(pool.map((g) => [g.key, place(ctx, g, load, shut)]));
	const years = [];
	const closures = [];
	for (let y = 0; y < 3; y++) {
		const policy = POLICIES[consol.policy[y]];
		const order = pool
			.filter((g) => alone.get(g.key)?.save >= MIN_SAVE && (!policy.ok || policy.ok(g)))
			.map((g) => [policy.key(g, alone.get(g.key)), g])
			.sort((a, b) => a[0] - b[0]);
		const picks = [];
		let total = 0, max = 0, done = consol.save[y] <= 0;
		let l = load, s = shut;
		for (const [, g] of order) {
			if (g.members.some((m) => l.has(m.id))) continue; // already taking students
			const p = place(ctx, g, l, s);
			if (!p || p.save < MIN_SAVE) continue;
			// Stop where the total comes closest to the target.
			if (!done && consol.save[y] - total < p.save / 2) done = true;
			max += p.save;
			l = p.load;
			s = new Set([...s, ...g.members.map((m) => m.id)]);
			if (done) continue;
			total += p.save;
			picks.push(p);
			load = l;
			shut = s;
		}
		const taken = new Set(picks.map((p) => p.site.key));
		pool = pool.filter((g) => !taken.has(g.key));
		const list = picks.flatMap((p) => p.list.map((c) => ({ ...c, year: YEARS[y], mode: 'close' })));
		closures.push(...list);
		years.push({ picks, total, max, closures: list });
	}
	const out = { years, closures };
	if (memo.size > 60) memo.clear();
	memo.set(key, out);
	return out;
}

/** A steady year of one set of closures, in $M, and what it does to students. */
export function summarize(data, schools, state, picks) {
	const closures = picks.flatMap((p) => p.list.map((c) => ({ ...c, year: 2028, mode: 'close' })));
	const e = closureEffects(data, schools, { ...state, closures });
	const students = sum(picks.map((p) => p.site.enr28));
	const lost = (-e.leaverAda[2] * perStudentRate(data)) / 1e6 - e.leaverStaff[2] * (state.staffFollows ? 1 : 0);
	const annual = e.staff[2] + e.site[2] + e.lease[2] + e.bus[2];
	return {
		campuses: picks.length, schools: closures.length, students,
		miles: students ? sum(picks.map((p) => p.trip)) / students : 0,
		full: students ? (100 * students) / sum(picks.map((p) => p.site.seats)) : null,
		staff: e.staff[2], site: e.site[2], lease: e.lease[2], bus: -e.bus[2], moving: -sum(e.moving),
		annual, lost, net: annual - lost, after: e.after,
		breakEven: closures.length ? breakEven(data, schools, state, closures)?.pct : null
	};
}

/** The same savings target in year `y` under every policy. */
export function comparePolicies(data, schools, state, y, target) {
	const now = consolOf(data, state);
	return Object.keys(POLICIES).map((id) => {
		const at = (a, v) => a.map((x, i) => (i === y ? v : i > y && typeof v === 'number' ? 0 : x));
		const year = planClosures(data, schools, state, { ...now, policy: at(now.policy, id), save: at(now.save, target) }).years[y];
		return { id, picks: year.picks, max: year.max, ...summarize(data, schools, state, year.picks) };
	});
}
