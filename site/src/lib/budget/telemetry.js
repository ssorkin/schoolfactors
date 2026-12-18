// Anonymous play records for the story version. Each event is one request to /t on this
// site, which the web server answers with 204 and writes to a log. No cookies, no third
// party. The only identifier is a random id for one playthrough, made in the browser.
// Nothing is sent when the browser asks not to be tracked, in automated browsers, or
// off the live site.

const PATH = '/t';

/** A random id for one playthrough. */
export function gameId() {
	const a = new Uint8Array(6);
	crypto.getRandomValues(a);
	return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The query string for one event. Keys and values are kept short and plain. */
export function encode(game, event, fields = {}) {
	const q = new URLSearchParams({ v: '1', g: game, e: event });
	for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
	return q.toString();
}

function allowed() {
	if (typeof navigator === 'undefined' || typeof location === 'undefined') return false;
	if (navigator.webdriver) return false;
	if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl) return false;
	return location.hostname === 'schoolfactors.org';
}

/** Returns a `send(event, fields)` for one page visit. An identical event is sent once. */
export function recorder(getGame) {
	const sent = new Set();
	return (event, fields) => {
		const q = encode(getGame(), event, fields);
		if (sent.has(q) || !allowed()) return;
		sent.add(q);
		try { navigator.sendBeacon(`${PATH}?${q}`); } catch { /* never get in the player's way */ }
	};
}
