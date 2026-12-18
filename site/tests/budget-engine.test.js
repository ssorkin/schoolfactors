import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as B from '../src/lib/budget/engine.js';
import { POLICIES, consolOf, planClosures, comparePolicies, summarize, isFull } from '../src/lib/budget/consolidate.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../static/data/lausd/${f}`, import.meta.url)));
const data = load('budget.json');
const schools = load('budget_schools.json');
const near = (a, b, tol = 0.01, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);
// The district's own forecast: our special education estimate off.
const fresh = (start) => { const s = B.newState(start); s.sped.use = false; return s; };
const go = (edit, start) => {
	const s = fresh(start);
	edit?.(s);
	return B.run(data, schools, s);
};
const base = go();

test('report lines add to the printed balances', () => {
	const u = data.baseline.unrestricted;
	let bal = u.beginning;
	const spend = ['certificated', 'classified', 'benefits', 'books', 'services', 'capital', 'other_outgo', 'indirect', 'transfers_out', 'other_adjustments'];
	const rev = ['lcff', 'federal', 'other_state', 'other_local', 'transfers_in', 'other_sources', 'contributions'];
	for (let i = 0; i < 3; i++) {
		const t = (ks) => ks.reduce((a, k) => a + u[k][i], 0);
		near(t(rev), u.total_revenue[i], 0.01, 'revenue');
		near(t(spend), u.total_expenditure[i], 0.01, 'spending');
		bal += u.total_revenue[i] - u.total_expenditure[i];
		near(bal - u.nonspendable[i] - u.committed[i] - u.assigned[i] - u.reserve[i], u.unassigned[i], 0.01, 'unassigned');
	}
});

test('untouched engine returns the official baseline', () => {
	[843.06, 717.92, -145.963, -1302].forEach((v, i) => near(base.unassigned[i], v));
	assert.deepEqual(base.pass, [true, true, false, false]);
	assert.equal(base.cert, 'Qualified');
	data.baseline.available.forEach((v, i) => near(base.available[i], v, 0.05, 'available'));
	assert.equal(base.effects.length, 0);
});

test('plan lines add to the printed FSP 2 totals', () => {
	data.plan_totals.fsp2.forEach((t, i) => near(data.plan.filter((l) => l.fsp === 2).reduce((a, l) => a + l.amounts[i], 0), t, 1.5));
});

test('starting with no plan removes every choice and keeps outcomes', () => {
	const r = go(null, 'none');
	const gone = (i) => data.plan.filter((l) => l.kind === 'choice').reduce((a, l) => a + l.amounts[i], 0);
	near(r.inYear[0], -gone(1));
	near(r.inYear[1], -gone(2));
	assert.equal(r.pass[2], false);
});

test('keeping Fund 17 in reserve lowers the balance but not available reserves', () => {
	const r = go((s) => (s.plan.fund17 = [0, 0]));
	near(r.unassigned[1], base.unassigned[1] - 498);
	near(r.available[1], base.available[1], 0.01);
});

test('district sensitivities are reproduced', () => {
	near(B.lcffFromAda(data, [3716, 3632, 3510, 3350], 0)[0], 21, 3, 'one point of attendance, 2027-28');
	near(B.lcffFromAda(data, [3716, 3632, 3510, 3350], 0)[1], 41, 6, 'one point of attendance, 2028-29');
	const one = 3638 * 0.93; // 1% of enrollment, sustained
	near(B.lcffFromAda(data, [one, one, one, one])[2], 60, 6, '1% of enrollment');
	const f = go((s) => (s.furlough.days = [1, 5]));
	near(f.inYear[0], 25);
});

test('a furloughed school day costs more than it saves', () => {
	const r = go((s) => { s.furlough.days = [1, 5]; s.furlough.school = [1, 0]; });
	assert.ok(r.inYear[0] < 0);
	const ten = go((s) => { s.furlough.days = [0, 10]; s.furlough.school = [0, 10]; });
	near(ten.effects.find((e) => e.id === 'penalty').d[1], -(5 * 0.0056 + 5 * 0.01143) * data.baseline.unrestricted.lcff[2], 0.01, 'days below 175 cost about twice as much');
});

test('position cuts: seniority lowers savings, pools cap them, Title I does not count', () => {
	const cut = (o) => ({ job: 'teachers', fund: 'gf_unres', scope: { type: 'district' }, fte: 100, year: 2028, ...o });
	const junior = go((s) => s.cuts.push(cut()));
	const avg = go((s) => { s.seniority = false; s.cuts.push(cut()); });
	assert.ok(junior.inYear[0] > 0 && junior.inYear[0] < avg.inYear[0]);
	const huge = go((s) => s.cuts.push(cut({ fte: 1e6 }), cut({ fte: 1e6 })));
	near(huge.cuts.fte[0].teachers, data.jobs.teachers.funds.gf_unres.fte - B.planCuts(data, fresh())[0].teachers - B.normedOut(data, fresh(), 2).teachers, 0.1);
	assert.equal(go((s) => s.cuts.push(cut({ fund: 'title1' }))).inYear[0], 0);
});

