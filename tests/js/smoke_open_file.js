// why-test: data loss and leaks – an opened file replaces an audit or settings, so a failed write and Undo must give back exactly what was there, and no key may be shown or kept
//
// The Workbench's Open a file window in jsdom, with browser storage carried
// across the reload an opened file ends in, and the copy Undo works from
// against storages in memory.
//
// Run: node tests/js/smoke_open_file.js
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const path = require('path');
const { webcrypto } = require('crypto');
const { VirtualConsole } = require('jsdom');
const { bootWorkbench, section } = require('./helpers/boot-workbench');
const { openFile, chooseFile, pressFound, appDialog } = require('./helpers/open-file');
const { createIndexedDb } = require('./helpers/indexeddb-memory');
const { houseTemplate, makeTemplate, para } = require('./helpers/invented-templates');
const { ROOT, engineView, memoryStorage, setupDocument } = require('./helpers/invented-setup');

const use = name => require(path.join(ROOT, name));
const OpenFile = use('app/workbench-open-file.js');
const SetupFile = use('app/workbench-setup-file.js');
const TeamBundle = use('app/workbench-team-bundle.js');
const TemplateStore = use('app/workbench-template-store.js');

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	failures += 1;
	console.log(`  FAIL ${label}${detail === undefined ? '' : `\n       ${String(detail).slice(0, 600)}`}`);
}

async function until(condition, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs;
	while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
	return condition();
}

const audit = title => ({
	projectDetails: { 'project-title': title, automatedTools: [] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }],
	checklist: {},
	findings: [],
	elementLog: [],
	elementInventory: {},
	preferences: {},
});

const AUDIT = 'a11yAuditData';
const UNDO = 'a11yFileUndo';
const AI_KEY = 'invented-old-key';

const copyOf = storage => Object.fromEntries(Array.from({ length: storage.length }, (_, index) => storage.key(index)).map(key => [key, storage.getItem(key)]));
const storedTitle = window => JSON.parse(window.localStorage.getItem(AUDIT)).projectDetails['project-title'];
const content = text => {
	const { revision, updatedAt, ...rest } = JSON.parse(text);
	return JSON.stringify(rest);
};

function refuseWrite(window, refused) {
	const write = window.Storage.prototype.setItem;
	window.Storage.prototype.setItem = function (key, value) {
		if (key === refused) throw new window.DOMException('full', 'QuotaExceededError');
		return write.call(this, key, value);
	};
}

// jsdom performs no reload, so the next page is a new boot on what the last
// one stored. `reloads` counts the ones asked for.
function boot(local, session = {}, db, library = false, configure) {
	const virtualConsole = new VirtualConsole();
	const state = { reloads: 0 };
	virtualConsole.on('jsdomError', error => {
		if (/navigation/i.test(error.message)) state.reloads += 1;
	});
	const page = bootWorkbench({
		virtualConsole,
		beforeScripts(window) {
			if (db) window.indexedDB = db.indexedDB;
			if (library) Object.defineProperty(window.navigator, 'locks', { value: { request: async (name, options, hold) => hold({ name }) } });
			window.localStorage.clear();
			window.sessionStorage.clear();
			Object.entries(local).forEach(([key, value]) => window.localStorage.setItem(key, value));
			Object.entries(session).forEach(([key, value]) => window.sessionStorage.setItem(key, value));
			configure?.(window);
		},
	});
	return Object.assign(page, { state });
}

const answer = async (window, act) => (await appDialog(window)).querySelector(`[data-act="${act}"]`).click();

// Opens "Second audit" over the open audit and returns the page that arrives.
async function openSecond(changeStorage = () => {}) {
	const first = boot({ [AUDIT]: JSON.stringify(audit('First audit')) });
	const before = first.window.localStorage.getItem(AUDIT);
	await openFile(first.window, JSON.stringify(audit('Second audit')));
	await answer(first.window, 'confirm');
	await until(() => first.state.reloads);
	const local = copyOf(first.window.localStorage);
	changeStorage(local);
	const page = boot(local, copyOf(first.window.sessionStorage));
	first.close();
	await until(() => page.document.querySelector('.session-message-undo'));
	return { before, page };
}

