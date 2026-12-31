// Focused smoke for the side panel's wording, focus and disclosure rules
// across the Scanning view, the helpers and the walkthrough:
// - a missing screenshot is captured from the finding's own card, the export
//   warning groups those findings into one pluralised line with a jump to the
//   first, and the jump puts focus on that card's capture control;
// - a refused Workbench hand-off offers Open the Workbench, which opens the
//   saved address or the published one and puts focus back on the action to
//   retry; one refused under AT-safe mode names the control that turns it
//   off instead;
// - findings and manual checks are counted in those words, and the export
//   explains once why its merged count is lower than the Results count;
// - the sitemap review's Discard says the scans stay and leaves focus on the
//   action that starts a new suggestion;
// - a refused sitemap or Workbench address is said beside its field and stays
//   as typed, and a button that hides itself hands focus on: the sitemap's
//   confirm and Cancel, and Scan anyway;
// - a saved Workbench address keeps its path, so Open the Workbench opens
//   that page; an address saved earlier as a bare origin still opens;
// - a skipped heading level counts as a structural warning;
// - target-size and tab-stop rows name the control by role, state the size
//   once, and keep the selector behind a disclosure; an inspector's count
//   sentence is not repeated over its list;
// - AI settings put the fields before Test connection and Turn on all AI
//   features, show an address example, and an incomplete Save focuses the
//   first empty field;
// - a keyboard-started scan moves focus to the Results heading, and focus the
//   browser drops while the scan button is disabled comes back to Scan this
//   page after a pointer scan or a failed one;
// - a finding card names its page and its rule in words, keeps the axe rule
//   id inside the rule help disclosure, closes with Remove in its own footer,
//   and states when a screenshot has yet to be taken;
// - an empty session shows one line under Scan this page and keeps Scan all
//   sample pages out of view until the sample has a page, and a disabled
//   Scan all sample pages says why;
// - the walkthrough counts stage and check, the on-page card counts the
//   same way, and the sweep's explanation stays behind a disclosure;
// - the current-page line names a sample page once, Clear all results shows
//   only with something to clear, Scanner-internal rule ids stay hidden, an
//   undecided manual check says how it exports, Stop recording shows only
//   while recording, and the tutorial's practice-page step moves on only once
//   the page is open;
// - the worker's sitemap scoring counts the same findings the panel does;
// - a card capture that opens another page says so in a hint the button is
//   described by, and focus comes back to the same card once the capture
//   lands, whichever arrives first of the worker's answer and the rebuild;
//   a capture from one affected element brings focus back the same way.
// Drives the real sidepanel.html and sidepanel.js in jsdom behind a small
// chrome.* stub; the worker's answers are scripted.
//
// Run: node extension/tests/smoke_panel_polish.js   (requires jsdom at the repo root)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { functionSourceIn, cssDeclaration } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(cond, msg, detail) {
	if (cond) console.log('  OK ' + msg);
	else { console.error('  FAIL ' + msg + (detail ? `\n       ${detail}` : '')); failures += 1; }
}

const html = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.html'), 'utf8');
// The panel's own script order, read from its page.
const SHARED = Array.from(html.matchAll(/<script src="\.\.\/shared\/([^"]+)"><\/script>/g), match => match[1]);
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const settle = async () => { for (let i = 0; i < 6; i += 1) await tick(); };

const PAGE = 'https://example.test/';
const PAGE_TWO = 'https://example.test/two';

function boot({ session, stored = {}, respond, tab } = {}) {
	const vc = new VirtualConsole();
	vc.on('jsdomError', err => console.error('JSDOM ERROR:', err && err.stack || err));
	const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc, url: 'chrome-extension://smoke/sidepanel/sidepanel.html' });
	const { window } = dom;
	if (window.HTMLElement) window.HTMLElement.prototype.scrollIntoView = () => {};
	const storage = JSON.parse(JSON.stringify(stored));
	if (session) storage.session = JSON.parse(JSON.stringify(session));
	const sessionStore = {};
	const listeners = [];
	const runtimeListeners = [];
	const sent = [];
	const created = [];
	const pageTab = tab === undefined ? { url: PAGE, title: 'Example' } : tab;
	window.chrome = {
		storage: {
			local: {
				get: keys => {
					const out = {};
					(keys == null ? Object.keys(storage) : (Array.isArray(keys) ? keys : [keys])).forEach(k => { if (k in storage) out[k] = storage[k]; });
					return Promise.resolve(out);
				},
				set: obj => {
					const changes = {};
					Object.keys(obj).forEach(k => { changes[k] = { oldValue: storage[k], newValue: obj[k] }; storage[k] = obj[k]; });
					setTimeout(() => listeners.forEach(fn => fn(changes, 'local')), 0);
					return Promise.resolve();
				},
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete storage[k]; }); return Promise.resolve(); },
			},
			session: {
				get: keys => { const out = {}; (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in sessionStore) out[k] = sessionStore[k]; }); return Promise.resolve(out); },
				set: obj => { Object.keys(obj).forEach(k => { sessionStore[k] = obj[k]; }); return Promise.resolve(); },
				remove: keys => { (Array.isArray(keys) ? keys : [keys]).forEach(k => { delete sessionStore[k]; }); return Promise.resolve(); },
			},
			onChanged: { addListener: fn => listeners.push(fn) },
		},
		runtime: {
			connect: () => ({ onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} }),
			onMessage: { addListener: fn => runtimeListeners.push(fn) },
			getURL: relativePath => `chrome-extension://smoke/${String(relativePath || '')}`,
			sendMessage: message => {
				sent.push(JSON.parse(JSON.stringify(message)));
				const scripted = respond ? respond(message) : undefined;
				if (scripted !== undefined) return Promise.resolve(scripted);
				if (message && message.type === 'scanner:get-page-tab') return Promise.resolve(pageTab ? { ok: true, tab: pageTab } : { ok: false });
				return Promise.resolve({ ok: false, error: 'stubbed' });
			},
		},
		tabs: {
			getCurrent: cb => cb(null),
			create: options => { created.push(options); return Promise.resolve({ id: 99 }); },
			onActivated: { addListener() {} },
			onUpdated: { addListener() {} },
		},
		commands: { getAll: () => Promise.resolve([]) },
		windows: { onFocusChanged: { addListener() {} } },
	};
	window.fetch = url => {
		const file = path.join(ROOT, String(url).replace(/^chrome-extension:\/\/smoke\//, ''));
		if (!fs.existsSync(file)) return Promise.reject(new Error('no such bundled file'));
		const body = fs.readFileSync(file, 'utf8');
		return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(body)) });
	};
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'boot.js'), 'utf8'));
	SHARED.forEach(file => window.eval(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8')));
	window.eval(fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8'));
	// A pointer click reports its click count; a keyboard activation reports 0.
	const click = (el, detail = 1) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail }));
	const deliver = message => runtimeListeners.forEach(fn => fn(message, { id: 'smoke' }, () => {}));
	const write = (key, value) => {
		storage[key] = value;
		listeners.forEach(fn => fn({ [key]: { newValue: value } }, 'local'));
	};
	return { window, document: window.document, storage, sent, created, click, deliver, write };
}

