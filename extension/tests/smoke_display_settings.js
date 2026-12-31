/* Smoke test — the display settings (colours, font and bold text).
   why-test: logic – the display CSS builder, its hex validation and the bar sentence are pure logic

   The pure functions in shared/helpers.js only: the CSS a settings object
   builds, the hex check, the filter that inverted colours and a page view
   share, and the sentence the bar and a kept screenshot carry. The worker
   removes the CSS with a string it rebuilds, so identical settings must give
   an identical string.

   Run: node extension/tests/smoke_display_settings.js */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { functionSource } = require('../../tests/js/helpers/source-text.js');

const ROOT = path.join(__dirname, '..');
const H = require(path.join(ROOT, 'shared', 'helpers.js'));

let failures = 0;
function check(label, condition) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}`);
	}
}

const OWN = { colours: 'own', own: { background: '#102030', text: '#F0E0D0', links: '#ABCDEF' } };
const PRESETS = [
	['whiteOnBlack', '#FFFFFF', '#000000', '#FFFF00'],
	['blackOnCream', '#000000', '#FFF8E1', '#0000EE'],
	['yellowOnBlack', '#FFEB3B', '#000000', '#FFFFFF'],
];

// ---- Colours ----

for (const [id, text, background, links] of PRESETS) {
	const css = H.displayCss({ colours: id });
	check(`${id}: text and background colour with no background image, all important`,
		css.includes(`color: ${text} !important`)
		&& css.includes(`background-color: ${background} !important`)
		&& css.includes('background-image: none !important'));
	check(`${id}: borders and outlines follow the text colour`,
		css.includes('border-color: currentcolor !important') && css.includes('outline-color: currentcolor !important'));
	check(`${id}: links take the link colour`, css.includes(`color: ${links} !important`) && css.includes('a[href]'));
	check(`${id}: placeholder and selection are covered`, css.includes('::placeholder') && css.includes('::selection'));
	check(`${id}: pseudo-elements are covered`, css.includes('::before') && css.includes('::after'));
	check(`${id}: svg paint, images, video and canvas are left alone`, css.includes(':not(svg, svg *, img, video, canvas)'));
	check(`${id}: no font rule when the font is the page's own`, !css.includes('font-family') && !css.includes('font-weight'));
}

const own = H.displayCss(OWN);
check('own colours: the three chosen colours are used',
	own.includes('color: #F0E0D0 !important') && own.includes('background-color: #102030 !important') && own.includes('color: #ABCDEF !important'));
check('own colours: three-digit and lower-case input gives the same CSS as the full upper-case form',
	H.displayCss({ colours: 'own', own: { background: '#123', text: '#fed', links: '#abc' } })
	=== H.displayCss({ colours: 'own', own: { background: '#112233', text: '#FFEEDD', links: '#AABBCC' } }));
check('own colours with a bad value use the default for that field, not the bad text',
	!H.displayCss({ colours: 'own', own: { background: 'red', text: '#F0E0D0', links: '#ABCDEF' } }).includes('red'));

// ---- Page's own, inverted, font and bold ----

check('the page\'s own settings give an empty string', H.displayCss({ colours: 'page', font: 'page', bold: false }) === '');
check('nothing given gives an empty string', H.displayCss() === '' && H.displayCss(null) === '' && H.displayCss({}) === '');
check('unknown choices fall back to the page\'s own', H.displayCss({ colours: 'neon', font: 'comic', bold: 'yes' }) === '');
check('inversion styles disabled controls and leaves ordinary page colours to the filter',
	H.displayCss({ colours: 'inverted' }).split('\n').every(rule => rule.includes(':disabled'))
	&& H.displayCss({ colours: 'inverted' }, true) === '');
check('inverted colours with a font still insert the font rule only',
	H.displayCss({ colours: 'inverted', font: 'serif' }).includes('font-family: "Times New Roman", serif !important')
	&& !H.displayCss({ colours: 'inverted', font: 'serif' }).includes('background-image'));

