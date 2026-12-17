<script>
	import { money, int } from '$lib/budget/format.js';
	import { FY } from '$lib/budget/engine.js';
	let { data } = $props();
	const b = data.budget;
	const A = b.assumptions;
	const src = (id, page) => ({ ...b.sources[id], page });
	const U = b.baseline.unrestricted;
	const T = b.transfer_forecasts;
	const rows = [
		['Starting balances, 2026-27 to 2028-29', U.unassigned.map((v) => money(v)).join(', '), 'reported', src('report', '58')],
		['2029-30 balance', money(b.baseline.next_year.unassigned), 'reported', src('slides', 'slide 14')],
		['2029-30 effect of each choice', 'Ongoing choices repeat their 2028-29 amount. One-time choices stop.', 'derived', src('report', '11-13')],
		['2029-30 reserve requirement', `Held at the 2028-29 amount, ${money(b.baseline.standard[2])}`, 'derived', src('report', '57-61')],
		['Plan amounts and status', `Two stabilization plans, ${b.plan.length} lines`, 'reported', src('slides', 'slides 20-21')],
		['Positions by job, fund and school', 'One budget page per school. Every page adds up to its printed totals.', 'reported', src('school_budgets')],
		['Average cost per position', 'Budgeted dollars divided by positions', 'derived', src('school_budgets')],
		['Cost of laid-off teachers', `Lowest salary steps first. The first step costs ${Math.round(100 * b.teacher_steps.steps[0].ratio)}% of the average teacher, and the cost rises as cuts go deeper. Salary step stands in for seniority, though it also credits some outside experience. Headcounts are from 2024-25, when the schedule had eight education levels. The 2027-28 schedule has six, so levels are matched by position. Pay differs by about 8% across levels at the same step.`, 'derived', src('j90')],
		['Cost of laid-off administrators, counselors, librarians and office staff', 'Starts at the lowest step on the 2027-28 rate sheet and rises evenly with seniority, so the whole job still adds up to its budget. Jobs without one clear schedule use the average.', 'derived', src('budget_dev')],
		['Average cost of those who stay', "What is left of a job's payroll, divided by the people left. It rises as the newest go first. The plan's own layoffs are counted before yours.", 'derived', src('j90')],
		['Staff left', "Positions paid from unrestricted money in 2026-27, including SENI, BSAP and HEET, less the plan's cuts, your layoffs and closures.", 'derived', src('school_budgets')],
		['Central office cuts', `The district says ${int(A.central_two_year.positions)}+ positions over two years, about ${A.central_two_year.this_year} of them this year. The game reads that as about 600 cut for 2026-27, already in the projection, and 400 for 2027-28. No new ones are listed for 2028-29.`, 'reported', src('slides', 'slides 2 and 18')],
		['Central office positions left', 'At most: the 2025-26 central budget divided by the average position, less the 600. Some of that budget is not staff, so the true number is lower.', 'derived', src('may', '9')],
		['Where cuts land', 'SENI uses the amounts published for each school in 2026-27 and 2027-28. Other cuts are spread by the money or positions each school has now. The shading is smoothed over about a mile.', 'derived', src('budget_dev')],
		['Central office position', `$${int((A.central_position.savings / A.central_position.positions) * 1e6)}, from about 400 positions and $73.5M`, 'derived', src('slides', 'slide 18')],
		['Positions behind a layoff amount', 'You enter dollars. The game divides by the cost of a position, including benefits, and counts up from the newest employees.', 'derived', src('school_budgets')],
		["Positions in the plan's own layoffs", `The district publishes a count only for the central office. SENI and HEET cuts close what schools bought with that money in 2026-27: about ${Object.values(b.plan_positions.seni2).reduce((x, y) => x + y, 0).toFixed(1)} positions per $1M of SENI. The BSAP cut leaves out the attendance counselors, counselors, social workers and restorative justice teachers promised to BSAP schools in the 2026 teachers' agreement. The charter grant uses the SENI mix without teachers, because the district will now pay for those. Police uses the central office average. Vacant positions are included.`, 'derived', src('school_budgets')],
		['Norm position cuts', `Schools will need about 100 more students for each added assistant principal or office position. Counted from the staffing tables, that closes about ${Math.round(25 * Object.values(b.plan_positions.norm).reduce((x, y) => x + y, 0))} positions, worth about $9M of the $25M. The rest comes from items like substitutes and magnet coordinators, where the district gives no count, so the game shows no positions for it.`, 'derived', src('staffing')],
		['Staffing the contracts protect', "Class size averages, counselor ratios, a full-time nurse at every school, and a librarian at every secondary school library. The district pays for these outside SENI, so the game doesn't cut them as part of the plan.", 'reported', src('staffing')],
		['Positions added by new rules', `${b.required_positions.counseling[0]} counselors, from stricter ratios in July 2027 (400 students each in middle school, 335 in high school). The April 2026 agreement draft prints 275 for high school; the district's staffing tables and the union's summary use 335. Also about ${Math.round(b.required_positions.other_classified[0])} campus aides and community representatives, from $20M for supervision and the next phase of community representatives at schools with 200 or more students.`, 'derived', src('staffing')],
		["Staffing promised to BSAP schools", 'An attendance counselor or counselor, a social worker and a restorative justice teacher at Group 1 schools, and one counselor at Group 2 schools, through June 2028.', 'reported', src('utla')],
		['The cost-cut lever', "Starts at the new layoff savings in the district's plan for that year. Going lower takes the same share off each of the plan's layoff lines, for good. Going higher adds cuts in three steps: first a share of schools' overtime, supplies and contracts, then positions above what the staffing rules provide, last, jobs with no contract minimum we could find. Each job gives in proportion to what it can.", 'your setting', null],
		['Cuts that close no positions', `Schools spent ${Math.round(100 * b.plan_dollars.seni2.nonstaff)}% of SENI money on overtime, supplies, contracts and money not yet assigned. The plan's cut takes the same share. If schools cut those first instead, fewer jobs would close.`, 'derived', src('school_budgets')],
		['Overtime, supplies and contracts beyond the plan', `Schools' ordinary budgets hold $${Math.round(b.school_nonstaff.supplemental)}M of overtime, substitutes and extra hours, $${Math.round(b.school_nonstaff.materials)}M of supplies and $${Math.round(b.school_nonstaff.contracts)}M of contracts. The lever takes up to ${100 * b.staffing_rules.nonstaff_limit}% of it before any job. That limit is ours, because some of this money is required. Central contracts are a separate choice.`, 'derived', src('school_budgets')],
		['The norm cut', `The district says it saves $25M. The assistant principals and office staff we can count add up to about $${Math.round(25 * (1 - b.plan_dollars.norm.unexplained))}M. The table shows the rest as not explained, so more jobs may close than it lists.`, 'derived', src('staffing')],
		['Where the lever stops', `Teachers stop at what the class size formula gives districtwide: ${int(b.teaching.norm_teachers)} this fall, plus ${int(b.teaching.other_schools)} at continuation, independent study and similar schools. Counselors, nurses, librarians and transitional kindergarten aides stay at what standard staffing pays for in 2026-27. Both fall as enrollment falls. Every school keeps a principal.`, 'derived', src('staffing')],
		['Teachers the formula gives', `We ran the district's own staffing tables on each school's enrollment by grade. They give ${int(b.teaching.norm_teachers)} teachers this fall, against the district's 16,078. Next year's forecast gives ${int(b.teaching.norm_teachers_next)}.`, 'derived', src('budget_dev')],
		['Teachers above the formula', `Schools budgeted ${int(b.teaching.budgeted)} teachers and coaches from unrestricted money. About ${int(b.teaching.fall_drop)} of those followed students who didn't arrive this fall. After those and the other schools, about ${int(b.teaching.budgeted - b.teaching.norm_teachers - b.teaching.other_schools - b.teaching.fall_drop)} are above the formula. The budgets don't say what they teach, and some may be required by rules we haven't found.`, 'derived', src('school_budgets')],
		['Jobs gone with falling enrollment', "The formula's loss per student, times the enrollment drop in the district's budget report. With the slides' lower enrollment and the staffing option on, the drop is larger. The district's pay forecast falls in both years and a state review says it adjusts staffing to enrollment, so we count these savings as already in the forecast. The report doesn't list them separately.", 'derived', src('report', '62, 64')],
		['Jobs with no contract minimum we could find', `Office staff, custodians, coordinators, campus aides, teacher assistants and the central office lose at most ${100 * b.staffing_rules.open_job_limit}% of standard staffing beyond the plan. That limit is ours. We have not read the full contracts for classified staff or administrators, so there may be limits we missed.`, 'derived', null],
		['Breaking the contracts', 'A checkbox opens cuts by job, school or region, larger classes, the board vote and the rest of the Black Student Achievement Plan. The game does not check whether unions would agree or whether the cut is legal.', 'your setting', null],
		["Board vote on the plan's layoffs", 'If the board rejects the notices, none of the new savings from those lines count that year. The district says the same in its June 2026 budget slides.', 'reported', src('june', 'slide 39')],
		['School budget per student on the map', "Money assigned to the school itself in 2026-27, from every funding source, divided by fall 2026 students. It leaves out central costs and the cafeteria. The later year takes out only the cuts in the game.", 'derived', src('school_budgets')],
		['Special education at each school', "The special education column of the school's budget: mostly teachers and aides. Across all schools it is 21% of school budgets. It leaves out services run centrally, so it is not the full cost. The district's accounts show $2.24B of special education spending in 2024-25, against $1.45B in the 2026-27 school budgets.", 'derived', src('school_budgets')],
		['Reported spending per student', "What LAUSD reported to the state for 2024-25: spending tied to the school, plus a share of central costs. The central share is $5,006 to $5,030 at every school. Districts choose how to divide it.", 'reported', { title: 'CDE per-pupil expenditure data', url: 'https://www.cde.ca.gov/fg/ac/es/essappedata.asp' }],
		['What central costs include', "Costs not tied to one school. State examples: transportation, food services, building operations, support for teachers and students, and general administration.", 'reported', { title: 'CDE presentation, February 2020', url: 'https://www.cde.ca.gov/fg/ac/ac/documents/essappeappwebinar022020.pdf', page: 'slide 9' }],
		["Central costs, our estimate for each school", `LAUSD's reported central total for these schools, $${(b.central.pool / 1000).toFixed(2)}B, divided in proportion to 2024-25 spending outside school budgets: general administration $${b.central.sizes.admin}M and teacher support $${b.central.sizes.support}M (by students), building operations $${b.central.sizes.buildings}M (by seats), regular busing $${b.central.sizes.busing}M (by magnet students), and special education busing and support $${b.central.sizes.sped_busing + b.central.sizes.sped_support}M (by special education budget). Those add to $${(Object.values(b.central.sizes).reduce((x, y) => x + y, 0) / 1000).toFixed(2)}B, so each is scaled down by the same share. Which costs are in the central total, and that regular busing mostly serves magnets, are our assumptions.`, 'derived', src('sacs')],
		['Most that could be overhead', "General administration (functions 7000 to 7999) was $764M of 2024-25 General Fund spending on staff, supplies and services, or about $1,900 for each of the 406,717 students in the state's file. LAUSD does not say how much of it is in the central share.", 'derived', src('sacs')],
		['Test scores on the map', 'Average state test (CAASPP) scale score minus the state average for the same grade, weighted by students tested. The small chart shows each year on record, with a break where a year has no results.', 'derived', { title: 'SchoolFactors data', url: '/data' }],
		['Special education transfers, district', `Total transfers to restricted programs, less the maintenance transfer (3% of spending): ${b.special_education.transfers.map((v) => money(v)).join(', ')} for 2026-27 to 2028-29. For 2029-30 the game repeats the last increase.`, 'derived', src('report', '58')],
		['Special education transfers, ours', `The program cost ${money(b.special_education.start)} in 2018-19 and ${money(b.special_education.y2026)} in 2025-26, or ${b.special_education.growth}% a year. We grow this year's estimated cost of ${money(b.special_education.y2027)} at that rate and hold state aid flat, because its yearly increase is about offset by falling attendance. Growth was faster in the last three years, and slower over the longer run since 2011-12.`, 'derived', src('sacs')],
		['How past forecasts did', `Transfers to all restricted programs in 2025-26: forecast at ${money(T[0].june2025)} in June 2025, actually ${money(T[0].latest)}. In 2026-27: forecast at ${money(T[1].june2025)} in June 2025 and ${money(T[1].march2026)} in March 2026, now ${money(T[1].latest)}.`, 'reported', src('adopted')],
		['Other restricted programs', 'We use the district\'s figures. Restricted spending falls $730M next year, and ending grants explain about $656M of that. A switch in the game assumes the rest continues at the general fund\'s expense.', 'derived', src('report', '60')],
		['Furlough day', money(A.furlough_day.value), 'reported', src('slides', 'slide 21')],
		['Furlough split by employee group', 'By share of unrestricted salaries', 'derived', src('report', '58')],
		['Penalty for days below 180', '0.56% of formula funding per day, up to five days', 'derived', src('ec46208')],
		['Formula funding and attendance', 'The state uses the greatest of this year, last year or a three-year average. While enrollment falls, that is the three-year average. Affiliated charters use the current year.', 'derived', src('report', '14-17')],
		['Cost-of-living increase', `Applies to formula funding after the attendance drop the district projects, except a ${money(A.lcff_fixed.tiig)} grant (TIIG) that gets no increase. That grant and ${money(A.lcff_fixed.transport)} of bus funding don't change with attendance.`, 'derived', src('adopted', '46 of the PDF')],
		['Full statutory cost-of-living increase', `The Legislative Analyst estimates ${A.lao_cola.value}% for 2027-28, and says ongoing state money could cover roughly three-quarters of it. We found no estimate for later years, so those stay at the district's 3.09%. The increase also applies to state special education aid.`, 'reported', src('lao', '13 of the PDF')],
		['Funded attendance in 2029-30', 'Falls about 2%, by moving the three-year average forward one year. The district publishes no figure.', 'derived', src('report', '62')],
		['Check: one point of attendance', 'The game gives about $21M in 2027-28 and $42M in 2028-29 for non-charter schools. The district says $21M and $41M.', 'derived', src('report', '11')],
		['Teaching cost per student', `$${int(b.teaching.cost_per_student)} on unrestricted funds`, 'derived', src('school_budgets')],
		['Which campuses close', 'Each policy puts campuses in order. The game goes down the list until it reaches the savings you set, so a higher target only adds campuses. The order uses what each closure would save on its own. The district has named no schools, so these lists are ours.', 'derived', src('budget_dev')],
		['Where students go when a campus closes', 'The nearest school that serves their grades, is within 2 miles in a straight line and has enough empty seats by its 2022 count. If no single school has room, students split between two of the nearest four. Real boundaries and safe walking routes would change this.', 'derived', "LAUSD capacity file (2022) and the state's public schools directory"],
		['What a closure saves', "The principal, office, counseling and aide positions the closed school's size calls for, less what the receiving schools gain under the same tables, plus a nurse, a librarian, 75% of custodians and 75% of utilities. A Stanford study found no drop in principals or other staff after California closures from 2011 to 2019, so treat this as the most a closure is likely to save.", 'derived', src('budget_dev')],
		['Schools that share a campus', '54 schools sit on 19 shared campuses, such as Helen Bernstein High and STEM Academy at Bernstein High. We grouped schools with the same street address, plus the six RFK Community Schools, which use three. The game closes a shared campus as a unit. Utilities and custodians are saved only once every school there has left. About 30 sites also host a school the game leaves out, mostly independent charters, so those buildings stay open and save no utilities or custodians.', 'derived', "LAUSD location file (2023-24) and the state's public schools directory"],
		['Staffing tables for closures', 'Principals, office staff, counselors and campus aides by enrollment', 'reported', src('budget_dev')],
		['School enrollment, 2027-28', `${int(b.teaching.enrollment_2028)} across 712 schools, down from ${int(b.teaching.enrollment_2027)} this fall. Held flat after that.`, 'reported', src('budget_dev')],
		['Utilities per school', `${money(A.utilities.value)} spread by number of seats. Offices use some of it, so this is a little high.`, 'derived', src('report', '15')],
		['Parcel tax', '16 cents per square foot for $500M, scaled up or down', 'derived', src('measure_ee')],
		['Departures, moving costs, bus costs, lease income, empty-building costs, attrition', 'Not published by the district', 'your setting', null]
	];
	const conflicts = [
		'Enrollment: the budget report uses 363,211 and 351,022. The slides from the same meeting use 355,941 and 340,280. The game starts from the report.',
		`Seats: the per-school file the game uses (2022) totals about 469,000. A 2026 state fiscal review counted ${int(A.capacity.seats)}, using a different measure, and found ${A.capacity.under_60} campuses at or below 60% full. By that count, schools are emptier than shown here.`,
		'This year\'s cost-of-living increase: one table in the report says 1.04% and its text says 4.31%. The game does not change 2026-27, so neither is used.',
		'Redevelopment money: the plan uses $299M in 2027-28, but the slides show $264M available by the end of that year.'
	];