function violation(id, ruleId, pageUrl, extra) {
	return Object.assign({
		id,
		status: 'violation',
		description: 'The control has no accessible name.',
		ruleId,
		elements: [{ id: `${id}-occ-1`, target: `button.${id}`, html: `<button class="${id}"></button>` }],
		wcagCriteria: [{ wcag: '4.1.2', wcagText: 'Name, Role, Value' }],
		pageUrl,
		pageTitle: pageUrl === PAGE ? 'Example' : 'Example two',
		page: { url: pageUrl, title: pageUrl === PAGE ? 'Example' : 'Example two' },
	}, extra || {});
}

const SESSION = {
	settings: { includeTagStrip: true },
	pages: {
		[PAGE]: { url: PAGE, title: 'Example', violationCount: 3, needsReviewCount: 1 },
		[PAGE_TWO]: { url: PAGE_TWO, title: 'Example two', violationCount: 1, needsReviewCount: 0 },
	},
	samplePlan: [{ id: 'sp-1', url: PAGE, name: 'Example' }, { id: 'sp-2', url: PAGE_TWO, name: 'Second page' }],
	findings: [
		violation('v-one', 'button-name', PAGE),
		violation('v-two', 'button-name', PAGE_TWO),
		violation('v-three', 'link-name', PAGE, { description: 'The link has no accessible name.', severity: '', axeHelp: 'Links must have discernible text in color' }),
		violation('v-internal', 'scanner-internal-check', PAGE, { description: 'The page needs a manual look.' }),
		{
			id: 'r-one',
			status: 'needsReview',
			description: 'The colour contrast of this text could not be measured.',
			ruleId: 'color-contrast',
			elements: [{ id: 'r-one-occ-1', target: 'p.note', html: '<p class="note">Note</p>' }],
			wcagCriteria: [{ wcag: '1.4.3', wcagText: 'Contrast (Minimum)' }],
			pageUrl: PAGE,
			page: { url: PAGE, title: 'Example' },
		},
	],
	parked: [],
};

const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

