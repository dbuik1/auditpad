/* Smoke test: Word files dropped on the report setup become the format the
   next report is written in, and nothing the person had before is lost on
   the way.

   why-test: data loss – saving a format replaces stored settings and a stored Word template

   Runs the Workbench with an in-memory database and drives the setup's own
   screens with an invented template and two filled-in copies of it
   (tests/fixtures/report-drafts/northgate.json).

   Covered:
     - the files are told apart, and every unsettled part is a question;
     - a file added twice keeps the kind the person gave it;
     - an answered gap keeps the mark on its own part of the sample;
     - a setup closed part way opens again where it was left;
     - a save the browser refuses leaves the earlier settings and the
       earlier Word template as they were;
     - finishing saves the format and the template, gives the open blank
       audit the new format, and keeps the files only while a question is
       open;
     - after a reload the Word report comes out on the template, with its
       headings in its order and its cover filled in, never with the
       auditor's organisation where it asks for the client;
     - a signed pack opens with the key file beside it, carries the format
       and the template, and keeps the private key out;
     - a question shows what each report says, whole, and the text of a
       section only the reports have;
     - every reason, choice and note the setup can show has its wording.

   Run: node tests/js/smoke_report_setup.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const path = require('path');
const { webcrypto } = require('crypto');
const { VirtualConsole } = require('jsdom');
const { ROOT, bootWorkbench, whenWorkbenchBooted } = require('./helpers/boot-workbench.js');
const { installIndexedDb } = require('./helpers/indexeddb-memory.js');
const { documentBytes } = require('./helpers/invented-reports.js');
const { makeTemplate, para } = require('./helpers/invented-templates.js');
const { readFullSample } = require('./helpers/sample-audit.js');
const { orderedIn } = require('./helpers/ordering.js');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages.js');
const { parts: setupParts, setupDocument } = require('./helpers/invented-setup.js');
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));
const SetupChoices = require(path.join(ROOT, 'app', 'workbench-setup-choices.js'));
const SETUP_COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).reportSetup;
const evaluation = require(path.join(ROOT, 'tools', 'eval_report_drafts.js'));

const DRAFT = 'a11yReportSetupDraft';
const KIT = 'a11yLocalSetupReportKit';
const TEMPLATES = 'fettleReportTemplate';
const FORMAT_ID = 'own-audit-report-template';
const set = evaluation.readSet('northgate');
// The template asks for its client by a name the report has a field for.
const asking = block => (block.p === '[Client name]' ? Object.assign({}, block, { p: '[Organisation]' }) : block);
const files = set.documents.map((entry, index) => ({ name: entry.name, bytes: documentBytes(index ? entry.blocks : entry.blocks.map(asking)) }));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

async function waitFor(test, what) {
	const deadline = Date.now() + 60000;
	for (;;) {
		const found = test();
		if (found) return found;
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await new Promise(resolve => setTimeout(resolve, 10));
	}
}

// One open page of the Workbench. `from` is the page it replaces, whose
// storage and database a reload would find.
async function openPage(from, audit) {
	const virtualConsole = new VirtualConsole();
	let reloads = 0;
	virtualConsole.on('jsdomError', error => {
		if (/navigation/i.test(String(error && error.message))) reloads += 1;
		else console.error('JSDOM ERROR:', error && error.stack || error);
	});
	let idb = from && from.idb;
	const page = bootWorkbench({
		virtualConsole,
		beforeScripts(win) {
			win.TextDecoder = TextDecoder;
			win.TextEncoder = class extends TextEncoder {
				encode(text) { return win.Uint8Array.from(super.encode(text)); }
			};
			if (idb) {
				win.indexedDB = idb.indexedDB;
				// A browser hands each page its own copy of a stored value,
				// typed arrays included; this database keeps the one it was given.
				const record = savedTemplate(idb);
				if (record) record.bytes = win.Uint8Array.from(record.bytes);
			}
			else idb = installIndexedDb(win);
			win.localStorage.setItem('a11yAuditMode', 'linear');
			if (from) Object.entries(from.storage).forEach(([key, value]) => win.localStorage.setItem(key, value));
			if (audit) {
				['a11yAuditData', 'a11yAuditData_backup'].forEach(key => idb.store('kv').delete(key));
				win.localStorage.setItem('a11yAuditData', JSON.stringify(audit));
			}
		},
	});
	await whenWorkbenchBooted(page.window);
	const { window, document } = page;
	const find = selector => document.querySelector(selector);
	return {
		window,
		document,
		idb,
		find,
		all: selector => Array.from(document.querySelectorAll(selector)),
		reloads: () => reloads,
		async openSetup(choice = 'alone') {
			find('#tools-btn').click();
			find('#setup-wizard-btn').click();
			const overlay = await waitFor(() => find('.report-setup-overlay'), 'the setup');
			const next = overlay.querySelector('[data-act="continue-team"]');
			if (next) {
				const option = overlay.querySelector(`input[name="rs-team"][value="${choice}"]`);
				if (!option.checked) option.click();
				next.click();
			}
			return overlay;
		},
		async drop(dropped) {
			const event = new window.Event('drop', { bubbles: true, cancelable: true });
			event.dataTransfer = {
				types: ['Files'],
				files: dropped.map(({ name, bytes }) => ({ name, arrayBuffer: () => Promise.resolve(Uint8Array.from(bytes).buffer) })),
			};
			const status = find('.report-setup-overlay [role="status"]');
			find('.report-setup-overlay').dispatchEvent(event);
			const reading = status.textContent;
			await waitFor(() => status.textContent !== reading, 'the files');
		},
		act: name => find(`.report-setup-overlay [data-act="${name}"]`).click(),
		// What a reload leaves behind, once this page is gone.
		leave() {
			const storage = {};
			for (let i = 0; i < window.localStorage.length; i += 1) {
				const key = window.localStorage.key(i);
				storage[key] = window.localStorage.getItem(key);
			}
			page.close();
			return { idb, storage };
		},
	};
}

const questionCount = page => {
	const note = page.find('.rs-count');
	return note ? Number((note.textContent.match(/\d+/) || [0])[0]) : 0;
};
const savedTemplate = idb => {
	const database = idb.databases.get(TEMPLATES);
	const record = database && database.stores.get('templates') && Array.from(database.stores.get('templates').values())[0];
	return record || null;
};

(async () => {
	// ---- from files to questions ----

	let page = await openPage(null);
	await page.openSetup();
	await page.drop(files);
	check('the template and the filled-in reports are told apart',
		page.all('.rs-file select').map(select => select.value).join() === 'template,report,report',
		page.all('.rs-file select').map(select => select.value).join());

	// A report taken for a template would give its client away as fixed text.
	const kinds = () => page.all('.rs-file select').map(select => select.value).join();
	const setKind = kind => {
		const select = page.all('.rs-file select')[0];
		select.value = kind;
		select.dispatchEvent(new page.window.Event('change', { bubbles: true }));
	};
	setKind('report');
	await page.drop([files[0]]);
	check('adding a file again keeps what the person said it is', kinds() === 'report,report,report', kinds());
	setKind('template');

	page.act('check');
	const asked = questionCount(page);
	check('what the files leave open is asked about', asked > 0 && page.all('.rs-mark').length > 0, `${asked} questions`);
	check('the sample report has the template\'s sections', ['Executive summary', 'About this audit'].every(heading => page.find('.rs-sheet').textContent.includes(heading)));

	const marked = () => page.all('.rs-mark').map(node => node.dataset.part).join();
	const before = marked();
	page.act('jump');
	const leaveOpen = page.find('.rs-ask').textContent;
	page.find('input[name="rs-answer"]').click();
	check('an answer keeps the mark on the part it was given for', before !== '' && marked() === before, `${before} then ${marked()}`);
	page.act('next');
	check('the next question is another one, with one fewer left', page.find('.rs-ask').textContent !== leaveOpen && questionCount(page) === asked - 1);

	// ---- closed part way ----

	const stoppedAt = page.find('.rs-ask').textContent;
	page.act('close');
	await waitFor(() => !page.find('.report-setup-overlay'), 'the setup to close');
	check('closing from Tools returns to its trigger', page.document.activeElement === page.find('#tools-btn'));
	check('closing keeps the part-finished setup and applies nothing',
		page.idb.store('kv').has(DRAFT) && page.window.localStorage.getItem(KIT) === null && !savedTemplate(page.idb));
	page = await openPage(page.leave());
	await page.openSetup();
	check('it opens again at the question it was left on', !!page.find('.rs-ask') && page.find('.rs-ask').textContent === stoppedAt && questionCount(page) === asked - 1);

	const escape = () => page.document.activeElement.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	page.idb.failWritesTo = `kv:${DRAFT}`;
	escape();
	const warning = await waitFor(() => page.find('.app-confirm-overlay'), 'the refused draft warning');
	warning.querySelector('[data-act="cancel"]').click();
	await Promise.resolve();
	check('declining to discard after a refused draft save keeps the question open', page.find('.rs-ask').textContent === stoppedAt);
	page.idb.failWritesTo = '';
	page.act('close');
	await waitFor(() => !page.find('.report-setup-overlay'), 'the setup to close after retrying');
	const storedDraft = page.idb.store('kv').get(DRAFT);
	const draftTemplate = storedDraft.state.files[0];
	storedDraft.state.files[0] = Object.assign({}, draftTemplate, { bytes: null });
	await page.openSetup();
	check('a missing Word file goes back to files and says to drop it again',
		!page.find('.rs-sheet') && page.all('.rs-file .rs-error').some(note => note.textContent === SETUP_COPY.upload.errors.redrop));
	page.act('check');
	check('the sample is blocked while one source file is missing', !page.find('.rs-sheet') && !page.find('.rs-problem').hidden);
	await page.drop([{ name: files[0].name, bytes: Buffer.from('not a Word file') }]);
	const replacement = page.all('.rs-file').filter(row => row.querySelector('strong').textContent === files[0].name);
	check('an unreadable replacement takes the missing file’s row', replacement.length === 1
		&& replacement[0].querySelector('.rs-error').textContent === SETUP_COPY.upload.errors.unreadable
		&& replacement[0].querySelector('[data-file]').dataset.file === draftTemplate.id);
	await page.drop([files[0]]);
	page.act('check');
	check('dropping the original again restores the sample and the saved answers', page.find('.rs-ask').textContent === stoppedAt && questionCount(page) === asked - 1);

	// ---- a refused save ----

	// A template kept earlier, which the setup's own would replace.
	const earlier = { name: 'Earlier template.docx', bytes: page.window.Uint8Array.from(files[0].bytes), mapping: null };
	await page.window.WorkbenchTemplateStore.create({ indexedDB: page.window.indexedDB }).put(earlier);
	const keptEarlier = savedTemplate(page.idb);
	check('a Word template is already kept (precondition)', !!keptEarlier && keptEarlier.name === earlier.name);

	const storageProto = Object.getPrototypeOf(page.window.localStorage);
	const setItem = storageProto.setItem;
	storageProto.setItem = function (key, value) {
		if (String(key) === KIT) throw new page.window.DOMException('full', 'QuotaExceededError');
		return setItem.call(this, key, value);
	};
	page.find('.rs-question [data-act="finish"]').click();
	await waitFor(() => page.find('.rs-problem') && !page.find('.rs-problem').hidden, 'the refusal');
	storageProto.setItem = setItem;
	check('a save the browser refuses says so and leaves the earlier template and settings',
		page.window.localStorage.getItem(KIT) === null && page.window.localStorage.getItem('a11yLocalSetupMeta') === null
		&& savedTemplate(page.idb).name === earlier.name,
		savedTemplate(page.idb) && savedTemplate(page.idb).name);

	// ---- finished with a question open ----

	page.find('.rs-question [data-act="finish"]').click();
	await waitFor(() => page.find('.report-setup-overlay [data-act="start"]'), 'the finished screen');
	const kit = JSON.parse(page.window.localStorage.getItem(KIT) || '{}');
	check('finishing saves the format and its Word template', kit.id === FORMAT_ID && savedTemplate(page.idb).name !== earlier.name, kit.id);
	check('the questions left open are listed', page.all('.rs-open [data-act="review"]').length === asked - 1);
	check('the files are kept while a question is open', page.idb.store('kv').has(DRAFT));

	// ---- every question answered ----

	page.find('.rs-open [data-act="review"]').click();
	for (let turn = 0; turn < asked && page.find('input[name="rs-answer"]'); turn += 1) {
		page.find('input[name="rs-answer"]').click();
		page.act('next');
	}
	check('answering the rest leaves none open', questionCount(page) === 0 && !page.find('input[name="rs-answer"]'));
	check('the settings the files do not answer are asked about next', !!page.find('.rs-question [data-act="next-setting"]'));
	page.act('keep-rest');
	page.find('.rs-question [data-act="finish"]').click();
	await waitFor(() => page.find('.report-setup-overlay [data-act="start"]'), 'the finished screen');
	await waitFor(() => !page.idb.store('kv').has(DRAFT), 'the files to be removed');
	check('with none open the uploaded files are no longer kept', !page.idb.store('kv').has(DRAFT));
	page.act('sample');
	page.act('close');
	await waitFor(() => page.reloads() > 0, 'the reload');
	check('looking back at the sample does not keep them again', !page.idb.store('kv').has(DRAFT));
	const audit = JSON.parse(page.idb.store('kv').get('a11yAuditData') || page.window.localStorage.getItem('a11yAuditData') || '{}');
	check('the open blank audit uses the new format', !!audit.preferences && audit.preferences.reportKit === FORMAT_ID, audit.preferences && audit.preferences.reportKit);

	// ---- the next report ----

	const full = readFullSample({ methodRecord: false });
	full.preferences = Object.assign({}, full.preferences, { reportKit: FORMAT_ID });
	full.projectDetails['report-version'] = '7.3';
	// Typed by the auditor and on no report yet.
	full.projectDetails.reportVersions = [];
	full.projectDetails.organisation = 'Zorbix Auditors';
	page = await openPage(page.leave(), full);
	const { window } = page;
	let written = null;
	window.Blob = class { constructor(parts) { written = parts[0]; } };
	window.URL.createObjectURL = () => 'blob:report';
	window.URL.revokeObjectURL = () => {};
	page.find(`#${window.WorkbenchGenerate.MENU_BUTTON_ID}`).click();
	const generate = await waitFor(() => page.find('.generate-report-overlay .modal [data-act="generate"]:not([disabled])'), 'the Word report dialog');
	const listed = page.all('.generate-incomplete-label').map(label => label.textContent);
	generate.click();
	await waitFor(() => written || page.find('.generate-report-failure'), 'the Word report');
	const text = written ? new window.PizZip(written).file('word/document.xml').asText()
		.replace(/<\/w:p>/g, '\n').replace(/<w:(?:br|tab)\b[^>]*>/g, '\n').replace(/<[^>]+>/g, '') : '';
	const headings = set.documents[0].blocks.filter(block => block.h === 1).map(block => block.text.replace(/^[\d.]+\s*/, ''));
	const lines = text.split('\n').map(line => line.replace(/^[\d.]+\s*/, '').trim());
	check('the next Word report has the template\'s sections in the template\'s order',
		headings.length > 3 && orderedIn(lines, ...headings), `${headings.join(' | ')}\n      ${lines.filter(Boolean).slice(0, 40).join(' | ')}`);
	check('its cover carries the report\'s own version and no gap left from the template',
		/Version:\s*7\.3/.test(text) && !/\[(?:Month year|Website address|1\.0)\]/.test(text), lines.filter(Boolean).slice(0, 8).join(' | '));
	const gapLines = text.split('\n').filter(line => /\[[^\]]*[a-z][^\]]*\]/.test(line) && !line.includes('[to be completed]'));
	check('a gap the report prints from the template\'s wording is listed as still to complete',
		gapLines.length > 0 && gapLines.every(line => listed.some(label => line.includes(label))), `${gapLines.join(' | ')}\n      ${listed.join(' | ')}`);
	check('a cover that asks for the client is not given the auditor\'s organisation', !!text && !text.includes('Zorbix Auditors'));
	check('no filled-in report\'s client reaches it', !/Elmfield|Quayside/i.test(text));

	// ---- the same format signed for colleagues ----

	page = await openPage(page.leave());
	const downloads = new Map();
	let content = '';
	Object.defineProperty(page.window, 'crypto', { configurable: true, value: webcrypto });
	page.window.Blob = class { constructor(parts) { [content] = parts; } };
	page.window.URL.createObjectURL = () => 'blob:pack';
	page.window.URL.revokeObjectURL = () => {};
	page.window.HTMLAnchorElement.prototype.click = function () { downloads.set(this.download, content); };
	page.window.localStorage.removeItem('a11yWorkingWith');
	await page.openSetup('team');
	page.act('fettle-format');
	check('the team choice is stored and the sample offers to share', page.window.localStorage.getItem('a11yWorkingWith') === 'team' && !!page.find('.report-setup-overlay [data-act="pack"]'));
	page.act('pack');
	await waitFor(() => page.find('#pack-maker-name'), 'the shared pack maker');
	const heldName = savedTemplate(page.idb).name;
	const contents = () => page.find('.pack-maker-contents')?.textContent || '';
	const optional = () => page.find('.pack-maker-contents input[type="checkbox"]');
	check('the sample names the kept Word template beside an unticked checkbox', contents().includes(heldName) && optional()?.checked === false);
	page.find('[data-make="back"]').click();
	check('Back from the pack maker returns to the sample and restores focus', page.document.activeElement === page.find('[data-act="pack"]'));
	page.act('pack');
	await waitFor(() => page.find('#pack-maker-name'), 'the shared pack maker');
	const type = (id, value) => {
		page.find(id).value = value;
		page.find(id).dispatchEvent(new page.window.Event('input', { bubbles: true }));
	};
	const make = act => page.find(`[data-make="${act}"]`).click();
	type('#pack-maker-name', 'Northgate reports');
	type('#pack-maker-website', 'https://www.northgate.example/our-team');
	make('next');
	await waitFor(() => page.find('[data-make="save-key"]'), 'the key screen');
	check('the shared maker accepts a website address without making a key yet', downloads.size === 0);
	make('save-key');
	await waitFor(() => {
		const error = page.find('.pack-maker [role="alert"]').textContent;
		if (error) throw new Error(error);
		return page.find('[data-make="save-here"]');
	}, 'where to save the pack');
	check('the key must be saved before the pack is offered', downloads.size === 1);
	make('save-here');
	await waitFor(() => page.find('.pack-maker[data-step="saved"]'), 'the message for the team');
	const keyFile = downloads.get('auditpad-keys.json');
	const signedName = Array.from(downloads.keys()).find(name => name !== 'auditpad-keys.json' && JSON.parse(downloads.get(name)).signature);
	const opened = await TeamBundle.openSignedPack(new TextEncoder().encode(downloads.get(signedName)), {
		subtle: webcrypto.subtle, keyFile, fettleVersion: page.window.WorkbenchUtils.WORKBENCH_VERSION, view: page.window,
	});
	check('the signed pack opens with the key file downloaded beside it', opened.ok === true, `${opened.code} from ${Array.from(downloads.keys()).join(', ')}`);
	check('sharing from the sample leaves out the earlier Word template', opened.ok && !opened.bundle.wordTemplate);
	const { privateKey } = Array.from(downloads.values()).map(text => JSON.parse(text)).find(file => file.privateKey) || {};
	check('the private signing key stays out of the pack, public key file, draft and team message',
		!!privateKey && !downloads.get(signedName).includes(privateKey) && !keyFile.includes(privateKey)
		&& !JSON.stringify(page.idb.store('kv').get(DRAFT)).includes(privateKey) && !page.find('#pack-maker-message').value.includes(privateKey));
	check('the final screen offers no second key download', !page.find('[data-make="save-key"]'));
	page.act('close');
	await waitFor(() => page.find('.app-confirm-overlay') || !page.find('.report-setup-overlay'), 'the saved maker to close');
	const savedWarning = page.find('.app-confirm-overlay');
	check('closing a saved pack acts as Done', !savedWarning && !page.find('.report-setup-overlay'));
	savedWarning?.querySelector('[data-act="confirm"]').click();
	await waitFor(() => !page.find('.report-setup-overlay'), 'the pack maker to close');

	async function signedTemplate(expect, firstAction = 'next') {
		downloads.clear();
		if (firstAction === 'next') {
			await waitFor(() => page.find('#pack-maker-name'), 'the pack details');
			type('#pack-maker-name', 'Northgate reports');
			type('#pack-maker-website', 'northgate.example');
			make('next');
		} else {
			await waitFor(() => page.find('[data-make="lost"]'), 'the revision’s key choice');
			make(firstAction);
		}
		await waitFor(() => page.find('[data-make="save-key"]'), 'the key screen');
		make('save-key');
		await waitFor(() => {
			const error = page.find('.pack-maker [role="alert"]').textContent;
			if (error) throw new Error(error);
			return page.find('[data-make="save-here"]');
		}, 'where to save the pack');
		make('save-here');
		const signed = [...downloads.values()].map(text => JSON.parse(text)).find(file => file.signature);
		const decoded = JSON.parse(Buffer.from(signed.bundle, 'base64').toString('utf8'));
		check(`the signed pack carries ${expect.name}`, decoded.wordTemplate?.name === expect.name
			&& decoded.wordTemplate.data === expect.data);
		make('done');
		await waitFor(() => !page.find('.report-setup-overlay'), 'Done to close the maker');
		return decoded;
	}

	page.idb.store('kv').delete(DRAFT);
	await page.openSetup();
	page.act('without-files');
	page.act('finish');
	await waitFor(() => page.find('.rs-main [data-act="sample"]'), 'the finished setup');
	page.act('pack');
	await waitFor(() => page.find('#pack-maker-name'), 'the finish screen’s pack maker');
	check('the finish screen also leaves the kept Word template unticked', contents().includes(heldName) && optional()?.checked === false);
	optional()?.click();
	const keptData = Buffer.from(savedTemplate(page.idb).bytes).toString('base64');
	const withKept = await signedTemplate({ name: heldName, data: keptData });
	check('the signed pack carries the chosen report format', withKept.reportKits?.some(kit => kit.id === FORMAT_ID));

	page.idb.store('kv').delete(DRAFT);
	const { report: { wordTemplate }, ai } = setupParts();
	await page.openSetup();
	await page.drop([{ name: 'Report setup.json', bytes: Buffer.from(JSON.stringify(setupDocument({ report: { wordTemplate } }))) }]);
	page.act('check');
	page.act('pack');
	await waitFor(() => page.find('#pack-maker-name'), 'the maker for the imported setup');
	check('the setup’s own Word template is named and needs no checkbox', contents().includes(wordTemplate.name) && !optional());
	const original = await signedTemplate(wordTemplate);

	const { WorkbenchTeamPack: pack, WorkbenchTemplateStore: templates } = page.window;
	const store = templates.create({ indexedDB: page.window.indexedDB });
	await store.put({ name: wordTemplate.name, bytes: page.window.Uint8Array.from(Buffer.from(wordTemplate.data, 'base64')), mapping: null });
	pack.seedSession(page.window.sessionStorage, { ...original, aiOrganisation: ai }, opened.provenance, {
		templateName: wordTemplate.name,
		templateSha256: await TeamBundle.sha256Hex(webcrypto.subtle, Buffer.from(wordTemplate.data, 'base64')),
	});
	await page.openSetup();
	await waitFor(() => page.find('[data-act="revise"]'), 'the pack revision action');
	page.act('revise');
	page.act('fettle-format');
	page.act('pack');
	await waitFor(() => page.find('[data-make="lost"]'), 'the revision’s key choice');
	check('the next revision lists the existing Word template and AI settings', contents().includes(wordTemplate.name)
		&& contents().includes(pack.COPY.maker.contentAi) && !optional());
	const revision = await signedTemplate(wordTemplate, 'lost');
	check('the saved revision keeps the AI service', revision.revision === original.revision + 1
		&& revision.aiOrganisation?.service.baseUrl === ai.service.baseUrl);

	await store.put({ name: wordTemplate.name, bytes: page.window.Uint8Array.from(documentBytes([{ p: 'Another client’s cover' }, { p: '[Report body]' }])), mapping: null });
	await page.openSetup();
	await waitFor(() => page.find('[data-act="revise"]'), 'the pack revision action');
	page.act('revise');
	page.act('fettle-format');
	page.act('pack');
	await waitFor(() => page.find('[data-make="lost"]'), 'the revision’s key choice');
	check('a different template with the pack template’s name goes in the next revision only when ticked',
		optional()?.checked === false && page.find('.pack-maker').textContent.includes(pack.COPY.maker.templateMissing));
	page.leave();

	// ---- Settings and unreadable files ----
	page = await openPage();
	openSettingsPage(page.document, 'version');
	const settingsButton = await waitFor(() => page.find('[data-act="open-report-setup"]'), 'Report setup in Settings');
	const unreadable = { version: -1 };
	page.idb.store('kv').set(DRAFT, unreadable);
	settingsButton.click();
	settingsButton.click();
	await waitFor(() => page.find('.report-setup-overlay [data-act="continue-team"]'), 'the working choice');
	const team = page.find('input[name="rs-team"][value="team"]');
	team.click();
	const next = page.find('.report-setup-overlay [data-act="continue-team"]');
	next.focus();
	next.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	const keepEditing = await waitFor(() => page.find('.app-confirm-overlay [data-act="cancel"]'), 'the keep editing choice');
	keepEditing.click();
	await Promise.resolve();
	check('Keep editing after Escape returns focus to the changed choice', page.document.activeElement === team && team.checked);
	page.find('input[name="rs-team"][value="alone"]').click();
	page.act('continue-team');
	check('two presses while loading open one Report setup dialog', page.all('.report-setup-overlay').length === 1);
	check('an unreadable stored draft shows its notice', page.find('.rs-draft-unreadable')?.textContent === SETUP_COPY.upload.draftUnreadable);
	page.act('close');
	await waitFor(() => !page.find('.report-setup-overlay'), 'the setup with an unreadable draft to close');
	check('Close keeps the unreadable stored draft', page.idb.store('kv').get(DRAFT) === unreadable);
	settingsButton.click();
	await waitFor(() => page.find('.report-setup-overlay .rs-start'), 'the file drop in Report setup');
	page.idb.store('kv').delete(DRAFT);
	check('working alone is selected at the first opening', page.window.localStorage.getItem('a11yWorkingWith') === 'alone');
	const pdf = Buffer.from('%PDF-1.4\nAccessibility statement for Example Services\n');
	const { signingKey } = await TeamBundle.createSigningKey(webcrypto.subtle, 'northgate.example');
	const secret = signingKey.privateKey;
	const keyText = JSON.stringify(signingKey);
	await page.drop([
		{ name: 'Statement.pdf', bytes: pdf },
		{ name: 'Renamed.txt', bytes: pdf },
		{ name: 'Pack-key.txt', bytes: Buffer.from(keyText) },
		{ name: 'Cut-short.txt', bytes: Buffer.from(keyText.slice(0, -5)) },
		{ name: 'Notes.md', bytes: Buffer.from(`Our key for the team:\n\n${keyText}`) },
		{ name: 'Only the key.txt', bytes: Buffer.from(`Keep this safe\n${secret}`) },
		{ name: 'Key.docx', bytes: documentBytes([{ h: 1, text: 'How we sign' }, { p: keyText }]) },
		{ name: 'Nested.docx', bytes: documentBytes([{ table: [['Check', [{ p: 'Signing' }, { table: [['Key', secret]] }]]] }]) },
		{ name: 'Wrapped.txt', bytes: Buffer.from(`Our key\n${secret.replace(/(.{16})/g, '$1\n')}`) },
		{ name: 'Audit.vtt', bytes: Buffer.from(`WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nHere is the key ${secret}\n`) },
		{ name: 'Setup.json', bytes: Buffer.from(JSON.stringify(setupDocument({ checks: { ...setupParts().checks, description: `Signed with ${secret}` } }))) },
		{ name: 'Tagged.vtt', bytes: Buffer.from(`WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n${secret.slice(0, 12)}<c></c>${secret.slice(12, 20)}&lrm;${secret.slice(20)}\n`) },
		{ name: 'Zip start.txt', bytes: Buffer.from(`UEsDB${'A'.repeat(1010)}${secret}`) },
		{ name: 'Zip start.json', bytes: Buffer.from(JSON.stringify(setupDocument({ checks: { ...setupParts().checks, description: `UEsDB${'A'.repeat(1010)}${secret}` } }))) },
	]);
	await waitFor(() => page.idb.store('kv').has(DRAFT), 'the draft to be saved');
	const draftFiles = page.idb.store('kv').get(DRAFT).state.files;
	check('a PDF is refused with what to do instead, whatever its extension', draftFiles.slice(0, 2).every(file => file.error === 'pdf')
		&& page.all('.rs-file .rs-error').filter(note => note.textContent === SETUP_COPY.upload.errors.pdf).length === 2);
	check('a private key is refused whole, cut short, wrapped, in Word tables, transcripts and setup files, before it can reach the draft',
		draftFiles.length === 14 && draftFiles.slice(2).every(file => file.error === 'key') && !JSON.stringify(draftFiles).includes(secret),
		JSON.stringify(draftFiles.map(file => [file.name, file.error])));
	const named = `Template-glpat-${secret.slice(-24).replace(/[^A-Za-z0-9]/g, 'x')}.docx`;
	await page.drop([
		{ name: 'Picture.docx', bytes: documentBytes([{ image: secret }]) },
		{ name: 'Header.docx', bytes: makeTemplate({ header: para(`Signed with ${secret}`) }) },
		{ name: named, bytes: documentBytes([{ image: 'Our crest' }]) },
	]);
	await waitFor(() => page.idb.store('kv').get(DRAFT).state.files.length === 17, 'the draft with the Word files');
	const wordFiles = page.idb.store('kv').get(DRAFT).state.files.slice(14);
	check('a private key in a picture’s description, a header or a file’s name is refused',
		wordFiles.map(file => file.error).join() === 'key,key,keyName' && !JSON.stringify(wordFiles).includes(secret) && !JSON.stringify(wordFiles).includes(named)
		&& wordFiles[2].name === SETUP_COPY.upload.nameHidden, JSON.stringify(wordFiles));
	check('a placeholder in place of a key is still read',
		!(await SetupChoices.read('Guide.md', Buffer.from('# Writing style\n\nPrivate key: never-share-a-real-one\n\nAPI key: xxxxxxxxxxxxxxxxxxxx\n'))).error
		&& (await SetupChoices.read('Guide.md', Buffer.from('# Writing style\n\nAPI key: q7Zt-made-Up4-value-9x\n'))).error === 'key');
	check('a style guide that mentions passwords is still read',
		!(await SetupChoices.read('Guide.md', Buffer.from('# Writing style\n\nPassword: say "sign-in details".\n\nNever print a private key in a report.\n\nPrivate key: never share it. Keep fettle-signing-key files off shared folders.\n'))).error);
	const { checks, preferences } = setupParts();
	await page.drop([
		{ name: 'Mixed setup.json', bytes: Buffer.from(JSON.stringify(setupDocument({ checks, preferences, ai }))) },
		{ name: 'AI setup.json', bytes: Buffer.from(JSON.stringify(ai)) },
	]);
	const labels = page.window.WorkbenchSetupFile.COPY.partLabels;
	const openFile = page.window.WorkbenchOpenFile.COPY.titles.open;
	const rowText = name => page.all('.rs-file').find(row => row.querySelector('strong').textContent === name).textContent;
	check('a mixed setup’s row names the parts to open through Tools', [labels.preferences, labels.ai, openFile]
		.every(text => rowText('Mixed setup.json').includes(text)));
	check('an AI-only file’s row names the AI service and Open a file', [labels.ai, openFile]
		.every(text => rowText('AI setup.json').includes(text)));
	page.act('check');
	check('working alone keeps the share action out of Report setup', !page.find('.report-setup-overlay [data-act="pack"]'));
	page.act('close');
	await waitFor(() => !page.find('.report-setup-overlay'), 'the setup to close over Settings');
	check('the Settings opener keeps focus on return', page.document.activeElement === settingsButton);
	closeSettings(page.document);
	const older = page.leave();
	older.idb.store('kv').get(DRAFT).state.files = [
		{ id: 'file-1', name: 'Old notes.md', kind: 'style-guide', looksLike: 'style-guide', format: 'text', text: `# Writing style\n\nOur key\n${secret}` },
		{ id: 'file-2', name: 'Plain notes.md', kind: 'style-guide', looksLike: 'style-guide', format: 'text', text: '# Writing style\n\nUse short sentences.' },
	];
	page = await openPage(older);
	await page.openSetup();
	await waitFor(() => !JSON.stringify(page.idb.store('kv').get(DRAFT)).includes(secret), 'the key to leave the stored draft');
	const reopened = page.idb.store('kv').get(DRAFT).state.files;
	check('a key in a draft kept by an older version is taken out when it opens again',
		page.all('.rs-file .rs-error').some(note => note.textContent === SETUP_COPY.upload.errors.keyAt('on line 4'))
		&& reopened.map(file => file.error || 'kept').join() === 'key,kept', JSON.stringify(reopened));
	page.leave();

	// ---- what a question shows of each report ----

	const LONG = `${'The planning team opened its test system to us for the whole of the first week. '.repeat(8)}They closed it on Friday.`;
	const DIFFERS = ['Volunteers lent us their own tablets.', LONG, 'Branch staff joined two of our calls.'];
	const TESTED = 'Two auditors test every page in the sample.';
	const reports = body => [['Zorbix', 'Harbour permits'], ['Noltix', 'Garden club'], ['Quendle', 'Coin desk']].map(([client, service], index) => ({
		name: `Report ${index + 1}.docx`,
		bytes: documentBytes([{ p: client, style: 'Title' }, { p: `Client: ${client}\nWebsite: https://${service.toLowerCase().replace(' ', '')}.example` }, { h: 1, text: 'How we test' }, ...body(index)]),
	}));
	const template = { name: 'Our template.docx', bytes: documentBytes([{ h: 1, text: 'How we test' }, { p: TESTED }]) };
	const bare = text => text.replace(/[\s…]/g, '');
	// The words on screen in `node`, or with `open` those one step away too.
	const shows = (node, open) => {
		const copy = node.cloneNode(true);
		copy.querySelectorAll(open ? 'summary' : 'details > :not(summary)').forEach(part => part.remove());
		return bare(copy.textContent);
	};
	const askedAbout = async (dropped, words) => {
		page = await openPage(null);
		await page.openSetup();
		await page.drop(dropped);
		page.act('check');
		for (let turn = questionCount(page); turn > 0; turn -= 1) {
			const node = page.find('.rs-words');
			if (node && shows(node, true).includes(bare(words))) return node;
			page.act('next');
		}
		return page.document.createElement('div');
	};
	const underItsName = (node, index) => Array.from(node.querySelectorAll('li')).some(item => shows(item, true) === bare(`Report ${index + 1}.docx${DIFFERS[index]}`));

	for (const [where, dropped] of [
		['reports alone', reports(index => [{ p: DIFFERS[index] }])],
		['a template and reports', [template, ...reports(index => [{ p: TESTED }, { p: DIFFERS[index] }])]],
	]) {
		const node = await askedAbout(dropped, DIFFERS[0]);
		const missing = DIFFERS.filter((words, index) => !underItsName(node, index));
		check(`${where}: a passage that differs in each report is shown whole under each file name`, !missing.length, node.textContent);
		check(`${where}: two of them can be compared before opening anything`, shows(node).includes(bare(DIFFERS[0])) && shows(node).includes(bare(LONG.slice(0, 80))));
		check(`${where}: a long passage is cut only with a way to the rest`, !shows(node).includes(bare(LONG)) && node.textContent.includes('…'));
		page.leave();
	}

	const keepLabel = () => {
		const radio = page.find('.rs-choices input[value="fixed"]');
		return radio ? radio.closest('label').textContent.trim() : '';
	};
	const REWORDED = 'Two auditors test each page in the sample, one after the other.';
	for (const [where, body] of [
		['different words in each report', index => [{ p: DIFFERS[index] }]],
		['the same new words in every report', () => [{ p: REWORDED }]],
	]) {
		const node = await askedAbout([...reports(body), template], TESTED);
		const entries = Array.from(node.querySelectorAll('li')).map(item => shows(item, true));
		check(`${where}: the template's words come first, under its name`, entries[0] === bare(`${template.name}${TESTED}`), node.textContent);
		check(`${where}: the reports' words are shown beside them`, [0, 1, 2].every(index => shows(node, true).includes(bare(body(index)[0].p))), node.textContent);
		check(`${where}: keeping the template's words says so`, keepLabel() === SETUP_COPY.check.keepTemplate(1), keepLabel());
		page.leave();
	}
	const beside = await askedAbout([...reports(index => [{ list: [DIFFERS[index], 'Bring a towel.'] }]), {
		name: template.name, bytes: documentBytes([{ h: 1, text: 'How we test' }, { p: 'Describe how equipment was chosen.' }, { list: ['Borrow an owl.', 'Bring a newt.'] }]),
	}], 'Borrow an owl.');
	check('a note beside the replaced words leaves the answer that keeps them named for the template',
		shows(beside, true).includes(bare('Describe how equipment was chosen.')) && keepLabel() === SETUP_COPY.check.keepTemplate(1), `${keepLabel()}\n      ${beside.textContent}`);
	page.leave();
	const TWICE = 'Explain how sessions were arranged.';
	const repeated = await askedAbout([...reports(index => [{ p: DIFFERS[index] }, { p: DIFFERS[index] }]), {
		name: template.name, bytes: documentBytes([{ h: 1, text: 'How we test' }, { p: TWICE }, { p: TWICE }]),
	}], TWICE);
	check('words a file repeats are shown as often as they would print',
		[TWICE, DIFFERS[0]].every(words => shows(repeated, true).split(bare(words)).length === 3), repeated.textContent);
	page.leave();

	const added = [{ p: 'Six volunteers tried the service.' }, { list: ['Two used a screen reader.', 'Four used a keyboard.'] }, { h: 2, text: 'Thanks' }, { p: 'They were paid for their time.' }];
	const whole = await askedAbout([template, ...reports(index => [{ p: TESTED }, ...(index === 1 ? [{ h: 1, text: 'Working with volunteers' }, ...added] : [])])], 'Working with volunteers');
	check('a new section in one report shows the text under its heading, in order',
		shows(whole, true).includes(bare(`Working with volunteers${added[0].p}${added[1].list.join('')}Thanks${added[3].p}`)) && shows(whole).includes(bare(added[0].p)), whole.textContent);
	page.leave();

	console.log(failures ? `\nFAILED (${failures})` : '\nsmoke_report_setup: all checks passed');
	process.exit(failures ? 1 : 0);
})();
