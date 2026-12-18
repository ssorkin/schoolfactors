import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as B from '../src/lib/budget/engine.js';
import * as S from '../src/lib/budget/story.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../static/data/lausd/${f}`, import.meta.url)));
const data = load('budget.json');
const schools = load('budget_schools.json');

/** Answer every question with `choose(step)` until the story ends. */
function play(choose) {
	const picks = {};
	for (;;) {
		const steps = S.trace(data, schools, picks);
		const last = steps.at(-1);
		if (last.scene.kind !== 'choice' || last.pick) return { picks, steps, state: last.after, result: B.run(data, schools, last.after) };
		picks[last.scene.id] = choose(last).id;
	}
}
const prefer = (...ids) => (step) => step.options.find((o) => ids.includes(o.id)) ?? step.options[0];
const verdicts = (steps) => steps.filter((s) => s.verdict).map((s) => s.verdict);

test('the story starts from the same numbers as the full game', () => {
	const steps = S.trace(data, schools, {});
	assert.equal(steps.length, 1);
	assert.equal(steps[0].scene.id, 'families');
	assert.deepEqual(B.run(data, schools, steps[0].before).available, B.run(data, schools, { ...B.newState('district'), staffFollows: true }).available);
});

test("taking the district's plan at every step ends in county hands", () => {
	const { steps, result } = play(prefer('budget', 'district', 'plan', 'none', 'full', 'd5', 'holidays', 'yes', 'keep', 'no'));
	assert.deepEqual(verdicts(steps), ['negative', 'over']);
	assert.equal(steps.at(-1).scene.id, 'adopt1');
	assert.ok(result.available[2] < 0);
});

test('refusing every cut ends the story at the first budget', () => {
	const { steps } = play((step) => step.options[0]);
	assert.deepEqual(verdicts(steps), ['over']);
});

test('the story can be won without a parcel tax, but not on the district\'s state increase', () => {
	const deep = { families: 'budget', layoffs0: 'max', close0: 't120', policy0: 'value', leave0: 'p0', cra: 'full', furlough: 'd10', schooldays: 'holidays', premium: 'yes', classsize: 'two', parcel: 'no', close1: 't30', policy1: 'value' };
	const by = (map) => (step) => step.options.find((o) => o.id === map[step.scene.id]) ?? step.options[0];
	const { steps, state, result } = play(by({ ...deep, cola0: 'full', cola1: 'good', cola2: 'good' }));
	assert.equal(verdicts(steps).at(-1), 'positive');
	assert.equal(steps.at(-1).scene.id, 'adopt2');
	assert.ok(result.pass.every(Boolean));
	assert.ok(S.horizon(result, 2).every((w) => w.level === 'ok'));
	assert.equal(state.revenue.parcel, 0);
	assert.ok(!S.countsOn(data, state, result).some((c) => c.includes('voters')));
	// The same cuts with the state increase the district assumes.
	const flat = play(by({ ...deep, cola0: 'district', cola1: 'district', cola2: 'district' }));
	assert.equal(verdicts(flat.steps).at(-1), 'negative');
	// And with a ten on the die.
	const lucky = S.trace(data, schools, { ...flat.picks, parcel: 'ask', parcelRoll: 10 }).at(-1);
	assert.equal(lucky.verdict, 'positive');
	assert.ok(S.countsOn(data, lucky.after, B.run(data, schools, lucky.after)).some((c) => c.includes('voters')));
});

test('answers never change the state they start from', () => {
	const { steps } = play((step) => step.options.at(-1));
	for (const s of steps.filter((x) => x.options)) {
		const before = JSON.stringify(s.before);
		for (const o of s.options) o.apply(s.before);
		assert.equal(JSON.stringify(s.before), before, s.scene.id);
	}
});

test('each answer is one of the options, with something to read', () => {
	const { steps } = play(prefer('newer', 'part', 'half', 't60', 'near', 'p5', 'cash', 'd10', 'yes', 'two', 'good'));
	const asked = steps.filter((s) => s.options);
	assert.ok(asked.length >= 15);
	for (const s of asked) {
		assert.ok(s.options.length >= 2 && s.options.length <= 5, s.scene.id);
		assert.equal(new Set(s.options.map((o) => o.id)).size, s.options.length);
		for (const o of s.options) assert.ok(o.title && o.text && o.tag, `${s.scene.id}:${o.id}`);
		assert.ok(s.scene.body({ data, schools, state: s.before, picks: {} }).every((p) => p && !/undefined|NaN/.test(p)), s.scene.id);
	}
});

test('families who leave after a closure are asked about once', () => {
	const { steps } = play(prefer('budget', 'district', 'plan', 't30', 'students', 'p5', 'full', 'd10', 'yes', 'two', 'good'));
	assert.equal(steps.filter((s) => s.scene.id.startsWith('leave')).length, 1);
});

test('a changed early answer is replayed through later ones', () => {
	const a = S.trace(data, schools, { families: 'budget', cola0: 'district' });
	const b = S.trace(data, schools, { families: 'budget', cola0: 'full' });
	assert.equal(a.at(-1).scene.id, 'layoffs0');
	assert.ok(B.run(data, schools, b.at(-1).before).available[3] > B.run(data, schools, a.at(-1).before).available[3]);
});

