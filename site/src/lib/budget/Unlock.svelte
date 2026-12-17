<script>
	// The lock on choices that can break a contract. Locking again clears them.
	import { setUnlock } from './engine.js';
	let { data, game = $bindable(), disabled = false } = $props();
	const toggle = (on) => Object.assign(game, setUnlock(data, $state.snapshot(game), on));
</script>

<label><input type="checkbox" checked={game.unlock} {disabled} onchange={(e) => toggle(e.currentTarget.checked)} /> <span><b>Let me break the contracts</b><small>{game.unlock ? 'Turning this off clears the choices it opened.' : 'Opens cuts by job, school or region, larger classes, and deeper program cuts. Unions would have to agree to many of these, and some could break state law.'}</small></span></label>

<style>
	label { display: flex; gap: 0.5rem; align-items: flex-start; margin: 0.8rem 0; padding: 0.6rem 0.8rem; border: 1px solid #e0d5c3; border-radius: 8px; background: #fdfaf4; max-width: 46rem; font-size: 0.93rem; }
	input { margin-top: 0.25rem; }
	small { display: block; color: #6f6a61; font-size: 0.82rem; }
</style>
