/* Smoke test — the Contrast eyedropper helper (assisted evidence).

   Two halves:
   1. The pure measurement logic in shared/contrast.js — hex round-tripping,
      known-value ratios, the alpha-aware parse that refuses a half
      transparent colour, the two AA threshold lines, the ratio formatting
      that must never round a measurement over a threshold, and the evidence
      sentence prefilled into a logged finding.
   2. The panel card itself, driven in jsdom twice: once with
      window.EyeDropper stubbed (the Chromium case — both slots render from
      the start, picks accumulate, typed colours parse, the ratio and
      thresholds appear, Swap exchanges the slots, Copy writes the evidence
      line, Clear resets, and a preset opens a form carrying the measurement)
      and once with the API absent (the fields still work; the Pick buttons
      are replaced by the card's note).

   The picker's three rejection names each mean something different, so the
   stub rejects with real DOMExceptions and each branch is checked
   separately: AbortError (cancelled), NotAllowedError (activation spent),
   OperationError (the picker could not open on this system).

   Run: node extension/tests/smoke_contrast_eyedropper.js   (needs jsdom) */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const ScannerContrast = require(path.join(ROOT, 'shared', 'contrast.js'));
const ScannerHelpers = require(path.join(ROOT, 'shared', 'helpers.js'));

let failures = 0;
function check(label, condition) {
	if (condition) {
		console.log(`PASS: ${label}`);
	} else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

// ---- 1. Pure measurement logic ----

check('toHex renders lowercase #rrggbb with padded channels',
	ScannerContrast.toHex({ r: 0, g: 17, b: 255 }) === '#0011ff');
check('toHex clamps out-of-range channels rather than emitting bad hex',
	ScannerContrast.toHex({ r: -5, g: 300, b: 127.6 }) === '#00ff80');

// Known pairs. Black on white is exactly 21:1; #767676 on white is the
// canonical 4.5:1 boundary grey; #a5a5a5 on white sits well below it.
const blackOnWhite = ScannerContrast.measureEyedropper('#000000', '#ffffff');
check('black on white measures 21:1 with both hex values carried',
	!!blackOnWhite && blackOnWhite.ratio === 21
	&& blackOnWhite.fgHex === '#000000' && blackOnWhite.bgHex === '#ffffff');
const boundaryGrey = ScannerContrast.measureEyedropper('#767676', '#ffffff');
check('#767676 on white measures the 4.54:1 boundary grey',
	!!boundaryGrey && boundaryGrey.ratio.toFixed(2) === '4.54');
const paleGrey = ScannerContrast.measureEyedropper('#a5a5a5', '#ffffff');
check('#a5a5a5 on white measures 2.46:1 – below both thresholds',
	!!paleGrey && ScannerContrast.formatEyedropperRatio(paleGrey.ratio) === '2.46');
check('the measurement is the same whichever pick came first',
	ScannerContrast.measureEyedropper('#ffffff', '#767676').ratio === boundaryGrey.ratio);
check('white on white measures 1:1', ScannerContrast.measureEyedropper('#ffffff', '#ffffff').ratio === 1);

// A half-finished or unreadable pick has nothing to measure and never guesses.
check('a missing background pick measures nothing', ScannerContrast.measureEyedropper('#000000', null) === null);
check('a missing text pick measures nothing', ScannerContrast.measureEyedropper(null, '#ffffff') === null);
check('two missing picks measure nothing', ScannerContrast.measureEyedropper(null, null) === null);
check('an unreadable colour measures nothing', ScannerContrast.measureEyedropper('not-a-colour', '#ffffff') === null);
check('the eyedropper accepts the rgb() form as well as hex',
	ScannerContrast.measureEyedropper('rgb(0, 0, 0)', 'rgb(255, 255, 255)').ratio === 21);

// ---- Alpha: a colour typed by hand can carry transparency ----

check('the alpha-aware parse carries alpha 1 for an opaque colour',
	JSON.stringify(ScannerContrast.parseColorWithAlpha('#000000')) === JSON.stringify({ r: 0, g: 0, b: 0, a: 1 }));
check('the alpha-aware parse reads the rgba() alpha channel',
	ScannerContrast.parseColorWithAlpha('rgba(0, 0, 0, 0.5)').a === 0.5);
check('the alpha-aware parse reads an eight-digit hex alpha channel',
	Math.round(ScannerContrast.parseColorWithAlpha('#00000080').a * 100) === 50);
check('the alpha-aware parse resolves the transparent keyword to alpha 0',
	ScannerContrast.parseColorWithAlpha('transparent').a === 0);
check('the alpha-aware parse refuses a value that is not a colour',
	ScannerContrast.parseColorWithAlpha('not-a-colour') === null
	&& ScannerContrast.parseColorWithAlpha('') === null
	&& ScannerContrast.parseColorWithAlpha(null) === null);

check('a half-transparent colour is flagged as carrying transparency',
	ScannerContrast.hasPartialAlpha('rgba(0, 0, 0, 0.5)') === true
	&& ScannerContrast.hasPartialAlpha('#00000080') === true
	&& ScannerContrast.hasPartialAlpha('rgb(0 0 0 / 0.25)') === true);
check('a fully transparent colour is flagged too',
	ScannerContrast.hasPartialAlpha('transparent') === true
	&& ScannerContrast.hasPartialAlpha('rgba(0, 0, 0, 0)') === true);
check('an opaque colour is not flagged, whatever form it arrives in',
	ScannerContrast.hasPartialAlpha('#000000') === false
	&& ScannerContrast.hasPartialAlpha('#000') === false
	&& ScannerContrast.hasPartialAlpha('rgb(0, 0, 0)') === false
	&& ScannerContrast.hasPartialAlpha('rgba(0, 0, 0, 1)') === false);
check('an unreadable value is not flagged as transparent',
	ScannerContrast.hasPartialAlpha('not-a-colour') === false && ScannerContrast.hasPartialAlpha('') === false);

check('a percentage alpha is a share of one, so half is flagged and all is not',
	ScannerContrast.hasPartialAlpha('rgb(0 0 0 / 50%)') === true
	&& ScannerContrast.hasPartialAlpha('rgba(0, 0, 0, 100%)') === false);
check('a percentage channel is a share of 255',
	ScannerContrast.measureEyedropper('rgb(100%, 100%, 100%)', '#000').ratio === 21);
check('a colour with a part that is no number is refused, not guessed',
	['rgba(0, 0, 0, abc)', 'rgb(1x, 2, 3)', 'rgb(1, 2, 3, 1, 1)'].every(value => ScannerContrast.parseColorWithAlpha(value) === null));

// The opaque parse the measurement uses is unchanged by the alpha rewrite.
check('the opaque parse still drops a fully transparent colour and keeps the rest',
	ScannerContrast.parseCssColor('transparent') === null
	&& ScannerContrast.parseCssColor('rgba(1, 2, 3, 0)') === null
	&& ScannerContrast.parseCssColor('#11223300') === null
	&& JSON.stringify(ScannerContrast.parseCssColor('#0011ff')) === JSON.stringify({ r: 0, g: 17, b: 255 })
	&& JSON.stringify(ScannerContrast.parseCssColor('rgb(0 17 255 / 0.5)')) === JSON.stringify({ r: 0, g: 17, b: 255 }));

// ---- Threshold lines: both AA thresholds, always, in a fixed order ----

check('both AA thresholds are reported, 4.5 before 3',
	JSON.stringify(ScannerContrast.EYEDROPPER_THRESHOLDS.map(t => t.value)) === JSON.stringify([4.5, 3]));
check('only the two AA thresholds are reported – no AAA line',
	ScannerContrast.EYEDROPPER_THRESHOLDS.length === 2
	&& ScannerContrast.eyedropperThresholdLines(21).length === 2
	&& !ScannerContrast.eyedropperThresholdLines(21).some(l => /\b7:1|AAA\b/.test(l.text)));

// The large-text label carries the size boundary, derived from the same
// constants the canvas sampler measures against rather than restated.
const LARGE_LABEL = ScannerContrast.EYEDROPPER_THRESHOLDS[1].label;
check('the 3:1 label states the large-text size boundary from the shared constants',
	ScannerContrast.LARGE_TEXT_PX === 24 && ScannerContrast.LARGE_BOLD_PX === 18.66
	&& LARGE_LABEL.includes(`${ScannerContrast.LARGE_TEXT_PX} px`)
	&& LARGE_LABEL.includes(`${ScannerContrast.LARGE_BOLD_PX} px`));

// A threshold line names its ratio and its threshold's label.
const namesThreshold = (line, index) => {
	const threshold = ScannerContrast.EYEDROPPER_THRESHOLDS[index];
	return line.text.includes(`${threshold.value}:1`) && line.text.includes(threshold.label);
};

const lines21 = ScannerContrast.eyedropperThresholdLines(21);
check('a 21:1 ratio meets both thresholds in words',
	lines21.length === 2 && lines21.every(l => l.met === true)
	&& lines21.every(namesThreshold));

const lines32 = ScannerContrast.eyedropperThresholdLines(3.2);
check('a 3.2:1 ratio is below the normal-text minimum and meets the 3:1 minimum',
	lines32[0].met === false && namesThreshold(lines32[0], 0)
	&& lines32[1].met === true && namesThreshold(lines32[1], 1)
	&& lines32[0].text !== lines21[0].text && lines32[1].text === lines21[1].text);

const lines28 = ScannerContrast.eyedropperThresholdLines(2.8);
check('a 2.8:1 ratio is below both thresholds in words',
	lines28.every(l => l.met === false)
	&& namesThreshold(lines28[1], 1) && lines28[1].text !== lines21[1].text);
check('the met and unmet lines name the same minimum in the same order',
	ScannerContrast.EYEDROPPER_THRESHOLDS.every((t, i) => {
		const met = ScannerContrast.eyedropperThresholdLines(21)[i];
		const below = ScannerContrast.eyedropperThresholdLines(1)[i];
		return namesThreshold(met, i) && namesThreshold(below, i) && met.text !== below.text;
	}));

check('a ratio exactly on a threshold meets it',
	ScannerContrast.eyedropperThresholdLines(4.5)[0].met === true
	&& ScannerContrast.eyedropperThresholdLines(3)[1].met === true);
check('no threshold line states a verdict on the page',
	[21, 4.5, 3.2, 2.8, 1].every(r => ScannerContrast.eyedropperThresholdLines(r)
		.every(l => !/\bpage\b|\bpass(es)?\b/i.test(l.text))));

// ---- Ratio formatting: rounding must never cross a threshold ----

check('a measurement keeps up to two decimal places and cuts below the threshold',
	ScannerContrast.formatEyedropperRatio(3.24) === '3.24'
	&& ScannerContrast.formatEyedropperRatio(2.3) === '2.3'
	&& ScannerContrast.formatEyedropperRatio(4.499) === '4.49'
	&& ScannerContrast.formatEyedropperRatio(21) === '21');
check('a ratio just under 4.5 shows two decimals rather than rounding onto the threshold',
	ScannerContrast.formatEyedropperRatio(4.48) === '4.48');
check('a ratio just under 3 shows two decimals rather than rounding onto the threshold',
	ScannerContrast.formatEyedropperRatio(2.96) === '2.96');
check('a ratio on a threshold drops trailing zeroes',
	ScannerContrast.formatEyedropperRatio(4.5) === '4.5' && ScannerContrast.formatEyedropperRatio(3) === '3');
check('a ratio just above a threshold keeps both digits',
	ScannerContrast.formatEyedropperRatio(4.52) === '4.52');
// The displayed number and the threshold lines beside it must never disagree.
check('the displayed ratio never reads as meeting a threshold the lines call unmet',
	[4.44, 4.48, 4.499, 4.5, 4.52, 2.95, 2.96, 2.999, 3, 3.04].every(ratio => {
		const shown = Number(ScannerContrast.formatEyedropperRatio(ratio));
		return ScannerContrast.eyedropperThresholdLines(ratio)
			.every(line => line.met === (shown >= line.value));
	}));

// ---- Evidence sentence ----

const paleGreyEvidence = ScannerContrast.eyedropperEvidenceLine(paleGrey);
check('the evidence sentence names both colours and the ratio',
	paleGreyEvidence.includes('#a5a5a5') && paleGreyEvidence.includes('#ffffff')
	&& paleGreyEvidence.includes('2.46:1'));
check('the evidence sentence claims no threshold and no outcome',
	!/4\.5|3:1 |fails|meets/i.test(ScannerContrast.eyedropperEvidenceLine(paleGrey)));
check('there is no evidence sentence without a measurement',
	ScannerContrast.eyedropperEvidenceLine(null) === '' && ScannerContrast.eyedropperEvidenceLine({}) === '');

// ---- Preset shape and criterion mapping ----

const helper = ScannerHelpers.helperById('contrastEyedropper');
check('the helper is in HELPER_ORDER so it renders a card',
	ScannerHelpers.HELPER_ORDER.includes('contrastEyedropper'));
check('the helper card is badged with 1.4.3 and 1.4.11',
	JSON.stringify(helper.wcag) === JSON.stringify(['1.4.3', '1.4.11']));
check('presetFor resolves both presets and refuses an unknown one',
	!!ScannerHelpers.presetFor('contrastEyedropper', 'text-contrast-low')
	&& !!ScannerHelpers.presetFor('contrastEyedropper', 'nontext-contrast-low')
	&& ScannerHelpers.presetFor('contrastEyedropper', 'nope') === null);

// ---- 2. The panel card, with and without window.EyeDropper ----

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
// The panel's shared modules, in the order sidepanel.html loads them: the
// page's own script list is the load-order contract.
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);

