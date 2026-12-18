// The story version of the budget game: a fixed run of scenes on the real calendar, each one
// question with a few answers. Every answer is a change to the same engine state the full
// game uses, so the numbers are the same. No UI here.
import * as B from './engine.js';
import { POLICIES, consolOf, planClosures, summarize } from './consolidate.js';
import { money, int } from './format.js';

const { YEARS, FY } = B;
const sum = (a) => a.reduce((t, v) => t + v, 0);
const fy = (y) => FY[YEARS[y]];
const edit = (state, fn) => { const s = structuredClone(state); fn(s); return s; };
const pct = (v) => `${Number.isInteger(v) ? v : v.toFixed(2)}%`;

/** Where the story starts: the district's plan. Teachers follow students under the staffing
 * formula, as they do at the district every fall. */
export const start = () => ({ ...B.newState('district'), staffFollows: true });

/** Money left and the minimum for five years: the engine's three, then 2030-31 and 2031-32.
 * Nobody has published figures for those two, so each repeats 2029-30's gap between money
 * in and money out, leaving out anything that happens only once. */
export function outlook(result) {
	const a = result.available.slice(1), s = result.standard.slice(1);
	const once = sum((result.effects ?? []).filter((e) => e.oneTime).map((e) => e.d[2]));
	const step = a[2] - a[1] - once;
	return { available: [...a, a[2] + step, a[2] + 2 * step], standard: [...s, s[2], s[2]], step };
}
const label = (y) => `${2027 + y}-${String(2028 + y).slice(2)}`;
/** The three years the county looks at when the board adopts the budget for year index y:
 * [{fy, short, value, min, level}], level 'ok', 'low' (under the 1% minimum) or 'out'. */
export function horizon(result, y) {
	const o = outlook(result);
	return [y, y + 1, y + 2].map((i) => ({
		fy: label(i), short: `'${String(2028 + i).slice(2)}`, value: o.available[i], min: o.standard[i], projected: i > 2,
		level: o.available[i] < 0 ? 'out' : o.available[i] < o.standard[i] ? 'low' : 'ok'
	}));
}
/** 'ok', 'low' or 'out' at the end of year index y. */
export const level = (result, y) => horizon(result, y)[0].level;

/** What the county does with the budget adopted for year index y. */
export function verdict(result, y) {
	const [now, next, third] = horizon(result, y).map((w) => w.level);
	if (now === 'out') return 'over';
	if (now === 'low' || next !== 'ok') return 'negative';
	return third !== 'ok' ? 'qualified' : 'positive';
}

/** Students each fall, 2026 to 2029, on the path the player chose. */
export function students(data, state) {
	const e = data.assumptions.enrollment_report.values, s = data.assumptions.enrollment_slides.values;
	return state.enrollment === 'slides' ? s : [e[0], e[1], e[2], (e[2] * s[3]) / s[2]];
}
/** Estimated positions cut by the end of year index y: the plan's, the player's, closures'. */
export const positionsCut = (data, state, result, y) =>
	B.planPositions(data, state)[y] + sum(Object.values(result.cuts.fte[y])) + sum(Object.values(result.closures.fte[y]));

const jobName = (data, j) => (j === 'central' ? 'central office staff' : j === 'police' ? 'school police' : data.jobs[j].label.toLowerCase());
const consolNow = (state) => state.consol ?? { policy: ['students', 'students', 'students'], save: [0, null, 0], skip: [] };
const withConsol = (state, y, fn) => edit(state, (s) => { s.consol = structuredClone(consolNow(state)); fn(s.consol); });
function closing(data, schools, state, y) {
	const year = planClosures(data, schools, state).years[y];
	return { ...summarize(data, schools, state, year.picks), total: year.total, max: year.max };
}
const closeText = (c) => `${int(c.campuses)} campuses close. ${int(c.students)} students move, ${c.miles.toFixed(1)} miles on average.`;

// --- The scenes ---------------------------------------------------------------------------

