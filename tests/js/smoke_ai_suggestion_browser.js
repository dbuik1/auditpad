// Real-browser proof of the AI suggestion flow: focus, the diff as drawn, and
// the field's own undo.
//
// Run: node tests/js/smoke_ai_suggestion_browser.js
//
// Proves, in a real engine where focus follows visibility and the browser's
// own editing commands run: pressing "Suggest a house-style rewrite with AI" leaves
// focus on the trigger while it reads as busy; when the answer arrives focus
// moves to Accept; the inline diff draws deletions struck through and
// insertions underlined, the change toggles are real buttons, and Accept is
// the solid AI colour rather than the view's primary; pressing Enter accepts
// through the browser's insertText, leaving focus in the field with the caret
// after the changed words; and Ctrl+Z in the field takes the accepted text
// back out, as the status line says it will.
//
// The fake keeps the request open until the busy state has been checked.
//
// Environmental note: this smoke needs a local Edge/Chrome/Chromium build. If
// none is installed it fails for environmental reasons, not as a regression;
// AGENTS.md classifies that separately from a product failure.
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { evaluate, fileUrl, launchBrowser, navigateSeeded, waitForReady } = require('./helpers/chromium');
const { sampleAudit, chatReply, FIXTURE_KEY, MODEL } = require('./helpers/ai-fixtures');
const WorkbenchCopy = require(path.join(__dirname, '..', '..', 'app', 'workbench-copy.js'));

const ROOT = path.join(__dirname, '..', '..');
const APP_URL = fileUrl(path.join(ROOT, 'index.html'));
const QID = 'q-p1-alttext-exists';
const WRITTEN = 'Images on the home page carry no text alternative, measured at 3.1:1.';
const REWRITTEN = 'The images on the home page carry no text alternative. The contrast measured 3.1:1.';
// A service address the fake answers for; nothing is ever dialled.
const SERVICE = 'https://ai.example.test/v1';
const COPY = WorkbenchCopy.aiFeatures;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const FAKE_FETCH = `(() => {
	const body = ${JSON.stringify(JSON.stringify(chatReply({ rewritten: REWRITTEN, changes: ['Split one sentence into two.'], uncertain: false })))};
	window.__aiRequests = 0;
	const released = new Promise(resolve => { window.__releaseReply = resolve; });
	window.fetch = (url, init = {}) => new Promise((resolve, reject) => {
		window.__aiRequests += 1;
		const abort = () => reject(new DOMException('Aborted', 'AbortError'));
		if (init.signal?.aborted) return abort();
		init.signal?.addEventListener('abort', abort, { once: true });
		released.then(() => resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } })));
	});
})();`;

const SLOT = `document.querySelector('.ai-report-slot[data-question-id="${QID}"]')`;
const FIELD = `document.querySelector('.linear-evidence-editor[data-question-id="${QID}"] textarea[data-input-key="reportText"]')`;

async function key(cdp, { key: name, code, keyCode, modifiers = 0, commands }) {
	const base = { key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers };
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base, commands ? { commands } : {}));
	if (name === 'Enter') await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'char', text: '\r' }, base));
	await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
}