test('attrition replaces layoffs without changing positions cut', () => {
	const r = go((s) => { s.attrition = 1; s.cuts.push({ job: 'teachers', fund: 'gf_unres', scope: { type: 'district' }, fte: 100, year: 2028 }); });
	near(r.cuts.fte[0].teachers, 100);
	assert.equal(r.cuts.layoffs[0], 0);
});

test('missed notices block layoffs for that year', () => {
	const r = go((s) => { s.notices = [{}, null, null]; s.cuts.push({ job: 'clerical', fund: 'gf_unres', scope: { type: 'district' }, fte: 50, year: 2028 }); });
	assert.equal(r.inYear[0], 0);
	near(r.cuts.list[0].blocked, 50);
});

const plain = schools.filter((s) => s.level === 'e' && s.cap && !s.charter);
const consol = (save, o = {}) => ({ policy: ['students', 'students', 'students'], save, skip: [], ...o });
const planned = (c) => planClosures(data, schools, { ...fresh(), consol: c });

test('closures conserve students, never overfill a school or use a closing one', () => {
	const byId = new Map(schools.map((s) => [s.id, s]));
	for (const id of Object.keys(POLICIES)) {
		const c = consol([20, 20, 0], { policy: [id, id, id] });
		const list = planned(c).closures;
		const ids = new Set(list.map((x) => x.id));
		assert.equal(ids.size, list.length, 'no school closes twice');
		const r = go((s) => { s.consol = c; s.sites.leave = 10; }).closures;
		assert.equal(r.problems.length, 0);
		near([...r.after.values()].reduce((a, v) => a + v.added, 0) + r.leavers[2], list.reduce((a, x) => a + byId.get(x.id).enr28, 0), 1e-6);
		for (const x of list) for (const [to] of x.to) {
			assert.ok(!ids.has(to));
			assert.ok(B.miles(byId.get(x.id).ll, byId.get(to).ll) <= 2);
		}
		for (const x of list) byId.get(x.id).grades.forEach((n, g) => assert.ok(!n || x.to.some(([to]) => B.teaches(byId.get(x.id), byId.get(to), g)), `${byId.get(x.id).name} grade ${g}`));
		for (const a of go((s) => (s.consol = c)).closures.after.values()) assert.ok(a.students <= a.cap + 1e-6);
	}
});

const named = (n) => schools.find((s) => s.name === n);
test('full schools never close', () => {
	const { maxFull } = fresh().sites;
	for (const id of Object.keys(POLICIES)) for (const p of planned(consol([500, 0, 0], { policy: [id, id, id] })).years[0].picks) {
		assert.ok((100 * p.site.enr28) / p.site.seats <= maxFull && p.site.enr28 < p.site.op, p.site.name);
	}
	const jones = B.sitesOf([named('Jones PC')])[0];
	assert.ok(isFull(jones, fresh().sites));
	assert.ok(!isFull(jones, { ...fresh().sites, roomsFull: false }), 'the building has held far more');
});

test('a primary center joins the partner elementary next to it', () => {
	const pc = named('4th Street Primary Center'), partner = named('Fourth Street Elementary');
	assert.ok(B.partners(pc, partner));
	assert.ok(!B.partners(named('Amanecer PC'), partner), 'too far');
	const list = planned(consol([60, 0, 0])).closures;
	for (const [from, to] of [[pc, partner], [named('Hooper PC'), named('Hooper Avenue Elementary')]]) {
		assert.deepEqual(list.find((c) => c.id === from.id).to, [[to.id, 1]]);
	}
	// Hooper Avenue has had no kindergarten since 2005, so its rooms need converting.
	assert.ok(list.find((c) => c.id === named('Hooper PC').id).rooms > 0);
	assert.equal(list.find((c) => c.id === pc.id).rooms, 0);
});

test('schools without a partner role never take more kindergarten classes than they have had', () => {
	for (const id of Object.keys(POLICIES)) {
		const list = planned(consol([60, 0, 0], { policy: [id, id, id] })).closures;
		const kids = new Map();
		for (const c of list) if (c.to.length === 1) kids.set(c.to[0][0], (kids.get(c.to[0][0]) ?? 0) + schools.find((s) => s.id === c.id).grades[0]);
		for (const [to, n] of kids) {
			const t = schools.find((s) => s.id === to);
			if (n && !list.some((c) => c.to[0][0] === to && c.rooms)) assert.ok(t.grades[0] + n <= Math.ceil(Math.max(t.young, t.grades[0]) / 24) * 24, t.name);
		}
	}
});

