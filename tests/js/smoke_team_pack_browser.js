/* Real-browser proof that a signed organisation pack made in the Workbench
   verifies on another computer, from file://.

   Two separate Chromium profiles stand in for two computers, each opening
   the Workbench from file://. The publisher's key file is served by
   intercepting the request to the publisher's domain, with the header a
   publisher's site must send for a file:// page to read it.

   What it asserts:
   - in the first profile, the shared pack maker saves a private pack key
     and signs a pack carrying a Word template. It downloads the signed
     pack and public key file, then shows what to send with their check code;
   - in the second profile, loading that signed pack fetches the
     publisher's key file once, with no cookies and no referrer, verifies
     the signature, reloads, and says what it loaded and that Word reports
     use its template;
   - the pack's Word template is in this browser's template store, and the
     audit export records the pack in its teamBundle record and carries
     neither the template nor its name;
   - a one-byte change to the signed pack is refused with the remedy;
   - a pack made for a newer Auditpad is refused, naming the version it
     needs;
   - when the key file cannot be fetched, the refusal names its address.
     A supplied key file opens a card with the same check code the publisher
     shared. A refusal keeps the current pack and confirmation loads the new one;
   - a second tab in the same browser finds the pack in use, with Remove
     pack beside it; Remove pack clears the pack's keys and its Word
     template and nothing else, and the first tab follows at its next
     reload.

   Run: node tests/js/smoke_team_pack_browser.js

   Environmental note: needs a local Edge/Chrome/Chromium build; fails with
   its remedy rather than skipping. */
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });

const path = require('path');
const { webcrypto, createHash } = require('crypto');
const { STORED_AUDIT_SCRIPT, evaluate, fileUrl, findBrowsers, launchBrowser } = require('./helpers/chromium');
const { openSettingsPageScript } = require('./helpers/settings-pages');
const templates = require('./helpers/invented-templates');

const ROOT = path.join(__dirname, '..', '..');
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const TeamPack = require(path.join(ROOT, 'app', 'workbench-team-pack.js'));
const OpenFile = require(path.join(ROOT, 'app', 'workbench-open-file.js'));
const Trust = require(path.join(ROOT, 'app', 'workbench-pack-trust.js'));
const { checklistConfig } = require(path.join(ROOT, 'app', 'question-bank.js'));
const WorkbenchUtils = require(path.join(ROOT, 'app', 'workbench-utils.js'));
const COPY = TeamPack.COPY;
const PACK_NAME = 'Example Organisation audit pack';
const QUESTION_ID = 'q-p2-visible-labels';
const PACK_QUESTION = 'Does every field carry a visible label in the house wording?';
const STANDARD_QUESTION = Object.values(checklistConfig).flat().find(question => question.id === QUESTION_ID).text;
const PUBLISHER = 'publisher.example';
const KEY_URL = `https://${PUBLISHER}/.well-known/auditpad-keys.json`;
const TEMPLATE_NAME = 'example-organisation-house.docx';
const TEMPLATE_BYTES = Buffer.from(templates.houseTemplate());
const RUNNING = WorkbenchUtils.WORKBENCH_VERSION;

let failures = 0;
const started = Date.now();
const since = () => `${((Date.now() - started) / 1000).toFixed(0)}s`;
function check(label, condition, detail = '') {
	if (condition) console.log(`  OK ${label} (${since()})`);
	else { failures += 1; console.error(`  FAIL ${label} (${since()})${detail ? `\n       ${detail}` : ''}`); }
}