function cola(y) {
	const mon = ['JAN', String(2027 + y)];
	return {
		id: `cola${y}`, kind: 'choice', mon, y,
		title: y ? `The state's budget for ${fy(y)}` : 'Sacramento writes its budget',
		body: ({ data }) => {
			const A = data.assumptions;
			return y === 0 ? [
				`Most of LAUSD's money comes from the state, which usually raises it each year for the cost of living. The district's forecast counts on ${pct(A.cola.values[0])} for ${fy(0)}.`,
				`The state's Legislative Analyst estimates the formula calls for ${pct(A.lao_cola.value)}, and warns the state may only be able to pay for about three-quarters of that.`,
				'The board doesn\'t control this. Pick the future you want to test.'
			] : [
				`It's January again, and the Governor has a new budget. The district's forecast counts on a ${pct(A.cola.values[1])} cost-of-living increase for ${fy(y)}.${y === 2 ? ' The district hasn\'t published a figure for this year, so the game carries the last one forward.' : ''}`,
				'Nobody has published an estimate this far out. Pick the future you want to test.'
			];
		},
		options: ({ data }) => {
			const A = data.assumptions, base = A.cola.values[Math.min(y, 1)];
			const opt = (id, v, title, text) => ({ id, title, text, tag: pct(v), apply: (s) => edit(s, (n) => (n.revenue.cola[y] = +(v - base).toFixed(2))) });
			const part = A.lao_cola.value * A.lao_cola.share_funded;
			return y === 0 ? [
				opt('zero', 0, 'A bad year', 'The state has no money for an increase.'),
				opt('district', base, 'What the district assumes', 'The cautious figure in the forecast.'),
				opt('part', part, 'Three-quarters of the estimate', 'What the Legislative Analyst says ongoing state money might cover.'),
				opt('full', A.lao_cola.value, 'The full estimate', 'The state pays everything the formula calls for.')
			] : [
				opt('zero', 0, 'A bad year', 'The state has no money for an increase.'),
				opt('district', base, 'What the district assumes', 'The figure already in the forecast.'),
				opt('good', 5, 'A good year', 'A bigger increase than the forecast counts on.')
			];
		}
	};
}

