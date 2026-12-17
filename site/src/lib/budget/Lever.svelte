<script>
	import { AUTH } from './format.js';
	import { FY, YEARS } from './engine.js';
	/** One decision with a slider per year. `open` = year indexes the player can still change. */
	let {
		label, note = '', auth = null, tag = null, values, set, min = 0, max = 100, step = 1,
		fmt = (v) => v, years = [0, 1, 2], open = [0, 1, 2], district = null
	} = $props();
</script>

<div class="lever">
	<div class="head">
		<b>{label}</b>
		{#if auth}<span class="auth">{AUTH[auth]}</span>{/if}
		{#if tag}<span class="tag">{tag}</span>{/if}
	</div>
	{#if note}<p>{note}</p>{/if}
	<div class="years">
		{#each years as y}
			<label class:locked={!open.includes(y)}>
				<span class="yr">{FY[YEARS[y]]}</span>
				<input type="range" {min} {max} {step} value={values[y]} disabled={!open.includes(y)}
					aria-label="{label}, {FY[YEARS[y]]}" aria-valuetext={String(fmt(values[y]))}
					oninput={(e) => set(y, +e.currentTarget.value)} />
				<span class="val">{fmt(values[y])}</span>
				{#if district && Math.abs(district[y] - values[y]) > 1e-9}
					<button type="button" class="reset" disabled={!open.includes(y)} onclick={() => set(y, district[y])}>district: {fmt(district[y])}</button>
				{/if}
			</label>
		{/each}
	</div>
</div>

<style>
	.lever { border-top: 1px solid #e8e1d5; padding: 0.7rem 0; }
	.head { display: flex; flex-wrap: wrap; gap: 0.2rem 0.6rem; align-items: baseline; }
	.auth, .tag { font-size: 0.76rem; color: #6f6a61; }
	.tag::before, .auth::before { content: '· '; }
	p { margin: 0.1rem 0 0.35rem; font-size: 0.86rem; color: #52514e; max-width: 44rem; }
	.years { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 0.2rem 1.4rem; }
	label { display: grid; grid-template-columns: 3.9rem 1fr 4.6rem; align-items: center; gap: 0.5rem; font-size: 0.85rem; }
	.yr { color: #6f6a61; }
	.val { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
	input { width: 100%; min-width: 0; accent-color: #2a78d6; height: 1.8rem; }
	.locked { opacity: 0.5; }
	.reset { grid-column: 2 / 4; justify-self: end; font: inherit; font-size: 0.76rem; color: #1c5cab; background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; }
</style>
