// "Is the district's forecast realistic?" Each row tests one assumption in the official
// projection. `apply` edits a state; the page measures the effect by running the engine.
import { restrictedGap, schoolDaysLost } from './engine.js';
import { money } from './format.js';

const setPlan = (s, id, v) => (v ? (s.plan[id] = v) : delete s.plan[id]);

export function checks(data) {
	const U = data.baseline.unrestricted;
	const R = data.baseline.restricted;
	const A = data.assumptions;
	const E = data.special_education;
	const F = data.transfer_forecasts.find((f) => f.year === 2027);
	const g = restrictedGap(data);
	const fall = data.fall_changes.restricted;
	const pct = (a) => Math.round((100 * (a[1] - a[0])) / a[0]);
	// Actual year-over-year changes since 2011-12, from the state's accounting files.
	const H = data.history;
	const fy = (y) => `${y - 1}-${String(y).slice(2)}`;
	const change = (k) => H.slice(1).map((h, i) => ({ y: h.year, p: (100 * (h[k] - H[i][k])) / H[i][k] }));
	const worst = (k) => change(k).reduce((a, b) => (b.p < a.p ? b : a));
	const past = H.at(-1), before = H.at(-3);
	const cra = data.cra_funds;
	const craLine = data.plan.find((l) => l.id === 'cra').amounts;
	const craCash28 = cra.on_hand + cra.per_year;
	return [
		{
			id: 'gap', lean: 'optimistic', title: `Restricted spending falls ${money(g.spending)} next year`,
			text: `This year it went the other way: the June budget said ${money(fall.expenditure[0])} and the December report says ${money(fall.expenditure[1])}, ${money(fall.expenditure[1] - fall.expenditure[0])} more. Restricted revenue and transfers also rose, by ${money(fall.revenue[1] - fall.revenue[0])}, so this year's increase was covered. Next year, ${money(g.ending)} of the drop matches grants and other revenue that end. The other ${money(g.unexplained)} needs real cuts. Since 2011-12, the largest one-year drop was ${Math.abs(worst('spending').p).toFixed(0)}%, in ${fy(worst('spending').y)}; next year's plan is ${Math.abs(pct(R.expenditure_total))}%. The switch assumes the $${Math.round(g.unexplained)}M in cuts doesn't happen.`,
			src: [['slides', '10'], ['report', '60'], ['sacs', '']],
			on: (s) => s.stress.gap, apply: (s, v) => (s.stress.gap = v)
		},
		{
			id: 'sped', lean: 'optimistic', title: `Special education transfers grow only ${((100 * (E.transfers[1] - E.transfers[0])) / E.transfers[0]).toFixed(1)}% next year`,
			text: `The cost of the program grew ${E.growth}% a year from ${fy(E.start_year)} to 2025-26, and faster lately. State aid for it is about flat, so the general fund pays for the growth. The district's forecasts have missed this before: in June 2025 it put 2026-27 transfers to all restricted programs at ${money(F.june2025)}, and now says ${money(F.latest)}. In September, state reviewers warned that the June 2026 figure might be too low. The game starts with our estimate on. You can change the growth rate above.`,
			src: [['report', '58'], ['fcmat', '29'], ['sacs', '']],
			on: (s) => s.sped.use, apply: (s, v) => (s.sped.use = v)
		},
		{
			id: 'enroll', lean: 'optimistic', title: `Enrollment is ${A.enrollment_report.values[2].toLocaleString()} in 2028-29`,
			text: `The district's own slides say ${A.enrollment_slides.values[2].toLocaleString()}. Funding falls slowly, because the state uses a three-year average. This counts the lost funding only. Cutting teaching positions as enrollment falls would more than make up for it through 2028-29. That choice is under Revenue.`,
			src: [['report', '62'], ['slides', '23']],
			on: (s) => s.enrollment === 'slides', apply: (s, v) => (s.enrollment = v ? 'slides' : 'report')
		},
		{
			id: 'attend', lean: 'optimistic', title: 'Attendance reaches 93%',
			text: 'The district now projects about 92.6% at the March count that sets funding.',
			src: [['slides', '24']],
			on: (s) => s.attendance <= -0.4, apply: (s, v) => (s.attendance = v ? -0.4 : 0)
		},
		{
			id: 'labor', lean: 'optimistic', title: 'Furlough days and health premiums save $225M in 2028-29',
			text: 'Unions have not agreed to either. The $100M once expected from them in 2027-28 was already removed. The switch takes both out.',
			src: [['slides', '21'], ['report', '12-13']],
			on: (s) => s.furlough.days[1] === 0 && s.plan.health?.[1] === 0,
			apply: (s, v) => { s.furlough.days = [s.furlough.days[0], v ? 0 : 5]; setPlan(s, 'health', v && [0, 0]); }
		},
		{
			id: 'schooldays', lean: 'optimistic', title: 'Five furlough days cost no school days',
			text: `The teachers' contract pays for ${A.teacher_work_year.paid_days} work days, and only ${A.teacher_work_year.pupil_free} of them are without students. The district hasn't said which days the furloughs would be. Past ${A.teacher_work_year.pupil_free} days, they either shorten the school year or come out of the ${A.teacher_work_year.paid_holidays} paid holidays and non-work days. A school year under 180 days costs ${(100 * A.day_penalty.rate).toFixed(2)}% of state formula funding per day, about ${money(A.day_penalty.rate * U.lcff[2])}, which is more than the ${money(A.furlough_day.value)} a furlough day saves. Below 175 days the rate about doubles. The switch counts every day past the first ${A.teacher_work_year.pupil_free} as a lost school day.`,
			src: [['utla', '36 of the PDF'], ['ec46208', ''], ['ec41420', ''], ['slides', '21']],
			on: (s) => s.furlough.days.every((d, i) => s.furlough.school[i] >= schoolDaysLost(data, d)),
			apply: (s, v) => (s.furlough.school = s.furlough.days.map((d) => (v ? schoolDaysLost(data, d) : 0)))
		},
		{
			id: 'cra', lean: 'optimistic', title: `Redevelopment money covers ${money(craLine[1])} of maintenance in 2027-28`,
			text: `The fund has ${money(cra.on_hand)} and takes in ${money(cra.per_year)} a year, which makes ${money(craCash28)} by the end of 2027-28. That is ${money(craLine[1] - craCash28)} short, and the board has not voted on it. The switch limits each year to the cash the slides show.`,
			src: [['slides', '21-22']],
			on: (s) => s.plan.cra?.[0] === craCash28 && s.plan.cra?.[1] === cra.per_year, apply: (s, v) => setPlan(s, 'cra', v && [craCash28, cra.per_year])
		},
		{
			id: 'cola', lean: 'cautious', title: `The 2027-28 cost-of-living increase is ${A.cola.values[0].toFixed(2)}%`,
			text: `The state's Legislative Analyst estimates ${A.lao_cola.value}%, and says ongoing state money might cover only about three-quarters of it. The switch uses three-quarters, or ${(A.lao_cola.value * A.lao_cola.share_funded).toFixed(2)}%.`,
			src: [['report', '16-17'], ['lao', '13 of the PDF']],
			on: (s) => Math.abs(s.revenue.cola[0] - (A.lao_cola.value * A.lao_cola.share_funded - A.cola.values[0])) < 0.006,
			apply: (s, v) => (s.revenue.cola = [v ? +(A.lao_cola.value * A.lao_cola.share_funded - A.cola.values[0]).toFixed(2) : 0, s.revenue.cola[1], s.revenue.cola[2]])
		},
		{
			id: 'fund17', title: `Unrestricted revenue is ${money(U.total_revenue[1])} in 2027-28`,
			text: `That includes ${money(data.baseline.fund17[0])} moved once from a reserve called Fund 17. Without it, that year's gap is ${money(U.total_expenditure[1] - U.total_revenue[1] + data.baseline.fund17[0])}, not ${money(U.total_expenditure[1] - U.total_revenue[1])}. The balance is the same either way, so there is nothing to switch.`,
			src: [['slides', '11-12'], ['report', '58']]
		},
		{
			id: 'benefits', title: `Restricted salaries fall ${Math.abs(pct(R.salaries))}% next year but benefits fall only ${Math.abs(pct(R.benefits))}%`,
			text: `A salary drop that size would be the largest since 2011-12. The next largest was ${Math.abs(worst('salaries').p).toFixed(0)}%, in ${fy(worst('salaries').y)}. The gap between salaries and benefits is not a warning by itself, because the two have often moved differently. The report doesn't list the jobs behind the drop, so the game puts no dollar figure on it.`,
			src: [['report', '60'], ['sacs', '']]
		}
	];
}