function layoffs(y) {
	return {
		id: `layoffs${y}`, kind: 'choice', mon: ['MAR', String(2027 + y)], y,
		title: 'Layoff notices are due March 15',
		body: ({ data, state }) => {
			const plan = B.planLayoffs(data, { ...state, rif: state.rif.map((v, i) => (i === y ? true : v)) }, y);
			return [
				`State law says anyone who might be laid off for ${fy(y)} has to be told by March 15. Miss the date, and those jobs stay for another year.`,
				plan.amount > 0.5
					? `The district's plan counts on ${money(plan.amount)} a year of new cuts that need notices. That's about ${int(plan.positions)} positions. Some are vacant, so fewer people would lose jobs.`
					: `The district's plan has no new layoffs for ${fy(y)}. Any more are yours to add.`
			];
		},
		options: ({ data, schools, state }) => {
			const on = edit(state, (s) => { s.rif[y] = true; s.more[y] = 0; });
			const plan = B.planLayoffs(data, on, y);
			// The deepest cut also makes the plan's later layoffs now, so nothing is left for later.
			const later = y < 1 ? data.plan.filter((l) => l.auth === 'layoff').map((l) => [l, B.planAmounts(l, on)]).filter(([, v]) => v[1] > v[0]) : [];
			const early = edit(on, (s) => { for (const [l, v] of later) s.plan[l.id] = [v[1], v[1]]; });
			const pulled = sum(later.map(([, v]) => v[1] - v[0]));
			const max = B.maxMore(data, schools, early, y);
			const top = Object.entries(plan.jobs).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([j]) => jobName(data, j)).join(', ');
			const more = (id, v, title) => {
				const s = edit(id === 'max' ? early : on, (n) => (n.more[y] = v));
				const list = B.run(data, schools, s).cuts.list.filter((c) => c.auto && c.year === YEARS[y]);
				const n = sum(list.map((c) => c.applied)), teachers = list.find((c) => c.job === 'teachers')?.applied ?? 0;
				const ahead = id === 'max' ? B.planLayoffs(data, s, y) : plan;
				const extra = v + ahead.amount - plan.amount;
				return {
					id, title, tag: `${money(ahead.amount + v)} a year`, apply: () => s,
					text: `${plan.amount > 0.5 ? 'The plan, plus' : 'Cut'} ${money(extra)} a year${plan.amount > 0.5 ? ' more' : ''}: about ${int(n + ahead.positions - plan.positions)} ${plan.amount > 0.5 ? 'more ' : ''}positions, ${int(teachers)} of them teachers. That is ${id === 'max' ? 'as deep as' : 'half of what'} union contracts and staffing rules allow.${id === 'max' && pulled > 0.5 ? ` It includes the ${money(pulled)} of layoffs the plan had set for ${fy(y + 1)}, so there will be none left to make later.` : ''}`
				};
			};
			const out = [{
				id: 'none', title: plan.amount > 0.5 ? 'Send no notices' : 'No new layoffs', tag: plan.amount > 0.5 ? 'Nobody laid off' : 'No change',
				text: plan.amount > 0.5 ? `Nobody is laid off for ${fy(y)}. The plan loses ${money(plan.amount)} a year.` : 'Leave staffing where it is.',
				apply: () => edit(on, (s) => (s.rif[y] = plan.amount <= 0.5))
			}];
			if (plan.amount > 0.5) out.push({ id: 'plan', title: "Approve the district's plan", tag: `${money(plan.amount)} a year`, text: `About ${int(plan.positions)} positions. The largest groups: ${top}.`, apply: () => on });
			if (max >= 20) out.push(more('half', Math.round(B.maxMore(data, schools, on, y) / 2), 'Cut deeper'), more('max', max, 'Cut as deep as contracts allow'));
			return out;
		}
	};
}

function closures(y) {
	const TARGETS = [30, 60, 120];
	const room = (ctx) => closing(ctx.data, ctx.schools, withConsol(ctx.state, y, (c) => (c.save[y] = 0)), y).max;
	const fall = 2027 + y;
	return [{
		id: `close${y}`, kind: 'choice', mon: ['MAY', String(fall)], y,
		title: `Which schools open in fall ${fall}?`,
		skip: (ctx) => room(ctx) < TARGETS[0] - 5,
		body: ({ data }) => {
			const C = data.assumptions.capacity;
			return [
				y === 0
					? `LAUSD has room for far more students than it has: state reviewers counted ${int(C.seats)} seats for ${int(C.students)} students. Closing a campus saves its principal, office staff, custodians and utility bills. Teachers move with their students, so they save nothing.`
					: 'Another spring, another look at half-empty campuses. Closing one saves its principal, office staff, custodians and utility bills.',
				y === 0 ? "The district's plan counts on $30M a year from closures starting in 2028-29. It names no schools." : `Schools you close now are empty in fall ${fall}.`,
				'Schools already near full stay open, and nobody is sent more than two miles.'
			];
		},
		options: (ctx) => {
			const { data, schools, state } = ctx;
			const max = room(ctx);
			// Until the player closes a school, the plan's own closure dollars stay as they are.
			const planned = y === 1 ? consolOf(data, state).save[1] : 0;
			return [
				{
					id: 'none', title: 'Close none', tag: planned ? `Lose ${money(planned)} a year` : 'No change',
					text: `Every campus opens in fall ${fall}.${planned ? ` The ${money(planned)} a year the plan counts on from closures doesn't happen.` : ''}`,
					apply: () => (y === 0 && !state.consol ? state : withConsol(state, y, (c) => (c.save[y] = 0)))
				},
				...TARGETS.filter((t) => t <= max + 5).map((t) => {
					const s = withConsol(state, y, (c) => (c.save[y] = t));
					const c = closing(data, schools, s, y);
					return { id: `t${t}`, title: `Save about ${money(t)} a year`, tag: `${int(c.campuses)} campuses`, text: closeText(c), apply: () => s };
				})
			];
		}
	}, {
		id: `policy${y}`, kind: 'choice', mon: ['MAY', String(fall)], y,
		title: 'Which campuses go first?',
		skip: ({ state }) => !(state.consol?.save[y] > 0),
		body: () => ['The same savings can come from very different schools. Choose the rule for picking them.'],
		options: ({ data, schools, state }) => Object.entries(POLICIES).map(([id, p]) => {
			const s = withConsol(state, y, (c) => (c.policy[y] = id));
			const c = closing(data, schools, s, y);
			return { id, title: p.label, tag: `${int(c.campuses)} campuses`, text: `${closeText(c)} Saves ${money(c.total)} a year.`, apply: () => s };
		})
	}, {
		id: `leave${y}`, kind: 'choice', mon: ['MAY', String(fall)], y,
		title: 'Will those families stay?',
		skip: ({ state, picks }) => !(state.consol?.save[y] > 0) || [0, 1, 2].some((i) => i < y && picks[`leave${i}`]),
		body: ({ data }) => [
			'Students at a closed school get a seat at another LAUSD school nearby. Some families choose a charter, a private school or another district instead, and the state money for those students goes with them.',
			`Nobody publishes a rate for LAUSD. A Stanford study of California closures found that spending and revenue per student fell by about the same amount, $${data.assumptions.closure_study.per_pupil}. So this one is your guess.`
		],
		options: ({ state }) => [[0, 'Everyone stays', 'Every student shows up at the new school.'], [5, 'A few leave', 'One student in 20 leaves the district.'], [15, 'Many leave', 'About one student in seven leaves the district.']]
			.map(([v, title, text]) => ({ id: `p${v}`, title, text, tag: `${v}% leave`, apply: () => edit(state, (s) => (s.sites.leave = v)) }))
	}];
}