test('office staffing leaves out state preschool', () => {
	const s = { ...plain[0], level: 'e', pre: 60 };
	const n = data.norms.clerical_elementary.find(([lo]) => lo === 850)[0];
	assert.ok(B.staffNorms(data, s, n + 10).clerical < B.staffNorms(data, { ...s, pre: 0 }, n + 10).clerical);
});

test('the planner and the budget agree on what closures save', () => {
	for (const id of Object.keys(POLICIES)) {
		const c = consol([0, 30, 0], { policy: [id, id, id] });
		const y = planned(c).years[1];
		near(y.total, 30, 1.6, id);
		const r = go((s) => (s.consol = c)).closures;
		near(r.staff[1] + r.site[1] + r.bus[1], y.total, 0.01, id);
		assert.equal(r.staff[0], 0);
	}
});

test('raising the target only adds campuses, and skipping one brings in the next', () => {
	const keys = (c) => planned(c).years[1].picks.map((p) => p.site.key);
	const some = keys(consol([0, 10, 0])), more = keys(consol([0, 25, 0]));
	assert.deepEqual(more.slice(0, some.length), some);
	const skip = consol([0, 10, 0], { skip: [some[0]] });
	const after = keys(skip);
	assert.ok(!after.includes(some[0]));
	near(planned(skip).years[1].total, 10, 1);
	// A later year never changes an earlier one.
	const two = planned(consol([10, 10, 0], { policy: ['students', 'value', 'value'] }));
	assert.deepEqual(two.years[0].picks.map((p) => p.site.key), some);
});

test('policies do what they say for the same $30M', () => {
	const by = Object.fromEntries(comparePolicies(data, schools, fresh(), 1, 30).map((c) => [c.id, c]));
	const least = (k) => Object.values(by).every((c) => c[k] >= 0) && Object.entries(by).sort((a, b) => a[1][k] - b[1][k])[0][0];
	assert.equal(least('students'), 'students');
	assert.equal(least('campuses'), 'value');
	assert.equal(least('full'), 'empty');
	assert.equal(least('miles'), 'near');
	assert.ok(by.need.picks.every((p) => p.site.members.every((s) => !s.quintile || s.quintile > 2)));
});

test('closures replace the consolidation placeholder; leavers reduce savings with a lag', () => {
	const c = consol([10, 0, 0]);
	const stay = go((s) => (s.consol = c));
	near(stay.effects.find((e) => e.id === 'plan:consolidation').d[1], -30);
	assert.deepEqual(consolOf(data, fresh()).save, [0, 30, 0]);
	assert.deepEqual(consolOf(data, fresh('none')).save, [0, 0, 0]);
	// Closing early counts toward the district's $30M until the second year is set by hand.
	assert.deepEqual(consolOf(data, { ...fresh(), consol: consol([12, null, 0]) }).save, [12, 18, 0]);
	assert.deepEqual(consolOf(data, { ...fresh(), consol: consol([40, null, 0]) }).save, [40, 0, 0]);
	const leave = go((s) => { s.consol = c; s.sites.leave = 20; });
	const lost = leave.effects.find((e) => e.id === 'close:lcff').d;
	assert.ok(lost[2] < lost[1] && lost[1] < lost[0] && lost[0] <= 0);
	// At the break-even share of departures, savings and lost funding cancel.
	const s = fresh();
	const picks = planned(c).years[0].picks;
	s.sites.leave = summarize(data, schools, s, picks).breakEven;
	assert.ok(summarize(data, schools, s, picks).net < 3);
});

test('a consolidation plan survives a shared link, and a broken one is dropped', () => {
	const s = fresh();
	s.consol = consol([5, 30, 0], { policy: ['empty', 'value', 'value'], skip: ['x'] });
	assert.deepEqual(B.decode(B.encode(s)).consol, s.consol);
	s.consol.save = [5, null, 0];
	assert.deepEqual(B.decode(B.encode(s)).consol, s.consol);
	s.consol = { policy: ['nope', 'value', 'value'], save: [1, 2, 3], skip: [] };
	assert.equal(B.decode(B.encode(s)).consol, null);
});

test('a closure into a closing school is flagged and not counted', () => {
	const [a, b, c] = plain;
	const r = go((s) => (s.closures = [{ id: a.id, year: 2028, mode: 'close', to: [[b.id, 1]] }, { id: b.id, year: 2028, mode: 'close', to: [[c.id, 1]] }]));
	assert.equal(r.closures.problems.length, 1);
	assert.equal(r.closures.rows.length, 1);
});