/* Boot the real panel in jsdom behind the smallest chrome.* stub it needs.
   `eyeDropper` is the stub constructor to install as window.EyeDropper, or
   null to boot a browser that has no picker at all. */
function bootPanel(eyeDropper) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, {
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		virtualConsole,
		url: 'chrome-extension://smoke/sidepanel/sidepanel.html',
	});
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	if (eyeDropper) window.EyeDropper = eyeDropper;
	const sent = [];
	const storageData = {};
	window.chrome = {
		storage: {
			local: {
				get: keys => {
					const out = {};
					(Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in storageData) out[k] = storageData[k]; });
					return Promise.resolve(out);
				},
				set: obj => { Object.keys(obj).forEach(k => { storageData[k] = obj[k]; }); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storageData[k]; }); return Promise.resolve(); },
			},
			onChanged: { addListener() {} },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			sendMessage: message => {
				sent.push(message);
				if (message && message.type === 'scanner:get-page-tab') {
					return Promise.resolve({ ok: true, tab: { url: 'https://example.test/', title: 'Example' } });
				}
				if (message && message.type === 'scanner:helper-log-finding') {
					return Promise.resolve({ ok: true, screenshotCaptured: true });
				}
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		windows: { onFocusChanged: { addListener() {} } },
	};
	SHARED.forEach(file => {
		window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
	});
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
	return { window, sent };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/* A scripted picker. Each queue entry is either a colour string the pick
   resolves with, or a DOMException the pick rejects with — real
   DOMExceptions, so `err.name` carries the meaning the panel branches on
   (an Error whose message happens to read "AbortError" has name "Error"). */