const adopt = (y) => ({ id: `adopt${y}`, kind: 'verdict', mon: ['JUN', String(2027 + y)], y, title: `The board adopts the ${fy(y)} budget` });
const count = (y) => ({ id: `count${y}`, kind: 'beat', mon: ['SEP', String(2027 + y)], y, title: y ? 'Another first day of school' : 'First day of school' });

export const SCENES = [
	{
		id: 'families', kind: 'choice', mon: ['DEC', '2026'], y: 0,
		title: 'First: will families keep coming?',
		body: ({ data }) => {
			const e = data.assumptions.enrollment_report.values, s = data.assumptions.enrollment_slides.values;
			return [
				`Money follows students. LAUSD has ${int(e[0])} this year, and fewer every year.`,
				`The budget assumes ${int(e[2])} students in 2028-29. The district's own newer forecast says ${int(s[2])}.`,
				'The board doesn\'t control this either. Pick the future you want to test.'
			];
		},
		options: ({ data, state }) => {
			const e = data.assumptions.enrollment_report.values, s = data.assumptions.enrollment_slides.values;
			return [
				{ id: 'budget', title: 'As the budget assumes', tag: `${int(e[2])} in 2028-29`, text: `${int(e[1])} students next fall, then ${int(e[2])}.`, apply: () => edit(state, (n) => (n.enrollment = 'report')) },
				{ id: 'newer', title: 'As the newer forecast says', tag: `${int(s[2])} in 2028-29`, text: `${int(s[1])} next fall, then ${int(s[2])}. Fewer students means fewer teachers right away. State money drops later, because the state pays on a three-year average.`, apply: () => edit(state, (n) => (n.enrollment = 'slides')) }
			];
		}
	},
	cola(0), layoffs(0), ...closures(0),
	{
		id: 'cra', kind: 'choice', mon: ['JUN', '2027'], y: 0,
		title: 'One more vote: the redevelopment money',
		body: ({ data }) => {
			const line = data.plan.find((l) => l.id === 'cra').amounts, f = data.cra_funds;
			return [
				`The plan pays for ${money(line[1])} of building maintenance in 2027-28 from a redevelopment fund. That frees up the same amount in the main budget.`,
				`It's one-time money, and the board hasn't voted on it. The district's own slides show the fund holding ${money(f.on_hand + f.per_year)} by then.`
			];
		},
		options: ({ data, state }) => {
			const line = data.plan.find((l) => l.id === 'cra').amounts, f = data.cra_funds, cash = f.on_hand + f.per_year;
			const set = (v) => () => edit(state, (s) => (v ? (s.plan.cra = v) : delete s.plan.cra));
			return [
				{ id: 'full', title: 'Use all of it', tag: money(line[1]), text: `Count on the full ${money(line[1])}, which is ${money(line[1] - cash)} more than the fund is forecast to hold.`, apply: set(null) },
				{ id: 'cash', title: 'Use what is there', tag: money(cash), text: `Count on ${money(cash)} in 2027-28 and ${money(f.per_year)} the year after.`, apply: set([cash, f.per_year]) },
				{ id: 'none', title: 'Leave it alone', tag: '$0', text: 'Keep the fund for buildings. The main budget pays for maintenance.', apply: set([0, 0]) }
			];
		}
	},
	adopt(0), count(0),
	{
		id: 'furlough', kind: 'choice', mon: ['OCT', '2027'], y: 1,
		title: 'At the bargaining table: unpaid days',
		body: ({ data }) => [
			`The plan counts on five unpaid days off for every employee in 2028-29. Each day saves ${money(data.assumptions.furlough_day.value)}.`,
			'The unions haven\'t agreed. They already said no for 2027-28.',
			'You choose the deal. Getting the other side to sign is the hard part, and the game can\'t tell you the odds.'
		],
		options: ({ data, state }) => {
			const W = data.assumptions.teacher_work_year, per = data.assumptions.furlough_day.value;
			return [...new Set([0, W.pupil_free, 5, 10])].map((d) => ({
				id: `d${d}`, title: d ? `${d === 5 ? 'Five' : d === 10 ? 'Ten' : d === 2 ? 'Two' : d} days${d === 5 ? ', as planned' : ''}` : 'No unpaid days', tag: d ? `${money(d * per)} a year` : 'No pay cut',
				text: !d ? `Pay stays whole. The plan loses ${money(5 * per)} a year.`
					: d <= W.pupil_free ? `Every employee takes ${d} unpaid days a year, starting in 2028-29. Teachers take the ${W.pupil_free} paid days they work without students, so no school days are lost.`
						: `Every employee takes ${d} unpaid days a year, starting in 2028-29. Teachers have only ${W.pupil_free} paid days without students, so you'll choose where the rest come from.`,
				// The district's plan assumes no school days are lost.
				apply: () => edit(state, (s) => { s.furlough.days = [0, d]; s.furlough.school = [0, 0]; })
			}));
		}
	},
	{
		id: 'schooldays', kind: 'choice', mon: ['OCT', '2027'], y: 1,
		title: 'Which days go unpaid?',
		skip: ({ data, state }) => !B.schoolDaysLost(data, state.furlough.days[1]),
		body: ({ data, state }) => {
			const W = data.assumptions.teacher_work_year, P = data.assumptions.day_penalty, Q = data.assumptions.day_penalty_175, d = state.furlough.days[1];
			return [
				`The teachers' contract pays for ${W.paid_days} work days: 180 school days and ${W.pupil_free} without students. It also pays for ${W.paid_holidays} holidays and other days off.`,
				`So ${d - W.pupil_free} of your ${d} unpaid days have to come from somewhere else. The district's plan doesn't say where.`,
				`California requires 180 school days. Each of the first ${P.max_days} days below that costs the district ${(100 * P.rate).toFixed(2)}% of its main state funding. Each day below 175 costs ${(100 * Q.rate).toFixed(2)}%, about twice as much.`
			];
		},
		options: ({ data, schools, state }) => {
			const W = data.assumptions.teacher_work_year, d = state.furlough.days[1], lost = B.schoolDaysLost(data, d);
			const short = edit(state, (s) => (s.furlough.school = [0, lost]));
			const penalty = -B.run(data, schools, short).effects.find((e) => e.id === 'penalty').d[1];
			return [
				{ id: 'holidays', title: 'Unpaid holidays', tag: 'School year stays 180 days', text: `The other ${d - W.pupil_free} days come out of paid holidays. Students lose no school days. This is what the plan's savings assume.`, apply: () => state },
				{
					id: 'school', title: 'A shorter school year', tag: `${money(penalty)} a year penalty`,
					text: `Schools close for ${lost} of the unpaid days, so the school year is ${180 - lost} days. The state takes back ${money(penalty)} a year. The ${d} unpaid days save ${money(d * data.assumptions.furlough_day.value)}.`,
					apply: () => short
				}
			];
		}
	},
	{
		id: 'premium', kind: 'choice', mon: ['OCT', '2027'], y: 1,
		title: 'At the bargaining table: health insurance',
		body: ({ data }) => [`The plan also counts on employees paying ${money(data.plan.find((l) => l.id === 'health').amounts[2])} a year more toward their health premiums, starting in 2028-29. That isn't agreed either.`],
		options: ({ data, state }) => {
			const v = data.plan.find((l) => l.id === 'health').amounts[2];
			return [
				{ id: 'no', title: 'The district keeps paying', tag: 'No change', text: `Employees pay what they pay now. The plan loses ${money(v)} a year.`, apply: () => edit(state, (s) => (s.plan.health = [0, 0])) },
				{ id: 'yes', title: 'Employees pay more, as planned', tag: `${money(v)} a year`, text: 'The unions agree to the higher share.', apply: () => edit(state, (s) => delete s.plan.health) }
			];
		}
	},
	{
		id: 'classsize', kind: 'choice', mon: ['OCT', '2027'], y: 1,
		title: 'At the bargaining table: class sizes',
		body: ({ data }) => {
			const c = data.class_size;
			return [
				`Class sizes are in the teachers' contract: ${c.k3} students a teacher through third grade, ${c.g46} in grades 4 to 8, about ${Math.round(c.g912)} in high school.`,
				'Bigger classes need fewer teachers. Changing the numbers means the union agrees to reopen its contract.'
			];
		},
		options: ({ data, schools, state }) => {
			const s = edit(state, (n) => { n.unlock = true; n.classSize = { k3: 2, g46: 2, g68: 2, g912: 2, year: 1 }; });
			const cut = B.run(data, schools, s).cuts.list.filter((c) => c.band);
			return [
				{ id: 'keep', title: 'Keep class sizes', tag: 'No change', text: 'The contract stands.', apply: () => edit(state, (n) => (n.classSize = B.newState().classSize)) },
				{ id: 'two', title: 'Two more students a class', tag: `${money(sum(cut.map((c) => c.saved)))} a year`, text: `In every grade, starting in 2028-29. About ${int(sum(cut.map((c) => c.applied)))} fewer teachers, newest first.`, apply: () => s }
			];
		}
	},
	cola(1), layoffs(1),
	{
		id: 'parcel', kind: 'choice', mon: ['APR', '2028'], y: 1,
		title: 'Ask the voters?',
		body: ({ data }) => {
			const P = data.assumptions.parcel_tax;
			return [
				`A parcel tax would bring in new money, and it takes two-thirds of voters. In 2019 LAUSD asked for ${P.cents} cents per square foot of building, about ${money(P.yield)} a year. ${P.yes_pct.toFixed(1)}% voted yes, well short.`,
				`This one isn't yours to decide. Put it on the ballot and you roll a ten-sided die. The tax passes only on a ${PARCEL_ROLL.need}.`
			];
		},
		options: ({ data, state, picks }) => {
			const P = data.assumptions.parcel_tax, roll = picks.parcelRoll, won = roll >= PARCEL_ROLL.need;
			return [
				{ id: 'no', title: "Don't ask", tag: 'No change', text: 'No tax goes on the ballot.', apply: () => edit(state, (s) => (s.revenue.parcel = 0)) },
				{
					id: 'ask', title: 'Put it on the ballot', roll: PARCEL_ROLL,
					tag: !roll ? `1 chance in 10 of ${money(P.yield)} a year` : won ? `Passed: ${money(P.yield)} a year` : 'Failed: no change',
					text: !roll ? `Roll the die. On a ${PARCEL_ROLL.need}, two-thirds of voters approve ${P.cents} cents per square foot, starting in 2028-29. Anything else and it fails.`
						: won ? `You rolled a ${roll}. Two-thirds of voters approve ${P.cents} cents per square foot, starting in 2028-29.`
							: `You rolled a ${roll}. The tax falls short of two-thirds, and nothing changes.`,
					apply: () => edit(state, (s) => (s.revenue.parcel = won ? P.cents : 0))
				}
			];
		}
	},
	...closures(1), adopt(1), count(1),
	cola(2), layoffs(2), ...closures(2), adopt(2)
];