test('verdicts follow the reserve test over a rolling three years', () => {
	const r = (available, effects = []) => ({ available: [0, ...available], standard: [0, 100, 100, 100], effects });
	assert.equal(S.verdict(r([-1, 500, 500]), 0), 'over');
	assert.equal(S.verdict(r([50, 500, 500]), 0), 'negative');
	assert.equal(S.verdict(r([500, 50, 500]), 0), 'negative');
	assert.equal(S.verdict(r([500, 500, -5]), 0), 'qualified');
	assert.equal(S.verdict(r([500, 500, 500]), 0), 'positive');
	assert.equal(S.verdict(r([-900, -1, 500]), 1), 'over');
	// Past 2029-30, each year repeats that year's change.
	assert.deepEqual(S.outlook(r([900, 700, 400])).available, [900, 700, 400, 100, -200]);
	assert.equal(S.verdict(r([900, 700, 400]), 1), 'positive'); // 2030-31 ends right at the minimum
	assert.equal(S.verdict(r([900, 700, 350]), 1), 'qualified'); // 2030-31 ends at 0, under the minimum
	assert.equal(S.verdict(r([900, 90, 500]), 1), 'negative'); // 2029-30 itself is under the minimum
	assert.equal(S.verdict(r([900, 700, 400]), 2), 'qualified'); // 2031-32 runs out
	assert.equal(S.verdict(r([900, 700, 650]), 2), 'positive');
	assert.equal(S.verdict(r([900, 100, 50]), 2), 'negative');
	// A cost that happens once in 2029-30 doesn't repeat.
	assert.deepEqual(S.outlook(r([900, 700, 400], [{ oneTime: true, d: [0, 0, -300] }])).available.slice(3), [400, 400]);
});

test('the deepest cut leaves no layoff question for later years', () => {
	const base = { families: 'budget', cola0: 'district' };
	const deep = play((step) => step.options.find((o) => o.id === { ...base, layoffs0: 'max' }[step.scene.id]) ?? step.options.find((o) => ['none', 'full', 'd5', 'holidays', 'yes', 'keep', 'district'].includes(o.id)) ?? step.options[0]);
	assert.deepEqual(deep.steps.filter((s) => s.scene.id.startsWith('layoffs')).map((s) => s.scene.id), ['layoffs0']);
	const plan = S.trace(data, schools, { ...base, layoffs0: 'plan', close0: 'none', cra: 'full', furlough: 'd2', premium: 'yes', classsize: 'keep', cola1: 'district' });
	assert.equal(plan.at(-1).scene.id, 'layoffs1');
	// It makes the plan's 2028-29 layoffs a year early, and no position is cut twice.
	const first = S.trace(data, schools, base).at(-1);
	const max = first.options.find((o) => o.id === 'max').apply(first.before);
	assert.equal(B.planLayoffs(data, max, 1).amount, 0);
	assert.ok(B.planLayoffs(data, max, 0).amount > B.planLayoffs(data, first.before, 0).amount + 90);
	assert.ok(first.options.every((o) => o.text && !/NaN|undefined/.test(o.text)));
});

test('unpaid days past two ask where they come from, and a shorter year pays the penalty', () => {
	const base = { families: 'budget', cola0: 'district', layoffs0: 'plan', close0: 'none', cra: 'full' };
	const two = S.trace(data, schools, { ...base, furlough: 'd2' });
	assert.equal(two.at(-1).scene.id, 'premium');
	const five = S.trace(data, schools, { ...base, furlough: 'd5' });
	assert.equal(five.at(-1).scene.id, 'schooldays');
	const [holidays, school] = five.at(-1).options.map((o) => B.run(data, schools, o.apply(five.at(-1).before)));
	const lost = holidays.available[2] - school.available[2];
	assert.ok(lost > 100 && lost < 125, `three school days cost ${lost}`);
	assert.deepEqual(five.at(-1).options[1].apply(five.at(-1).before).furlough.school, [0, 3]);
});

test('a parcel tax passes only on a roll of ten, and the roll is part of the replay', () => {
	const upTo = (picks) => S.trace(data, schools, picks).find((s) => s.scene.id === 'parcel');
	const base = play(prefer('newer', 'part', 'max', 't60', 'near', 'p5', 'cash', 'd10', 'holidays', 'yes', 'two', 'no')).picks;
	assert.equal(base.parcel, 'no');
	const ask = (roll) => upTo({ ...base, parcel: 'ask', parcelRoll: roll });
	assert.deepEqual(upTo(base).options.map((o) => o.id), ['no', 'ask']);
	for (let roll = 1; roll < S.PARCEL_ROLL.need; roll++) {
		assert.equal(ask(roll).after.revenue.parcel, 0);
		assert.match(ask(roll).pick.text, new RegExp(`rolled a ${roll}\\b`));
	}
	assert.equal(ask(10).after.revenue.parcel, data.assumptions.parcel_tax.cents);
	assert.match(ask(10).pick.tag, /Passed/);
	// Before the die is thrown the card promises nothing.
	const unrolled = upTo({ ...base, parcel: undefined }).options[1];
	assert.match(unrolled.tag, /1 chance in 10/);
	assert.equal(unrolled.apply().revenue.parcel, 0);
});
