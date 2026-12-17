export const AUTH = {
	board: 'Board vote',
	bargaining: 'Needs union agreement',
	layoff: 'Needs layoff notices',
	state: 'State or federal decision',
	voters: 'Needs two-thirds of voters',
	none: 'Not a decision'
};
const n0 = (v) => Math.round(Math.abs(v)).toLocaleString('en-US');
/** $ millions → "$718M", "−$1.30B". */
export function money(v, sign = false) {
	if (v == null) return '—';
	const lead = v < -0.05 ? '−' : sign && v > 0.05 ? '+' : '';
	const a = Math.abs(v);
	if (a >= 999.5) return `${lead}$${(a / 1000).toFixed(2)}B`;
	return `${lead}$${a < 9.95 && a >= 0.05 ? a.toFixed(1) : n0(a)}M`;
}
export const int = (v) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));
export const pct = (v, d = 0) => (v == null ? '—' : `${v.toFixed(d)}%`);
export const LEVELS = { e: 'Elementary', m: 'Middle', h: 'High', span: 'Span (K-12 or 6-12)' };
