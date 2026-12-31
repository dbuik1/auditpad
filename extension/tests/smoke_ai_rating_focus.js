// why-test: bug – rating an AI result drops keyboard focus
//
// Pressing Useful or Not right on an AI result stores the rating under its
// own storage key. The browser reports that write back to the panel's own
// storage listener, and the rated control must still hold focus once the
// listener has run: a keyboard or screen reader user who rates a result
// stays where they were. Drives the real sidepanel.html and sidepanel.js in
// jsdom behind a chrome.* stub whose set() reports each write as Chrome does.
//
// Run: node extension/tests/smoke_ai_rating_focus.js   (requires jsdom at the repo root)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
// The shared scripts the panel loads, in the order its markup loads them.
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);

let failures = 0;
function check(cond, msg) {
	if (cond) { console.log('  OK ' + msg); }
	else { console.error('  FAIL ' + msg); failures++; }
}
const wait = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));

async function bootPanel() {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const win = dom.window;
	if (win.HTMLElement) win.HTMLElement.prototype.scrollIntoView = () => {};
	const page = { url: 'https://example.test/', title: 'Example' };
	const finding = { id: 'rating-violation', status: 'violation', description: 'A logged failure.', ruleId: 'smoke-uncatalogued-rule', help: 'A rule the catalogue does not cover.', wcagCriteria: [{ wcag: '1.1.1', wcagText: 'Non-text Content' }], elements: [], occurrences: [], pageUrl: page.url, page };
	const local = {
		session: { settings: {}, pages: {}, findings: [finding], samplePlan: [], parked: [] },
		panelSettings: { tutorialDone: 'dismissed', panelView: 'scanning' },
		aiConfig: { enabled: true, baseUrl: 'https://ai.example.test/api/v1', model: 'example-text-model', apiKey: 'sk-not-a-real-key-0000', keyOrigin: 'https://ai.example.test',
			features: { 'recommendation-draft': true }, contextOptions: {}, zeroDataRetention: true, coach: false },
	};
	const listeners = [];
	// Chrome reports every write to every listener, the writer's own included.
	const area = (backing, name) => ({
		get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in backing) out[k] = backing[k]; }); return Promise.resolve(out); },
		set: obj => {
			const changes = {};
			Object.keys(obj).forEach(k => { changes[k] = { oldValue: backing[k], newValue: obj[k] }; backing[k] = obj[k]; });
			setTimeout(() => listeners.forEach(fn => fn(changes, name)), 0);
			return Promise.resolve();
		},
		remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete backing[k]; }); return Promise.resolve(); },
	});
	const recommendation = 'Give the control a text alternative.';
	const promptVersion = 'smoke';
	win.chrome = {
		storage: { local: area(local, 'local'), session: area({}, 'session'), onChanged: { addListener: fn => listeners.push(fn) } },
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener() {} },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve({ ok: true, tab: { id: 3, url: page.url, title: page.title } });
				if (message && message.type === 'scanner:recorder-status') return Promise.resolve({ ok: true, present: false });
				if (message && message.type === 'scanner:ai-run') {
					return Promise.resolve({ ok: true, draft: { recommendation },
						feedback: { input: {}, output: { recommendation, uncertain: false }, promptVersion: win.FettleAi.featureById('recommendation-draft').promptVersion || promptVersion, model: 'example-text-model' } });
				}
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: { getCurrent: cb => cb(null), create: () => Promise.resolve({ id: 5 }), onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	win.fetch = () => Promise.reject(new Error('no network in this smoke'));
	for (const file of SHARED) win.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'));
	win.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	await wait(); await wait();
	return { win, doc: win.document, local };
}

(async () => {
	const panel = await bootPanel();
	const { win, doc } = panel;
	const press = element => element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
	const trigger = doc.querySelector('button.ai-trigger[data-act="ai-recommendation"]');
	check(!!trigger, 'the finding offers Writing help');
	if (!trigger) { console.error(`${failures} check(s) failed`); process.exit(1); }
	press(trigger);
	await wait(); await wait();
	const holder = doc.querySelector('[data-role="ai-recommendation"]');
	const useful = holder && holder.querySelector('.ai-rating-btn[data-ai-rating="useful"]');
	check(!!useful, 'the answered run carries a Useful control');
	if (!useful) { console.error(`${failures} check(s) failed`); process.exit(1); }

	useful.focus();
	press(useful);
	// The write, then the change the browser reports for it.
	await wait(); await wait();
	check(Array.isArray(panel.local.aiFeedback) && panel.local.aiFeedback.length === 1 && panel.local.aiFeedback[0].verdict === 'useful',
		'the rating is stored');
	const active = doc.activeElement;
	check(active === useful && useful.isConnected,
		`focus stays on the pressed Useful control once the storage listener has run (focus is on ${active ? active.tagName : 'nothing'})`);
	check(useful.getAttribute('aria-pressed') === 'true', 'the pressed control shows as pressed');

	const notRight = holder.querySelector('.ai-rating-btn[data-ai-rating="not-right"]');
	if (notRight) {
		notRight.focus();
		press(notRight);
		await wait(); await wait();
		check(doc.activeElement === notRight && notRight.isConnected && notRight.getAttribute('aria-pressed') === 'true',
			'changing the rating to Not right keeps focus on Not right');
	}

	if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
	console.log('AI rating focus checks passed');
	process.exit(0);
})();