</script>

<svelte:head><title>LAUSD budget game: sources and method — SchoolFactors</title></svelte:head>
<p><a href="/lausd/budget">← Back to the game</a></p>
<h2>Sources and method</h2>
<p>The game starts from the district's First Interim report of December 15, 2026. It changes one assumption from the start: special education costs grow faster than the district expects. Turn that off and change nothing else, and you get the district's own balances. Each choice adds or subtracts dollars from there.</p>
<p>The legal test compares available reserves with 1% of General Fund spending. Available reserves are the unassigned balance, the required reserve, and whatever is left in Fund 17. Missing the test this year or next year is rated Negative, and missing it in the year after is Qualified (<a href={b.sources.ec42131.url}>Education Code 42131</a>).</p>

<h3>Numbers and where they come from</h3>
<p><b>Reported</b> is printed in the source. <b>Derived</b> is arithmetic on reported numbers. <b>Your setting</b> has no published figure.</p>
<div class="scroll"><table>
	<thead><tr><th>What</th><th>Value or rule</th><th>Type</th><th>Source</th></tr></thead>
	<tbody>{#each rows as [a, v, t, s]}<tr><th scope="row">{a}</th><td>{v}</td><td>{t}</td><td>{#if s}<a href={s.url}>{s.title}</a>{s.page ? `, ${/slide/.test(s.page) ? '' : 'p. '}${s.page}` : ''}{:else}—{/if}</td></tr>{/each}</tbody>
</table></div>

<h3>Where the sources disagree</h3>
<ul>{#each conflicts as c}<li>{c}</li>{/each}</ul>

<h3>Rules the game follows</h3>
<ul>
	<li>Preliminary layoff notices are due March 15 (<a href={b.sources.ec44949.url}>44949</a>) and final ones before May 15, newest employees first (<a href={b.sources.ec44955.url}>44955</a>). If funding per student rises less than 2%, the law allows layoffs until August 15 (<a href={b.sources.ec44955_5.url}>44955.5</a>).</li>
	<li>Proceeds from selling a school site go to buildings or major maintenance (<a href={b.sources.ec17462.url}>17462</a>), so the game leaves them out.</li>
	<li>The state's closure review applies to districts with a state loan, trustee or administrator (<a href={b.sources.ec41329.url}>41329</a>). The Attorney General recommends it for every district.</li>
</ul>

<h3>What the game leaves out</h3>
<ul>
	<li>Effects on learning, safety, approval or strikes. There is no measured basis here for putting a number on them.</li>
	<li>How families choose. Students go where you send them, and the departure rate is yours to set.</li>
	<li>Which schools lose people in a districtwide layoff. Schools with more new teachers would lose more, and the map doesn't show that.</li>
	<li>Unemployment costs and severance after layoffs, and any limits on cutting special education spending.</li>
	<li>Changes to 2026-27. That year's budget is already being spent.</li>
	<li>Any detail behind the district's 2029-30 figure. It published only the balance and an enrollment forecast.</li>
</ul>
<h3>Every source</h3>
<ul>{#each Object.values(b.sources) as s}<li><a href={s.url}>{s.title}</a></li>{/each}</ul>
<p>{FY[2028]} position counts use 2026-27 school budgets, because 2027-28 school budgets are not posted yet.</p>

<style>
	p, li { max-width: 48rem; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; font-size: 0.87rem; }
	th, td { text-align: left; vertical-align: top; padding: 0.4rem 0.9rem 0.4rem 0; border-bottom: 1px solid #f0eadf; font-weight: 500; }
	td { font-weight: 400; }
</style>