/** The parcel tax is a die roll: ten sides, and only a ten passes. The odds are the story's
 * own. The roll is kept in `picks.parcelRoll`, so a replay gives the same result. */
export const PARCEL_ROLL = { sides: 10, need: 10 };

/** Play the picks in order. Returns the scenes reached, each with the state before and
 * after it, up to and including the first question without an answer. A game-over verdict
 * ends the run. */
export function trace(data, schools, picks) {
	const steps = [];
	let state = start();
	for (const scene of SCENES) {
		const ctx = { data, schools, state, picks };
		if (scene.skip?.(ctx)) continue;
		const step = { scene, before: state, after: state };
		// A question with one answer isn't a question.
		if (scene.kind === 'choice') { step.options = scene.options(ctx); if (step.options.length < 2) continue; }
		steps.push(step);
		if (scene.kind === 'verdict') {
			step.verdict = verdict(B.run(data, schools, state), scene.y);
			if (step.verdict === 'over') break;
		}
		if (scene.kind !== 'choice') continue;
		step.pick = step.options.find((o) => o.id === picks[scene.id]) ?? null;
		if (!step.pick) break;
		state = step.after = step.pick.apply(state);
	}
	return steps;
}

/** Things outside the board's control that the finished plan depends on. */
export function countsOn(data, state, result) {
	const A = data.assumptions, out = [];
	state.revenue.cola.forEach((v, y) => { if (v > 0.005) out.push(`The state paying a ${pct(A.cola.values[Math.min(y, 1)] + v)} cost-of-living increase in ${fy(y)}, more than the district assumes`); });
	const days = state.furlough.days[1], off = days - data.assumptions.teacher_work_year.pupil_free - state.furlough.school[1];
	if (days > 0) out.push(`Unions agreeing to ${days} unpaid days a year${off > 0 ? `, ${off} of them paid holidays` : ''}`);
	const health = data.plan.find((l) => l.id === 'health');
	if (B.planAmounts(health, state)[1] > 0) out.push(`Unions agreeing to pay ${money(B.planAmounts(health, state)[1])} a year more for health insurance`);
	if (Object.values(state.classSize).some((v, i) => i < 4 && v > 0)) out.push('The teachers union reopening its contract to raise class sizes');
	if (state.revenue.parcel > 0) out.push('Two-thirds of voters approving a parcel tax, which the story treats as a 1 in 10 chance');
	const cra = B.planAmounts(data.plan.find((l) => l.id === 'cra'), state);
	if (cra[0] > 0) out.push(`The board voting to spend ${money(cra[0])} of one-time redevelopment money${cra[0] > data.cra_funds.on_hand + data.cra_funds.per_year ? ', more than the fund is forecast to hold' : ''}`);
	if (state.enrollment === 'report') out.push("Enrollment matching the budget's forecast, which is higher than the district's newer one");
	if (result.closures.rows.length && !state.sites.leave) out.push('Every student from a closed school staying in LAUSD');
	return out;
}