test('sharing a campus saves less than closing the school', () => {
	const s0 = plain[0];
	const near0 = plain.filter((t) => t.id !== s0.id && B.serves(s0, t)).sort((a, b) => B.miles(s0.ll, a.ll) - B.miles(s0.ll, b.ll))[0];
	const to = [[near0.id, 1]];
	const f = (mode) => B.breakEven(data, schools, fresh(), [{ id: s0.id, year: 2028, mode, to }]).annual;
	assert.ok(f('share') > 0 && f('share') < f('close'));
});

test('revenue levers are monotonic and zero at rest', () => {
	for (const k of ['cola', 'base', 'sped']) {
		const r = (p) => go((s) => (s.revenue[k] = [p, p, p])).unassigned[3];
		assert.ok(r(1) > r(0) && r(2) > r(1), k);
		near(r(0), -1302);
	}
	assert.equal(go((s) => (s.revenue.parcel = 16)).inYear[0], 0);
	near(go((s) => (s.revenue.parcel = 16)).inYear[1], 500);
});

test('restricted costs: the switches add up and all off is the baseline', () => {
	const gap = go((s) => (s.stress.gap = true)), sped = go((s) => (s.sped.use = true));
	const both = go((s) => { s.stress.gap = true; s.sped.use = true; });
	near(both.unassigned[3] - fresh_(0), gap.unassigned[3] - fresh_(0) + sped.unassigned[3] - fresh_(0), 0.01);
	const g = B.restrictedGap(data);
	near(g.unexplained, g.spending - g.ending);
	near(g.ending, 655.8, 0.1);
});
const fresh_ = () => go(() => {}).unassigned[3];

test('special education: transfers match the report and grow at the measured rate', () => {
	const e = data.special_education, u = data.baseline.unrestricted.contributions;
	assert.equal(B.newState().sped.growth, e.growth);
	e.transfers.forEach((t, i) => near(t + e.maintenance[i], -u[i], 0.2));
	near(e.start * (1 + e.growth / 100) ** 7, e.y2026, 8);
	const t = B.spedTransfers(data, e.growth);
	near(t.expected[0] - e.transfers[0], (e.y2027 * e.growth) / 100, 0.01);
	// the gap only widens, and faster growth costs more
	const d = t.expected.map((v, i) => v - t.district[i]);
	assert.ok(d[0] > 0 && d[1] > d[0] && d[2] > d[1]);
	assert.ok(B.spedTransfers(data, 8).expected[2] > t.expected[2]);
});

test('links made before the special education estimate keep the old forecast', () => {
	const old = btoa(JSON.stringify({ start: 'district', attrition: 2 }));
	assert.equal(B.decode(old).sped.use, false);
	assert.equal(B.decode(B.encode(B.newState())).sped.use, true);
});

test('teachers normed out: counted once, and the minimum falls with them', () => {
	const T = data.teaching;
	near(T.norm_teachers, 16078, 3); // the district's own total for this fall
	const n = [0, 1, 2].map((i) => B.normedOut(data, fresh(), i).teachers);
	assert.ok(n[0] > 400 && n[1] > n[0] && n[2] > n[1]);
	// the slides' enrollment reproduces the formula on next year's school-by-school forecast
	near(B.normedOut(data, { ...fresh(), enrollment: 'slides', staffFollows: true }, 0).teachers - T.fall_drop, T.norm_teachers - T.norm_teachers_next, 2);
	// they save nothing: the balance is still the district's
	near(go(() => {}).unassigned[2], -145.96, 0.01);
	// and the most the lever can take is what is above the formula
	const most = B.run(data, schools, { ...fresh(), more: [1e6, 0, 0] }).cuts.staff[2].teachers;
	near(most.left, T.norm_teachers + T.other_schools - (n[2] - T.fall_drop), 1);
});

test('certification follows the statute', () => {
	assert.equal(B.certify([true, true, true], 0), 'Positive');
	assert.equal(B.certify([true, false, true], 0), 'Negative');
	assert.equal(B.certify([true, true, false], 0), 'Qualified');
});

test('state survives the URL and junk does not break it', () => {
	const s = fresh('none');
	s.closures = [{ id: plain[0].id, year: 2029, mode: 'close', to: [[plain[1].id, 1]] }];
	s.revenue.cola = [1, 0, 0];
	assert.deepEqual(B.decode(B.encode(s)), s);
	assert.equal(B.decode('%%%'), null);
});

test('falling enrollment costs money unless teaching positions fall too', () => {
	const kept = go((s) => (s.enrollment = 'slides'));
	const cut = go((s) => { s.enrollment = 'slides'; s.staffFollows = true; });
	assert.ok(kept.unassigned[3] < -1302 && cut.unassigned[3] > kept.unassigned[3]);
});