(async () => {
	console.log('Side panel wording, focus and disclosures');

	// ---- Findings, export warnings and the jump to the first gap ----------
	{
		const { document, click, window } = boot({ session: SESSION });
		await settle();
		const ScannerContent = window.ScannerContent;
		const stat = hash => text(document.querySelector(`#summary-bar a[href="${hash}"]`));
		check(stat('#results-region') === ScannerContent.text('state.scan.findings', { count: 4 }),
			'the summary counts findings, never violations');
		check(stat('#review-heading') === ScannerContent.text('summary.check', { count: 1 }),
			'the summary counts manual checks');

		const card = document.querySelector('#results-list [data-finding-id="v-three"]');
		const capture = card && card.querySelector('.finding-shot-gap button[data-role="card-capture"]');
		check(!!capture && !capture.closest('details.element-list'), 'a finding with no screenshot carries its capture control on the card');
		check(!!card && !/to try again/.test(text(card.querySelector('.finding-shot-gap'))), 'the capture gap does not repeat a retry sentence beside its button');

		const counts = text(document.querySelector('#export-warnings .export-counts'));
		check(counts.startsWith(`${ScannerContent.text('export.readyMerged', { count: 3, sources: 4 })}. `),
			'the export leads with its merged count and how many findings in Results it was built from', counts);
		const walkthroughTotal = window.ScannerGuided.guidedProgress(SESSION).total;
		check(counts.endsWith(`. ${ScannerContent.text('export.walkthroughAnswered', { answered: 0, total: walkthroughTotal })}.`),
			'the walkthrough count names the walkthrough, so it cannot be read against the findings', counts);
		check(!/ready|unresolved|manual check/.test(counts),
			'the counts never call the export ready nor repeat the manual checks the note below asks about', counts);
		const warning = text(document.querySelector('#export-warnings .export-warning'));
		check(warning.includes(ScannerContent.text('screenshot.openAndCaptureMany')), 'several findings without a screenshot share one pluralised action');
		check(warning.includes(ScannerContent.text('export.unresolvedOne')), 'the unresolved note names manual checks');
		const jump = document.querySelector('#export-warnings button[data-export-act="jump-to-finding"]');
		check(!!jump && text(jump) === ScannerContent.text('screenshot.goToFirst'), 'the warning offers a jump to the first finding without a screenshot');
		if (jump) {
			click(jump);
			await settle();
			const active = document.activeElement;
			check(!!active && active.dataset.role === 'card-capture' && !!active.closest('#results-list'),
				'the jump puts focus on that finding’s capture control');
		}

		check(!/scanner-internal-check/.test(text(document.getElementById('results-list'))), 'a Scanner-internal rule id is not shown on its card');
		const linkCard = document.querySelector('#results-list [data-finding-id="v-three"]');
		const linkMeta = linkCard && linkCard.querySelector('.finding-meta');
		check(!!linkMeta && text(linkMeta).includes('Links must have discernible text in colour') && !/\bcolor\b/.test(text(linkMeta)),
			'the card names its rule in words, in British English');
		check(!!linkMeta && !/link-name/.test(text(linkMeta)), 'the card line never shows the axe rule id');
		const ruleIdLine = linkCard && linkCard.querySelector('[data-role="rule-id"]');
		check(!!ruleIdLine && text(ruleIdLine).includes(ScannerContent.text('occurrence.ruleIdLabel'))
			&& text(ruleIdLine.querySelector('code')) === 'link-name' && !!ruleIdLine.closest('details.fix-details'),
			'the axe rule id stays as reference, inside the rule help disclosure');
		check(!document.querySelector('#results-list [data-finding-id="v-internal"] [data-role="rule-id"]'),
			'a Scanner-internal check has no rule id line anywhere');

		// Every card names its page, the current tab's included.
		const pageLine = cardId => text(document.querySelector(`#results-list [data-finding-id="${cardId}"] .finding-page-line`));
		check(pageLine('v-one').endsWith('Example') && !pageLine('v-one').includes('Example two'), 'a finding on the current tab still names its page');
		check(pageLine('v-two').endsWith('Example two'), 'a finding on another page names its page');

		// Remove closes the card in its own footer, after the evidence and
		// guidance, never in the row of actions between them.
		const twoCard = document.querySelector('#results-list [data-finding-id="v-two"]');
		const footer = twoCard && twoCard.lastElementChild;
		check(!!footer && footer.dataset.role === 'card-footer' && !!footer.querySelector('button[data-act="remove"]'),
			'Remove sits in the card footer, the card’s last block');
		check(!!twoCard && twoCard.querySelectorAll('button[data-act="remove"]').length === 1
			&& !!twoCard.querySelector('.finding-actions:not([data-role="card-footer"]) button[data-act="open-page"]'),
			'the main action row keeps Open page and no longer holds Remove');
		check(!!footer && !!footer.querySelector('button[data-act="remove"].btn-danger-ghost'), 'Remove keeps the quiet destructive style');
		const elementList = twoCard && twoCard.querySelector('details.element-list');
		check(!!elementList && !!(elementList.compareDocumentPosition(footer) & window.Node.DOCUMENT_POSITION_FOLLOWING),
			'the footer follows the affected elements');
		const removeBtn = footer && footer.querySelector('button[data-act="remove"]');
		if (removeBtn) {
			click(removeBtn, 0);
			await settle();
			const confirmBtn = document.activeElement;
			check(!!confirmBtn && confirmBtn.dataset.act === 'confirm-remove' && confirmBtn.closest('[data-role="card-footer"]'),
				'the remove confirmation opens in the footer and takes focus');
			const cancel = document.querySelector('#results-list [data-finding-id="v-two"] [data-role="card-footer"] button[data-act="cancel-remove"]');
			if (cancel) { click(cancel, 0); await settle(); }
			check(document.activeElement && document.activeElement.dataset.act === 'remove', 'Cancel returns focus to Remove');
		}

		// A screenshot not taken yet is a neutral note; only a failed capture
		// is an error.
		const notYet = linkCard && linkCard.querySelector('.finding-shot-missing');
		check(!!notYet && notYet.dataset.screenshotState === 'not-yet', 'a screenshot not taken yet presents as not-yet');
		// jsdom computes no stylesheet colours, so the tone is read from the
		// panel's rules: the not-yet line takes the ordinary text token, the failed
		// state takes the failure token, and the text token clears
		// 4.5:1 on the card ground in both schemes.
		const css = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.css'), 'utf8');
		check(cssDeclaration(css, '.finding-shot-missing', 'color') === 'var(--text)',
			'a missing screenshot line uses the ordinary text colour');
		check(cssDeclaration(css, '.finding-shot-missing[data-screenshot-state="capture-failed"]', 'color') === 'var(--fail)',
			'only a failed capture takes the error colour');
		const token = name => { const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css); return m ? m[1] : ''; };
		const luminance = hex => {
			const channel = i => { const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
			return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
		};
		const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
		[['light', '--text', '--bg-card'], ['dark', '--dark-text', '--dark-bg-card']].forEach(([scheme, fg, bg]) => {
			const value = token(fg) && token(bg) ? ratio(token(fg), token(bg)) : 0;
			check(value >= 4.5, `the screenshot note clears 4.5:1 on the ${scheme} card ground`, value.toFixed(2));
		});

		const status = Array.from(document.querySelectorAll('[data-role="review-status"]'))
			.find(el => text(el) === ScannerContent.text('review.status.unresolved'));
		check(!!status, 'an undecided manual check says how it exports');

		const line = text(document.getElementById('current-page-line'));
		check(line === ScannerContent.text('page.current', { page: 'Example' }), 'a sample page named like its tab is not named twice');
		window.close();
	}

	// ---- Current page with a distinct sample name; Clear all results -------
	{
		const { document, click, window } = boot({ session: SESSION, tab: { url: PAGE_TWO, title: 'Example two' } });
		await settle();
		check(text(document.getElementById('current-page-line')) === window.ScannerContent.text('page.currentInSample', { page: 'Example two', name: 'Second page' }),
			'a sample page with its own name is still named');
		const clear = document.getElementById('clear-session-btn');
		check(!clear.hidden, 'Clear all results shows while there are results');
		click(clear);
		await settle();
		click(document.getElementById('clear-yes'));
		await settle();
		check(clear.hidden, 'Clear all results hides once nothing is left to clear');
		check(document.activeElement === document.getElementById('scan-btn'), 'after clearing, focus moves to Scan this page');
		window.close();
	}

	// ---- An empty sample: one line under Scan this page, no disabled button --
	{
		const { document, window } = boot({});
		await settle();
		check(document.getElementById('clear-session-btn').hidden, 'a panel with nothing recorded offers no Clear all results');
		check(!document.querySelector('#coverage-list .empty-note'), 'the empty sample draws no placeholder of its own');
		const line = text(document.getElementById('scan-empty-line'));
		check(!document.getElementById('scan-empty-line').hidden && line === window.ScannerContent.text('scan.empty') && !/adopt/i.test(line),
			'one line under Scan this page names the two ways to start');
		const driveBtn = document.getElementById('auto-drive-btn');
		const hint = document.getElementById('auto-drive-hint');
		check(driveBtn.hidden && hint.hidden && !driveBtn.hasAttribute('aria-describedby'),
			'Scan all sample pages stays out of view, with no reason, until the sample has a page');
		window.close();
	}
	{
		const allScanned = JSON.parse(JSON.stringify(SESSION));
		const { document, window } = boot({ session: allScanned });
		await settle();
		const hint = document.getElementById('auto-drive-hint');
		check(document.getElementById('auto-drive-btn').disabled && hint.textContent.includes(window.ScannerContent.text('sample.autoDriveAllScanned')),
			'with every sample page scanned the reason says so');
		window.close();
	}
	{
		const partial = JSON.parse(JSON.stringify(SESSION));
		partial.samplePlan.push({ id: 'sp-3', url: 'https://example.test/three', name: 'Third' });
		const { document, window } = boot({ session: partial });
		await settle();
		check(!document.getElementById('auto-drive-btn').hidden && !document.getElementById('auto-drive-btn').disabled
			&& document.getElementById('auto-drive-hint').hidden
			&& !document.getElementById('auto-drive-btn').hasAttribute('aria-describedby'),
			'an available Scan all sample pages shows and carries no reason');
		window.close();
	}

	// ---- A keyboard-started scan moves focus to the Results heading --------
	{
		const { document, click, window } = boot({ session: SESSION, respond: m => (m.type === 'scanner:scan-active-tab' ? { ok: true } : undefined) });
		await settle();
		// A session with a sample opens on the walkthrough, so the auditor
		// selects Scanning before scanning.
		click(document.getElementById('view-tab-scanning'));
		await settle();
		const scanBtn = document.getElementById('scan-btn');
		scanBtn.focus();
		click(scanBtn, 0);
		await settle();
		check(document.activeElement === document.querySelector('[data-section-heading="results"]'), 'a scan started from the keyboard moves focus to the Results heading');
		scanBtn.focus();
		click(scanBtn, 1);
		await settle();
		check(document.activeElement === scanBtn, 'a scan started with the pointer leaves focus where it was');
		window.close();
	}

	// ---- Focus the browser drops while the scan button is disabled ---------
	// Chromium moves focus to the body when a focused button is disabled; jsdom
	// does not, so the scripted worker drops it the same way mid-scan.
	for (const [label, detail, answer, expected] of [
		['a keyboard scan', 0, { ok: true }, 'results'],
		['a pointer scan', 1, { ok: true }, 'scan'],
		['a keyboard scan that fails', 0, { ok: false, error: 'The page could not be read.' }, 'scan'],
	]) {
		let doc = null;
		const { document, click, window } = boot({
			session: SESSION,
			respond: m => {
				if (m.type !== 'scanner:scan-active-tab') return undefined;
				if (doc && doc.activeElement) doc.activeElement.blur();
				return answer;
			},
		});
		doc = document;
		await settle();
		click(document.getElementById('view-tab-scanning'));
		await settle();
		const scanBtn = document.getElementById('scan-btn');
		scanBtn.focus();
		click(scanBtn, detail);
		await settle();
		const target = expected === 'results' ? document.querySelector('[data-section-heading="results"]') : scanBtn;
		check(document.activeElement === target,
			`${label}: focus lands on ${expected === 'results' ? 'the Results heading' : 'Scan this page'}, never the page body`);
		window.close();
	}

	// Retry must enter the normal scan path and keep the activation method.
	{
		let attempts = 0;
		const { document, click, window } = boot({
			session: SESSION,
			respond: message => {
				if (message.type !== 'scanner:scan-active-tab') return undefined;
				attempts += 1;
				return attempts === 1 ? { ok: false, error: 'The page could not be read.' } : { ok: true };
			},
		});
		await settle();
		click(document.getElementById('view-tab-scanning'));
		await settle();
		const scan = document.getElementById('scan-btn');
		scan.focus();
		click(scan, 0);
		await settle();
		const label = window.ScannerContent.text('state.list.scanAgain');
		const retry = Array.from(document.querySelectorAll('#scan-status + .panel-failure button')).find(button => button.textContent === label);
		check(!!retry, 'the failed scan offers a retry');
		if (retry) {
			retry.focus();
			click(retry, 0);
			await settle();
		}
		check(attempts === 2 && document.activeElement === document.querySelector('[data-section-heading="results"]'),
			'retrying from the keyboard scans again and focuses results');
		window.close();
	}

	// ---- Open the Workbench after a refused hand-off ------------------------
	for (const [label, saved, expected] of [
		['no saved address', '', 'https://auditpad.org/workbench/'],
		['a saved address', 'http://localhost:8080/fettle/index.html', 'http://localhost:8080/fettle/index.html'],
		['a bare origin saved earlier', 'http://localhost:8080', 'http://localhost:8080/'],
	]) {
		const { document, click, created, window } = boot({
			session: SESSION,
			stored: saved ? { panelSettings: { workbenchOrigin: saved } } : {},
			respond: m => (m.type === 'scanner:bridge-check' ? { ok: true, workbench: false, error: '' } : undefined),
		});
		await settle();
		const adopt = document.getElementById('adopt-pages-btn');
		document.getElementById('sample-more-details').open = true;
		click(adopt);
		await settle();
		check(text(document.getElementById('auto-drive-status')) === window.ScannerContent.text('workbench.notActive'),
			`${label}: the refusal says the active tab is not the Workbench`);
		const open = document.querySelector('[data-role="open-workbench"] button');
		check(!!open, `${label}: the refusal offers Open the Workbench`);
		if (open) {
			click(open);
			await settle();
			check(created.length === 1 && created[0].url === expected, `${label}: Open the Workbench opens ${expected}`, JSON.stringify(created));
			check(text(document.getElementById('auto-drive-status')) === window.ScannerContent.text('workbench.opened', { action: text(adopt) }),
				`${label}: the status says what to select once it has loaded`);
			check(!document.querySelector('[data-role="open-workbench"]') && document.activeElement === adopt,
				`${label}: the offer goes and focus returns to the action to retry`);
		}
		window.close();
	}

	// ---- A hand-off refused under AT-safe mode -------------------------------
	{
		const { document, click, window } = boot({
			session: Object.assign({}, SESSION, { guided: { answers: {}, planIndex: 0, atSafe: true } }),
			// The worker refuses the page touch with its reason; the panel
			// shows its own line in place of the worker's.
			respond: m => (m.type === 'scanner:bridge-check' ? { ok: true, workbench: false, error: 'Refused.', reason: 'at-safe' } : undefined),
		});
		await settle();
		// A session with a sample opens on the guided audit.
		click(document.getElementById('view-tab-scanning'));
		await settle();
		document.getElementById('sample-more-details').open = true;
		click(document.getElementById('adopt-pages-btn'));
		await settle();
		check(text(document.getElementById('auto-drive-status')) === window.ScannerContent.text('error.atSafe'),
			'a hand-off refused under AT-safe mode names the Guided audit tab and the control that turns it off',
			text(document.getElementById('auto-drive-status')));
		check(!document.querySelector('[data-role="open-workbench"]'), 'and offers no Open the Workbench, which would be refused the same way');
		window.close();
	}

	// ---- Sitemap review: Discard says the scans stay ------------------------
	{
		const sitemapSuggestion = {
			phase: 'scored',
			all: [
				{ url: 'https://example.test/a', name: 'A', violationCount: 2, newViolationCount: 2, elementTypes: [] },
				{ url: 'https://example.test/b', name: 'B', violationCount: 1, newViolationCount: 0, elementTypes: [] },
			],
		};
		const { document, click, window } = boot({
			session: SESSION,
			stored: { sitemapSuggestion },
			respond: m => (m.type === 'scanner:sitemap-discard' ? { ok: true } : undefined),
		});
		await settle();
		// The sitemap review lives in the Scanning view, and a session with a
		// sample opens on the walkthrough.
		click(document.getElementById('view-tab-scanning'));
		await settle();
		document.getElementById('sample-more-details').open = true;
		const discard = document.querySelector('#sitemap-review button[data-candidate-act="discard"]');
		check(!!discard && text(discard) === window.ScannerContent.text('sitemap.discardAction'), 'the sitemap close action says the scan results stay');
		if (discard) {
			discard.focus();
			click(discard);
			await settle();
			check(text(document.getElementById('sitemap-status')).includes(window.ScannerContent.text('sitemap.discarded')), 'the discard status says the scans stay');
			check(document.activeElement === document.getElementById('sitemap-suggest-btn'), 'after Discard focus returns to the suggestion action');
		}
		window.close();
	}

	// ---- Sitemap: the address refusal, and focus after each confirm button ---
	{
		const discovered = { phase: 'discovered', sitemapUrl: 'https://example.test/sitemap.xml', candidates: [{ url: 'https://example.test/a' }] };
		const { document, click, window, storage, sent } = boot({
			session: SESSION,
			respond: m => {
				if (m.type === 'scanner:sitemap-discard') return { ok: true };
				if (m.type === 'scanner:sitemap-score') { storage.sitemapSuggestion = null; return { ok: true }; }
				if (m.type !== 'scanner:sitemap-discover') return undefined;
				storage.sitemapSuggestion = m.sitemapUrl ? discovered : { phase: 'error', outcome: 'no-sitemap', origin: 'https://example.test' };
				return m.sitemapUrl ? { ok: true } : { ok: false, outcome: 'no-sitemap' };
			},
		});
		await settle();
		click(document.getElementById('view-tab-scanning'));
		await settle();
		document.getElementById('sample-more-details').open = true;
		const suggest = document.getElementById('sitemap-suggest-btn');
		const field = document.getElementById('sitemap-address-input');
		const submit = async value => {
			field.value = value;
			document.getElementById('sitemap-address-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
			await settle();
		};
		click(suggest);
		await settle();
		await submit('example dot test');
		const error = document.getElementById('sitemap-address-input-error');
		check(!!error && field.nextElementSibling === error && error.textContent === window.ScannerContent.text('sitemap.outcome.invalidAddress')
			&& field.value === 'example dot test' && field.getAttribute('aria-invalid') === 'true'
			&& field.getAttribute('aria-describedby') === error.id && document.activeElement === field
			&& !sent.some(m => m.type === 'scanner:sitemap-discover' && m.sitemapUrl),
			'an address that is not one is refused beside its field, kept as typed and never sent');
		await submit('https://example.test/sitemap.xml');
		check(!document.getElementById('sitemap-address-input-error') && !field.hasAttribute('aria-invalid')
			&& document.activeElement === document.getElementById('sitemap-confirm-yes'),
			'a corrected address clears the refusal and moves focus to the confirmation');
		click(document.getElementById('sitemap-confirm-no'));
		await settle();
		check(document.activeElement === suggest, 'Cancel puts focus back on the suggestion action');
		click(suggest);
		await settle();
		await submit('https://example.test/sitemap.xml');
		click(document.getElementById('sitemap-confirm-yes'));
		await settle();
		check(document.activeElement === document.getElementById('sitemap-status'), 'starting the scan moves focus to the line that reports it');
		window.close();
	}

	// ---- The Workbench address is refused beside its field ------------------
	{
		const { document, click, window, storage } = boot({ session: SESSION, stored: { panelSettings: { workbenchOrigin: 'https://workbench.example' } } });
		await settle();
		click(document.getElementById('settings-btn'));
		await settle();
		const field = document.getElementById('set-workbench-origin');
		const enter = async value => {
			field.value = value;
			field.dispatchEvent(new window.Event('input', { bubbles: true }));
			field.dispatchEvent(new window.Event('change', { bubbles: true }));
			await settle();
		};
		await enter('workbench');
		const error = document.getElementById('set-workbench-origin-error');
		check(!!error && field.value === 'workbench' && field.nextElementSibling === error && field.getAttribute('aria-invalid') === 'true'
			&& field.getAttribute('aria-describedby') === error.id
			&& storage.panelSettings.workbenchOrigin === 'https://workbench.example',
			'an address that is not one is refused beside its field, kept as typed, and the saved one stays');
		click(document.getElementById('set-fixes'));
		await settle();
		check(field.value === 'workbench', 'another setting saved meanwhile leaves the typed address alone');
		await enter('https://other.example');
		check(!document.getElementById('set-workbench-origin-error') && !field.hasAttribute('aria-describedby')
			&& storage.panelSettings.workbenchOrigin.startsWith('https://other.example'), 'a corrected address clears the refusal and is saved');
		window.close();
	}

	// ---- Scan anyway hands focus on before it hides --------------------------
	{
		const { document, click, window } = boot({
			session: SESSION,
			respond: m => (m.type !== 'scanner:scan-state' ? undefined
				: m.force ? { ok: false, error: 'stubbed' } : { ok: false, reason: 'page-unchanged' }),
		});
		await settle();
		click(document.getElementById('view-tab-scanning'));
		await settle();
		click(document.getElementById('state-scan-btn'));
		document.getElementById('state-scan-label').value = 'Menu open';
		click(document.getElementById('state-scan-confirm'));
		await settle();
		const anyway = document.getElementById('state-scan-anyway');
		check(document.activeElement === anyway, 'an unchanged page offers Scan anyway, in focus');
		click(anyway);
		await settle();
		check(anyway.hidden && document.activeElement === document.getElementById('state-scan-confirm')
			&& document.getElementById('state-scan-label').value === 'Menu open',
			'a forced scan that fails leaves focus on Scan now and the label as typed');
		window.close();
	}

	// ---- Helpers: structure, targets, tables, tab stops ---------------------
	{
		const { document, click, deliver, window } = boot({
			session: SESSION,
			respond: m => {
				if (m.type === 'scanner:helper-inspect' && m.command === 'helper:structure-collect') {
					return {
						ok: true,
						headings: [{ level: 1, text: 'Welcome' }, { level: 3, text: 'Opening times' }],
						landmarks: [{ role: 'main', label: '' }],
						analysis: {
							pageFlags: [],
							landmarkFlags: [],
							outline: [
								{ level: 1, text: 'Welcome', flags: [] },
								{ level: 3, text: 'Opening times', flags: [{ type: 'skipped-level', message: 'Skips from H1 to H3.' }] },
							],
						},
					};
				}
				if (m.type === 'scanner:helper-inspect' && m.command === 'helper:tables-collect') {
					return {
						ok: true,
						inspection: {
							count: 2,
							flaggedCount: 0,
							items: [{ label: 'Prices', flags: [], selector: 'table.prices' }, { label: 'Times', flags: [], selector: 'table.times' }],
							notes: [],
						},
					};
				}
				if (m.type === 'scanner:helper-run' && m.command === 'helper:targets-scan') {
					return {
						ok: true,
						result: {
							total: 3,
							inlineExcluded: 0,
							undersizedButSpaced: [],
							notes: [],
							failures: [{
								selector: 'div.toolbar > button:nth-child(2)', tag: 'button', role: '', type: '', name: 'Close',
								width: 20, height: 20, reason: 'The target is 20×20 CSS px and sits closer than 24 px to a neighbouring target.',
							}, {
								selector: 'nav a:nth-child(2)', tag: 'a', role: '', type: '', name: 'Plots',
								width: 42.7, height: 17, size: '43×17', reason: 'The target is 43×17 CSS px and sits closer than 24 px to a neighbouring target.',
							}],
						},
					};
				}
				return undefined;
			},
		});
		await settle();
		const structure = document.getElementById('helper-structure');
		structure.open = true;
		click(structure.querySelector('button[data-helper-act="structure-review"]'));
		await settle();
		const results = structure.querySelector('[data-role="helper-results"]');
		check(/^1\b/.test(text(results.querySelector('[data-role="structure-warning-count"]'))), 'a skipped heading level counts as a structural warning');
		check(text(results).includes('Opening times') && text(results).includes('Skips from H1 to H3.') && !/No structural warnings/.test(text(results)),
			'the skipped heading is listed among the warnings, not under a no-warnings line');

		const targets = document.getElementById('helper-targetSize');
		targets.open = true;
		click(targets.querySelector('button[data-helper-act="targets-scan"]'));
		await settle();
		const row = targets.querySelector('[data-role="helper-results"] li');
		check(!!row && /^button\b/i.test(text(row)) && text(row).includes('Close') && text(row).includes('20×20')
			&& text(row).includes(window.ScannerContent.text('helper.target.closer')),
			'a target row names the control by role and states its size once');
		check(!!row && (text(row).match(/20×20/g) || []).length === 1, 'the size appears once in the row');
		const measured = targets.querySelectorAll('[data-role="helper-results"] li')[1];
		check(!!measured && /^link\b/i.test(text(measured)) && text(measured).includes('Plots') && text(measured).includes('43×17')
			&& !/42\.7/.test(text(measured)),
			'a measured size reads in whole pixels', measured && text(measured));
		const code = row && row.querySelector('details.target-code');
		check(!!code && !code.open && /div\.toolbar/.test(text(code)), 'the selector sits behind a closed Show code disclosure');

		const tables = document.getElementById('helper-tables');
		tables.open = true;
		click(tables.querySelector('button[data-helper-act="inspect-collect"]'));
		await settle();
		const tableStatus = text(tables.querySelector('[data-role="helper-status"]'));
		const tableResults = text(tables.querySelector('[data-role="helper-results"]'));
		const tableHeading = text(tables.querySelector('[data-role="helper-results"] .helper-note'));
		check(/\b2\b/.test(tableStatus) && (tableResults.match(/\b2\b/g) || []).length === 1
			&& tableHeading.includes('(2)') && tableResults.startsWith(tableHeading),
			'the tables tool states its count once, with a heading over the list');

		const tabStops = document.getElementById('helper-tabStops');
		tabStops.open = true;
		const stop = tabStops.querySelector('button[data-helper-act="tab-stop"]');
		check(!!stop && stop.hidden, 'Stop recording is hidden while nothing is recording');
		deliver({ type: 'helper:tab-event', stop: { order: 1, tag: 'select', role: '', type: '', name: 'Country', selector: '#country', frame: '' } });
		await settle();
		check(!stop.hidden, 'Stop recording shows once a recording is running');
		const stopRole = tabStops.querySelector('.tab-stop-list .stop-role');
		check(!!stopRole && text(stopRole) === 'combo box', 'a tab-stop row names the control by its role');
		window.close();
	}
	{
		const { window } = boot({});
		await settle();
		const label = spec => window.ScannerHelpers.controlRoleLabel(spec);
		check(label({ tag: 'summary' }) === 'disclosure' && label({ tag: 'input', type: 'checkbox' }) === 'check box'
			&& label({ tag: 'input', type: '' }) === 'text field' && label({ tag: 'div', role: 'button' }) === 'button'
			&& label({ tag: 'a' }) === 'link',
			'controlRoleLabel names controls the way a screen reader user hears them');
		window.close();
	}

	// ---- AI settings order, example and incomplete save ---------------------
	{
		const { document, click, window } = boot({});
		await settle();
		click(document.getElementById('settings-btn'));
		await settle();
		click(document.querySelector('#settings-group-ai > summary'));
		await settle();
		const order = ['ai-service-choice', 'ai-base-url', 'ai-key', 'ai-model', 'ai-remember-key', 'ai-test-btn', 'ai-save-btn', 'ai-advanced', 'ai-all-on-btn'].map(id => document.getElementById(id));
		const inOrder = order.every((el, i) => !!el && (i === 0 || !!(order[i - 1].compareDocumentPosition(el) & window.Node.DOCUMENT_POSITION_FOLLOWING)));
		check(inOrder, 'the AI address, key and text model precede Test, Save and Advanced');
		check(document.getElementById('ai-base-url').placeholder === window.ScannerContent.text('ai.panel.baseUrlHint')
			&& document.getElementById('ai-base-url-hint').hidden
			&& !document.getElementById('ai-base-url').hasAttribute('aria-describedby'),
			'the address field shows the example address inside the field and nowhere else', text(document.getElementById('ai-base-url-hint')));
		const hintLine = document.getElementById('ai-hint');
		check(!!hintLine && hintLine.nextElementSibling === document.getElementById('ai-all-on-btn').parentElement,
			'the Turn on all AI features hint sits directly above the actions it describes');
		check(!document.getElementById('ai-enabled'),
			'there is no separate switch for AI assistance beside Turn on all AI features');
		const chooser = document.getElementById('ai-service-choice');
		const addressRow = document.getElementById('ai-address-row');
		const address = document.getElementById('ai-base-url');
		const selectService = id => {
			chooser.value = id;
			chooser.dispatchEvent(new window.Event('change', { bubbles: true }));
		};
		check(addressRow.hidden && !chooser.value, 'an empty connection starts with the service picker');
		selectService('openrouter');
		check(!addressRow.hidden && address.readOnly && address.value.startsWith('https://openrouter.ai/'),
			'a named service derives a read-only address');
		selectService('other');
		address.value = 'http://ai.example.test/v1';
		click(document.getElementById('ai-test-btn'));
		await settle();
		check(!addressRow.hidden && !address.readOnly && address.getAttribute('aria-invalid') === 'true'
			&& document.activeElement === address, 'Other validates inline and focuses the address');
		address.value = 'https://ai.example.test/v1';
		address.dispatchEvent(new window.Event('input', { bubbles: true }));
		check(!address.hasAttribute('aria-invalid') && !document.getElementById('ai-base-url-error'),
			'correcting the address clears the inline error');
		document.getElementById('ai-key').value = 'example-test-key';
		document.getElementById('ai-model').value = '';
		click(document.getElementById('ai-save-btn'));
		await settle();
		check(document.activeElement === document.getElementById('ai-model') && !document.getElementById('ai-advanced').checked,
			'an incomplete Save focuses the required model with Advanced off', document.activeElement?.id);
		window.close();
	}

	// ---- Walkthrough progress line and sweep disclosure ---------------------
	{
		const { window } = boot({ session: SESSION });
		await settle();
		const plan = window.eval(`ScannerGuided.buildGuidedPlan(${JSON.stringify(SESSION)})`);
		const stageIds = [];
		plan.forEach(s => { if (s.stageId && !stageIds.includes(s.stageId)) stageIds.push(s.stageId); });
		const firstCheck = plan.findIndex(s => s.kind === 'check');
		const firstStageChecks = plan.filter(s => s.kind === 'check' && s.stageId === plan[firstCheck].stageId).length;
		const session = JSON.parse(JSON.stringify(SESSION));
		session.guided = { answers: {}, planIndex: firstCheck };
		const second = boot({ session });
		await settle();
		const line = text(second.document.getElementById('guided-stage-status'));
		const expectedLine = second.window.ScannerGuided.stepPositionText(plan, firstCheck);
		check(line === expectedLine
			&& expectedLine === second.window.ScannerContent.text('guided.position.check', { stage: plan[firstCheck].stageLabel, current: 1, total: firstStageChecks })
			&& second.document.getElementById('guided-stage-status').classList.contains('visually-hidden'),
			'the hidden status region names the stage and counts the check within it', line);
		const cardPosition = second.window.ScannerGuided.cardPayload(session, {}).position;
		check(!!cardPosition && !/Step /.test(cardPosition) && cardPosition === line,
			'the on-page card carries the same position as the panel status region', `${cardPosition} | ${line}`);
		const sweepIdx = plan.findIndex(s => s.kind === 'check' && window.ScannerGuided.sweepableStage(s.stageId)
			&& plan.findIndex(o => o.kind === 'check' && o.stageId === s.stageId) === plan.indexOf(s));
		if (sweepIdx >= 0) {
			const sweepSession = JSON.parse(JSON.stringify(SESSION));
			sweepSession.guided = { answers: {}, planIndex: sweepIdx };
			const third = boot({ session: sweepSession });
			await settle();
			const offer = third.document.querySelector('.guided-sweep-offer');
			const about = offer && offer.querySelector('details.guided-sweep-about');
			check(!!about && !about.open && !!about.querySelector('summary')
				&& !Array.from(offer.children).some(el => el.tagName === 'P'),
				'the sweep offer keeps its explanation behind a closed disclosure');
			third.window.close();
		} else {
			check(false, 'the plan has a page-led stage that offers a sweep');
		}
		second.window.close();
		window.close();
	}

	// ---- Tutorial: the practice-page step needs the page open ---------------
	{
		const { document, click, storage, window } = boot({ tab: { url: 'https://example.test/', title: 'Example' } });
		await settle();
		const state = window.ScannerTutorial.start();
		const chapter = window.ScannerTutorial.CHAPTERS.findIndex(c => c.steps.some(s => s.id === 'practice-page'));
		storage.tutorialState = Object.assign({}, state, { chapter: window.ScannerTutorial.CHAPTERS[chapter].id, step: 0 });
		const booted = boot({ stored: { tutorialState: storage.tutorialState }, tab: { url: 'https://example.test/', title: 'Example' } });
		await settle();
		const doc = booted.document;
		const practiceHeading = window.ScannerTutorial.CHAPTERS[chapter].steps.find(s => s.id === 'practice-page').heading;
		const heading = text(doc.getElementById('tutorial-heading'));
		check(heading === practiceHeading, 'the tutorial resumes on the practice-page step', heading);
		booted.click(doc.getElementById('tutorial-next'));
		await settle();
		check(text(doc.getElementById('tutorial-heading')) === practiceHeading, 'Next does not leave the step while the practice page is not open');
		check(text(doc.getElementById('tutorial-status')) === booted.window.ScannerContent.text('tutorial.practicePageFirst'), 'Next says to open the practice page first');
		check(doc.activeElement && doc.activeElement.dataset.tutorialAct === 'open-practice-page', 'focus goes to Open the practice page');
		booted.click(doc.querySelector('button[data-tutorial-act="open-practice-page"]'));
		await settle();
		booted.click(doc.getElementById('tutorial-next'));
		await settle();
		check(text(doc.getElementById('tutorial-heading')) !== practiceHeading, 'once the page has opened, Next moves on');
		booted.window.close();
		window.close();
		void document; void click;
	}

	// ---- The worker's sitemap scoring counts the panel's findings -----------
	{
		// Extracted and run, not matched as text: the worker file cannot be
		// loaded here, so the one pure function is lifted from it and called.
		const source = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
		const fnSource = functionSourceIn(source, 'findingsSummaryForPage');
		const findingsSummaryForPage = new Function(`${fnSource}; return findingsSummaryForPage;`)();
		const summary = findingsSummaryForPage({
			findings: [
				violation('a', 'button-name', PAGE),
				violation('b', 'region', PAGE, { advisory: true }),
				violation('c', 'link-name', PAGE, { stateLabel: 'Menu open' }),
				{ id: 'd', status: 'needsReview', ruleId: 'color-contrast', pageUrl: PAGE, wcagCriteria: [] },
				violation('e', 'image-alt', PAGE_TWO),
			],
		}, PAGE);
		check(summary.length === 1 && summary[0].ruleId === 'button-name',
			'sitemap scoring counts only the page’s own findings: no best-practice suggestions, page states or manual checks');
	}

	// ---- A card capture says it opens the page here, and focus comes back ----
	{
		const SHOT = 'data:image/png;base64,iVBORw0KGgo=';
		const withShot = (id, failed) => {
			const next = JSON.parse(JSON.stringify(SESSION));
			const target = next.findings.find(f => f.id === id);
			if (failed) Object.assign(target, { screenshotState: 'failed', screenshotError: 'The tab closed.' });
			else Object.assign(target, { screenshot: SHOT, screenshotState: 'present' });
			return next;
		};
		const cardIn = (document, id) => document.querySelector(`#results-list [data-finding-id="${id}"]`);

		for (const order of ['rebuild-first', 'answer-first']) {
			let env = null;
			env = boot({
				session: SESSION,
				respond: message => {
					if (message.type !== 'scanner:recapture') return undefined;
					if (order === 'rebuild-first') {
						env.write('session', withShot(message.findingId));
						return new Promise(resolve => setTimeout(() => resolve({ ok: true }), 60));
					}
					setTimeout(() => env.write('session', withShot(message.findingId)), 60);
					return { ok: true };
				},
			});
			const { document, click } = env;
			const ScannerContent = env.window.ScannerContent;
			await settle();
			const offTab = cardIn(document, 'v-two');
			const button = offTab && offTab.querySelector('button[data-role="card-capture"]');
			const hintId = button && button.getAttribute('aria-describedby');
			const hint = hintId && document.getElementById(hintId);
			check(!!button && text(button) === ScannerContent.text('screenshot.openAndCaptureAction'), `${order}: the off-tab card names the page it opens`);
			check(!!hint && text(hint) === ScannerContent.text('screenshot.opensInThisTab') && !!offTab.contains(hint),
				`${order}: the off-tab capture is described by a hint beside it that the page opens in this tab`);
			const onTabButton = cardIn(document, 'v-three').querySelector('button[data-role="card-capture"]');
			check(!!onTabButton && !onTabButton.hasAttribute('aria-describedby')
				&& !cardIn(document, 'v-three').querySelector('[data-role="card-capture-hint"]'),
				`${order}: a capture on the current tab opens nothing and carries no hint`);
			const ids = Array.from(document.querySelectorAll('[data-role="card-capture-hint"]')).map(el => el.id);
			check(ids.length > 0 && new Set(ids).size === ids.length, `${order}: every capture hint id is unique`);
			const elementCapture = offTab && offTab.querySelector('li[data-occurrence-id] button[data-act="recapture"]');
			const elementHintId = elementCapture && elementCapture.getAttribute('aria-describedby');
			const elementHint = elementHintId && document.getElementById(elementHintId);
			check(!!elementCapture && text(elementCapture) === ScannerContent.text('occurrence.captureScreenshot')
				&& !!elementHint && text(elementHint) === ScannerContent.text('screenshot.opensInThisTab') && elementHint.closest('li') === elementCapture.closest('li'),
				`${order}: an off-tab element capture is described by the same hint beside it`, elementCapture && elementCapture.outerHTML.slice(0, 160));
			const onTabElement = cardIn(document, 'v-three').querySelector('li[data-occurrence-id] button[data-act="recapture"]');
			check(!!onTabElement && (!onTabElement.hasAttribute('aria-describedby')
				&& !cardIn(document, 'v-three').querySelector('[data-role="occurrence-capture-hint"]')),
				`${order}: an element capture on the current tab carries no hint`);
			const allHintIds = Array.from(document.querySelectorAll('[data-role$="capture-hint"]')).map(el => el.id);
			check(new Set(allHintIds).size === allHintIds.length, `${order}: card and element capture hints never share an id`);

			button.focus();
			click(button, 0);
			for (let i = 0; i < 4; i += 1) await settle();
			const card = cardIn(document, 'v-two');
			const active = document.activeElement;
			check(!!card && !!active && active.matches('.shot-details > summary') && card.contains(active),
				`${order}: after the capture, focus is on the new Screenshot disclosure of the same card`,
				active ? active.outerHTML.slice(0, 120) : 'nothing focused');
			check(text(card && card.querySelector('[data-role="card-status"]')) === ScannerContent.text('screenshot.captured'),
				`${order}: the card states the capture landed`);
		}

		// A failed capture puts focus back on the capture control to retry.
		{
			let env = null;
			env = boot({
				session: SESSION,
				respond: message => {
					if (message.type !== 'scanner:recapture') return undefined;
					env.write('session', withShot(message.findingId, true));
					return { ok: false, error: 'The page could not be captured – try again.' };
				},
			});
			const { document, click } = env;
			await settle();
			const button = cardIn(document, 'v-two').querySelector('button[data-role="card-capture"]');
			button.focus();
			click(button, 0);
			for (let i = 0; i < 4; i += 1) await settle();
			const active = document.activeElement;
			check(!!active && active.dataset.role === 'card-capture' && cardIn(document, 'v-two').contains(active) && !active.disabled,
				'after a failed capture, focus is back on the same card’s capture control');
		}

		// A capture from one affected element loads the page and rebuilds the
		// card the same way, so focus comes back to the same card, whichever of
		// the worker's answer and the rebuild arrives first; a failure puts
		// focus back on that element's own capture control.
		for (const outcome of ['rebuild-first', 'answer-first', 'failed']) {
			let env = null;
			env = boot({
				session: SESSION,
				respond: message => {
					if (message.type !== 'scanner:recapture') return undefined;
					if (outcome === 'failed') {
						env.write('session', withShot(message.findingId, true));
						return { ok: false, error: 'The page could not be captured – try again.' };
					}
					if (outcome === 'rebuild-first') {
						env.write('session', withShot(message.findingId));
						return new Promise(resolve => setTimeout(() => resolve({ ok: true }), 60));
					}
					setTimeout(() => env.write('session', withShot(message.findingId)), 60);
					return { ok: true };
				},
			});
			const { document, click, sent } = env;
			await settle();
			const offTab = cardIn(document, 'v-two');
			const list = offTab && offTab.querySelector('details.element-list');
			if (list) list.open = true;
			const elementButton = offTab && offTab.querySelector('li[data-occurrence-id] button[data-act="recapture"]');
			const occurrenceId = elementButton && elementButton.dataset.occurrenceId;
			check(!!elementButton && !!occurrenceId, `element ${outcome}: the off-tab card offers a capture on its element`);
			if (!elementButton) continue;
			elementButton.focus();
			click(elementButton, 0);
			for (let i = 0; i < 4; i += 1) await settle();
			check(sent.some(m => m && m.type === 'scanner:recapture' && m.findingId === 'v-two' && m.occurrenceId === occurrenceId),
				`element ${outcome}: the worker is asked to capture that element`);
			const card = cardIn(document, 'v-two');
			const active = document.activeElement;
			if (outcome === 'failed') {
				check(!!active && active.matches('li[data-occurrence-id] button[data-act="recapture"]')
					&& active.dataset.occurrenceId === occurrenceId && !!card && card.contains(active) && !active.disabled,
					'after a failed element capture, focus is back on that element’s capture control',
					active ? active.outerHTML.slice(0, 120) : 'nothing focused');
			} else {
				check(!!card && !!active && active !== document.body && active.matches('.shot-details > summary') && card.contains(active),
					`element ${outcome}: after the capture, focus is on the new Screenshot disclosure of the same card`,
					active ? active.outerHTML.slice(0, 120) : 'nothing focused');
			}
		}

		// Focus the auditor moved elsewhere during the capture stays there.
		{
			let env = null;
			env = boot({
				session: SESSION,
				respond: message => {
					if (message.type !== 'scanner:recapture') return undefined;
					env.document.getElementById('scan-btn').focus();
					setTimeout(() => env.write('session', withShot(message.findingId)), 40);
					return { ok: true };
				},
			});
			const { document, click } = env;
			await settle();
			const button = cardIn(document, 'v-two').querySelector('button[data-role="card-capture"]');
			button.focus();
			click(button, 0);
			for (let i = 0; i < 4; i += 1) await settle();
			check(document.activeElement && document.activeElement.id === 'scan-btn',
				'a capture never takes focus back from where the auditor moved it');
		}
	}

	if (failures) {
		console.error(`\n${failures} check(s) failed`);
		process.exit(1);
	}
	console.log('\nAll side panel polish checks passed');
	process.exit(0);
})();