if (!findBrowsers().length) {
	console.error('  FAIL No test Chromium or Chrome for Testing build found (environmental, not a product regression)');
	process.exit(1);
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(cdp, expression, { timeoutMs = 30000, label = expression, readText } = {}) {
	const begun = Date.now();
	const sample = readText ? `(async () => [await (${expression}), (${readText})])()` : expression;
	let lastText;
	while (Date.now() - begun < timeoutMs) {
		// A poll that lands while the page reloads loses its document, which
		// means the condition is not met yet rather than that the smoke failed.
		try {
			const observed = await evaluate(cdp, sample);
			if (readText) lastText = observed[1];
			if (readText ? observed[0] : observed) return true;
		} catch (error) {
			if (!/navigated or closed|context was destroyed|Cannot find context/i.test(String(error && error.message))) throw error;
		}
		await delay(150);
	}
	const detail = lastText === undefined ? '' : `\nLast text seen ${JSON.stringify(lastText)}`;
	throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${detail}`);
}

// Every file the page offers for download: its name and its text.
const INSTRUMENTATION = `(() => {
	// Use the download route in place of the native save picker.
	Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
	window.__fettleDownloads = [];
	const blobs = new Map();
	const createObjectURL = URL.createObjectURL.bind(URL);
	URL.createObjectURL = value => { const url = createObjectURL(value); blobs.set(url, value); return url; };
	const click = HTMLAnchorElement.prototype.click;
	HTMLAnchorElement.prototype.click = function () {
		const blob = blobs.get(this.href);
		if (this.download && blob) {
			const entry = { name: this.download, text: null };
			window.__fettleDownloads.push(entry);
			blob.text().then(text => { entry.text = text; });
			return undefined;
		}
		return click.call(this);
	};
})();`;

function bundleText(overrides) {
	return `${JSON.stringify(Object.assign({
		format: 'fettle-team-bundle',
		version: 2,
		name: PACK_NAME,
		publisher: PUBLISHER,
		revision: 5,
		minFettleVersion: '0.9.0',
		questionPacks: [{
			schema: 'fettle-question-pack',
			schemaVersion: 1,
			layer: 'organisation',
			id: 'example-organisation',
			version: 1,
			operations: [{ op: 'reword', questionId: QUESTION_ID, text: PACK_QUESTION }],
		}],
		wordTemplate: { name: TEMPLATE_NAME, data: TEMPLATE_BYTES.toString('base64') },
	}, overrides || {}), null, '\t')}\n`;
}

const DIALOG = '.team-pack-overlay';
const FILE_DIALOG = '.open-file-dialog';
const FILE_INPUT = `${FILE_DIALOG} .open-file-input`;
const MAKER = '.pack-maker';
const PACK_LINE = `document.querySelector('${DIALOG} .team-pack-line')?.textContent || ''`;
const SIGN_MESSAGE = `document.querySelector('${MAKER} [role="alert"]')?.textContent || ''`;
const LOAD_FAILURE = `document.querySelector('${FILE_DIALOG} .open-file-notice [role="alert"]')`;
const LOAD_MESSAGE = `${LOAD_FAILURE}?.textContent || document.querySelector('${FILE_DIALOG} .open-file-status')?.textContent || ''`;
const SESSION_MESSAGE = `document.getElementById('session-message-region')?.textContent.replace(/\\s+/g, ' ').trim()`;

// The first folder check can clear the import message and move focus.
const openDialog = cdp => evaluate(cdp, openSettingsPageScript('team'))
	.then(() => waitFor(cdp, `(() => {
		const dialog = document.querySelector('${DIALOG}');
		const folderLine = dialog?.querySelector('.team-pack-folder-controls');
		return !!dialog?.querySelector('[data-act="load"]') && (!folderLine || !!folderLine.firstElementChild);
	})()`, { label: 'the organisation import and folder controls', readText: PACK_LINE }));

const click = (cdp, selector) => evaluate(cdp, `document.querySelector(${JSON.stringify(selector)}).click(); true`);
const makerStep = (cdp, step) => waitFor(cdp, `!!document.querySelector('${MAKER}[data-step="${step}"]')`,
	{ label: `the pack maker’s ${step} step`, readText: SIGN_MESSAGE });
const fileAction = async (cdp, act) => {
	const selector = `${FILE_DIALOG} [data-act="${act}"]`;
	await waitFor(cdp, `!!document.querySelector(${JSON.stringify(selector)})`, { label: `the file’s ${act} action`, readText: LOAD_MESSAGE });
	await click(cdp, selector);
};

function chooseFile(cdp, selector, text, name, purpose = 'file') {
	return evaluate(cdp, `(() => {
		const input = document.querySelector(${JSON.stringify(selector)});
		const transfer = new DataTransfer();
		transfer.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)}, { type: 'application/json' }));
		input.dataset.for = ${JSON.stringify(purpose)};
		input.files = transfer.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
		return true;
	})()`);
}

const downloads = cdp => evaluate(cdp, 'window.__fettleDownloads');
async function nthDownload(cdp, count) {
	await waitFor(cdp, `window.__fettleDownloads?.length >= ${count} && window.__fettleDownloads.every(entry => entry.text !== null)`, {
		label: `the contents of download ${count}`,
		readText: `window.__fettleDownloads?.map(entry => entry.name).join(', ') || ''`,
	});
	return (await downloads(cdp))[count - 1];
}
const loadFailure = cdp => evaluate(cdp, `${LOAD_FAILURE}?.textContent || ''`);

// The Settings button is in the page's markup, but it does nothing until the
// stored audit has been read and the form built, so the form is waited for.
const BUILT = `document.readyState === 'complete' && !!document.getElementById('settings-btn') && !!document.getElementById('project-title')`;
const NEW_DOCUMENT_BUILT = `!window.__fettleBeforeLoad && ${BUILT}`;
const markDocument = cdp => evaluate(cdp, 'window.__fettleBeforeLoad = true; true');

async function bootFromFile(cdp) {
	await markDocument(cdp);
	await cdp.send('Page.navigate', { url: fileUrl(path.join(ROOT, 'index.html')) });
	await waitFor(cdp, NEW_DOCUMENT_BUILT, { label: 'a new Workbench document from file://', readText: `${SESSION_MESSAGE} || ''` });
}

async function loadPack(cdp, text) {
	await click(cdp, '#import-json-btn');
	await markDocument(cdp);
	await chooseFile(cdp, FILE_INPUT, text, 'pack.signed.json');
	await fileAction(cdp, 'pack');
}

// A reloaded page has no flag from the page before it.
const reloaded = cdp => waitFor(cdp, NEW_DOCUMENT_BUILT,
	{ label: 'the Workbench reloading after the pack change', readText: `${LOAD_MESSAGE} || ${SESSION_MESSAGE} || ''` });

(async () => {
	console.log('Signed organisation packs in two browsers, from file://');

	// ---- the first computer: the publisher signs a pack ----
	const publisher = await launchBrowser({ url: 'about:blank', profilePrefix: 'fettle-sign-' });
	let signingKeyText = '';
	let keyFileText = '';
	let signedText = '';
	let sharedCode = '';
	try {
		const { cdp } = publisher;
		await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENTATION });
		await bootFromFile(cdp);
		check('the page is a secure context from file://, so it can check signatures', await evaluate(cdp, 'window.isSecureContext && !!crypto.subtle'));
		await openDialog(cdp);
		check('signing waits behind its disclosure, closed',
			await evaluate(cdp, `!document.getElementById('team-pack-tools').open`));
		await evaluate(cdp, `(() => {
			const choice = document.getElementById('team-working-with');
			choice.value = 'team';
			choice.dispatchEvent(new Event('change', { bubbles: true }));
			document.getElementById('team-pack-tools').open = true;
			return true;
		})()`);
		await click(cdp, `${DIALOG} [data-act="sign"]`);
		const packText = bundleText();
		await chooseFile(cdp, FILE_INPUT, packText, 'example-organisation-pack.json');
		await fileAction(cdp, 'sign');
		await makerStep(cdp, 'key');
		check('a checked pack opens the key step with its instructions and heading focused',
			await evaluate(cdp, `document.querySelector('${MAKER}').textContent.includes(${JSON.stringify(COPY.maker.keyText)})
				&& document.activeElement === document.querySelector('${MAKER} h4')`));
		await click(cdp, `${MAKER} [data-make="save-key"]`);
		const signingKey = await nthDownload(cdp, 1);
		signingKeyText = signingKey.text;
		check('the private pack key downloads under the publisher’s name',
			signingKey.name === COPY.signingKeyFileName(PUBLISHER) && JSON.parse(signingKeyText).format === 'fettle-signing-key');
		await makerStep(cdp, 'folder');
		check('saving the private key moves focus to the sharing step',
			await evaluate(cdp, `document.activeElement === document.querySelector('${MAKER} h4')`));
		await click(cdp, `${MAKER} [data-make="save-here"]`);
		const signed = await nthDownload(cdp, 2);
		signedText = signed.text;
		const keyFile = await nthDownload(cdp, 3);
		keyFileText = keyFile.text;
		const privateKey = JSON.parse(signingKeyText).privateKey;
		check('the maker downloads the public key file without the private key',
			keyFile.name === TeamBundle.KEY_FILE_NAME && JSON.parse(keyFileText).format === 'fettle-publisher-keys' && !keyFileText.includes(privateKey));
		await makerStep(cdp, 'saved');
		const message = await evaluate(cdp, `document.getElementById('pack-maker-message').value`);
		sharedCode = message.match(/(?:[a-f0-9]{4} ){5}[a-f0-9]{4}$/)?.[0];
		check('the signed filename names the pack and revision, and the team message gives the next step and all 24 characters',
			signed.name === 'example-organisation-audit-pack-revision-5.signed.json' && !!sharedCode
			&& message === `${COPY.maker.messageFiles(signed.name, keyFile.name)}\n${COPY.maker.messageCode(sharedCode)}`, message);
		const envelope = JSON.parse(signedText);
		check('the signed pack carries the selected bundle’s contents without the private key',
			JSON.stringify(JSON.parse(Buffer.from(envelope.bundle, 'base64').toString('utf8'))) === JSON.stringify(JSON.parse(packText))
			&& envelope.keyId === JSON.parse(signingKeyText).keyId && !signedText.includes(privateKey));
		check('nothing was stored for the signing key in this browser',
			await evaluate(cdp, `!JSON.stringify(Object.assign({}, localStorage, sessionStorage)).includes(${JSON.stringify(privateKey.slice(0, 40))})`));
		await click(cdp, `${MAKER} [data-make="done"]`);
		await click(cdp, `${DIALOG} [data-act="web-note"]`);
		check('the web team note gives the path and header to publish the key file',
			(await evaluate(cdp, `document.querySelector('#team-pack-tools textarea').value`)) === COPY.webNote(TeamBundle.keyFileUrl(COPY.webNoteExample)));
	} finally {
		publisher.close();
	}

	// ---- the second computer: a member of staff loads it ----
	const staff = await launchBrowser({ url: 'about:blank', profilePrefix: 'fettle-load-' });
	try {
		const { cdp } = staff;
		await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENTATION });
		const keyRequests = [];
		let serveKeyFile = true;
		cdp.on('Fetch.requestPaused', params => {
			keyRequests.push(params.request);
			if (!serveKeyFile) {
				cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'NameNotResolved' }).catch(() => {});
				return;
			}
			cdp.send('Fetch.fulfillRequest', {
				requestId: params.requestId,
				responseCode: 200,
				responseHeaders: [
					{ name: 'Content-Type', value: 'application/json' },
					{ name: 'Access-Control-Allow-Origin', value: '*' },
				],
				body: Buffer.from(keyFileText).toString('base64'),
			}).catch(() => {});
		});
		await cdp.send('Fetch.enable', { patterns: [{ urlPattern: `https://${PUBLISHER}/*`, requestStage: 'Request' }] });
		await bootFromFile(cdp);
		await openDialog(cdp);
		check('a fresh Workbench has no active pack and starts on the personal choice',
			await evaluate(cdp, `document.getElementById('team-working-with').value === 'alone'
				&& document.querySelector('${DIALOG} .team-pack-team').hidden
				&& !sessionStorage.getItem(${JSON.stringify(TeamPack.PROVENANCE_KEY)})`));
		await evaluate(cdp, `(() => {
			const choice = document.getElementById('team-working-with');
			choice.value = 'team';
			choice.dispatchEvent(new Event('change', { bubbles: true }));
			return true;
		})()`);
		check('the Team page makes choosing the folder its one primary action',
			await evaluate(cdp, `document.querySelectorAll('${DIALOG} .btn-primary').length === 1
				&& document.querySelector('${DIALOG} .btn-primary') === document.querySelector('${DIALOG} [data-act="choose-folder"]')`));
		await click(cdp, '.settings-close');
		await openDialog(cdp);
		check('focus goes to the folder action when Team opens with a team selected',
			await waitFor(cdp, `document.activeElement === document.querySelector('${DIALOG} [data-act="choose-folder"]')`,
				{ label: 'focus on the folder action' }));
		await evaluate(cdp, `document.querySelector('.settings-close').click(); true`);

		await loadPack(cdp, signedText);
		await reloaded(cdp);
		check('the key file is fetched once from the publisher\'s domain, with no cookies and no referrer',
			keyRequests.length === 1 && keyRequests[0].url === KEY_URL
			&& !Object.keys(keyRequests[0].headers).some(name => /^(cookie|referer)$/i.test(name)), JSON.stringify(keyRequests));
		const message = (await evaluate(cdp, SESSION_MESSAGE)) || '';
		check('after the reload the page says what it loaded and that Word reports use its template',
			message.includes(`${COPY.loaded(PACK_NAME, 5, PUBLISHER)} ${COPY.loadedTemplate}`), message);
		// Collapsed sections are built after the first paint.
		check('the reworded question from the pack is on the page',
			await waitFor(cdp, `document.body.textContent.includes(${JSON.stringify(PACK_QUESTION)})`, { label: 'the reworded question' }));
		await openDialog(cdp);
		check('Team names the pack and its revision; the load message names the publisher',
			await evaluate(cdp, `(${PACK_LINE}) === ${JSON.stringify(COPY.inUse(5, false))}
				&& document.querySelector('${DIALOG} .pack-card').textContent.includes(${JSON.stringify(PACK_NAME)})`));
		await evaluate(cdp, `document.querySelector('.settings-close').click(); true`);

		const stored = await evaluate(cdp, `new Promise(resolve => {
			const request = indexedDB.open('fettleReportTemplate');
			request.onsuccess = () => {
				const db = request.result;
				const get = db.transaction('templates', 'readonly').objectStore('templates').get('organisation');
				get.onsuccess = () => {
					const record = get.result;
					if (!record) { resolve(null); return; }
					const bytes = new Uint8Array(record.bytes);
					let binary = '';
					for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
					resolve({ name: record.name, base64: btoa(binary), mapping: record.mapping });
				};
				get.onerror = () => resolve(null);
			};
			request.onerror = () => resolve(null);
		})`);
		check('the pack\'s Word template is in this browser\'s template store, byte for byte, with a mapping',
			!!stored && stored.name === TEMPLATE_NAME && stored.base64 === TEMPLATE_BYTES.toString('base64') && !!stored.mapping,
			stored ? stored.name : 'no record');

		const before = (await downloads(cdp)).length;
		await evaluate(cdp, `document.getElementById('export-json-btn').click(); document.querySelector('.final-review-overlay [data-act="anyway"]')?.click(); true`);
		const exported = await nthDownload(cdp, before + 1);
		const exportDocument = JSON.parse(exported.text);
		const digest = createHash('sha256').update(Buffer.from(JSON.parse(signedText).bundle, 'base64')).digest('hex');
		check('the export records the pack: publisher, revision, digest, key, source and import time',
			!!exportDocument.teamBundle && Object.keys(exportDocument.teamBundle).join(',') === 'publisher,revision,sha256,keyId,source,importedAt'
			&& exportDocument.teamBundle.publisher === PUBLISHER && exportDocument.teamBundle.revision === 5
			&& exportDocument.teamBundle.sha256 === digest && exportDocument.teamBundle.keyId === JSON.parse(signingKeyText).keyId
			&& exportDocument.teamBundle.source === 'file', JSON.stringify(exportDocument.teamBundle));
		check('the export keeps the pack\'s question pack documents',
			exportDocument.questionPacks && exportDocument.questionPacks.documents[0].id === 'example-organisation');
		check('the export carries neither the Word template nor its name',
			!exported.text.includes(TEMPLATE_BYTES.toString('base64').slice(0, 64)) && !exported.text.includes(TEMPLATE_NAME));

		// One byte of the stored pack changed, the signature kept.
		const envelope = JSON.parse(signedText);
		const bytes = Buffer.from(envelope.bundle, 'base64');
		bytes[bytes.indexOf('house wording')] = 'H'.charCodeAt(0);
		await loadPack(cdp, JSON.stringify(Object.assign({}, envelope, { bundle: bytes.toString('base64') })));
		await waitFor(cdp, `!!${LOAD_FAILURE}`, { label: 'the refusal of the changed pack', readText: LOAD_MESSAGE });
		check('a one-byte change is refused with the remedy, and nothing reloads',
			(await loadFailure(cdp)) === COPY.tampered && await evaluate(cdp, 'window.__fettleBeforeLoad === true'),
			await loadFailure(cdp));
		await click(cdp, `${FILE_DIALOG} [data-act="close"]`);

		// A pack for a newer Auditpad, signed with the same key.
		const newer = await TeamBundle.signBundle(webcrypto.subtle, new TextEncoder().encode(bundleText({ revision: 6, minFettleVersion: '9.0.0' })), signingKeyText);
		await loadPack(cdp, newer.text);
		await waitFor(cdp, `!!${LOAD_FAILURE}`, { label: 'the version refusal', readText: LOAD_MESSAGE });
		check('a pack for a newer Auditpad is refused, naming the version it needs and the one running',
			(await loadFailure(cdp)) === COPY.needsNewerFettleAgain('9.0.0', RUNNING, OpenFile.COPY.usePack), await loadFailure(cdp));
		await click(cdp, `${FILE_DIALOG} [data-act="close"]`);

		// The publisher's site is out of reach: the key file it hands over.
		// An installation from before confirmed keys were stored has only the pack.
		await evaluate(cdp, `localStorage.removeItem(${JSON.stringify(Trust.KEYS_STORE)}); true`);
		serveKeyFile = false;
		const revision7 = await TeamBundle.signBundle(webcrypto.subtle, new TextEncoder().encode(bundleText({ revision: 7 })), signingKeyText);
		await loadPack(cdp, revision7.text);
		await waitFor(cdp, `!!${LOAD_FAILURE}`, { label: 'the unreachable key file refusal', readText: LOAD_MESSAGE });
		check('an unreachable key file is refused, naming its address and offering a key file',
			(await loadFailure(cdp)) === COPY.keyFileUnreachable(KEY_URL, OpenFile.COPY.usePack)
			&& await evaluate(cdp, `!!document.querySelector('${FILE_DIALOG} [data-act="keys"]')`), await loadFailure(cdp));
		const useSuppliedKey = async () => {
			await chooseFile(cdp, FILE_INPUT, keyFileText, TeamBundle.KEY_FILE_NAME, 'keys');
			await waitFor(cdp, `!!document.querySelector('.pack-trust-card [data-trust="yes"]')`, { label: 'the check code card', readText: LOAD_MESSAGE });
		};
		await useSuppliedKey();
		check('the card receives focus and shows the full check code the publisher shared before applying anything',
			await evaluate(cdp, `document.activeElement === document.querySelector('.pack-trust-card .pack-trust-heading')
				&& document.querySelector('.pack-trust-code code').textContent === ${JSON.stringify(sharedCode)}
				&& window.__fettleBeforeLoad === true && localStorage.getItem(${JSON.stringify(Trust.KEYS_STORE)}) === null`));
		await click(cdp, '.pack-trust-card [data-trust="no"]');
		check('declining keeps the earlier pack and leaves the key unconfirmed',
			await evaluate(cdp, `window.__fettleBeforeLoad === true && localStorage.getItem(${JSON.stringify(Trust.KEYS_STORE)}) === null
				&& JSON.parse(sessionStorage.getItem(${JSON.stringify(TeamPack.PROVENANCE_KEY)})).revision === 5
				&& document.querySelector('.pack-trust-card').textContent.includes(${JSON.stringify(Trust.COPY.refused)})`));
		await click(cdp, `${FILE_DIALOG} [data-act="close"]`);
		await loadPack(cdp, revision7.text);
		await waitFor(cdp, `!!${LOAD_FAILURE}`, { label: 'the unreachable key file refusal', readText: LOAD_MESSAGE });
		await useSuppliedKey();
		await click(cdp, '.pack-trust-card [data-trust="yes"]');
		await reloaded(cdp);
		check('the confirmed key opens the pack and the load message attributes its publisher claim',
			(await evaluate(cdp, SESSION_MESSAGE)).includes(COPY.loadedSupplied(PACK_NAME, 7, PUBLISHER))
			&& await evaluate(cdp, `!!JSON.parse(localStorage.getItem(${JSON.stringify(Trust.KEYS_STORE)}))?.[${JSON.stringify(PUBLISHER)}]?.publicKey`));

		const revision8 = await TeamBundle.signBundle(webcrypto.subtle, new TextEncoder().encode(bundleText({ revision: 8 })), signingKeyText);
		const warning = '.pack-trust-card';
		await loadPack(cdp, revision8.text);
		await waitFor(cdp, `!!document.querySelector('${warning} .btn-primary[data-trust="no"]')`, { label: 'the confirmed-key warning', readText: LOAD_MESSAGE });
		check('the confirmed-key warning contains no check code',
			await evaluate(cdp, `!document.querySelector('${warning} code')`));
		await click(cdp, `${warning} [data-trust="no"]`);
		check('declining the warning keeps the installed revision',
			await evaluate(cdp, `JSON.parse(localStorage.getItem(${JSON.stringify(TeamPack.PROVENANCE_KEY)})).revision === 7
				&& document.querySelector('${warning}').textContent.includes(${JSON.stringify(Trust.COPY.kept)})`));
		await fileAction(cdp, 'pack');
		await waitFor(cdp, `!!document.querySelector('${warning} [data-trust="yes"]')`, { label: 'the warning on retry', readText: LOAD_MESSAGE });
		await click(cdp, `${warning} [data-trust="yes"]`);
		await reloaded(cdp);
		check('accepting the warning opens the next revision',
			await evaluate(cdp, `JSON.parse(localStorage.getItem(${JSON.stringify(TeamPack.PROVENANCE_KEY)})).revision === 8`));
		// An audit in progress, which removing the pack must leave alone.
		await evaluate(cdp, `(() => {
			const field = document.querySelector('#audit-form input[type="text"]');
			field.value = 'Example audit in progress';
			field.dispatchEvent(new Event('input', { bubbles: true }));
			return true;
		})()`);
		await waitFor(cdp, `${STORED_AUDIT_SCRIPT}.then(text => text.includes('Example audit in progress'))`, { label: 'the audit saving' });

		// ---- a second tab in the same browser ----
		const opened = await cdp.send('Target.createTarget', { url: 'about:blank' });
		const target = await staff.waitForTarget(target => target.id === opened.targetId);
		if (!target) throw new Error('Timed out waiting for the second Workbench tab');
		const tab = staff.attach(target);
		await tab.send('Page.enable');
		await tab.send('Runtime.enable');
		await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENTATION });
		await bootFromFile(tab);
		await openDialog(tab);
		const removeShown = `(() => { const button = document.querySelector('${DIALOG} [data-act="remove"]'); return !!button && !button.hidden && button.textContent === ${JSON.stringify(COPY.remove)}; })()`;
		check('a second tab finds the pack in use, with Remove pack beside it',
			(await evaluate(tab, PACK_LINE)) === COPY.inUse(8, false)
			&& await evaluate(tab, removeShown), await evaluate(tab, `document.querySelector('${DIALOG} .team-pack-line').textContent`));
		check('the second tab runs the pack\'s questions',
			await waitFor(tab, `document.body.textContent.includes(${JSON.stringify(PACK_QUESTION)})`, { label: 'the reworded question in the second tab' }));

		const packKeys = Object.values(TeamPack.SEED_KEYS).concat(TeamPack.PROVENANCE_KEY);
		const otherKeys = `(store => Object.keys(store).filter(key => !${JSON.stringify(packKeys)}.includes(key)).sort())`;
		// The audit is kept in IndexedDB where the browser allows it, so it is read
		// from there beside every other key.
		const otherState = `${STORED_AUDIT_SCRIPT}.then(audit => JSON.stringify(${otherKeys}(localStorage).map(key => [key, localStorage.getItem(key)]).concat([['stored audit', audit]])))`;
		const otherBefore = await evaluate(tab, otherState);
		await evaluate(tab, `window.__fettleBeforeLoad = true; document.querySelector('${DIALOG} [data-act="remove"]').click(); true`);
		await reloaded(tab);
		const removedMessage = (await evaluate(tab, SESSION_MESSAGE)) || '';
		check('after Remove pack the page says the pack is gone, that Word reports use Auditpad\'s template, and to carry on',
			removedMessage.includes(`${COPY.removed('Example Organisation audit pack')} ${COPY.removedTemplate}`), removedMessage);
		check('Remove pack clears every key the pack held, in this browser and in the tab',
			await evaluate(tab, `${JSON.stringify(packKeys)}.every(key => localStorage.getItem(key) === null && sessionStorage.getItem(key) === null)`));
		const otherAfter = JSON.parse(await evaluate(tab, otherState));
		check('and leaves every other key this browser holds as it was',
			otherBefore.includes('Example audit in progress') && JSON.parse(otherBefore).every(([key, value]) => otherAfter.some(([after, kept]) => after === key && kept === value)),
			`${otherBefore} → ${JSON.stringify(otherAfter)}`);
		check('and removes the Word template the pack kept',
			await evaluate(tab, `new Promise(resolve => {
				const request = indexedDB.open('fettleReportTemplate');
				request.onsuccess = () => {
					const get = request.result.transaction('templates', 'readonly').objectStore('templates').get('organisation');
					get.onsuccess = () => resolve(!get.result);
					get.onerror = () => resolve(false);
				};
				request.onerror = () => resolve(false);
			})`));
		await waitFor(tab, `document.body.textContent.includes(${JSON.stringify(STANDARD_QUESTION)})`, { label: 'the standard question' });
		check('the reworded question is gone',
			!(await evaluate(tab, `document.body.textContent.includes(${JSON.stringify(PACK_QUESTION)})`)));
		await openDialog(tab);
		check('the dialog names no pack in use and offers no Remove pack',
			(await evaluate(tab, PACK_LINE)) === '' && !(await evaluate(tab, removeShown)));

		await bootFromFile(cdp);
		await openDialog(cdp);
		check('the first tab follows the removal at its next reload',
			(await evaluate(cdp, PACK_LINE)) === '' && !(await evaluate(cdp, removeShown)));
	} finally {
		staff.close();
	}

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll signed pack browser checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => {
	console.error('UNCAUGHT:', (error && error.stack) || error);
	process.exit(2);
});
