<script>
	import { onMount } from 'svelte';
	import 'leaflet/dist/leaflet.css';
	import { int, LEVELS } from './format.js';
	/** One point per site. Click to add or remove a closure. Lines run to the receiving site. */
	let { sites, shown, rows, after, ontoggle, focus = null } = $props();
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
	function draw() {
		if (!layer) return;
		layer.clearLayers();
		const byId = new Map(sites.flatMap((c) => c.members.map((s) => [s.id, c])));
		const closing = new Map(rows.map((r) => [r.id, r]));
		for (const r of rows) for (const [id] of r.to) L.polyline([byId.get(r.id).ll, byId.get(id).ll], { color: '#211d18', weight: 1.5, interactive: false }).addTo(layer);
		const z = Math.max(0, map.getZoom() - 10);
		const order = (s) => (s.members.some((m) => closing.has(m.id)) ? 2 : s.members.some((m) => after.has(m.id)) ? 1 : 0);
		const visible = new Set(shown.map((s) => s.key));
		for (const s of sites.filter((s) => visible.has(s.key) || order(s)).sort((a, b) => order(a) - order(b))) {
			const k = order(s);
			const full = s.seats ? Math.round((100 * s.members.reduce((t, m) => t + (after.get(m.id)?.students ?? m.enr28), 0)) / s.seats) : null;
			const mk = L.circleMarker(s.ll, { radius: (k ? 6 : 4) + z * 1.2, color: '#fff', weight: 1.5, fillOpacity: 0.95, fillColor: ['#a39c90', '#2a78d6', '#b0552f'][k] });
			const tip = document.createElement('div');
			const b = document.createElement('b');
			b.textContent = s.name;
			tip.append(b, document.createElement('br'));
			if (s.members.length > 1) for (const m of s.members) tip.append(`${m.name} (${int(m.enr28)})`, document.createElement('br'));
			tip.append(`${[...new Set(s.members.map((m) => LEVELS[m.level]))].join(', ')} · ${int(s.enr28)} students · ${full == null ? 'capacity unknown' : `${full}% full${k === 1 ? ' after closures' : ''}`}`, document.createElement('br'), k === 2 ? 'Closing. Click to keep open.' : k === 1 ? 'Receiving students' : 'Click to close');
			mk.bindTooltip(tip).on('click', () => ontoggle(s.members[0].id)).addTo(layer);
		}
	}
	$effect(() => { sites; shown; rows; after; if (ready) draw(); });
	$effect(() => { if (ready && focus) map.setView(focus, 14); });
</script>

<div class="legend"><span><i style="background:#a39c90"></i>Open</span><span><i style="background:#b0552f"></i>Closing</span><span><i style="background:#2a78d6"></i>Receiving</span></div>
<div class="map" bind:this={el}></div>

<style>
	.map { height: min(60vh, 520px); border: 1px solid #e8e1d5; border-radius: 10px; isolation: isolate; }
	.legend { display: flex; gap: 1rem; font-size: 0.82rem; margin-bottom: 0.3rem; }
	i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 0.35rem; }
</style>
