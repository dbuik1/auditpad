// why-test: bug – a browser that blocks site storage left the Workbench blank,
// because the first read of localStorage threw while script.js loaded.
//
// Boots the Workbench through index.html's own script order with every
// localStorage and sessionStorage access throwing, as a browser does when site
// data is blocked. The Workbench must still finish booting, keep changes for
// this visit, and say plainly in the save status that nothing is kept after
// the page closes, with Back up now on offer.
//
// Run: node tests/js/smoke_blocked_storage.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});

const { bootWorkbench, whenWorkbenchBooted } = require('./helpers/boot-workbench');
const { VirtualConsole } = require('jsdom');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	failures++;
	console.error(`  FAIL ${label}${detail ? `: ${detail}` : ''}`);
}

function blockStorage(win) {
	['localStorage', 'sessionStorage'].forEach(name => {
		Object.defineProperty(win, name, {
			configurable: true,
			get() { throw new win.DOMException('The operation is insecure.', 'SecurityError'); },
		});
	});
}

(async () => {
	const errors = [];
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => errors.push(String((error && error.stack) || error).split('\n')[0]));

	let booted;
	try {
		booted = bootWorkbench({ virtualConsole, beforeScripts: blockStorage });
	} catch (error) {
		check('every Workbench script loads with storage blocked', false, error.message);
		process.exit(1);
	}
	const { window, document, close } = booted;

	let ready = true;
	try { await whenWorkbenchBooted(window, 10000); } catch (error) { ready = false; }
	check('the Workbench finishes booting with storage blocked', ready, errors.slice(0, 3).join(' | '));
	if (!ready) { close(); process.exit(1); }

	const status = document.getElementById('save-status');
	const label = status ? status.getAttribute('aria-label') || '' : '';
	check('the save status says the work is lost on close', /blocks storage for this page/.test(label), label);
	const message = (document.getElementById('session-message-region') || {}).textContent || '';
	check('a message says so once the page opens', /blocks storage for this page/.test(message), message.trim().slice(0, 120));

	const title = document.getElementById('project-title');
	title.value = 'Kept for this visit';
	title.dispatchEvent(new window.Event('input', { bubbles: true }));
	const backup = document.getElementById('backup-now-btn');
	const offered = await new Promise(resolve => {
		const deadline = Date.now() + 5000;
		(function poll() {
			if (backup && !backup.hidden) { resolve(true); return; }
			if (Date.now() > deadline) { resolve(false); return; }
			setTimeout(poll, 20);
		})();
	});
	check('Back up now is on offer once the audit has content', offered);
	check('the change is kept for this visit', /Kept for this visit/.test(window.localStorage.getItem('a11yAuditData') || ''));

	close();
	if (failures) {
		console.error(`${failures} check(s) failed`);
		process.exit(1);
	}
	console.log('blocked storage smoke passed');
	process.exit(0);
})();
