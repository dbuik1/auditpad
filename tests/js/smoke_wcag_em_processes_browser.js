// Real-browser proof that the first click on Add step after naming a WCAG-EM
// complete process is not lost.
//
// Run: node tests/js/smoke_wcag_em_processes_browser.js
//
// Proves: with a process name just typed and its field still focused, one
// press of the mouse on Add step adds the step and moves focus to its page.
//
// Environmental note: this smoke needs a local Edge/Chrome/Chromium build. If
// none is installed it fails for environmental reasons, not as a regression;
// AGENTS.md classifies that separately from a product failure.
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const path = require('path');
const { evaluate, fileUrl, findBrowsers, launchBrowser, navigateSeeded, waitForReady } = require('./helpers/chromium');
const { type, click, focusedId } = require('./helpers/cdp-input');

const ROOT = path.join(__dirname, '..', '..');
const APP_URL = fileUrl(path.join(ROOT, 'index.html'));

let failures = 0;
function check(msg, cond, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail !== undefined ? `\n       ${detail}` : '')); failures++; }
}

// Synthetic audit: no real project, contact, page or evidence.
const SEED_AUDIT = {
	projectDetails: { 'project-title': 'Processes smoke', 'project-url': 'https://example.test' },
	samplePages: [
		{ id: 'p-home', name: 'Home', url: 'https://example.test/' },
		{ id: 'p-form', name: 'Contact form', url: 'https://example.test/contact' },
	],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
};

async function run() {
	console.log('WCAG-EM processes in a real browser');
	if (!findBrowsers().length) {
		console.error('No Chromium-family browser found; this smoke cannot run here.');
		process.exit(1);
	}
	const browser = await launchBrowser({ url: APP_URL, profilePrefix: 'fettle-wcagem-' });
	const { cdp } = browser;
	try {
		const seed = `(() => {
			localStorage.clear();
			localStorage.setItem('a11yAuditMode', 'linear');
			localStorage.setItem('a11yAuditData', ${JSON.stringify(JSON.stringify(SEED_AUDIT))});
		})();`;
		await navigateSeeded(cdp, APP_URL, seed,
			`document.readyState === 'complete' && !!document.querySelector('#fs-details details.method-record')`);
		await evaluate(cdp, `(() => {
			document.getElementById('expand-all-btn')?.click();
			const record = document.querySelector('#fs-details details.method-record');
			record.open = true;
			return true;
		})()`);
		await waitForReady(cdp, `!!document.querySelector('[data-method-act="add-process"]')`);
		await click(cdp, '[data-method-act="add-process"]');
		await waitForReady(cdp, `document.activeElement?.id === 'method-process-name-0'`);
		check('adding a process focuses its name', await focusedId(cdp) === 'method-process-name-0', await focusedId(cdp));
		await type(cdp, 'Send a message');
		await waitForReady(cdp, `document.activeElement?.id === 'method-process-name-0'
			&& document.activeElement.value === 'Send a message'
			&& !!document.querySelector('.method-process [data-method-act="add-step"]:enabled')`,
			15000, 'the typed process name and Add step button');
		await click(cdp, '.method-process [data-method-act="add-step"]');
		await waitForReady(cdp, `document.activeElement?.id === 'method-step-page-0-0'`);
		const after = await evaluate(cdp, `(() => ({ steps: document.querySelectorAll('.method-step').length, focused: document.activeElement?.id || '' }))()`);
		check('the first click on Add step adds the step', after.steps === 1, JSON.stringify(after));
		check('and moves focus to the new step\'s page', after.focused === 'method-step-page-0-0', after.focused);
		const label = await evaluate(cdp, `document.querySelector('[data-method-act="add-step"]').getAttribute('aria-label')`);
		check('Add step is named for the process, starting with its visible text', label === require(path.join(ROOT, 'app', 'workbench-copy.js')).methodRecord.addStepLabel('Send a message', 1), label);
	} finally {
		browser.close();
	}
	if (failures) {
		console.error(`\n${failures} WCAG-EM process check(s) failed`);
		process.exit(1);
	}
	console.log('\nAll WCAG-EM process checks passed');
	process.exit(0);
}

run().catch(error => { console.error(error); process.exit(1); });