test('every forecast check does nothing when off and moves the right way when on', async () => {
	const { checks } = await import('../src/lib/budget/realism.js');
	for (const r of checks(data).filter((r) => r.apply)) {
		const off = fresh();
		r.apply(off, false);
		near(B.run(data, schools, off).unassigned[2], base.unassigned[2], 0.001, r.id);
		assert.equal(r.on(off), false, r.id);
		const on = fresh();
		r.apply(on, true);
		assert.equal(r.on(on), true, r.id);
		const d = B.run(data, schools, on).unassigned[2] - base.unassigned[2];
		assert.ok(r.lean === 'cautious' ? d > 0 : d < 0, `${r.id} ${d}`);
	}
});

test('teacher layoffs go up the salary steps and end at the average', () => {
	const total = Object.values(data.jobs.teachers.funds).reduce((a, f) => a + f.fte, 0);
	near(B.layoffRatio(data, 0, total), 1, 0.001);
	assert.ok(B.layoffRatio(data, 0, 500) < B.layoffRatio(data, 0, 8000));
	const n = (fte, year) => ({ job: 'teachers', fund: 'gf_unres', scope: { type: 'district' }, fte, year });
	const one = go((s) => s.cuts.push(n(4000, 2028)), 'none');
	const two = go((s) => s.cuts.push(n(2000, 2028), n(2000, 2029)), 'none');
	near(one.cuts.d?.[2] ?? one.unassigned[3] - one.unassigned[2], two.cuts.d?.[2] ?? two.unassigned[3] - two.unassigned[2], 0.01, 'splitting a cut costs the same');
});

test('a turn: planned cuts set the notices, and spring layoffs cannot exceed them', () => {
	const at = ['clerical', 'gf_unres', { type: 'district' }, 2028];
	const each = B.costPerPosition(data, 'clerical', 'gf_unres', false);
	const s = fresh();
	s.seniority = false;
	assert.deepEqual(B.noticesFor(data, schools, s, 0, 10), {});
	s.cuts = B.withCut(s.cuts, ...at, 101 * each);
	near(B.cutAt(s.cuts, ...at), 101 * each);
	const sent = B.noticesFor(data, schools, s, 0, 10);
	assert.deepEqual(sent, { clerical: 112 });
	s.notices = [{ ...sent, plan: 3000 }, null, null];
	near(B.maxSaving(data, schools, s, ...at), 112 * each, 0.1);
	s.cuts = B.withCut(s.cuts, ...at, 200 * each);
	assert.equal(s.cuts.length, 1);
	const r = B.run(data, schools, s);
	near(r.cuts.layoffs[0], 112);
	near(r.cuts.list[0].blocked, 88);
	assert.equal(B.withCut(s.cuts, ...at, 0).length, 0);
});

test('a dollar cut saves that amount, and the position count matches cutting those positions', () => {
	const cut = (o, edit) => go((s) => { edit?.(s); s.cuts.push({ job: 'teachers', fund: 'gf_unres', scope: { type: 'district' }, year: 2028, ...o }); });
	for (const edit of [null, (s) => (s.attrition = 2), (s) => (s.seniority = false)]) {
		const a = cut({ save: 100 }, edit).cuts.list[0];
		near(a.saved, 100, 1e-6);
		near(cut({ fte: a.applied }, edit).cuts.list[0].saved, 100, 1e-6);
	}
	near(cut({ save: 100 }, (s) => (s.seniority = false)).cuts.list[0].applied, 1e8 / data.jobs.teachers.funds.gf_unres.avg_cost, 0.01);
	const all = cut({ save: 1e5 }).cuts.list[0];
	assert.ok(all.capped);
	near(all.applied, data.jobs.teachers.funds.gf_unres.fte - B.planCuts(data, fresh())[0].teachers - B.normedOut(data, fresh(), 2).teachers);
});

test('the amount needed from layoffs closes the gap, barely', () => {
	for (const y of [0, 1, 2]) {
		const need = B.neededFrom(base, y);
		const at = (save) => go((s) => (s.cuts = B.withCut([], 'teachers', 'gf_unres', { type: 'district' }, B.YEARS[y], save))).pass.slice(y + 1).every(Boolean);
		assert.ok(at(need + 0.01) && !at(need - 1), `year ${y}: ${need}`);
	}
});