(async () => {
	await section(async () => {
		const { window, document, close } = boot({}, {}, undefined, false, win => { win.showDirectoryPicker = async () => null; });
		const opener = document.getElementById('import-json-btn');
		const folder = () => document.querySelector('.open-file-dialog [data-act="folder"]');
		opener.click();
		check('the folder route is hidden before a team is chosen', !folder());
		window.WorkbenchOpenFile.close();
		window.localStorage.setItem('a11yWorkingWith', 'team');
		opener.click();
		check('the folder route appears after choosing to audit with a team', !!folder());
		close();
	});
	console.log('An audit file opened over the open audit');
	await section(async () => {
		const { before, page } = await openSecond();
		check('the file is the open audit after the reload', storedTitle(page.window) === 'Second audit');
		check('the copy for Undo leaves storage once the page has it', page.window.sessionStorage.getItem(UNDO) === null);
		page.document.querySelector('.session-message-undo').click();
		await until(() => page.state.reloads);
		check('Undo gives back the audit it replaced', content(page.window.localStorage.getItem(AUDIT)) === content(before), page.window.localStorage.getItem(AUDIT));
		page.close();
	});

	await section(async () => {
		const first = boot({ [AUDIT]: JSON.stringify(audit('Audit before scan')) });
		const baseline = first.window.localStorage.getItem(AUDIT);
		const scan = {
			format: 'accessibility-audit-scanner-export', version: 2, tool: 'Auditpad Scanner',
			samplePages: audit('').samplePages,
			findings: [{
				id: 'scanner-finding', pages: ['home'], description: 'A control has no accessible name.',
				wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }],
			}],
		};
		await openFile(first.window, JSON.stringify(scan), { from: 'scanner' });
		await until(() => first.state.reloads);
		const page = boot(copyOf(first.window.localStorage), copyOf(first.window.sessionStorage));
		first.close();
		const row = page.document.getElementById('post-import-triage');
		const undo = () => row.querySelector('.session-message-undo');
		await until(undo);
		check('the Scanner file has one receipt with Undo beside the review', !row.hidden && !!undo() && !!row.querySelector('.post-import-triage-summary') && !!row.querySelector('.post-import-triage-btn'));
		row.querySelector('.post-import-triage-dismiss')?.click();
		check('dismissing the Scanner review keeps Undo in focus', !row.querySelector('.post-import-triage-summary') && !!undo() && page.document.activeElement === undo());
		undo()?.click();
		await until(() => page.state.reloads);
		check('Undo restores the audit from before the Scanner file', content(page.window.localStorage.getItem(AUDIT)) === content(baseline));
		page.close();
	});

	for (const alreadyRecorded of [true, false]) await section(async () => {
		const start = audit('Image checks');
		const question = 'q-p1-alttext-exists';
		if (alreadyRecorded) start.checklist[question] = { answer: 'no', pages: ['home'] };
		const first = boot({ [AUDIT]: JSON.stringify(start) });
		await openFile(first.window, JSON.stringify({
			format: 'accessibility-audit-scanner-export', version: 2, tool: 'Auditpad Scanner',
			samplePages: start.samplePages,
			findings: [{
				id: 'image', pages: ['home'], description: 'An image has no alternative.',
				wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
			}],
		}), { from: 'scanner' });
		await until(() => first.state.reloads);
		const page = boot(copyOf(first.window.localStorage), copyOf(first.window.sessionStorage));
		first.close();
		const row = page.document.getElementById('post-import-triage');
		const undo = () => row.querySelector('.session-message-undo');
		await until(undo);
		const summary = row.querySelector('.post-import-triage-summary');
		if (alreadyRecorded) {
			const receipt = row.querySelector('.post-import-triage-confirmation');
			const dismiss = row.querySelector('.post-import-triage-dismiss');
			check('a fresh import with no review still shows its receipt with Undo and Dismiss',
				!row.hidden && !summary && !!receipt?.textContent.trim() && !receipt.closest('[hidden], .visually-hidden') && !!undo() && !!dismiss && row.querySelectorAll('button').length === 2);
			dismiss?.click();
		} else {
			check('the new finding opens a review for the unanswered check', !!summary);
			summary?.click();
			row.querySelector('[data-triage-action="unreflected"]')?.click();
			page.document.querySelector(`#fs-phase2 input[name="${question}"][value="no"]`)?.click();
			await until(() => !row.querySelector('.post-import-triage-summary'));
		}
		check(alreadyRecorded ? 'dismissing the receipt leaves only Undo' : 'reviewing the last item leaves only Undo',
			!!row.closest('.before-testing-head') && !row.hidden && !!undo() && row.querySelectorAll('button').length === 1
			&& !row.querySelector('.post-import-triage-confirmation'));
		page.close();
	});

	await section(async () => {
		const { page } = await openSecond();
		const title = page.document.getElementById('project-title');
		title.value = 'Second audit, edited';
		title.dispatchEvent(new page.window.Event('input', { bubbles: true }));
		title.dispatchEvent(new page.window.Event('change', { bubbles: true }));
		page.document.querySelector('.session-message-undo').click();
		await answer(page.window, 'cancel');
		await until(() => !page.document.querySelector('.app-confirm-overlay'));
		check('Undo asks before it takes later changes, and Cancel keeps them', storedTitle(page.window) === 'Second audit, edited' && !page.state.reloads, storedTitle(page.window));
		page.close();
	});

	for (const field of ['identity', 'slot']) await section(async () => {
		const { page } = await openSecond(local => {
			if (field === 'slot') local.a11yAuditSlot = use('app/workbench-library.js').newSlotKey();
			else local[AUDIT] = JSON.stringify({ ...audit('Different audit'), auditId: '4b6f6a52-3c1d-4e8a-9f20-5d6c7b8a9e10', revision: 1 });
		});
		const before = content(page.window.localStorage.getItem(AUDIT));
		page.document.querySelector('.session-message-undo')?.click();
		await until(() => !page.document.querySelector('.session-message-undo'), 1000);
		check(`Undo refuses a different ${field} even when it changed before reload`, !page.state.reloads
			&& !page.document.querySelector('.app-confirm-overlay') && content(page.window.localStorage.getItem(AUDIT)) === before);
		page.close();
	});

	await section(async () => {
		const { page } = await openSecond(local => {
			const stored = JSON.parse(local[AUDIT]);
			stored.projectDetails['project-title'] = 'Changed before reload';
			local[AUDIT] = JSON.stringify(stored);
		});
		page.document.querySelector('.session-message-undo').click();
		const confirm = await appDialog(page.window);
		check('Undo confirms edits made before the new page loaded', !!confirm?.querySelector('[data-act="cancel"]') && !page.state.reloads);
		confirm?.querySelector('[data-act="cancel"]')?.click();
		check('cancelling Undo keeps those edits', storedTitle(page.window) === 'Changed before reload');
		page.close();
	});

	await section(async () => {
		const db = createIndexedDb();
		const kv = db.store('kv');
		const title = stored => JSON.parse(stored).projectDetails['project-title'];
		const first = boot({ [AUDIT]: JSON.stringify(audit('First audit')) }, {}, db, true);
		await until(() => first.document.getElementById('project-title')?.value === 'First audit' && kv.get(AUDIT));
		const { dialog } = await chooseFile(first.window, JSON.stringify(audit('Second audit')));
		const button = dialog.querySelector('[data-act="audit"]');
		check('adding an audit describes where the earlier audit stays', first.document.getElementById(button.getAttribute('aria-describedby'))?.textContent === OpenFile.COPY.keepsAudit);
		pressFound(dialog);
		await until(() => first.state.reloads);
		check('adding confirms that the earlier audit was kept', JSON.parse(first.window.sessionStorage.getItem('a11yAuditSessionMessage'))?.message === first.window.WorkbenchCopy.auditImport.successAdded);
		const later = JSON.parse(kv.get(AUDIT));
		later.projectDetails['project-title'] = 'Second audit, edited';
		kv.set(AUDIT, JSON.stringify(later));
		const next = boot(copyOf(first.window.localStorage), copyOf(first.window.sessionStorage), db, true);
		first.close();
		await until(() => next.document.querySelector('.session-message-undo'));
		next.document.querySelector('.session-message-undo').click();
		const confirm = await appDialog(next.window);
		check('returning to the earlier audit asks about an edited addition first', !!confirm?.querySelector('[data-act="cancel"]') && !next.state.reloads);
		confirm?.querySelector('[data-act="confirm"]').click();
		await until(() => next.state.reloads);
		check('Undo reopens the earlier audit and keeps the edited addition', title(kv.get(AUDIT)) === 'First audit'
			&& [...kv.values()].some(value => value?.audit && title(value.audit) === 'Second audit, edited'));
		next.close();
	});

	for (const from of ['open', 'retest']) await section(async () => {
		const db = createIndexedDb();
		const kv = db.store('kv');
		const page = boot({ [AUDIT]: JSON.stringify(audit('Open audit')) }, {}, db, true);
		await until(() => db.log.includes(`put:kv:${AUDIT}`) && page.document.getElementById('project-title')?.value === 'Open audit');
		const { dialog } = await chooseFile(page.window, JSON.stringify(audit('Earlier audit')), { from });
		const before = kv.get(AUDIT);
		db.failWritesTo = `kv:${AUDIT}`;
		pressFound(dialog);
		if (from === 'retest') await answer(page.window, 'confirm');
		const notice = await appDialog(page.window);
		check(`IndexedDB refusal during ${from} keeps the open audit and removes its provisional shelf copy`,
			!!notice && kv.get(AUDIT) === before && !page.state.reloads && page.window.sessionStorage.getItem(UNDO) === null
			&& db.log.some(entry => entry.startsWith('put:kv:library:')) && ![...kv.keys()].some(key => key.startsWith('library:')),
			JSON.stringify({ notice: !!notice, unchanged: kv.get(AUDIT) === before, reloads: page.state.reloads,
				undo: !!page.window.sessionStorage.getItem(UNDO), keys: [...kv.keys()], attempts: db.log.slice(-25) }));
		page.close();
	});

	for (const fault of ['session quota', 'copy size']) await section(async () => {
		const earlier = { ...audit('First audit'), ...(fault === 'copy size' ? { extra: 'x'.repeat(2000000) } : {}) };
		const page = boot({ [AUDIT]: JSON.stringify(earlier) });
		const { window } = page;
		if (fault === 'session quota') refuseWrite(window, UNDO);
		const { dialog } = await chooseFile(window, JSON.stringify(audit('Second audit')));
		pressFound(dialog);
		await answer(window, 'confirm');
		await until(() => dialog.querySelector('[data-act="continue-without-undo"]') || page.state.reloads, 1500);
		const proceed = dialog.querySelector('[data-act="continue-without-undo"]');
		check(`${fault} stops on the card with backup and an explicit choice`, !page.state.reloads && storedTitle(window) === 'First audit'
			&& !!proceed && !!dialog.querySelector('[data-act="backup-audit"]') && !!dialog.querySelector('[role="alert"]'));
		if (proceed) {
			proceed.click();
			await until(() => page.state.reloads, 1500);
			check('choosing to carry on opens the audit without an Undo record', !!page.state.reloads && storedTitle(window) === 'Second audit'
				&& window.sessionStorage.getItem(UNDO) === null);
		}
		page.close();
	});

	await section(async () => {
		const madeUpKeys = { apiKey: 'invented-api-secret', privateKey: 'invented-private-secret', 'signing-key': 'invented-signing-secret' };
		const notes = { answer: 'fail', 'private-key': 'First answer', signing_key: 'Second answer' };
		const first = { ...audit('First audit'), checklist: { 'q-p2-visible-labels': notes }, extra: [{ details: madeUpKeys }] };
		const page = boot({ [AUDIT]: JSON.stringify(first) });
		await openFile(page.window, JSON.stringify(audit('Second audit')));
		await answer(page.window, 'confirm');
		await until(() => page.state.reloads);
		const saved = page.window.sessionStorage.getItem(UNDO);
		check('the Undo record excludes credential fields at every depth', !!saved && Object.values(madeUpKeys).every(secret => !saved.includes(secret)));
		const kept = JSON.parse(JSON.parse(saved).before).checklist['q-p2-visible-labels'];
		check('Undo keeps ordinary checklist answers named like keys',
			kept['private-key'] === notes['private-key'] && kept.signing_key === notes.signing_key);
		page.close();
	});

	for (const fault of ['import', 'undo']) await section(async () => {
		const earlier = { ...audit('First audit'), reviewFeedback: [{ id: 'earlier', text: 'Earlier comment', addressed: true }] };
		const page = boot({ [AUDIT]: JSON.stringify(earlier) });
		const { window, document } = page;
		const feedbackText = () => document.querySelector('.review-feedback-text')?.textContent;
		const failure = () => document.querySelector('.app-notice-overlay, .session-message.failure');
		await openFile(window, JSON.stringify({ reviewFeedback: [{ id: 'later', text: 'Later comment' }] }), { from: 'feedback' });
		if (fault === 'import') refuseWrite(window, AUDIT);
		await answer(window, 'confirm');
		await until(() => failure() || document.querySelector('.session-message-undo'));
		if (fault === 'undo') {
			refuseWrite(window, AUDIT);
			document.querySelector('.session-message-undo').click();
		}
		await until(failure, 1000);
		const expected = fault === 'import' ? 'Earlier comment' : 'Later comment';
		check(`a refused comment ${fault} reports failure and preserves the saved and displayed comments`, !!failure()
			&& JSON.parse(window.localStorage.getItem(AUDIT)).reviewFeedback[0].text === expected && feedbackText() === expected);
		if (fault === 'import') check('a refused import offers no Undo', !document.querySelector('.session-message-undo'));
		page.close();
	});

	await section(async () => {
		const pending = [];
		let paused = false;
		const db = createIndexedDb({ setTimeout: run => paused ? pending.push(run) : setTimeout(run, 0) });
		const kv = db.store('kv');
		const page = boot({ [AUDIT]: JSON.stringify(audit('First audit')) }, {}, db);
		const { window, document } = page;
		const field = () => document.getElementById('project-title');
		await until(() => kv.get(AUDIT) && field()?.value === 'First audit');
		const selected = await chooseFile(window, JSON.stringify({ reviewFeedback: [{ id: 'new', text: 'A review comment' }] }), { from: 'feedback' });
		paused = true;
		pressFound(selected.dialog, 'feedback');
		await until(() => pending.length, 1500);
		field().value = 'Edited while waiting';
		field().dispatchEvent(new window.Event('input', { bubbles: true }));
		paused = false;
		pending.splice(0).forEach(run => run());
		await until(() => document.querySelector('.session-message-undo'));
		const saved = () => JSON.parse(kv.get(AUDIT));
		await until(() => saved().projectDetails['project-title'] === 'Edited while waiting', 1500);
		check('typing while the comment write waits keeps both the change and the comment',
			saved().projectDetails['project-title'] === 'Edited while waiting' && saved().reviewFeedback?.[0]?.id === 'new');
		page.close();
	});

	console.log('\nAn audit file the browser has no room for');
	await section(async () => {
		const page = boot({ [AUDIT]: JSON.stringify(audit('First audit')) });
		const { window } = page;
		const before = content(window.localStorage.getItem(AUDIT));
		const write = window.Storage.prototype.setItem;
		window.Storage.prototype.setItem = function (key, value) {
			if (key === AUDIT && String(value).includes('Second audit')) throw new window.DOMException('full', 'QuotaExceededError');
			return write.call(this, key, value);
		};
		await openFile(window, JSON.stringify(audit('Second audit')));
		await answer(window, 'confirm');
		const notice = await until(() => page.document.querySelector('.app-notice-overlay'), 1500);
		check('says so', !!notice);
		check('leaves the open audit stored and on the page', content(window.localStorage.getItem(AUDIT)) === before
			&& page.document.getElementById('project-title').value === 'First audit');
		notice?.querySelector('[data-act="close"]').click();
		await until(() => window.sessionStorage.getItem(UNDO) === null);
		check('and keeps no Undo for an import that never happened', !page.state.reloads && window.sessionStorage.getItem(UNDO) === null);
		page.close();
	});

	await section(async () => {
		const db = createIndexedDb();
		db.version = 2;
		const kv = db.store('kv');
		const blobs = db.store('screenshots');
		const image = 'data:image/png;base64,AAAA';
		const earlier = { ...audit('First audit'), auditId: '0b7f6a52-3c1d-4e8a-9f20-5d6c7b8a9e10', revision: 1,
			updatedAt: '2026-01-01T00:00:00.000Z', findings: [{ id: 1, description: 'Existing evidence', images: ['fettle-screenshot:1:inventedold'] }] };
		blobs.set('inventedold', { dataUrl: image, at: Date.now(), bytes: image.length });
		const page = boot({ [AUDIT]: JSON.stringify(earlier) }, {}, db);
		await until(() => page.document.getElementById('project-title')?.value === 'First audit' && kv.get(AUDIT));
		const before = kv.get(AUDIT);
		db.failWritesTo = `kv:${AUDIT}`;
		const incoming = { ...audit('Second audit'), findings: [{ id: 2, description: 'Incoming evidence', images: [image, 'data:image/png;base64,QkJCQg=='] }] };
		await openFile(page.window, JSON.stringify(incoming));
		await answer(page.window, 'confirm');
		await until(() => page.document.querySelector('.app-notice-overlay'));
		check('a refused audit write removes just its unused screenshot', kv.get(AUDIT) === before && blobs.size === 1 && blobs.get('inventedold')?.dataUrl === image);
		page.close();
	});

	await section(async () => {
		const page = boot({ [AUDIT]: JSON.stringify(audit('First audit')) });
		const { window, document } = page;
		const { dialog } = await chooseFile(window, JSON.stringify(audit('Second audit')));
		const stale = dialog.querySelector('[data-act="audit"]');
		let finishReading;
		const later = new window.File([JSON.stringify(audit('Third audit'))], 'third.json');
		const read = later.arrayBuffer.bind(later);
		later.arrayBuffer = () => new Promise(resolve => { finishReading = () => read().then(resolve); });
		const input = dialog.querySelector('.open-file-input');
		Object.defineProperty(input, 'files', { configurable: true, value: [later] });
		input.dispatchEvent(new window.Event('change', { bubbles: true }));
		await until(() => finishReading);
		stale.click();
		check('a new read clears the earlier action before its bytes arrive', !dialog.querySelector('[data-act="audit"]') && !document.querySelector('.app-confirm-overlay'));
		if (document.querySelector('.app-confirm-overlay')) await answer(window, 'cancel');
		finishReading();
		await until(() => dialog.querySelector('.open-file-name')?.textContent === later.name);
		pressFound(dialog);
		const question = await appDialog(window);
		dialog.querySelector('[data-act="close"]').click();
		window.WorkbenchOpenFile.close();
		document.getElementById('import-json-btn').click();
		question.querySelector('[data-act="confirm"]').click();
		dialog.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		check('a pending apply keeps the same file window open', document.querySelector('.open-file-dialog') === dialog);
		await until(() => page.state.reloads);
		check('only the file shown for the pending action is applied', storedTitle(window) === 'Third audit');
		page.close();
	});

	console.log('\nA private signing key opened by mistake');
	await section(async () => {
		const page = boot({});
		const backup = {
			format: 'accessibility-audit-scanner-export', version: 2, samplePages: audit('').samplePages,
			findings: [{ id: 1, description: 'An invented finding' }],
		};
		const chosen = await chooseFile(page.window, JSON.stringify(backup), { from: 'retest', name: 'scanner-backup.json' });
		check('a Scanner backup offered to the retest window still offers its findings',
			chosen.heading === OpenFile.COPY.scanner && !!chosen.dialog.querySelector('[data-act="scanner"]')
			&& !chosen.dialog.querySelector('[data-act="retest"]'));
		page.close();
	});
	await section(async () => {
		const { signingKey } = await TeamBundle.createSigningKey(webcrypto.subtle, 'example.org');
		const page = boot({});
		const { window } = page;
		const chosen = await chooseFile(window, JSON.stringify(signingKey));
		check('is recognised', chosen.heading === OpenFile.COPY.packKey, JSON.stringify([chosen.heading, chosen.error]));
		const secret = signingKey.privateKey;
		check('is never on the page', !page.document.documentElement.outerHTML.includes(secret));
		check('is never stored', !JSON.stringify([copyOf(window.localStorage), copyOf(window.sessionStorage)]).includes(secret));
		page.close();
	});

	await section(async () => {
		const page = boot({});
		const locked = await chooseFile(page.window, JSON.stringify({ format: 'fettle-encrypted-pack', version: 1 }));
		check('a locked pack is recognised', locked.dialog.textContent.includes(OpenFile.COPY.locked));
		check('a locked pack offers no link while the site has no passphrase page', !locked.dialog.querySelector('.open-file-acts a'));
		const signed = await chooseFile(page.window, JSON.stringify({ format: 'fettle-signed-bundle', version: 1 }));
		pressFound(signed.dialog, 'pack');
		check('a refused pack shows a failure banner', !!await until(() => signed.dialog.querySelector('.open-file-notice [role="alert"]'), 1500));
		page.close();
	});

	await section(async () => {
		const fixture = use('extension/tests/helpers/signed-pack-fixture.js');
		const signer = await fixture.publisher();
		const service = fixture.aiOrganisation();
		const signed = await signer.sign({ aiOrganisation: service });
		const previous = { version: 2, baseUrl: 'https://old.example.test/v1', connectionRevision: 'earlier' };
		const first = boot({ a11yAiSettings: JSON.stringify(previous), a11yWorkingWith: 'alone' }, {}, undefined, false, window => {
			Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto });
			window.fetch = async () => ({ ok: false, status: 404 });
		});
		const { dialog } = await chooseFile(first.window, [signed, signer.keyFileText]);
		const Pack = first.window.WorkbenchTeamPack;
		const trust = first.window.WorkbenchPackTrust;
		check('the signed pack card shows the publisher and AI host before Use this pack',
			dialog.querySelector('.open-file-found').textContent.includes(trust.COPY.saysFrom(fixture.PUBLISHER))
			&& dialog.querySelector('.open-file-found').textContent.includes(SetupFile.COPY.sendsTo(TeamBundle.aiServiceHost(service))));
		pressFound(dialog, 'pack');
		const yes = await until(() => dialog.querySelector('[data-trust="yes"]'), 1500);
		const code = await use('app/workbench-pack-trust.js').checkCodeFor(webcrypto.subtle, TeamBundle.decodeBase64(signer.keyFile.keys[0].publicKey));
		check('the supplied key needs the full check code before the pack is written',
			yes && dialog.querySelector('code')?.textContent === trust.grouped(code)
			&& first.window.localStorage.getItem(Pack.PROVENANCE_KEY) === null);
		if (!yes) { first.close(); return; }
		yes.click();
		await answer(first.window, 'confirm');
		await until(() => first.state.reloads);
		const stored = copyOf(first.window.localStorage);
		const packRevision = JSON.parse(stored.a11yAiSettings).connectionRevision;
		const next = boot(stored, copyOf(first.window.sessionStorage));
		first.close();
		const undo = await until(() => next.document.querySelector('.session-message-undo'));
		check('the pack sets a fresh AI revision and offers Undo after reload', !!stored[Pack.PROVENANCE_KEY]
			&& stored.a11yWorkingWith === 'team' && packRevision !== previous.connectionRevision && !!undo);
		undo?.click();
		await until(() => next.state.reloads, 1500);
		const restored = JSON.parse(next.window.localStorage.getItem('a11yAiSettings'));
		check('Undo removes the pack policy and restores the earlier preferences under a fresh connection revision',
			next.window.localStorage.getItem(Pack.PROVENANCE_KEY) === null
			&& next.window.localStorage.getItem(Pack.SEED_KEYS.aiOrganisation) === null
			&& next.window.localStorage.getItem('a11yWorkingWith') === 'alone'
			&& restored.baseUrl === previous.baseUrl && restored.connectionRevision !== packRevision
			&& next.window.localStorage.getItem(trust.KEYS_STORE) !== null);
		next.close();
	});

	await section(async () => {
		const fixture = use('extension/tests/helpers/signed-pack-fixture.js');
		const signer = await fixture.publisher('publisher.example');
		const signed = await signer.sign({});
		const page = boot({});
		const { window } = page;
		const { dialog } = await chooseFile(window, signed);
		const pack = window.WorkbenchTeamPack;
		const offeredKeys = [];
		window.WorkbenchTeamPack = {
			...pack,
			loadForHost(host, bytes, keyFile) {
				offeredKeys.push(keyFile);
				return { ok: false, code: 'key-file-unreachable' };
			},
		};
		pressFound(dialog, 'pack');
		await until(() => offeredKeys.length, 1500);
		const unpairedAgain = await chooseFile(window, signed);
		pressFound(unpairedAgain.dialog, 'pack');
		await until(() => offeredKeys.length === 2, 1500);
		check('opening a pack alone passes null for the absent key file, including the next pack',
			offeredKeys.length === 2 && offeredKeys.every(key => key === null), JSON.stringify(offeredKeys));
		page.close();
	});

	await section(async () => {
		const fixture = use('extension/tests/helpers/signed-pack-fixture.js');
		const { KEYS_STORE } = use('app/workbench-pack-trust.js');
		const publisher = 'publisher.example';
		const signer = await fixture.publisher(publisher);
		const signed = await signer.sign({});
		const publicKey = signer.keyFile.keys[0].publicKey;
		const keyHistory = { [publisher]: {
			publicKey, confirmed: '2026-12-03', siteSeen: true, lastListed: '2026-12-03', withdrawnKeys: [],
		} };
		const stored = JSON.stringify(keyHistory);
		const page = boot({ [KEYS_STORE]: stored }, {}, undefined, false, window => {
			Object.defineProperty(window, 'crypto', { configurable: true, value: webcrypto });
			window.fetch = async () => { throw new TypeError('Failed to fetch'); };
		});
		const { window } = page;
		const { dialog } = await chooseFile(window, signed);
		pressFound(dialog, 'pack');
		const warning = await until(() => dialog.querySelector('.pack-trust-card .btn-primary[data-trust="no"]'), 1500);
		dialog.querySelector('[data-act="close"]').click();
		check('closing the file-window warning declines without using the pack or writing key history',
			warning && !window.document.contains(dialog) && window.localStorage.getItem(TeamBundle.PROVENANCE_KEY) === null
			&& window.localStorage.getItem(KEYS_STORE) === stored);
		if (!warning) { page.close(); return; }
		const COPY = window.WorkbenchTeamPack.COPY;
		const checkRefusal = async (label, expected) => {
			const { dialog: refusal } = await chooseFile(window, signed);
			pressFound(refusal, 'pack');
			const banner = await until(() => refusal.querySelector('.open-file-notice [role="alert"]'), 1500);
			check(label, banner?.textContent === expected && !refusal.querySelector('[data-act="keys"]'), banner?.textContent);
			refusal.querySelector('[data-act="close"]').click();
		};
		const unreachable = window.fetch;
		window.fetch = async () => ({ status: 410, ok: false });
		await checkRefusal('a removed website key file offers no key picker', COPY.keyFileMissing(publisher, TeamBundle.keyFileUrl(publisher)));
		keyHistory[publisher].withdrawnKeys.push(publicKey);
		window.localStorage.setItem(KEYS_STORE, JSON.stringify(keyHistory));
		window.fetch = unreachable;
		await checkRefusal('an earlier withdrawal offers no key picker', COPY.keyWithdrawn(publisher));
		page.close();
	});

	console.log('\nA setup file opened over settings already there');
	await section(async () => {
		const view = Object.assign({}, engineView, {
			WorkbenchSetupFile: SetupFile,
			WorkbenchTeamBundle: TeamBundle,
			WorkbenchSettingsFile: use('app/workbench-settings-file.js'),
			WorkbenchPackWizard: use('app/workbench-pack-wizard.js'),
			FettleAi: use('app/fettle-ai.js'),
		});
		const idb = createIndexedDb({ name: TemplateStore.DB_NAME });
		const env = {
			localStorage: memoryStorage({
				a11yTheme: 'light',
				a11yLocalSetupProfile: JSON.stringify({ id: 'old-profile' }),
				a11yAiSettings: JSON.stringify({ version: 2, enabled: true, baseUrl: 'https://old.example.test/v1', model: 'old' }),
				a11yAiKey: AI_KEY,
				a11yAiKeyOrigin: 'https://old.example.test',
			}),
			sessionStorage: memoryStorage({ fettleAiConfig: JSON.stringify({ apiKey: AI_KEY, baseUrl: 'https://old.example.test/v1', model: 'old' }) }),
			templateStore: TemplateStore.create({ indexedDB: idb.indexedDB }),
		};
		await env.templateStore.put({ name: 'Old.docx', bytes: makeTemplate({ body: para('{{@body}}') }), mapping: null });
		const held = async () => {
			const template = await env.templateStore.get();
			return JSON.stringify([[...env.localStorage.state.items].sort(), [...env.sessionStorage.state.items].sort(), template.name, Buffer.from(template.bytes).toString('base64')]);
		};
		const settings = () => [env.localStorage.getItem('a11yTheme'), env.localStorage.getItem('a11yLocalSetupProfile'), JSON.parse(env.localStorage.getItem('a11yAiSettings')).baseUrl];
		const old = JSON.stringify(settings());

		const { setup } = await SetupFile.read(JSON.stringify(setupDocument()), { view: engineView });
		const applied = await SetupFile.apply(setup, ['preferences', 'report', 'checks', 'writingStyle', 'ai'], env);
		check('the setup is stored', applied.ok && JSON.stringify(settings()) !== old, JSON.stringify(applied));
		const replaced = JSON.parse(JSON.stringify(applied.replaced));
		check('the copy for Undo holds no AI key', !JSON.stringify(replaced).includes(AI_KEY));

		const afterSetup = await held();
		env.localStorage.state.refuse = key => key === 'a11yAiSettings';
		const refused = await OpenFile.putBack(view, env, replaced);
		env.localStorage.state.refuse = () => false;
		check('an Undo the browser refuses part way changes nothing', !refused.ok && await held() === afterSetup);

		// A key entered for the new address must not follow the old one back.
		env.localStorage.setItem('a11yAiKey', 'invented-new-key');
		env.localStorage.setItem('a11yAiKeyOrigin', 'https://ai.example.org');
		const undone = await OpenFile.putBack(view, env, replaced);
		check('Undo gives back every setting', undone.ok && JSON.stringify(settings()) === old, JSON.stringify(settings()));
		const template = await env.templateStore.get();
		check('and the Word template', template.name === 'Old.docx' && !Buffer.from(template.bytes).equals(Buffer.from(houseTemplate())));
		check('a key for another address is dropped, and said to be', undone.keyLost && !(await held()).includes('invented-new-key'));
		check('Undo brings back the earlier tab AI settings without the key', JSON.parse(env.sessionStorage.getItem('fettleAiConfig') || 'null')?.model === 'old');
		const delta = await SetupFile.apply(setup, ['report'], env);
		const templateLater = { name: 'Later.docx', bytes: makeTemplate({ body: para('{{@body}}') }), mapping: null };
		await env.templateStore.put(templateLater);
		env.localStorage.setItem('a11yTheme', 'dark');
		const preserved = await OpenFile.putBack(view, env, delta.replaced);
		check('Undo protects a later Word template and an untouched preference', preserved.ok && preserved.skipped
			&& (await env.templateStore.get()).name === templateLater.name && env.localStorage.getItem('a11yTheme') === 'dark');

		const newSetup = await SetupFile.apply(setup, ['ai'], env);
		const { connectionRevision } = JSON.parse(env.localStorage.getItem('a11yAiSettings'));
		env.sessionStorage.setItem('fettleAiConfig', JSON.stringify({
			connectionRevision, baseUrl: 'https://ai.example.org/v1', keyOrigin: 'https://ai.example.org', apiKey: 'invented-tab-key',
		}));
		const tabUndone = await OpenFile.putBack(view, env, newSetup.replaced);
		check('Undo drops a session key entered for the setup service after the import',
			tabUndone.ok && tabUndone.keyLost && !env.sessionStorage.getItem('fettleAiConfig')?.includes('invented-tab-key')
			&& JSON.parse(env.localStorage.getItem('a11yAiSettings')).baseUrl === 'https://old.example.test/v1');
	});

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll open file checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => {
	console.error(error && error.stack || error);
	process.exit(2);
});
