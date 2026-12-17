<script>
	/** Number box that reports every keystroke but never rewrites what you're typing. */
	let { value, live, done = () => {}, label, step = 1, disabled = false } = $props();
	let el = $state();
	$effect(() => { const v = value; if (el && document.activeElement !== el) el.value = v; });
	const read = () => (el.validity.badInput ? null : Math.max(0, +el.value || 0));
</script>

<input bind:this={el} type="number" min="0" {step} {disabled} aria-label={label}
	oninput={() => { const v = read(); if (v != null) live(v); }}
	onchange={() => { done(read() ?? 0); queueMicrotask(() => (el.value = value)); }}
	onblur={() => (el.value = value)} />

<style>
	input { font: inherit; width: 4.6rem; text-align: right; padding: 0.15rem 0.3rem; }
</style>
