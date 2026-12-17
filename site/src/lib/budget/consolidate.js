// Which campuses to close for a given amount of savings. Each policy is an order: the plan
// goes down the list until the year's savings are met, so raising the target only adds
// campuses. Students go to the partner elementary if theirs is a primary center, otherwise to
// the nearest school with room that teaches their grades.
import { YEARS, sitesOf, serves, teaches, partners, miles, staffNorms, costPerPosition, planAmounts, closureEffects, breakEven, perStudentRate } from './engine.js';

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

const PER_DAY_CLASS = 10; // students in a special day class; the district's table runs 6 to 12
const perRoom = (s) => (s.level === 'e' ? 24 : 30); // students in an ordinary classroom
/** Seats a school's students need elsewhere: each special day class takes a whole room. */
const seatsFor = (s) => s.enr28 + Math.max(0, Math.ceil(s.day / PER_DAY_CLASS) * perRoom(s) - s.day);
const kRooms = (t) => Math.ceil(Math.max(t.young, t.grades[0]) / 24) * 24; // places in the rooms those classes filled
const SPLIT = 0.5; // miles a split must save to be worth dividing a school
const NONE = { n: 0, seats: 0, young: 0, pre: 0 };
/** Too full to close: near what the building has held, or past the rooms now in use. */
export const isFull = (g, set) => (100 * g.enr28) / g.seats > set.maxFull || (set.roomsFull && g.enr28 >= g.op);

const nearby = new WeakMap(); // schools → id → schools that teach any of the same grades, partner first, then nearest
function candidates(schools, s) {
	if (!nearby.has(schools)) nearby.set(schools, new Map());
	const memo = nearby.get(schools);
	if (!memo.has(s.id)) {
		const need = s.grades.flatMap((n, g) => (n ? [g] : []));
		memo.set(s.id, schools
			// Magnet schools admit by application, so they only take students from other magnets.
			.filter((t) => t.cap && !t.special && t.id !== s.id && !(s.campus && t.campus === s.campus) && (!t.magnet || s.magnet))
			.map((t) => ({ t, mi: miles(s.ll, t.ll), all: serves(s, t), can: need.filter((g) => teaches(s, t, g)), partner: partners(s, t) }))
			.filter((c) => c.mi <= 10 && (c.all || (c.can.length && (s.level === 'e' || c.t.level !== 'e'))))
			.sort((a, b) => a.mi - b.mi));
	}
	return memo.get(s.id);
}

/** Share of s's students and of its youngest that each of two schools takes: a grade only one
 * teaches goes there, the rest to a until it fills. Null if they don't fit. */