async function run() {
	console.log('AI suggestion flow in a real browser');
	const browser = await launchBrowser({ url: APP_URL, profilePrefix: 'fettle-ai-suggestion-' });
	const { cdp } = browser;
	try {
		await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_FETCH });
		const preferences = {
			version: 1, enabled: true, baseUrl: SERVICE, model: MODEL, visionModel: '',
			features: { 'criterion-prose-polish': true }, contextOptions: {}, pixelsEnabled: false,
		};
		const session = { version: 1, baseUrl: SERVICE, model: MODEL, visionModel: '', apiKey: FIXTURE_KEY, keyOrigin: new URL(SERVICE).origin, source: 'settings' };
		const seed = `(() => {
			localStorage.setItem('a11yAuditMode', 'linear');
			localStorage.setItem('a11yAuditData', ${JSON.stringify(JSON.stringify(sampleAudit()))});
			localStorage.setItem('a11yAiSettings', ${JSON.stringify(JSON.stringify(preferences))});
			sessionStorage.setItem('fettleAiConfig', ${JSON.stringify(JSON.stringify(session))});
		})();`;
		await navigateSeeded(cdp, APP_URL, seed,
			`document.readyState === 'complete' && !!${SLOT} && !!${SLOT}.querySelector('.ai-action-btn')`);
		await evaluate(cdp, `(() => { document.getElementById('expand-all-btn')?.click(); return true; })()`);

		// ---- press the trigger and wait ------------------------------------
		const pressed = await evaluate(cdp, `(() => {
			const trigger = ${SLOT}.querySelector('.ai-action-btn');
			trigger.scrollIntoView({ block: 'center' });
			trigger.focus();
			const focused = document.activeElement === trigger;
			trigger.click();
			const busy = ${SLOT}.querySelector('.ai-action-btn');
			return {
				focused,
				busyLabel: busy.textContent,
				ariaBusy: busy.getAttribute('aria-busy'),
				focusStayed: document.activeElement === busy,
				cancel: !!${SLOT}.querySelector('.ai-cancel'),
			};
		})()`);
		check('the trigger takes focus in a real browser', pressed.focused);
		check('while the request runs the trigger reads as busy', pressed.busyLabel === COPY.polish.busy && pressed.ariaBusy === 'true', JSON.stringify(pressed));
		check('focus stays on the busy trigger', pressed.focusStayed);
		check('a Cancel stands beside it', pressed.cancel);

		await waitForReady(cdp, 'window.__aiRequests > 0', 5000, 'the suggestion request');
		await evaluate(cdp, 'window.__releaseReply(); true');
		await waitForReady(cdp, `!!${SLOT}.querySelector('.ai-suggestion')`, 5000);
		const shown = await evaluate(cdp, `(() => {
			const frame = ${SLOT}.querySelector('.ai-suggestion');
			const accept = frame.querySelector('.ai-suggestion-primary');
			const del = frame.querySelector('.ai-diff del');
			const ins = frame.querySelector('.ai-diff ins');
			const root = getComputedStyle(document.documentElement);
			const probe = document.createElement('span');
			probe.style.color = 'var(--ai)';
			document.body.appendChild(probe);
			const aiColour = getComputedStyle(probe).color;
			probe.remove();
			const primary = document.querySelector('.btn-primary');
			return {
				focusOnAccept: document.activeElement === accept,
				acceptLabel: accept.textContent.trim(),
				acceptBackground: getComputedStyle(accept).backgroundColor,
				aiColour,
				primaryBackground: primary ? getComputedStyle(primary).backgroundColor : '',
				delDecoration: getComputedStyle(del).textDecorationLine,
				insDecoration: getComputedStyle(ins).textDecorationLine,
				toggles: frame.querySelectorAll('button.ai-diff-toggle[aria-pressed="true"]').length,
				hiddenNames: Array.from(frame.querySelectorAll('.ai-diff .visually-hidden')).map(node => node.textContent.trim()),
				acceptVisible: (() => { const r = accept.getBoundingClientRect(); return r.width > 0 && r.height > 0; })(),
			};
		})()`);
		check('focus moves from the trigger to Accept when the answer arrives', shown.focusOnAccept, JSON.stringify(shown));
		check('Accept reads Accept and is drawn on screen', shown.acceptLabel === COPY.suggestion.accept && shown.acceptVisible);
		check('Accept is the solid AI colour', shown.acceptBackground === shown.aiColour, `${shown.acceptBackground} vs ${shown.aiColour}`);
		check('Accept is not drawn as the view primary', shown.acceptBackground !== shown.primaryBackground, shown.primaryBackground);
		check('a deletion is drawn struck through', /line-through/.test(shown.delDecoration), shown.delDecoration);
		check('an insertion is drawn underlined', /underline/.test(shown.insDecoration), shown.insDecoration);
		check('each change is a pressed toggle button', shown.toggles === 2, String(shown.toggles));
		check('deletions and insertions carry their spoken names',
			shown.hiddenNames.includes('deleted') && shown.hiddenNames.includes('inserted'), shown.hiddenNames.join(', '));

		// ---- Enter accepts ---------------------------------------------------
		await key(cdp, { key: 'Enter', code: 'Enter', keyCode: 13 });
		await waitForReady(cdp, `${FIELD}.value !== ${JSON.stringify(WRITTEN)}`, 3000);
		const accepted = await evaluate(cdp, `(() => {
			const field = ${FIELD};
			return {
				value: field.value,
				focused: document.activeElement === field,
				caret: [field.selectionStart, field.selectionEnd],
				status: ${SLOT}.querySelector('.ai-suggestion-status')?.textContent || '',
			};
		})()`);
		check('Enter on Accept writes the suggestion into the field', accepted.value === REWRITTEN, accepted.value);
		check('focus is in the field', accepted.focused);
		check('the caret sits after the last changed words',
			accepted.caret[0] === accepted.caret[1] && accepted.caret[0] === REWRITTEN.indexOf(' 3.1:1.'), JSON.stringify(accepted.caret));
		check('the status line says how to undo it', accepted.status === COPY.suggestion.accepted, accepted.status);

		// ---- Ctrl+Z takes it back out ---------------------------------------
		await key(cdp, { key: 'z', code: 'KeyZ', keyCode: 90, modifiers: 2, commands: ['undo'] });
		await waitForReady(cdp, `${FIELD}.value === ${JSON.stringify(WRITTEN)}`, 3000, 'Undo to restore the original text');
		const undone = await evaluate(cdp, `${FIELD}.value`);
		check('Ctrl+Z in the field reverts the accepted suggestion', undone === WRITTEN, undone);
		const requests = await evaluate(cdp, 'window.__aiRequests');
		check('the one request went to the fake, not a network', requests === 1, String(requests));
	} finally {
		browser.close();
	}
	console.log(failures ? `\nFAILED (${failures})` : '\nAll real-browser AI suggestion checks passed');
	process.exit(failures ? 1 : 0);
}

run();
