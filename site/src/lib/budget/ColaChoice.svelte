<script>
	// What the state pays for 2027-28: the district's assumption, the full statutory increase,
	// or something between. Stored as points above the district's figure.
	import { money } from './format.js';
	let { data, game = $bindable(), effect = 0, disabled = false } = $props();
	const { cola, lao_cola: lao } = data.assumptions;
	const base = cola.values[0];
	const pts = (v) => +(v - base).toFixed(2);
	const FULL = pts(lao.value), PART = pts(lao.value * lao.share_funded);
	let now = $derived(game.revenue.cola[0]);
	let mode = $derived(Math.abs(now) < 0.005 ? 'district' : Math.abs(now - FULL) < 0.005 ? 'full' : 'between');
	const set = (v) => (game.revenue.cola[0] = v);
	const CHOICES = [['district', `District: ${base.toFixed(2)}%`, 0], ['between', 'In between', PART], ['full', `Full statutory: ${lao.value}%`, FULL]];
</script>

<div class="cola">
	<b>State cost-of-living increase for 2027-28</b>
	<div class="pick" role="group" aria-label="State cost-of-living increase for 2027-28">
		{#each CHOICES as [k, l, v]}<button type="button" class:on={mode === k} aria-pressed={mode === k} {disabled} onclick={() => mode !== k && set(v)}>{l}</button>{/each}
	</div>
	{#if mode === 'between'}
		<label><input type="range" min={Math.min(0, now)} max={Math.max(FULL, now)} step="0.01" value={now} {disabled} oninput={(e) => set(+(+e.currentTarget.value).toFixed(2))} aria-label="Cost-of-living increase, percent" aria-valuetext="{(base + now).toFixed(2)}%" /> {(base + now).toFixed(2)}%</label>
	{/if}
	<p>{#if mode === 'district'}This is what the district's forecast uses. The state's Legislative Analyst estimates {lao.value}%.{:else}{effect >= 0 ? 'Adds' : 'Takes away'} {money(Math.abs(effect))} by the end of 2028-29.{/if}
		{#if mode === 'full'}The analyst says ongoing state money might cover only about three-quarters of this.{:else if mode === 'between' && Math.abs(now - PART) < 0.005}This is three-quarters of the full {lao.value}%, the share the Legislative Analyst says ongoing state money might cover.{/if}
		{#if mode !== 'district'}The game doesn't add any pay raises that might follow.{/if}</p>
</div>

<style>
	.cola { margin: 0.8rem 0; max-width: 48rem; font-size: 0.93rem; }
	.pick { display: flex; flex-wrap: wrap; gap: 0.35rem; margin: 0.35rem 0; }
	button { font: inherit; font-size: 0.88rem; background: #fff; color: #52514e; border: 1px solid #d7cfc0; border-radius: 7px; padding: 0.35rem 0.8rem; cursor: pointer; }
	button.on { background: #f3e6dd; color: #8c3f1f; border-color: #b0552f; font-weight: 600; }
	button:disabled { opacity: 0.5; cursor: default; }
	label { display: flex; gap: 0.6rem; align-items: center; }
	input { flex: 0 1 18rem; min-width: 0; accent-color: #2a78d6; }
	p { margin: 0.2rem 0; color: #52514e; font-size: 0.88rem; }
</style>