function divide(s, a, b) {
	const all = s.grades.reduce((t, v) => t + v, 0);
	let only = [0, 0], either = 0, youngOnly = [0, 0], youngEither = 0;
	for (let g = 0; g < 13; g++) {
		const n = s.grades[g];
		if (!n) continue;
		const ia = a.can.includes(g), ib = b.can.includes(g);
		if (!ia && !ib) return null;
		if (ia && ib) { either += n / all; if (!g) youngEither = n; }
		else { only[ia ? 0 : 1] += n / all; if (!g) youngOnly[ia ? 0 : 1] = n; }
	}
	const seats = seatsFor(s);
	let x = Math.min(either, Math.max(0, a.free / seats - only[0]));
	if (youngEither) x = Math.min(x, (either * a.young) / youngEither);
	const w = only[0] + x;
	const y = [youngOnly[0] + (either ? (youngEither * x) / either : 0), youngOnly[1] + (either ? (youngEither * (either - x)) / either : 0)];
	if (w <= 0.02 || w >= 0.98 || w * seats > a.free + 1e-6 || (1 - w) * seats > b.free + 1e-6 || y[0] > a.young + 1e-6 || y[1] > b.young + 1e-6) return null;
	return [[a, w, y[0]], [b, 1 - w, y[1]]];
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
		const seats = seatsFor(s), young = s.grades[0];
		const near = candidates(schools, s)
			.filter((c) => c.mi <= set.maxMiles && !shut.has(c.t.id))
			.map((c) => {
				const l = next.get(c.t.id) ?? NONE;
				return {
					...c, free: c.t.cap[1] - c.t.enr28 - l.seats,
					// A school takes no more TK and kindergarten classes than it has had since 2005.
					// A primary center's partner may take more, and pays to convert the rooms.
					young: c.partner ? Infinity : kRooms(c.t) - c.t.grades[0] - l.young
				};
			})
			.filter((c) => c.free > 0);
		const fits = (c) => c.all && c.free >= seats && c.young >= young;
		const one = near.find((c) => c.partner && fits(c)) ?? near.find(fits);
		let to = one && [[one, 1, young]];
		if (!to || (!one.partner && one.mi > SPLIT)) {
			// Split between the two schools that make the shortest trip, from the six nearest
			// and the three nearest for each grade.
			const pool = near.filter((c, i) => i < 6 || c.can.some((k) => near.filter((d) => d.can.includes(k)).indexOf(c) < 3));
			let best = one ? one.mi - SPLIT : Infinity;
			for (let i = 0; i < pool.length; i++)
				for (let k = i + 1; k < pool.length; k++) {
					if (pool[i].mi >= best) break;
					const d = divide(s, pool[i], pool[k]);
					const len = d && sum(d.map(([c, w]) => c.mi * w));
					if (d && len < best) { best = len; to = d; }
				}
		}
		if (!to) return null;
		const had = staffNorms(data, s, s.enr28);
		for (const j of NORMED) save += (j === 'other_classified' ? (s.staff[j]?.[0] ?? 0) : Math.min(had[j], s.staff[j]?.[0] ?? 0)) * cost(j);
		for (const j of ['health', 'librarian']) save += Math.min(1, s.staff[j]?.[0] ?? 0) * cost(j);
		if (!g.also.length) save += (s.staff.custodians?.[0] ?? 0) * (1 - set.custodians / 100) * cost('custodians') + (s.cap ? perSeat * s.cap[1] * (1 - (set.lease > 0 ? 0 : set.vacant) / 100) : 0);
		let rooms = 0;
		for (const [c, w, k] of to) {
			const t = c.t, l = next.get(t.id) ?? NONE, n = s.enr28 * w, pre = s.pre * w;
			const now = staffNorms(data, t, t.enr28), a = staffNorms(data, t, t.enr28 + l.n, t.pre + l.pre), b = staffNorms(data, t, t.enr28 + l.n + n, t.pre + l.pre + pre);
			for (const j of NORMED) save -= (b[j] - a[j]) * (j === 'other_classified' ? (t.staff[j]?.[0] ?? 0) / (now[j] || 1) : 1) * cost(j);
			if (c.mi > set.busMiles) save -= (n * set.busCost) / 1e6;
			const over = (v) => Math.ceil(Math.max(0, t.grades[0] + v - kRooms(t)) / 24);
			rooms += over(l.young + k) - over(l.young);
			next.set(t.id, { n: l.n + n, seats: l.seats + seats * w, young: l.young + k, pre: l.pre + pre });
			trip += n * c.mi;
			trips[`${s.id}>${t.id}`] = c.mi;
		}
		list.push({ id: s.id, to: to.map(([c, w]) => [c.t.id, w]), rooms });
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
	for (const c of state.closures) for (const [id, w] of c.to) {
		const s = byId.get(c.id), l = load.get(id) ?? NONE;
		if (s) load.set(id, { n: l.n + s.enr28 * w, seats: l.seats + seatsFor(s) * w, young: l.young + s.grades[0] * w, pre: l.pre + s.pre * w });
	}
	const skip = new Set(consol.skip);
	let pool = sites.filter((g) => {
		if (g.members.some((s) => manual.has(s.id))) { for (const s of g.members) shut.add(s.id); return false; }
		return g.seats && g.enr28 > 0 && !isFull(g, state.sites) && !skip.has(g.key) && !g.members.some((s) => s.special || s.charter);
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
		staff: e.staff[2], site: e.site[2], lease: e.lease[2], bus: -e.bus[2], moving: -sum(e.moving), rooms: sum(closures.map((c) => c.rooms ?? 0)),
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
