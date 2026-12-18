import test from 'node:test';
import assert from 'node:assert/strict';
import { gameId, encode, recorder } from '../src/lib/budget/telemetry.js';

test('a game id is twelve hex characters and changes each time', () => {
	assert.match(gameId(), /^[0-9a-f]{12}$/);
	assert.notEqual(gameId(), gameId());
});

test('an event is a short query string, and empty fields are left out', () => {
	assert.equal(encode('abc', 'pick', { s: 'parcel', o: 'ask', roll: 7 }), 'v=1&g=abc&e=pick&s=parcel&o=ask&roll=7');
	assert.equal(encode('abc', 'pick', { s: 'cola0', o: 'full', roll: undefined }), 'v=1&g=abc&e=pick&s=cola0&o=full');
});

test('nothing is sent off the live site, in automated browsers, or when asked not to track', () => {
	const calls = [];
	const set = (nav, host) => {
		Object.defineProperty(globalThis, 'navigator', { value: { sendBeacon: (u) => calls.push(u), ...nav }, configurable: true });
		Object.defineProperty(globalThis, 'location', { value: { hostname: host }, configurable: true });
	};
	set({}, 'localhost'); recorder(() => 'g')('open');
	set({ webdriver: true }, 'schoolfactors.org'); recorder(() => 'g')('open');
	set({ doNotTrack: '1' }, 'schoolfactors.org'); recorder(() => 'g')('open');
	set({ globalPrivacyControl: true }, 'schoolfactors.org'); recorder(() => 'g')('open');
	assert.deepEqual(calls, []);
	set({}, 'schoolfactors.org');
	const send = recorder(() => 'g');
	send('open'); send('open'); send('pick', { s: 'cra', o: 'full' });
	assert.deepEqual(calls, ['/t?v=1&g=g&e=open', '/t?v=1&g=g&e=pick&s=cra&o=full']);
});