test('rejecting the plan layoffs loses only that year\'s new savings', () => {
	const s = fresh();
	const v = B.planLayoffs(data, s, 0);
	near(v.amount, 543.5);
	near(v.lines.filter((l) => ['central_positions', 'police'].includes(l.id)).reduce((t, l) => t + l.positions, 0), 400, 1); // slide 18
	assert.equal(v.lines.length, 7);
	near(B.planLayoffs(data, s, 1).amount, 100); // SENI goes from 400 to 500
	near(B.planLayoffs(data, s, 2).amount, 0);
	near(go((x) => (x.rif = [false, true, true])).inYear[0], -543.5);
	near(go((x) => (x.rif = [false, true, true])).inYear[1], 0); // approved a year later
	near(go((x) => (x.rif = [true, false, true])).inYear[1], -100);
	near(go((x) => (x.rif = [false, false, true])).inYear[2], 0);
	near(go((x) => (x.rif = [false, false, false])).inYear[2], -643.5);
	near(B.planLayoffs(data, { ...s, rif: [false, true, true] }, 1).amount, 643.5);
	assert.equal(B.planLayoffs(data, fresh('none'), 0).amount, 0);
	// the 2025 SENI cut also grows by $101M, without a layoff flag from the district
	const seni = Object.values(data.plan_positions.seni1).reduce((a, b) => a + b, 0);
	near(B.planPositions(data, s)[0], v.positions + 101 * seni, 1e-6);
});

test('a higher cost-of-living increase also raises special education aid, and lasts', () => {
	const r = go((s) => (s.revenue.cola = [4.58, 0, 0]));
	const d = (id) => r.effects.find((e) => e.id === id).d;
	near(d('cola_sped')[0], (0.0458 / 1.033) * 488.9, 0.2);
	assert.ok(d('cola')[1] > 200 && d('cola_sped')[2] > 20);
});

test('LCFF parts add to the report, and COLA skips the part that gets none', () => {
	const total = (i) => { const p = B.lcffParts(data, i); return p.perAda + p.charter + p.transport + p.tiig; };
	near(total(0), data.baseline.unrestricted.lcff[1], 0.2);
	near(total(1), data.baseline.unrestricted.lcff[2], 0.2);
	const d = go((s) => (s.revenue.cola = [1, 0, 0])).effects.find((e) => e.id === 'cola').d;
	near(d[0], (0.01 / 1.033) * (data.baseline.unrestricted.lcff[1] - data.assumptions.lcff_fixed.tiig), 0.1);
});

test('the district projection follows from its own ADA and COLA, with TIIG held flat', () => {
	// Carry 2027-28 forward one year by rule; the report's 2028-29 figure should come out.
	const { non_charter: N } = data.assumptions.lcff_parts;
	const { tiig, transport } = data.assumptions.lcff_fixed;
	const up = 1 + data.assumptions.cola.values[1] / 100;
	const need = (u) => 1 + 0.2 * u + 0.65 * (u - 0.55); // supplemental and concentration grants
	const ruled = tiig + transport * up + (N.revenue[1] - tiig - transport) * up * (N.ada[2] / N.ada[1]) * (need(0.8633) / need(0.8663));
	near(ruled, N.revenue[2], 5);
});

test('a higher COLA makes each lost student cost more', () => {
	const lost = (cola) => go((s) => { s.enrollment = 'slides'; s.revenue.cola = [cola, 0, 0]; }).effects.find((e) => e.id === 'enroll').d[2];
	near(lost(5) / lost(0), 1.083 / 1.033, 1e-6);
});

test('a shared link keeps the notices sent and the board votes', () => {
	const s = fresh();
	s.notices = [{ teachers: 40, plan: 3884 }, null, null];
	s.rif = [true, false, true];
	s.unlock = true;
	assert.deepEqual(B.decode(B.encode(s)), s);
});

test('staff left and their average cost follow the layoffs', () => {
	const at = (job) => [job, 'gf_unres', { type: 'district' }, 2028];
	const r = go((s) => (s.cuts = B.withCut(B.withCut([], ...at('teachers'), 200), ...at('clerical'), 20)));
	for (const job of ['teachers', 'clerical']) {
		const a = base.cuts.staff[0][job], b = r.cuts.staff[0][job];
		const cut = r.cuts.list.find((c) => c.job === job).applied;
		near(a.left - b.left, cut, 1e-6);
		near(a.left + a.byPlan + a.byNorm, a.start, 1e-6);
		assert.ok(b.avg > a.avg && a.avg > a.was, job);
	}
	// Office staff: payroll before equals payroll after plus what was saved
	const a = base.cuts.staff[0].clerical, b = r.cuts.staff[0].clerical;
	near((a.left + a.byNorm) * a.avg - (b.left + b.byNorm) * b.avg, 20, 1e-6);
	near(B.layoffValue(data, 'clerical', 'gf_unres', 0, a.start), a.start * B.costPerPosition(data, 'clerical', 'gf_unres', false), 1e-6);
	near(go((s) => (s.seniority = false)).cuts.staff[2].teachers.avg, base.cuts.staff[0].teachers.was, 1e-5); // step ratios are rounded
});

