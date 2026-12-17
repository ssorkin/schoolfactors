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
	const { steps, result } = play(prefer('budget', 'district', 'plan', 'none', 'full', 'd5', 'yes', 'keep', 'no'));
	assert.deepEqual(verdicts(steps), ['negative', 'over']);
	assert.equal(steps.at(-1).scene.id, 'adopt1');
	assert.ok(result.available[2] < 0);
});

test('refusing every cut ends the story at the first budget', () => {
	const { steps } = play((step) => step.options[0]);
	assert.deepEqual(verdicts(steps), ['over']);
});

test('the story can be won', () => {
	const { steps, state, result } = play((step) => step.options.at(-1));
	assert.equal(verdicts(steps).at(-1), 'win');
	assert.ok(result.pass.every(Boolean));
	assert.ok(S.countsOn(data, state, result).some((c) => c.includes('voters')));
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

test('verdicts follow the reserve test', () => {
	const r = (available) => ({ available: [0, ...available], standard: [0, 100, 100, 100] });
	assert.equal(S.verdict(r([-1, 500, 500]), 0), 'over');
	assert.equal(S.verdict(r([50, 500, 500]), 0), 'negative');
	assert.equal(S.verdict(r([500, 50, 500]), 0), 'negative');
	assert.equal(S.verdict(r([500, 500, -5]), 0), 'qualified');
	assert.equal(S.verdict(r([500, 500, 500]), 0), 'positive');
	assert.equal(S.verdict(r([-900, 500, -5]), 1), 'negative');
	assert.equal(S.verdict(r([-900, -1, 500]), 1), 'over');
	assert.equal(S.verdict(r([0, 0, 50]), 2), 'watch');
	assert.equal(S.verdict(r([0, 0, 100]), 2), 'win');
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
