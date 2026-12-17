import { dataUrl } from '$lib/data.js';

// budget.json is small (~20KB) and inlined; budget_schools.json is fetched client-side.
export async function load({ fetch }) {
	const res = await fetch(dataUrl('/data/lausd/budget.json'));
	return { budget: res.ok ? await res.json() : null };
}