const sans = H.displayCss({ font: 'sansSerif' });
const serif = H.displayCss({ font: 'serif' });
const bold = H.displayCss({ bold: true });
check('sans-serif sets Arial and a generic fallback, important', sans.includes('font-family: Arial, sans-serif !important') && !sans.includes('color'));
check('serif sets Times New Roman and a generic fallback, important', serif.includes('font-family: "Times New Roman", serif !important'));
check('bold sets the weight on every element, important and nothing else',
	bold.includes('font-weight: bold !important') && !bold.includes('font-family') && !bold.includes('color'));

const everything = H.displayCss({ colours: 'whiteOnBlack', font: 'serif', bold: true });
check('colours, font and bold combine in one string',
	everything.includes('background-color: #000000 !important')
	&& everything.includes('font-family: "Times New Roman", serif !important')
	&& everything.includes('font-weight: bold !important'));
check('no size, spacing or layout property is touched',
	!/(font-size|line-height|letter-spacing|word-spacing|margin|padding|display|width|height)\s*:/.test(everything));
check('the same settings always give the identical string, however the object is built',
	H.displayCss({ colours: 'whiteOnBlack', font: 'serif', bold: true })
	=== H.displayCss({ bold: true, font: 'serif', colours: 'whiteOnBlack', own: { background: '#123456' } }));
check('removal can address the generic font rules inserted by an older worker',
	H.displayCss({ colours: 'whiteOnBlack', font: 'serif', bold: true }, true)
	=== everything.split('\n').filter(rule => !/color-scheme:|appearance:|border-style:|:disabled/.test(rule)).join('\n').replace('"Times New Roman", serif', 'serif')
	&& H.displayCss({ font: 'sansSerif' }, true) === sans.replace('Arial, sans-serif', 'sans-serif'));
check('native control paint follows dark and light backgrounds',
	everything.includes('color-scheme: dark !important')
	&& H.displayCss({ colours: 'blackOnCream' }).includes('color-scheme: light !important')
	&& own.includes('color-scheme: dark !important'));
check('buttons and text fields use CSS paint while selects keep the native picker',
	everything.split('\n').some(rule => rule.startsWith(':is(button, textarea, input') && rule.includes('appearance: none !important'))
	&& !everything.split('\n').some(rule => rule.startsWith('select') && rule.includes('appearance: none')));

// ---- The extension's own nodes ----

const ids = H.OWN_NODE_IDS;
check('every one of the extension\'s own nodes is excluded, with its descendants, from the colour rules',
	ids.every(id => own.includes(`#${id}, #${id} *`)));
check('the font and weight rules exclude them too',
	ids.every(id => sans.includes(`#${id}, #${id} *`) && bold.includes(`#${id}, #${id} *`)));

// The content script marks its nodes by id in several files; this cannot be
// observed without a browser, so the source is read for the ids it creates.
const contentDir = path.join(ROOT, 'content');
const created = new Set();
for (const file of fs.readdirSync(contentDir).filter(name => name.endsWith('.js'))) {
	const source = fs.readFileSync(path.join(contentDir, file), 'utf8');
	for (const match of source.matchAll(/__a11y-scanner-[a-z-]+/g)) created.add(match[0]);
}
check('every id the content scripts create is on the exclusion list',
	created.size > 0 && [...created].every(id => ids.includes(id)));

// A shadow tree's own nodes are outside the id exclusion, so the builder
// skips a marker attribute and the two files that create shadow trees mark
// the top-level nodes with it; the nodes cannot be seen without a browser.
const marker = H.OWN_NODE_ATTRIBUTE;
check('every rule skips a marked node and what is inside it',
	[own, sans, bold].every(css => css.includes(`[${marker}], [${marker}] *`)));
for (const file of fs.readdirSync(contentDir).filter(name => name.endsWith('.js'))) {
	const source = fs.readFileSync(path.join(contentDir, file), 'utf8');
	if (!source.includes('attachShadow')) continue;
	check(`${file} marks the nodes of the shadow tree it creates`, source.includes(`'${marker}'`));
}