function makeEyeDropperStub(queue) {
	return function EyeDropperStub() {
		return {
			open() {
				const next = queue.shift();
				if (typeof next === 'string') return Promise.resolve({ sRGBHex: next });
				return Promise.reject(next || new DOMException('The user cancelled the selection.', 'AbortError'));
			},
		};
	};
}

(async () => {
	// ---- 2a. Chromium: the API is present ----
	const picks = ['#a5a5a5', '#ffffff'];
	const { window, sent } = bootPanel(makeEyeDropperStub(picks));
	await tick();
	const document = window.document;
	const card = document.querySelector('#helper-contrastEyedropper');
	const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
	const results = () => card.querySelector('[data-role="helper-results"]');
	const statusEl = () => card.querySelector('[data-role="helper-status"]');
	const status = () => statusEl().textContent;
	const statusIsError = () => statusEl().classList.contains('is-error');
	const ratioShown = () => {
		const ratio = results().querySelector('.contrast-ratio');
		return ratio ? ratio.textContent : '';
	};
	const ScannerContent = window.ScannerContent;
	const field = role => card.querySelector(`input[data-eyedrop-field="${role}"]`);
	const slotState = role => card.querySelector(`[data-role="slot-state-${role}"]`).textContent.trim();
	const pickBtn = role => card.querySelector(`button[data-helper-act="eyedrop-${role}"]`);
	const typeInto = (role, value, settle) => {
		const input = field(role);
		input.value = value;
		input.dispatchEvent(new window.Event('input', { bubbles: true }));
		if (settle) input.dispatchEvent(new window.Event('change', { bubbles: true }));
	};

	check('the eyedropper renders its own helper card', !!card);
	check('the card is badged with both contrast criteria',
		/1\.4\.3/.test(card.textContent) && /1\.4\.11/.test(card.textContent));

	// The picker is keyboard-operable on the largest platforms. How to
	// operate it is the tutorial's to teach, and the keys are named again in
	// the status line at the moment the picker opens; the card itself keeps
	// only the non-text advice and never claims a pointer is required.
	check('the card no longer claims picking needs a pointer',
		!/mouse or other pointer/i.test(card.textContent));
	check('the card carries no picker operating instructions',
		!/arrow keys move|Escape cancels|type or paste a value/i.test(card.textContent));
	const eyedropperStep = window.ScannerTutorial.CHAPTERS
		.reduce((all, chapter) => all.concat(chapter.steps), [])
		.find(step => step.id === 'eyedropper');
	check('the tutorial teaches the picker keys',
		!!eyedropperStep
		&& eyedropperStep.keys.map(k => k.key).join(',') === 'Arrow keys,Shift+arrow,Enter,Space,Escape');

	// Both slots render before anything is picked.
	check('both colour slots render before any pick',
		!!field('fg') && !!field('bg') && !!pickBtn('fg') && !!pickBtn('bg'));
	// The empty slot's stated value, as rendered before any pick.
	const emptySlotState = slotState('fg');
	check('the empty tool says to choose both colours and leaves both fields empty',
		results().textContent.includes(ScannerContent.text('contrast.both'))
		&& !field('fg').value && !field('bg').value);
	check('each field carries a visible label',
		!!card.querySelector('label[for="eyedrop-field-fg"]') && !!card.querySelector('label[for="eyedrop-field-bg"]'));
	check('each field points at its own stated value for its description',
		field('fg').getAttribute('aria-describedby') === 'eyedrop-state-fg'
		&& field('bg').getAttribute('aria-describedby') === 'eyedrop-state-bg');
	const firstPickLabel = pickBtn('fg').getAttribute('aria-label');
	check('the two picks are separate explicit controls',
		pickBtn('fg') !== pickBtn('bg') && firstPickLabel !== ''
		&& firstPickLabel !== pickBtn('bg').getAttribute('aria-label'));
	const swapBtn = () => card.querySelector('button[data-helper-act="eyedrop-swap"]');
	const resetBtn = () => card.querySelector('button[data-helper-act="eyedrop-reset"]');
	check('a reset control clears both picks', !!resetBtn());
	const measurementActions = () => results().querySelector('[data-role="eyedrop-actions"]');
	check('measurement actions are hidden while both fields are empty', measurementActions().hidden);
	check('nothing is measured before a colour is set',
		!/Contrast /.test(results().textContent));

	// First pick: the slot fills, its field carries the value, and focus lands
	// on the other slot's Pick button so the second gesture is one press away.
	const statusBeforePick = status();
	click(pickBtn('fg'));
	// The status shown while the picker is open, before the pick lands.
	const pickingStatus = status();
	check('the status line changes as the picker opens',
		pickingStatus !== '' && pickingStatus !== statusBeforePick && !statusIsError());
	await tick(); await tick();
	check('the pick writes its hex into the slot field', field('fg').value === '#a5a5a5');
	check('the filled slot offers a re-pick',
		!pickBtn('fg').disabled && pickBtn('fg').getAttribute('aria-label') === firstPickLabel);
	check('the tool points to the background slot after the first pick',
		results().textContent.includes(ScannerContent.text('contrast.needBackground')) && !field('bg').value);
	check('one colour alone shows no ratio', !/Contrast /.test(results().textContent));
	check('the live region names the colour',
		/#a5a5a5/.test(status()) && status() !== pickingStatus);
	check('focus moves to the empty slot\u2019s Pick button', document.activeElement === pickBtn('bg'));
	check('measurement actions stay hidden with one colour', measurementActions().hidden);

	// Second pick: the ratio and both threshold lines.
	click(pickBtn('bg'));
	await tick(); await tick();
	const measured = results().textContent;
	check('both colours reveal the measurement actions', !measurementActions().hidden);
	check('both colours appear in their labelled fields',
		field('fg').value === '#a5a5a5' && field('bg').value === '#ffffff');
	check('the ratio renders as text', ratioShown().includes('2.46:1'));
	const paleGreyLines = ScannerContrast.eyedropperThresholdLines(paleGrey.ratio);
	check('the panel gives three distinct fail readings at the applicable thresholds',
		results().querySelectorAll('.contrast-result [data-met="false"]').length === 3
		&& [['contrast.normal', 4.5], ['contrast.large', 3], ['contrast.control', 3]].every(([label, ratio]) =>
			measured.includes(ScannerContent.text(label, { ratio }))));
	const sample = results().querySelector('.contrast-sample');
	check('the sample uses the failing pair without adding unreadable text to the accessibility tree',
		sample.getAttribute('aria-hidden') === 'true' && sample.style.color === 'rgb(165, 165, 165)'
		&& sample.style.backgroundColor === 'rgb(255, 255, 255)');
	check('the live region announces the ratio and both thresholds',
		status().includes('2.46:1') && paleGreyLines.every(line => status().includes(line.text)));
	check('both slots filled returns focus to the button just pressed', document.activeElement === pickBtn('bg'));

	// Swatches carry the colour as well as the text, and never instead of it.
	const swatches = results().querySelectorAll('.contrast-swatch');
	check('each colour has a swatch beside its hex value', swatches.length === 2);
	check('the swatches are filled from the picked colours',
		swatches[0].style.backgroundColor !== '' && swatches[1].style.backgroundColor !== '');
	check('every swatch is accompanied by its hex value in its labelled field',
		Array.from(swatches).every(s => /#[0-9a-f]{6}/.test(s.parentElement.querySelector('input').value)));

	// The measurement can be copied out of the card.
	const copied = [];
	window.navigator.clipboard = { writeText: text => { copied.push(text); return Promise.resolve(); } };
	click(card.querySelector('button[data-helper-act="eyedrop-copy"]'));
	await tick(); await tick();
	check('copying writes the evidence line a finding starts with',
		copied.length === 1 && copied[0] === paleGreyEvidence);
	const copiedStatus = status();
	check('a copy confirms in the card status',
		copiedStatus !== '' && !statusIsError() && !copiedStatus.includes(paleGreyLines[0].text));
	window.navigator.clipboard = { writeText: () => Promise.reject(new Error('denied')) };
	click(card.querySelector('button[data-helper-act="eyedrop-copy"]'));
	await tick(); await tick();
	check('a refused copy says so and names the fallback',
		statusIsError() && status() !== '' && status() !== copiedStatus);

	// Swap exchanges the two slots; the ratio is symmetric, the labels are not.
	click(swapBtn());
	await tick();
	check('the swap exchanges the two colours',
		field('fg').value === '#ffffff' && field('bg').value === '#a5a5a5');
	check('the swap leaves the ratio unchanged', ratioShown().includes('2.46:1'));
	check('the swap says what happened', !statusIsError() && status().includes('2.46:1'));
	click(swapBtn());
	await tick();
	check('swapping back restores the original slots',
		field('fg').value === '#a5a5a5' && field('bg').value === '#ffffff');

	// The fields are first-class inputs, not a read-out of the picks.
	typeInto('bg', 'rgb(0, 0, 0)', true);
	check('a typed rgb() value is parsed into the slot',
		!field('bg').hasAttribute('aria-invalid') && results().querySelector('.contrast-sample').style.backgroundColor === 'rgb(0, 0, 0)');
	check('a typed value feeds the measurement', ratioShown().includes('8.52:1'));
	typeInto('bg', '#FFF', true);
	check('a typed three-digit hex is parsed into the slot',
		results().querySelector('.contrast-sample').style.backgroundColor === 'rgb(255, 255, 255)');
	check('the measurement follows the typed value back', ratioShown().includes('2.46:1'));

	// Unparseable text: the auditor\u2019s typing survives, the last good colour stays.
	typeInto('bg', 'nope', true);
	check('an unreadable value marks the field invalid', field('bg').getAttribute('aria-invalid') === 'true');
	const unreadableState = slotState('bg');
	check('an unreadable value says what to enter',
		unreadableState !== '' && unreadableState !== '#ffffff' && unreadableState !== emptySlotState
		&& statusIsError() && status() === unreadableState);
	check('an unreadable value never clears what the auditor typed', field('bg').value === 'nope');
	check('an unreadable value keeps the last good colour in the measurement',
		ratioShown().includes('2.46:1'));

	// Alpha: a half-transparent colour measured as if opaque would over-state
	// the contrast, so it is refused rather than measured.
	typeInto('bg', 'rgba(255, 255, 255, 0.5)', true);
	check('a colour carrying transparency marks the field invalid',
		field('bg').getAttribute('aria-invalid') === 'true');
	check('a colour carrying transparency is refused with its own remedy',
		slotState('bg') !== '' && slotState('bg') !== unreadableState
		&& statusIsError() && status() === slotState('bg'));
	check('a refused transparent colour keeps the last good colour in the measurement',
		ratioShown().includes('2.46:1'));
	typeInto('bg', '#ffffff', true);
	check('a corrected value clears the invalid state',
		!field('bg').hasAttribute('aria-invalid') && slotState('bg') === '');

	// Nothing is judged: both presets stay in the plain Log a finding list.
	const presets = card.querySelector('[data-role="helper-presets"]');
	check('a measurement recommends no preset – both stay under Log a finding',
		!/Recommended findings/.test(presets.textContent));
	check('both presets are offered', !!presets.querySelector('button[data-preset-id="text-contrast-low"]')
		&& !!presets.querySelector('button[data-preset-id="nontext-contrast-low"]'));
	check('nothing was logged by measuring',
		!card.querySelector('button[data-helper-act="log-finding"]'));

	// Logging opens the prefilled form carrying the measurement.
	click(presets.querySelector('button[data-preset-id="text-contrast-low"]'));
	await tick();
	const textarea = card.querySelector('textarea[data-role="helper-text"]');
	check('choosing a preset opens the prefilled, editable finding form', !!textarea);
	check('the prefilled description carries the preset wording',
		textarea.value.includes(ScannerHelpers.presetFor('contrastEyedropper', 'text-contrast-low').description));
	check('the prefilled description carries the measured colours and ratio',
		textarea.value.includes(paleGreyEvidence));
	check('the form still waits for the auditor to confirm',
		!!card.querySelector('button[data-helper-act="log-finding"]'));
	click(card.querySelector('button[data-helper-act="cancel-form"]'));
	await tick();

	// The three rejection names mean three different things.
	picks.push(new DOMException('The user canceled the selection.', 'AbortError'));
	click(pickBtn('fg'));
	await tick(); await tick();
	const cancelledStatus = status();
	check('a cancelled pick leaves the colours already set alone',
		cancelledStatus !== '' && cancelledStatus !== pickingStatus && !statusIsError()
		&& field('fg').value === '#a5a5a5'
		&& ratioShown().includes('2.46:1'));
	check('the in-flight status taught the picker keys before the rejection landed',
		!/mouse or other pointer/i.test(card.textContent));

	picks.push(new DOMException('Failed to execute open on EyeDropper.', 'NotAllowedError'));
	click(pickBtn('fg'));
	await tick(); await tick();
	check('a spent activation asks for a fresh click of the same button',
		status() !== '' && status() !== pickingStatus && status() !== cancelledStatus);
	check('a spent activation leaves the colours alone', field('fg').value === '#a5a5a5');

	picks.push(new DOMException('EyeDropper is not available.', 'OperationError'));
	click(pickBtn('fg'));
	await tick(); await tick();
	check('a picker that cannot open says so and names both other routes',
		statusIsError() && status() === ScannerContent.text('helper.eyedropper.noPicker'));
	check('a picker that cannot open leaves the colours alone',
		field('fg').value === '#a5a5a5' && ratioShown().includes('2.46:1'));

	// The in-flight status names the keys while the picker is open.
	let release = null;
	window.EyeDropper = function () {
		return { open: () => new Promise(resolve => { release = () => resolve({ sRGBHex: '#123456' }); }) };
	};
	click(pickBtn('fg'));
	await tick();
	check('the in-flight status teaches the picker keys',
		status() === pickingStatus && !statusIsError());
	release();
	await tick(); await tick();
	const inkRatio = ScannerContrast.formatEyedropperRatio(ScannerContrast.measureEyedropper('#123456', '#ffffff').ratio);
	check('the resolved pick replaces the in-flight status with the measurement',
		field('fg').value === '#123456' && status() !== pickingStatus && status().includes(`${inkRatio}:1`));

	// Reset clears both slots but leaves them on the card.
	click(resetBtn());
	await tick();
	check('the reset clears both colours and the ratio with them',
		field('fg').value === '' && field('bg').value === ''
		&& slotState('fg') === emptySlotState && slotState('bg') === emptySlotState
		&& !/Contrast /.test(results().textContent)
		&& status() !== '' && !status().includes(`${inkRatio}:1`) && !statusIsError());
	check('the reset leaves both slots on the card', !!field('fg') && !!field('bg'));
	check('the reset hides the measurement actions again', measurementActions().hidden);

	// ---- 2b. A browser with no EyeDropper API ----
	const bare = bootPanel(null);
	await tick();
	const bareCard = bare.window.document.querySelector('#helper-contrastEyedropper');
	check('the card still renders where the API is missing', !!bareCard);
	check('no pick control is rendered where the API is missing',
		!bareCard.querySelector('button[data-helper-act="eyedrop-fg"]')
		&& !bareCard.querySelector('button[data-helper-act="eyedrop-bg"]'));
	const noPickerNote = bareCard.querySelector('[data-role="eyedrop-no-picker"]');
	check('the card states plainly that this browser has no colour picker, then the other routes',
		!!noPickerNote && noPickerNote.textContent === bare.window.ScannerContent.text('helper.eyedropper.noApi'));
	check('both colour fields still render where the API is missing',
		!!bareCard.querySelector('input[data-eyedrop-field="fg"]')
		&& !!bareCard.querySelector('input[data-eyedrop-field="bg"]'));
	// The fields still measure without a picker anywhere in the browser.
	const bareField = role => bareCard.querySelector(`input[data-eyedrop-field="${role}"]`);
	['fg', 'bg'].forEach((role, index) => {
		const input = bareField(role);
		input.value = index === 0 ? '#000000' : '#ffffff';
		input.dispatchEvent(new bare.window.Event('input', { bubbles: true }));
		input.dispatchEvent(new bare.window.Event('change', { bubbles: true }));
	});
	check('typed colours measure where there is no picker at all',
		(bareCard.querySelector('.contrast-ratio') || { textContent: '' }).textContent.includes('21:1'));
	check('the reset and swap still work where the API is missing',
		!!bareCard.querySelector('button[data-helper-act="eyedrop-reset"]')
		&& bareCard.querySelector('button[data-helper-act="eyedrop-swap"]').disabled === false);
	check('the presets are still offered for a measurement made another way',
		!!bareCard.querySelector('button[data-preset-id="text-contrast-low"]'));

	if (failures) {
		console.error(`${failures} contrast eyedropper smoke check(s) failed.`);
		process.exit(1);
	}
	console.log('All contrast eyedropper smoke checks passed.');
	process.exit(0);
})();