test('the map places every dollar cut at schools, or says it is off the map', () => {
	const s = fresh();
	s.cuts = [['teachers', { type: 'district' }, 50], ['clerical', { type: 'region', key: 'East' }, 5], ['central', { type: 'district' }, 10]].flatMap(([j, scope, v]) => B.withCut([], j, 'gf_unres', scope, 2028, v));
	s.consol = consol([3, 0, 0]);
	const r = B.run(data, schools, s);
	for (const y of [0, 1]) {
		const m = B.cutsBySchool(data, schools, s, r, y);
		const of = Object.fromEntries(m.layers.map((l) => [l.id, l]));
		near(of.seni.total, [501, 601][y], 1e-6);
		near(of.own.total, 55, 1e-6);
		near(of.closures.total, r.closures.staff[y] + r.closures.site[y], 1e-6);
		near(m.central, 83.5, 1e-6);
		for (const l of m.layers) near([...l.by.values()].reduce((a, b) => a + b, 0) + l.off, l.total, 1e-6);
		const east = new Set(schools.filter((x) => x.region === 'East').map((x) => x.id));
		assert.ok([...of.own.by].filter(([id]) => !east.has(id)).length > 100);
	}
});

test("the plan's layoffs add up by job and leave contract staffing alone", () => {
	const s = fresh();
	const v = B.planLayoffs(data, s, 0);
	near(Object.values(v.jobs).reduce((a, b) => a + b, 0), v.positions, 1e-6);
	assert.ok(!v.jobs.health && !v.jobs.librarian); // a nurse at every school, a librarian at every secondary
	assert.ok(!data.plan_positions.bsap.counseling && !data.plan_positions.charter_grant.teachers);
	// SENI loses the cut plus the part of the remainder that goes to campus aides.
	const seni = v.lines.find((l) => l.id === 'seni2');
	near(seni.positions, 420 * Object.values(data.plan_positions.seni2).reduce((a, b) => a + b, 0), 1e-6);
	// By the second year all $500M is gone, and no more than that.
	near(seni.positions + B.planLayoffs(data, s, 1).positions, 500 * Object.values(data.plan_positions.seni2).reduce((a, b) => a + b, 0), 1e-6);
});

const left = (r, i, job) => { const s = r.cuts.staff[i][job]; return s.left + s.byClosures; };
test('the cost-cut lever never goes below a contract floor, in any year or order', () => {
	for (const start of ['district', 'none']) for (const more of [[1e6, 0, 0], [0, 1e6, 0], [0, 0, 1e6], [150, 150, 150]]) {
		const s = fresh(start);
		s.more = more;
		const r = B.run(data, schools, s);
		for (const i of [0, 1, 2]) for (const job of [...Object.keys(data.floors), 'central']) {
			const { floor } = B.floorFor(data, job, B.normedOut(data, s, i)[job] ?? 0);
			const planOnly = B.run(data, schools, fresh(start)).cuts.staff[i][job].left;
			assert.ok(left(r, i, job) >= Math.min(floor, planOnly) - 0.01, `${start} ${more} ${job} ${i}: ${left(r, i, job)} < ${floor}`);
		}
	}
});
test('the lever saves what it says and stops at the most it can', () => {
	const s = fresh();
	const most = B.maxMore(data, schools, s, 0);
	const added = (m) => { const r = B.run(data, schools, { ...fresh(), more: [m, 0, 0] }); return r.cuts.d; };
	for (const m of [10, 100, most]) near(added(m)[0], m, 0.5);
	near(added(1e4)[0], most, 1);
	near(added(100)[2], added(100)[0]); // cuts last
	// nothing is left for later years once the first year takes it all
	assert.ok(B.maxMore(data, schools, { ...s, more: [most, 0, 0] }, 1) <= 1);
});
test("pulling the lever down trims the plan's layoffs for good", () => {
	const s = fresh();
	const full = B.planNew(data, s, 0);
	s.more = [-full / 2, 0, 0];
	const r = B.run(data, schools, s);
	near(B.planLayoffs(data, s, 0).amount, full / 2);
	near(B.planLayoffs(data, s, 1).amount, B.planNew(data, fresh(), 1));
	near(r.inYear[0], -full / 2);
	near(r.inYear[1], -full / 2);
	s.more = [-1e6, 0, 0];
	near(B.planLayoffs(data, s, 0).amount, 0);
});
test('locking the contracts again clears what the lock protects', () => {
	const s = { ...fresh(), unlock: true, cuts: [{ job: 'health', fund: 'gf_unres', scope: { type: 'district' }, save: 50, year: 2028 }], rif: [false, true, true] };
	s.classSize = { ...s.classSize, k3: 2 };
	Object.assign(s, B.setUnlock(data, s, false));
	const r = B.run(data, schools, s);
	assert.equal(r.cuts.list.length, 0);
	near(B.planLayoffs(data, s, 0).amount, 0);
	assert.ok(B.decode(B.encode({ ...fresh(), cuts: [{ job: 'health', fund: 'gf_unres', scope: { type: 'district' }, save: 5, year: 2028 }] })).unlock);
});