// ---- Svg paint ----

const linkRule = H.displayCss({ colours: 'whiteOnBlack' }).split('\n').find(rule => rule.includes('a[href]'));
check('the link rule leaves svg and everything inside it alone, as the main rule does',
	linkRule.includes(':not(svg, svg *)') && H.displayCss({ colours: 'whiteOnBlack' }).split('\n')[0].includes(':not(svg, svg *, img, video, canvas)'));

// ---- Hex validation ----

for (const good of ['#abc', '#ABC', '#1b1b1b', '#1B1B1B', '#aBc123']) check(`${good} is a colour`, H.isHexColour(good));
for (const bad of ['red', 'abc', '1B1B1B', '#ab', '#abcd', '#abcde', '#abcdefa', '#ggg', '#12345g', '', ' #abc', '#abc ', '# abc', null, undefined, 12, {}]) {
	check(`${JSON.stringify(bad)} is not a colour`, !H.isHexColour(bad));
}
check('a short colour is written out in full, upper-case', H.canonicalHex('#a1c') === '#AA11CC' && H.canonicalHex('#a1b2c3') === '#A1B2C3');
check('anything else has no canonical form', H.canonicalHex('blue') === null && H.canonicalHex('#12') === null);

// ---- The filter inverted colours and a page view share ----

check('with no inversion the filter is the view\'s own, as before',
	H.composedPageFilter('greyscale', false, 'f') === H.pageViewFilter('greyscale', 'f') && H.composedPageFilter('', false, 'f') === '');
check('inversion alone is invert(1)', H.composedPageFilter('', true, 'f') === 'invert(1)');
check('inversion with a view is one value, the inversion first',
	H.composedPageFilter('greyscale', true, 'f') === 'invert(1) grayscale(100%)'
	&& H.composedPageFilter('blur', true, 'f').startsWith('invert(1) blur('));
check('only the inverted choice inverts',
	H.displayInverts({ colours: 'inverted' }) && !H.displayInverts({ colours: 'whiteOnBlack' }) && !H.displayInverts(null));

// ---- The bar's sentence ----

// Catalogue-free stand-ins: the structure is what is under test.
const labels = {
	'display.colour.whiteOnBlack': 'white on black',
	'display.colour.inverted': 'inverted colours',
	'display.colour.own': 'your own colours',
	'display.font.sansSerif': 'sans-serif',
	'display.font.serif': 'serif',
	'display.bold': 'bold text',
};
const text = key => labels[key] || `<${key}>`;
const words = {
	join: ', ',
	alone: parts => `Page shown with ${parts}`,
	also: (view, parts) => `${view}, with ${parts}`,
};
const sentence = (view, display) => H.displayBarSentence(view, display, text, words);

check('nothing on gives an empty sentence', sentence('', null) === '' && sentence('', { colours: 'page', font: 'page', bold: false }) === '');
check('a view alone is its own sentence, unchanged', sentence('Page shown in greyscale', null) === 'Page shown in greyscale');
check('display changes alone name each choice in order, colours then font then bold',
	sentence('', { colours: 'whiteOnBlack', font: 'sansSerif', bold: true }) === 'Page shown with white on black, sans-serif, bold text');
check('one choice alone is named alone', sentence('', { bold: true }) === 'Page shown with bold text'
	&& sentence('', { font: 'serif' }) === 'Page shown with serif');
check('a view and display changes are one sentence with the view first',
	sentence('Page shown in greyscale', { bold: true }) === 'Page shown in greyscale, with bold text'
	&& sentence('Page shown in greyscale', { colours: 'inverted', font: 'serif' }) === 'Page shown in greyscale, with inverted colours, serif');
check('your own colours are named as a choice', sentence('', OWN) === 'Page shown with your own colours');
check('the page\'s own settings add nothing to a view',
	sentence('Page shown in greyscale', { colours: 'page', font: 'page', bold: false }) === 'Page shown in greyscale');

