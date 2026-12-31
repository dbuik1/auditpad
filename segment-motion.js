/* Short movements that answer a direct press. The selected control owns its
   marker, and only a direct choice can start a glide, so restoring a view
   or replacing a group always paints it in place. */
(() => {
	'use strict';
	if (!window.ResizeObserver || !Element.prototype.getAnimations) return;

	const playing = new WeakMap();

	// One short movement. The class goes when it ends, so drawing the same
	// thing again paints it in place.
	function play(item, name) {
		if (!item || ReadingSettings.motionReduced(window)) return;
		const turn = {};
		playing.set(item, turn);
		item.classList.remove(name);
		void item.offsetWidth;
		item.classList.add(name);
		const clear = () => {
			if (playing.get(item) === turn) item.classList.remove(name);
		};
		const running = item.getAnimations({ subtree: true })
			.filter(animation => String(animation.animationName).startsWith('touch-'));
		Promise.allSettled(running.map(animation => animation.finished)).then(clear);
	}
	window.FettleMotion = { play };

	// What a disclosure opens arrives only after a direct press. A panel drawn
	// open again stays still.
	document.addEventListener('click', event => {
		const control = event.target.closest?.('summary, button[aria-expanded="false"][aria-controls]:not([aria-haspopup])');
		if (!control) return;
		const panel = control.matches('summary') ? control.parentElement
			: document.getElementById(control.getAttribute('aria-controls'));
		if (!panel || panel.matches('.menu, [role="menu"]')) return;
		const shown = () => (panel.matches('details') ? panel.open : panel.getClientRects().length > 0);
		if (shown()) return;
		requestAnimationFrame(() => {
			if (panel.isConnected && shown()) play(panel, 'is-appearing');
		});
	}, true);

	const tracks = '.mode-switcher, .view-switcher, .answer-group, .palette-options';
	const chosen = ':scope > [aria-selected="true"], :scope > :is(.answer-option, .palette-option):has(input:checked)';
	let pending;
	let stop;

	// Layout dimensions exclude the temporary scale of a pressed control.
	function geometry(item) {
		return { left: item.offsetLeft, width: item.offsetWidth, top: item.offsetTop, height: item.offsetHeight };
	}

	function remember(event) {
		const track = event.target.closest?.(tracks);
		pending = track && { track, from: track.querySelector(chosen) };
	}

	function follow(event) {
		const track = event.target.closest?.(tracks);
		if (!track) return;
		// A radio is already checked by the time click fires. Tabs change in
		// their click handler, after the capture phase.
		if (event.type === 'click' && event.target.closest('[role="tab"]')) remember(event);
		if (pending?.track !== track) return;
		const { from } = pending;
		pending = null;
		stop?.();
		stop = null;
		if (!from || ReadingSettings.motionReduced(window)) return;
		const frame = requestAnimationFrame(() => {
			stop = null;
			if (!track.isConnected || from.parentElement !== track) return;
			const to = track.querySelector(chosen);
			if (!to || from === to) return;
			const start = geometry(from);
			const end = geometry(to);
			if (!start.width || !end.width || Array.from(track.children).some(item =>
				item.offsetWidth && (item.offsetParent !== to.offsetParent || item.offsetTop !== end.top))) return;

			to.style.setProperty('--segment-offset', (start.left - end.left) + 'px');
			to.style.setProperty('--segment-ratio', start.width / end.width);
			to.classList.add('is-gliding');
			const resize = new ResizeObserver(() => {
				const now = geometry(to);
				if (now.width !== end.width || now.left !== end.left || now.height !== end.height
					|| from.offsetWidth !== start.width || from.offsetLeft !== start.left
					|| from.offsetTop !== now.top) clear();
			});
			function clear() {
				resize.disconnect();
				if (stop !== clear) return;
				to.classList.remove('is-gliding');
				to.style.removeProperty('--segment-offset');
				to.style.removeProperty('--segment-ratio');
				stop = null;
			}
			resize.observe(track);
			resize.observe(from);
			resize.observe(to);
			stop = clear;
			const glide = to.getAnimations({ subtree: true }).find(animation => animation.animationName === 'segment-glide');
			if (glide) glide.finished.then(clear, clear);
			else clear();
		});
		stop = () => cancelAnimationFrame(frame);
	}

	document.addEventListener('pointerdown', remember, true);
	document.addEventListener('keydown', event => {
		if (!/^(Arrow(Up|Down|Left|Right)|Home|End|Enter| )$/.test(event.key)) return;
		remember(event);
		if (event.target.closest?.('.view-tab')) follow(event);
	}, true);
	document.addEventListener('click', follow, true);
	document.addEventListener('input', event => {
		if (event.target.matches?.('input[type="radio"]')) follow(event);
	}, true);
})();
