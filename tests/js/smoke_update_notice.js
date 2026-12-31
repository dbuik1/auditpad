// why-test: logic – the update notice decides from a stored version marker, compared by number, and a first visit must never see it
//
// Each row boots the Workbench with a marker and, where named, a stored audit,
// then reads whether the notice shows and what the marker holds afterwards.
//
// Run: node tests/js/smoke_update_notice.js   (requires jsdom)
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');

const MARKER = 'a11yLastSeenVersion';
let failures = 0;
function assert(cond, msg) {
	if (cond) console.log('  ✓ ' + msg);
	else { console.error('  ✗ ' + msg); failures++; }
}

function boot({ marker, audit }) {
	return bootWorkbench({
		beforeScripts(win) {
			if (marker !== undefined) win.localStorage.setItem(MARKER, marker);
			if (audit) win.localStorage.setItem('a11yAuditData', JSON.stringify({ projectDetails: { 'project-title': 'Update notice smoke' } }));
		},
	});
}

const probe = boot({});
const CURRENT = probe.window.WorkbenchUtils.WORKBENCH_VERSION;
probe.close();
const [major, minor] = CURRENT.split('.').map(Number);
// One minor version back, and a version whose minor part has more digits than
// the current one, so a comparison by text orders it the wrong way round.
const OLDER = minor > 0 ? `${major}.${minor - 1}.0` : `${major - 1}.0.0`;
const NEWER_LONGER = `${major}.${minor * 10 + 10}.0`;

// [what the row shows, stored state, notice shows, marker afterwards]
const ROWS = [
	['a first visit shows nothing and records the version', {}, false, CURRENT],
	['an older marker shows the notice and stays until it is settled', { marker: OLDER }, true, OLDER],
	['an audit stored without a marker shows the notice', { audit: true }, true, null],
	['a marker for this version shows nothing', { marker: CURRENT }, false, CURRENT],
	['a newer marker with a longer minor part shows nothing', { marker: NEWER_LONGER }, false, NEWER_LONGER],
	['a marker that is not a version shows nothing', { marker: 'latest' }, false, 'latest'],
];

ROWS.forEach(([name, state, shows, markerAfter]) => {
	const { window, document, close } = boot(state);
	const banner = document.querySelector('#update-notice .banner');
	assert(!!banner === shows && window.localStorage.getItem(MARKER) === markerAfter, name);
	close();
});

{
	const { window, document, close } = boot({ marker: OLDER });
	const link = document.querySelector('#update-notice a');
	// The fragment must name a heading on the generated page itself, and that
	// heading must be the Workbench's own version, not the suite release.
	const [page, fragment] = (link && link.getAttribute('href') || '').split('#');
	const notes = new JSDOM(fs.readFileSync(path.join(__dirname, '..', '..', 'whats-new', 'index.html'), 'utf8')).window.document;
	const heading = fragment ? notes.getElementById(fragment) : null;
	assert(page === 'whats-new/index.html' && !!heading && heading.tagName === 'H3'
		&& heading.textContent.includes('Workbench') && heading.textContent.includes(CURRENT),
		'the notice links to this version\'s heading in the release notes');
	document.querySelector('#update-notice button').click();
	assert(!document.querySelector('#update-notice .banner') && window.localStorage.getItem(MARKER) === CURRENT,
		'Dismiss removes the notice and records the version');
	assert(document.activeElement && document.activeElement !== document.body,
		'Dismiss leaves focus on an element of the page');
	close();
}

if (failures) { console.error(`\n${failures} update notice smoke check(s) failed.`); process.exit(1); }
console.log('\nAll update notice smoke checks passed.');
process.exit(0);
