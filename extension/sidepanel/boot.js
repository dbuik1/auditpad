/* Auditpad Scanner — first-paint boot. Loaded before the shared modules so
   that (1) the session storage read overlaps script parsing instead of
   waiting behind it, and (2) an explicit Light/Dark theme and the reading
   settings apply before first paint, so the panel never flashes the wrong
   theme or text size while it opens. sidepanel.js consumes the prefetched
   read on its first loadState() and falls back to its own storage read
   when this script is absent (the jsdom smokes) or the prefetch failed.
   The key list must match loadState()'s. */
(function () {
	'use strict';
	// Media queries measure rem at the browser's own text size, so a reading
	// text size would leave every rem breakpoint where it was. While one is
	// set, this writes a token on <html> for each breakpoint the panel is
	// narrower or shorter than at the chosen size, and the stylesheet asks
	// those tokens instead. The breakpoints are the ones the stylesheet names
	// in --reading-width-breakpoints and --reading-height-breakpoints.
	// Text at 175% of the standard 16px or more, from the panel's Text size,
	// the browser's own font size or both together, marks the root with
	// data-reading-large, and the header puts its secondary buttons behind
	// More so Scan this page stays in sight.
	var LARGE_TEXT_PX = 28;
	function syncReadingBreakpoints() {
		var root = document.documentElement;
		var style = getComputedStyle(root);
		var rem = parseFloat(style.fontSize) || 16;
		var large = rem >= LARGE_TEXT_PX;
		if (large !== root.hasAttribute('data-reading-large')) {
			if (large) root.setAttribute('data-reading-large', '');
			else root.removeAttribute('data-reading-large');
		}
		if (!root.hasAttribute('data-reading-size')) {
			root.removeAttribute('data-reading-max');
			root.removeAttribute('data-reading-max-height');
			return;
		}
		function tokens(property, extent) {
			return style.getPropertyValue(property).replace(/["']/g, '').trim().split(/\s+/)
				.filter(function (value) { return value && extent <= Number(value) * rem; })
				.join(' ');
		}
		var width = tokens('--reading-width-breakpoints', window.innerWidth);
		var height = tokens('--reading-height-breakpoints', window.innerHeight);
		if (root.getAttribute('data-reading-max') !== width) root.setAttribute('data-reading-max', width);
		if (root.getAttribute('data-reading-max-height') !== height) root.setAttribute('data-reading-max-height', height);
	}
	window.__scannerSyncReadingBreakpoints = syncReadingBreakpoints;
	window.addEventListener('resize', syncReadingBreakpoints);

	function applyReading(value) {
		if (!window.ReadingSettings) return;
		window.ReadingSettings.panel.apply(document.documentElement, value);
		syncReadingBreakpoints();
	}
	window.__scannerApplyReading = applyReading;

	// The reading module is the script after this one, so the stored value
	// can arrive before it runs. Script load events do not bubble but do pass
	// the capture phase, so the value waits for that module's load and is
	// applied before the remaining scripts parse.
	function applyReadingWhenLoaded(value) {
		if (window.ReadingSettings) {
			applyReading(value);
			return;
		}
		function onLoad() {
			if (!window.ReadingSettings) return;
			document.removeEventListener('load', onLoad, true);
			applyReading(value);
		}
		document.addEventListener('load', onLoad, true);
	}

	try {
		var read = chrome.storage.local.get(['session', 'scanState', 'autoDrive', 'theme', 'panelSettings', 'recording', 'sitemapSuggestion', 'questionPack', 'organisationPack', 'aiConfig', 'tutorialState']);
		window.__scannerBootStorage = read;
		read.then(function (stored) {
			if (stored && (stored.theme === 'light' || stored.theme === 'dark')) {
				document.documentElement.setAttribute('data-theme', stored.theme);
			}
			applyReadingWhenLoaded(stored && stored.panelSettings && stored.panelSettings.readingSettings);
		}).catch(function () { /* loadState() falls back to its own read */ });
	} catch (err) {
		window.__scannerBootStorage = null;
	}
})();
