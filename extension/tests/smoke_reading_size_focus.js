// why-test: bug – changing the panel's text size reflowed it and left the focused select off screen.
//
// Runs the panel's real saveReadingSetting in a vm with stub panel helpers,
// because sidepanel.js does not load whole in Node, and checks that the
// control holding focus is scrolled back into view after the new reading
// settings apply, and never before.
//
// Run: node extension/tests/smoke_reading_size_focus.js
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { functionBody } = require('../../tests/js/helpers/source-text.js');
const ReadingSettings = require('../shared/reading-settings.js');

let failures = 0;
function check(message, condition) {
	if (condition) console.log(`  OK ${message}`);
	else { console.error(`  FAIL ${message}`); failures += 1; }
}

const panelSource = fs.readFileSync(path.join(__dirname, '..', 'sidepanel', 'sidepanel.js'), 'utf8');
const body = functionBody(panelSource, 'saveReadingSetting');
if (!body) {
	console.error('FAIL: saveReadingSetting was not found in sidepanel.js.');
	process.exit(1);
}

async function run(activeIsBody) {
	const events = [];
	const select = {
		id: 'set-reading-size',
		scrollIntoView(options) { events.push({ kind: 'scroll', options }); },
	};
	const documentBody = { scrollIntoView() { events.push({ kind: 'body-scroll' }); } };
	const context = vm.createContext({
		Object, Number, Promise,
		ReadingSettings,
		panelSettings: {},
		document: { body: documentBody, activeElement: activeIsBody ? documentBody : select },
		readingSettings: () => ReadingSettings.normalise({}),
		renderReadingSettings: () => { events.push({ kind: 'render' }); },
		saveSettings: () => { events.push({ kind: 'save' }); return Promise.resolve(); },
		announceTo: () => {},
		readingAnnouncement: () => '',
	});
	vm.runInContext(`async function saveReadingSetting(field, value) ${body}`, context);
	await vm.runInContext('saveReadingSetting', context)('textSize', 150);
	return events;
}

(async () => {
	const events = await run(false);
	const render = events.findIndex(event => event.kind === 'render');
	const scroll = events.findIndex(event => event.kind === 'scroll');
	check('the focused select is scrolled back into view', scroll !== -1);
	check('it scrolls after the new size applies', render !== -1 && scroll > render);
	check('it moves the panel only as far as needed',
		scroll !== -1 && events[scroll].options && events[scroll].options.block === 'nearest');

	const idle = await run(true);
	check('with nothing focused the panel does not scroll',
		!idle.some(event => event.kind === 'scroll' || event.kind === 'body-scroll'));

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('reading size focus smoke passed');
	process.exit(0);
})().catch(err => {
	console.error('FAIL: reading size focus smoke threw.');
	console.error(err && err.stack || err);
	process.exit(1);
});