async function workerLifecycle() {
	const cssCalls = [];
	const messages = [];
	let documentId = 'top-original';
	let serial = 1;
	let held = 0;
	let current = { display: { ...OWN, font: 'serif' } };
	const css = operation => async injection => cssCalls.push({ operation, ...injection });
	const context = vm.createContext({
		ScannerHelpers: H,
		ScannerContent: require('../shared/copy.js'),
		displayQueues: new Map(),
		activeScannableTab: async () => ({ id: 7 }),
		ensureHelperScript: async () => {},
		sleep: async () => {},
		PAGE_VIEW_SETTLE_MS: 0,
		chrome: {
			scripting: {
				executeScript: async () => [{ frameId: 0, documentId }, { frameId: 2, documentId: 'child' }],
				insertCSS: css('insert'), removeCSS: css('remove'),
			},
			tabs: { sendMessage: async (tabId, message, target) => {
				messages.push({ type: message.type, target });
				if (target?.documentId && target.documentId !== documentId) throw new Error('Document navigated');
				if (message.type === 'helper:overlay-status') return { ...current, displaySuspended: held > 0 };
				if (message.type === 'helper:display-record') {
					current = { display: message.settings, displayStyle: message.style };
					serial += 1;
					held = 0;
					return { ok: true, display: current.display };
				}
				if (message.type === 'helper:display-suspend') {
					held += 1;
					return { ok: true, first: held === 1, serial, settings: current.display, style: current.displayStyle };
				}
				if (message.type === 'helper:display-resume' && message.serial === serial && held > 0) {
					held -= 1;
					return { resumed: held === 0, settings: current.display, style: current.displayStyle };
				}
				return { resumed: false };
			} },
		},
	});
	const source = ['inDisplayOrder', 'displayTarget', 'updateDisplayCss', 'recordedDisplayStyle', 'takeDisplayOff', 'applyDisplay',
		'sendToFrame', 'sendToTopFrame', 'suspendDisplay', 'setDisplayAside', 'restoreDisplay', 'putDisplayBack'];
	vm.runInContext(source.map(name => functionSource(name, 'scanner-worker')).join('\n'), context);
	const white = { colours: 'whiteOnBlack', font: 'sansSerif' };
	const first = await context.applyDisplay(white);
	check('the worker removes the legacy stylesheet before applying the new choice',
		first.ok && cssCalls[0].operation === 'remove' && cssCalls[0].target.allFrames
		&& cssCalls[0].css === H.displayCss({ ...OWN, font: 'serif' }, true));
	check('the installed stylesheet and document IDs are the ones the page records',
		cssCalls.slice(1).map(call => call.target.documentIds[0]).join(',') === 'top-original,child'
		&& cssCalls.slice(1).every(call => call.operation === 'insert' && call.css === current.displayStyle.css));
	const hold = await context.suspendDisplay(7);
	const overlap = await context.suspendDisplay(7);
	check('overlapping measurements remove the stylesheet once per document', cssCalls.length === 5);
	await context.restoreDisplay(hold);
	check('the first measurement to finish keeps the stylesheet suspended', cssCalls.length === 5);
	await context.restoreDisplay(overlap);
	check('the last measurement restores the same stylesheet', cssCalls.length === 7 && cssCalls[6].css === H.displayCss(white));
	const superseded = await context.suspendDisplay(7);
	await context.applyDisplay({ colours: 'yellowOnBlack' });
	const before = cssCalls.length;
	await context.restoreDisplay(superseded);
	check('a measurement never restores settings replaced by a newer choice', cssCalls.length === before);
	documentId = 'top-reloaded';
	await context.restoreDisplay(superseded);
	check('a restore after navigation addresses the old document only',
		cssCalls.length === before && messages.at(-1).target.documentId === 'top-original');
}

workerLifecycle().then(() => {
	if (failures) console.error(`${failures} display settings smoke check(s) failed.`);
	else console.log('All display settings smoke checks passed.');
	process.exit(failures ? 1 : 0);
}, error => {
	console.error(error);
	process.exit(1);
});