test('every dollar in a year of plan cuts is accounted for', () => {
	for (const y of [0, 1]) {
		const v = B.planLayoffs(data, fresh(), y);
		near(Object.values(v.dollars).reduce((a, b) => a + b, 0), v.amount, 0.1);
	}
	for (const [id, parts] of Object.entries(data.plan_dollars)) near(Object.values(parts).reduce((a, b) => a + b, 0), 1, 0.001, id);
	assert.ok(data.plan_dollars.seni2.nonstaff > 0.15 && data.plan_dollars.seni2.nonstaff < 0.2);
});
test('extra cuts take overtime, supplies and contracts before jobs, up to the limit', () => {
	const cap = B.nonstaffLimit(data);
	const small = B.run(data, schools, { ...fresh(), more: [20, 0, 0] });
	near(small.cuts.d[0], 20);
	assert.equal(small.cuts.layoffs[0], 0);
	const two = B.run(data, schools, { ...fresh(), more: [20, 100, 0] });
	const non = two.cuts.list.filter((c) => c.job === 'nonstaff').reduce((a, c) => a + c.saved, 0);
	near(non, cap, 0.01);
	near(two.cuts.d[1], 120, 0.5);
});

const bernstein = () => B.sitesOf(schools).find((g) => g.name === 'Helen Bernstein High campus');
test('schools on one campus close together, and none of them receives the others', () => {
	const g = bernstein();
	assert.equal(g.members.length, 2);
	assert.equal(g.seats, g.members[0].cap[1] + g.members[1].cap[1]);
	const byId = new Map(schools.map((s) => [s.id, s]));
	const list = planned(consol([100, 0, 0], { policy: ['value', 'value', 'value'] })).closures;
	const ids = new Set(list.map((c) => c.id));
	const shared = B.sitesOf(schools).filter((x) => x.members.length > 1 && x.members.some((s) => ids.has(s.id)));
	assert.ok(shared.length >= 2);
	for (const x of shared) assert.ok(x.members.every((s) => ids.has(s.id)), x.name);
	for (const c of list) for (const [to] of c.to) assert.ok(!byId.get(c.id).campus || byId.get(to).campus !== byId.get(c.id).campus);
});
test('a shared building saves nothing until its last school leaves', () => {
	const far = plain[0].id;
	const [a, b] = bernstein().members.map((m) => ({ id: m.id, year: 2028, mode: 'close', to: [[far, 1]] }));
	const c = (closures) => go((s) => { s.closures = closures; s.sites.lease = 1; s.sites.leave = 0; }).closures;
	const one = c([a]);
	assert.deepEqual([one.site, one.lease], [[0, 0, 0], [0, 0, 0]]);
	assert.ok(!one.fte[2].custodians);
	const later = c([a, { ...b, year: 2029 }]);
	assert.equal(later.site[0], 0);
	assert.ok(later.site[1] > 0 && later.fte[1].custodians > 0);
	near(later.lease[1], 1, 1e-9, 'one lease for the site');
	const both = c([a, b]);
	assert.ok(both.staff[2] + both.site[2] > one.staff[2] + c([b]).staff[2]);
});
test('a building another school uses is never counted as empty', () => {
	const host = schools.find((s) => s.also.length && !s.campus && s.cap);
	const r = go((s) => (s.closures = [{ id: host.id, year: 2028, mode: 'close', to: [[plain[0].id, 1]] }])).closures;
	assert.equal(r.rows.length, 1);
	assert.deepEqual(r.site, [0, 0, 0]);
	assert.ok(!r.fte[2].custodians);
});

test('the school-day penalty grows with the cost-of-living increase', () => {
	const at = (cola) => go((s) => { s.furlough.school = [0, 3]; s.revenue.cola = [cola, 0, 0]; }).effects.find((e) => e.id === 'penalty').d[1];
	near(at(0), -3 * 0.0056 * data.baseline.unrestricted.lcff[2], 0.01, 'at the district rate');
	assert.ok(at(4.58) < at(0) * 1.03, `${at(4.58)} vs ${at(0)}`);
	assert.equal(B.schoolDaysLost(data, 2), 0);
	assert.equal(B.schoolDaysLost(data, 5), 3);
	assert.equal(B.schoolDaysLost(data, 10), 8);
});
