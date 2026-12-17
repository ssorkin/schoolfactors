<script>
	import { onMount } from 'svelte';
	import 'leaflet/dist/leaflet.css';
	import { int, LEVELS } from './format.js';
	/** One point per site, with lines to the schools that take its students. Click a closing
	 * campus to skip it, or a skipped one to put it back. */
	let { sites, picks, earlier = [], skip = [], after, ontoggle, focus = null } = $props();
	let el, L, map, layer;
	let ready = $state(false);
	onMount(() => {
		let gone = false;
		import('leaflet').then((mod) => {
			if (gone) return;
			L = mod.default;
			map = L.map(el, { preferCanvas: true }).setView([34.02, -118.4], 10);
			L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
			layer = L.layerGroup().addTo(map);
			map.on('zoomend', draw);
			el._leafletMap = map; // test hook, as in DistrictMap
			ready = true;
		});
		return () => { gone = true; map?.remove(); };
	});
	const COLOR = { open: '#a39c90', to: '#2a78d6', skip: '#fff', before: '#6f6a61', pick: '#b0552f' };
	function draw() {
		if (!layer) return;
		layer.clearLayers();
		const at = new Map(sites.flatMap((g) => g.members.map((s) => [s.id, g])));
		const kind = new Map(sites.map((g) => [g.key, g.members.some((m) => after.has(m.id)) ? 'to' : 'open']));
		for (const k of skip) kind.set(k, 'skip');
		for (const p of earlier) kind.set(p.site.key, 'before');
		for (const p of picks) kind.set(p.site.key, 'pick');
		for (const p of picks) for (const c of p.list) for (const [id] of c.to) L.polyline([p.site.ll, at.get(id).ll], { color: '#211d18', weight: 1.5, interactive: false }).addTo(layer);
		const z = Math.max(0, map.getZoom() - 10);
		const order = Object.keys(COLOR);
		for (const g of [...sites].sort((a, b) => order.indexOf(kind.get(a.key)) - order.indexOf(kind.get(b.key)))) {
			const k = kind.get(g.key);
			const full = g.seats ? Math.round((100 * g.members.reduce((t, m) => t + (after.get(m.id)?.students ?? m.enr28), 0)) / g.seats) : null;
			const mk = L.circleMarker(g.ll, { radius: (k === 'open' ? 3.5 : 6) + z * 1.2, color: k === 'skip' ? '#b0552f' : '#fff', weight: k === 'skip' ? 2 : 1.5, fillOpacity: 0.95, fillColor: COLOR[k] });
			const tip = document.createElement('div');
			const b = document.createElement('b');
			b.textContent = g.name;
			tip.append(b, document.createElement('br'));
			if (g.members.length > 1) for (const m of g.members) tip.append(`${m.name} (${int(m.enr28)})`, document.createElement('br'));
			tip.append(`${[...new Set(g.members.map((m) => LEVELS[m.level]))].join(', ')} · ${int(g.enr28)} students · ${full == null ? 'capacity unknown' : `${full}% full${k === 'to' ? ' after closures' : ''}`}`);
			const say = { to: 'Takes students', skip: 'Skipped. Click to put back.', before: 'Closed in an earlier year', pick: 'Closing. Click to skip.' }[k];
			if (say) tip.append(document.createElement('br'), say);
			mk.bindTooltip(tip).on('click', () => ontoggle(g.key)).addTo(layer);
		}
	}
	$effect(() => { sites; picks; earlier; skip; after; if (ready) draw(); });
	$effect(() => { if (ready && focus) map.setView(focus, 14); });
</script>

<div class="legend"><span><i style="background:#b0552f"></i>Closing</span><span><i style="background:#2a78d6"></i>Takes students</span>{#if skip.length}<span><i style="border:2px solid #b0552f"></i>Skipped</span>{/if}{#if earlier.length}<span><i style="background:#6f6a61"></i>Closed earlier</span>{/if}<span><i style="background:#a39c90"></i>Open</span></div>
<div class="map" bind:this={el}></div>

<style>
	.map { height: min(60vh, 520px); border: 1px solid #e8e1d5; border-radius: 10px; isolation: isolate; }
	.legend { display: flex; flex-wrap: wrap; gap: 0.2rem 1rem; font-size: 0.82rem; margin-bottom: 0.3rem; }
	i { box-sizing: border-box; display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 0.35rem; }
	.legend span { white-space: nowrap; }
</style>
