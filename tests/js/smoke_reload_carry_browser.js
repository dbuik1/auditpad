// why-test: data-loss – Chromium can drop a storage write made just before location.reload() on file://, and the imported audit is lost.
//
// Browser smoke for the storage carry across the Workbench's own reloads.
// The drop is made certain rather than waited for: a script the browser runs
// in each new document, before any of the page's own, removes the stored
// audit, which is what the reloaded document sees when the write is lost.
// The carry index.html's first script restores runs after that, so the
// reloaded Workbench shows the imported audit and window.name is empty. A
// carry met on a page opened by navigation rather than a reload changes
// nothing and is still emptied.
//
// Run: node tests/js/smoke_reload_carry_browser.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { STORED_AUDIT_SCRIPT, evaluate, fileUrl, findBrowsers, launchBrowser, markDocument, waitForNewDocument, waitForReady } = require('./helpers/chromium.js');
const { openFileScript } = require('./helpers/open-file.js');

const ROOT = path.join(__dirname, '..', '..');
const APP_URL = fileUrl(path.join(ROOT, 'index.html'));
const FIXTURE = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json'), 'utf8');
const IMPORTED_TITLE = 'Example Council Sample Service';
const READY = `document.readyState === 'complete' && !!document.getElementById('project-title')`;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? `\n       ${detail}` : ''}`); }
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const STORED_TITLE = `${STORED_AUDIT_SCRIPT}.then(text => {
	try { return JSON.parse(text || 'null')?.projectDetails?.['project-title'] || ''; }
	catch (e) { return 'unreadable'; }
})`;

async function main() {
	if (!findBrowsers().length) {
		console.error('No test Chromium or Chrome for Testing build was found; install one to run this smoke.');
		process.exit(1);
	}
	const { cdp, close } = await launchBrowser({ url: APP_URL, profilePrefix: 'fettle-reload-carry-' });
	try {
		await waitForReady(cdp, READY);

		console.log('An import whose write the reload loses');
		const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
			if (window.top !== window) return;
			localStorage.removeItem('a11yAuditData');
			window.__auditDropped = localStorage.getItem('a11yAuditData') === null;
		})();` });
		await markDocument(cdp);
		await evaluate(cdp, openFileScript(JSON.stringify(FIXTURE)));
		await waitForNewDocument(cdp, READY, 30000);
		await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
		await waitForReady(cdp, `document.getElementById('project-title')?.value === ${JSON.stringify(IMPORTED_TITLE)}
			&& ${STORED_TITLE}.then(title => title === ${JSON.stringify(IMPORTED_TITLE)})`,
			15000, 'the imported title on screen and in storage');
		const after = await evaluate(cdp, `(async () => ({
			dropped: window.__auditDropped === true,
			title: document.getElementById('project-title').value,
			stored: await ${STORED_TITLE},
			name: window.name,
		}))()`);
		check('the reloaded document started with the stored audit removed', after.dropped);
		check('the reloaded Workbench shows the imported audit', after.title === IMPORTED_TITLE, JSON.stringify(after.title));
		check('storage holds the imported audit again', after.stored === IMPORTED_TITLE, JSON.stringify(after.stored));
		check('window.name is empty after boot', after.name === '', JSON.stringify(after.name.slice(0, 60)));

		console.log('A carry on a page opened by navigation');
		const marker = await evaluate(cdp, 'window.FettleReloadCarry.MARKER');
		const planted = { local: { a11yAuditData: JSON.stringify({ projectDetails: { 'project-title': 'Planted audit' } }) }, session: {} };
		await evaluate(cdp, `(() => { window.name = ${JSON.stringify(marker + JSON.stringify(planted))}; return true; })()`);
		await markDocument(cdp);
		// Another address, so the browser treats it as a navigation rather
		// than as a reload of the same page.
		await cdp.send('Page.navigate', { url: `${APP_URL}?opened` });
		await waitForNewDocument(cdp, READY, 30000);
		// Watch for a late write of the planted audit after navigation.
		await delay(300);
		const opened = await evaluate(cdp, `(async () => ({
			title: document.getElementById('project-title').value,
			stored: await ${STORED_AUDIT_SCRIPT},
			name: window.name,
		}))()`);
		// The navigation is not a deliberate reload, so nothing carries the
		// imported audit across it, and a write lost on the way would show as
		// an empty audit; what has to hold is that the planted one never lands.
		check('the planted carry does not reach storage or the screen',
			opened.title !== 'Planted audit' && !opened.stored.includes('Planted audit'), JSON.stringify(opened.title));
		check('window.name is empty after boot', opened.name === '', JSON.stringify(opened.name.slice(0, 60)));
	} finally {
		close();
	}

	if (failures) {
		console.error(`\n${failures} reload carry browser check(s) failed.`);
		process.exit(1);
	}
	console.log('\nAll reload carry browser checks passed.');
	process.exit(0);
}

main().catch(error => { console.error((error && error.stack) || error); process.exit(2); });
