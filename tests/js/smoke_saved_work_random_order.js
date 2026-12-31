// why-test: data loss – random orders of the steps that change saved work lose or double nothing typed
// Drives the real Workbench through seeded random orders of: import a Scanner
// file, merge, add and reword a finding, write a note, add and remove a
// picture, delete, undo, answer, clear and confirm a copied retest answer,
// type report text, say whether people can add content, save and reopen. A
// plain model is kept beside it, and after every step the stored audit must
// match it: each typed text is there exactly once, each picture keeps every
// caption written for it, and a pass copied from last year counts only once
// confirmed or answered again.
//
// A failing run prints its seed and the shortest list of its steps that still
// fails. Each step draws from its own numbers, so leaving one out changes
// none of the others. Repeat it with FETTLE_RANDOM_SEED.
//
// Run: node tests/js/smoke_saved_work_random_order.js
//      FETTLE_RANDOM_RUNS=300 FETTLE_RANDOM_SEED=1 node tests/js/smoke_saved_work_random_order.js
'use strict';
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', e => { console.error('UNHANDLED:', e && e.stack || e); process.exit(2); });

const { VirtualConsole } = require('jsdom');
const AuditSchema = require('../../app/workbench-audit-schema.js');
const ReportDocument = require('../../app/report-document.js');
const ScannerExport = require('../../extension/shared/export.js');
const StatementData = require('../../app/statement-data.js');
const WorkbenchUtils = require('../../app/workbench-utils.js');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { openFile } = require('./helpers/open-file');

const KEY = 'a11yAuditData';
const RUNS = Number(process.env.FETTLE_RANDOM_RUNS || 12);
const FIRST_SEED = Number(process.env.FETTLE_RANDOM_SEED || 1);
const STEPS = 14;

// Checks that alone decide a criterion no finding here touches.
const PASSES = { 'q-p2-keyboard-trap': '2.1.2', 'q-p2-time-limits': '2.2.1', 'q-p5-multiple-ways': '2.4.5', 'q-p5-consistent-navigation': '3.2.3' };
const picture = n => `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggP${'ABCDEFGH'[n]}==`;
const PICTURES = 8;

function random(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6D2B79F5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const finding = (id, extra) => ({
	id, section: 'p1-automated', tool: 'axe', wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value',
	wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }], pages: ['home'], page: 'home', ...extra,
});

const lastYear = {
	projectDetails: { 'project-title': 'Invented service', 'project-url': 'https://example.test/', 'audit-date': '2025-06', browsers: ['Chrome'], automatedTools: ['axe'] },
	samplePages: [{ id: 'home', name: 'Home', url: 'https://example.test/' }, { id: 'search', name: 'Search', url: 'https://example.test/search' }],
	checklist: Object.fromEntries(Object.keys(PASSES).map((id, index) => [id, { answer: 'yes', reportText: `held${index}x` }])),
	findings: [
		finding(1, { description: 'text1x', internalNote: 'note1x', images: [picture(0), picture(1)], screenshotCaption: 'cap1x',
			pictureWords: [{ picture: WorkbenchUtils.pictureKey?.(picture(0)), caption: 'cap1x' }, { picture: WorkbenchUtils.pictureKey?.(picture(1)), caption: 'cap2x' }] }),
		finding(2, { description: 'text2x', images: [picture(1)], screenshotCaption: 'cap3x' }),
		finding(3, { description: 'text3x', internalNote: 'note3x', images: [picture(0)], screenshotCaption: 'cap4x; cap1x; cap4x' }),
	],
	followUpItems: [],
};

const scanned = (id, rule, page, image, identity) => ({
	id: `scan-${id}`, ...identity, ruleId: rule, status: 'violation', advisory: false, severity: 'serious', description: `scan${id}x`,
	wcagCriteria: [{ wcag: '4.1.2', wcagText: '4.1.2 Name, Role, Value' }], pageUrl: page, pageTitle: 'Scanned page',
	elements: [{ target: `#scan-${id}`, html: '<button>' }], elementCount: 1, screenshot: image, resolution: null,
});
const page = url => ({ url, title: 'Scanned page', scannedAt: '2026-07-14T10:00:00.000Z', elementTypes: [], violationCount: 1 });
// A problem logged by hand in the Scanner names no element.
const logged = identity => ({ ...scanned('C', 'manual-problem', 'https://example.test/', picture(5), identity), source: 'helper', elements: [], elementCount: 0 });
const SCANS = { A: picture(6), B: picture(7), C: picture(5) };
// A file from before runs had identities, and one with them.
const scannerFiles = [{}, { runId: 'run-1' }].map(run => {
	const identity = run.runId ? { identityVersion: 1 } : {};
	return ScannerExport.buildScannerExport({
		...run, scannerVersion: '0.10.0', engineVersion: '4.12.1', browser: { name: 'Google Chrome', version: '138' },
		pages: { 'https://example.test/': page('https://example.test/'), 'https://example.test/search': page('https://example.test/search') },
		findings: [scanned('A', 'button-name', 'https://example.test/', picture(6), identity), scanned('B', 'link-name', 'https://example.test/search', picture(7), identity), logged(identity)],
	}, { exportedAt: '2026-07-14T12:00:00.000Z' });
});

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(ready, what) {
	for (let i = 0; i < 1000; i++) {
		const value = ready();
		if (value) return value;
		await pause(5);
	}
	throw new Error(`waited too long for ${what}`);
}

function open(audit) {
	const virtualConsole = new VirtualConsole();
	const app = { reloading: false };
	virtualConsole.on('jsdomError', err => {
		if (/navigation/i.test(err.message)) app.reloading = true;
		else if (!/getContext/.test(err.message)) console.error('JSDOM ERROR:', err.stack);
	});
	Object.assign(app, bootWorkbench({ virtualConsole, beforeScripts(win) {
		win.localStorage.setItem('a11yTutorialInvite', 'done');
		win.localStorage.setItem('a11yAuditMode', 'linear');
		win.localStorage.setItem(KEY, JSON.stringify(audit));
	} }));
	app.document.getElementById('expand-all-btn')?.click();
	app.stored = () => {
		app.window.dispatchEvent(new app.window.Event('pagehide'));
		return JSON.parse(app.window.localStorage.getItem(KEY));
	};
	app.fire = (node, type) => node.dispatchEvent(new app.window.Event(type, { bubbles: true, cancelable: true }));
	return app;
}

/* The audit a retest started in the Workbench from last year's file saves. */
async function startRetest() {
	const app = open({ projectDetails: {}, samplePages: [], checklist: {}, findings: [], followUpItems: [] });
	await openFile(app.window, JSON.stringify(AuditSchema.create(lastYear, { exportedAt: '2025-07-01T09:00:00.000Z' })), { from: 'retest', name: 'last-year.json' });
	(await until(() => app.document.querySelector('.app-confirm-overlay [data-act="confirm"]'), 'the retest question')).click();
	await until(() => app.stored().retest, 'the retest');
	const audit = app.stored();
	app.close();
	return audit;
}

const marks = text => String(text || '').match(/[a-z]+[A-Z0-9]+x\b/g) || [];
const sorted = list => [...list].sort();
const copyOf = item => ({ texts: new Set(item.texts), notes: new Set(item.notes),
	pictures: new Map([...item.pictures].map(([image, words]) => [image, new Set(words)])) });

function readFinding(entry) {
	return { texts: marks(entry.description), notes: marks(entry.internalNote),
		pictures: new Map(WorkbenchUtils.findingPictures(entry, entry.images || []).map(({ image, caption }) => [image, [...new Set(marks(caption))]])) };
}

function shape(item) {
	return { texts: sorted(item.texts), notes: sorted(item.notes),
		pictures: sorted([...item.pictures].map(([image, words]) => `${image.slice(-4, -2)}:${sorted(words).join('+')}`)) };
}

async function run(seed, base, seen, only = [...Array(STEPS).keys()]) {
	let next;
	let at = -1;
	const upTo = count => Math.floor(next() * count);
	const pick = list => list[upTo(list.length)];
	const steps = [];
	let app = open(base);
	let serial = 100;
	const mark = kind => `${kind}${serial++}x`;

	const model = {
		findings: new Map(app.stored().findings.map(entry => [entry.id, copyOf(readFinding(entry))])),
		checks: Object.fromEntries(Object.keys(PASSES).map((id, index) => [id, { answer: 'yes', pending: true, text: `held${index}x` }])),
		scans: new Set(), undo: null, people: '',
	};
	const ids = () => [...model.findings.keys()];

	const row = id => app.document.querySelector(`#finding-list-p1-automated .finding-item[data-finding-id="${id}"]`);
	const edit = id => row(id).querySelector('.edit-finding-btn').click();
	const field = (id, value) => {
		const node = app.document.getElementById(id);
		node.value = value;
		app.fire(node, 'input');
		app.fire(node, 'change');
	};
	const submit = () => app.fire(app.document.getElementById('finding-form'), 'submit');
	const attach = image => {
		app.document.getElementById('finding-image-list').insertAdjacentHTML('beforeend', `<img src="${image}" alt="">`);
	};
	const undoOffered = () => {
		const toast = app.document.getElementById('undo-toast');
		return !!toast && !toast.hidden && !toast.querySelector('.undo-toast-undo').hidden;
	};
	const reopen = async audit => {
		app.close();
		app = open(audit);
		model.undo = null;
	};

	const moves = {
		add() {
			const text = mark('text');
			const image = picture(upTo(PICTURES));
			app.document.querySelector('#finding-list-p1-automated + .add-finding-btn').click();
			const select = app.document.getElementById('finding-page');
			select.value = 'home';
			app.fire(select, 'change');
			app.document.querySelector('#finding-tool input[value="axe"]')?.click();
			field('finding-wcag', '4.1.2 Name, Role, Value');
			field('finding-description', text);
			attach(image);
			const before = new Set(ids());
			submit();
			const made = app.stored().findings.find(entry => !before.has(entry.id));
			if (!made) throw new Error('the new finding was not saved');
			model.findings.set(made.id, { texts: new Set([text]), notes: new Set(), pictures: new Map([[image, new Set()]]) });
			if (model.undo?.merge) model.undo = null;
			return `${made.id}`;
		},
		reword() {
			const id = pick(ids());
			const text = mark('text');
			edit(id);
			field('finding-description', `${app.document.getElementById('finding-description').value}\n\n${text}`);
			submit();
			model.findings.get(id).texts.add(text);
			if (model.undo?.merge) model.undo = null;
			return `${id}`;
		},
		note() {
			const id = pick(ids());
			const text = mark('note');
			edit(id);
			field('finding-internal-note', `${app.document.getElementById('finding-internal-note').value}\n${text}`);
			submit();
			model.findings.get(id).notes.add(text);
			if (model.undo?.merge) model.undo = null;
			return `${id}`;
		},
		addPicture() {
			const id = pick(ids());
			const image = picture(upTo(PICTURES));
			edit(id);
			attach(image);
			submit();
			const { pictures } = model.findings.get(id);
			if (!pictures.has(image)) pictures.set(image, new Set());
			if (model.undo?.merge) model.undo = null;
			return `${id}`;
		},
		removePicture() {
			const id = pick(ids().filter(entry => model.findings.get(entry).pictures.size > 1));
			if (!id) return null;
			edit(id);
			const buttons = [...app.document.querySelectorAll('#finding-image-list .remove-finding-image-btn')];
			const button = pick(buttons);
			const image = button.closest('figure').querySelector('img').getAttribute('src');
			button.click();
			submit();
			model.findings.get(id).pictures.delete(image);
			if (model.undo?.merge) model.undo = null;
			return `${id}`;
		},
		merge() {
			if (model.findings.size < 2) return null;
			const chosen = new Set();
			const wanted = Math.min(model.findings.size, 2 + upTo(2));
			while (chosen.size < wanted) chosen.add(pick(ids()));
			app.document.querySelectorAll('#finding-list-p1-automated .finding-item').forEach(item => {
				const box = item.querySelector('.finding-select-checkbox');
				const want = chosen.has(Number(item.dataset.findingId));
				if (box.checked === want) return;
				box.checked = want;
				app.fire(box, 'change');
			});
			const order = app.stored().findings.map(entry => entry.id).filter(id => chosen.has(id));
			app.document.querySelector('#finding-bulk-bar-p1-automated .finding-bulk-merge').click();
			const [target, ...others] = order;
			const before = new Map(order.map(id => [id, copyOf(model.findings.get(id))]));
			const held = model.findings.get(target);
			others.forEach(id => {
				const other = model.findings.get(id);
				other.texts.forEach(text => held.texts.add(text));
				other.notes.forEach(text => held.notes.add(text));
				other.pictures.forEach((words, image) => held.pictures.set(image, new Set([...(held.pictures.get(image) || []), ...words])));
				model.findings.delete(id);
			});
			model.undo = { merge: true, act: () => before.forEach((item, id) => model.findings.set(id, item)) };
			return order.join('+');
		},
		remove() {
			if (model.findings.size < 2) return null;
			const id = pick(ids());
			row(id).querySelector('.delete-finding-btn').click();
			const item = model.findings.get(id);
			model.findings.delete(id);
			model.undo = { act: () => model.findings.set(id, item) };
			return `${id}`;
		},
		undo() {
			if (!undoOffered()) return null;
			if (!model.undo) throw new Error('Undo is offered for a step that is over');
			app.document.querySelector('#undo-toast .undo-toast-undo').click();
			model.undo.act();
			model.undo = null;
			return '';
		},
		answer() {
			const id = pick(Object.keys(PASSES));
			const check = model.checks[id];
			const value = pick(['yes', 'no']);
			const radio = app.document.querySelector(`.checklist-item[data-question-id="${id}"] input[name="${id}"][value="${value}"]`);
			if (radio.checked) return null;
			radio.checked = true;
			app.fire(radio, 'change');
			Object.assign(check, { answer: value, pending: false });
			return `${id} ${value}`;
		},
		clear() {
			const id = pick(Object.keys(PASSES).filter(entry => model.checks[entry].answer));
			if (!id) return null;
			app.document.querySelector(`.checklist-item[data-question-id="${id}"] .reset-btn`).click();
			const check = model.checks[id];
			const { answer, pending } = check;
			check.answer = '';
			model.undo = { act: () => Object.assign(check, { answer, pending }) };
			return id;
		},
		confirm() {
			const id = pick(Object.keys(PASSES).filter(entry => model.checks[entry].answer && model.checks[entry].pending));
			if (!id) return null;
			app.document.querySelector(`.checklist-item[data-question-id="${id}"] [data-confirm-copied-answer="${id}"]`).click();
			model.checks[id].pending = false;
			model.undo = null;
			return id;
		},
		type() {
			const id = pick(Object.keys(PASSES).filter(entry => model.checks[entry].answer));
			if (!id) return null;
			const box = app.document.querySelector(`#details-for-${id} textarea[data-input-key="reportText"]`);
			const text = mark('typed');
			box.value = `${box.value} ${text}`;
			app.fire(box, 'input');
			app.fire(box, 'change');
			model.checks[id].text += ` ${text}`;
			return id;
		},
		people() {
			const value = pick(['yes', 'no', 'unsure']);
			const radio = app.document.querySelector(`input[name="people-can-add"][value="${value}"]`);
			if (radio.checked) return null;
			radio.checked = true;
			app.fire(radio, 'input');
			model.people = value === 'unsure' ? '' : value;
			return value;
		},
		async import() {
			const back = next() < 0.5;
			const gone = Object.keys(SCANS).filter(scan => model.scans.has(scan) && ![...model.findings.values()].some(item => item.texts.has(`scan${scan}x`)));
			const known = new Set(ids());
			const refusal = await openFile(app.window, JSON.stringify(scannerFiles[seed % 2]), { from: 'scanner', name: 'scan.json' });
			if (refusal) throw new Error(`the Scanner file was refused: ${refusal}`);
			await until(() => {
				const question = app.document.querySelector('.app-confirm-overlay');
				question?.querySelector(back ? '[data-act="confirm"]' : '[data-act="cancel"]').click();
				return app.reloading;
			}, 'the import');
			const audit = JSON.parse(app.window.localStorage.getItem(KEY));
			Object.keys(SCANS).filter(scan => !model.scans.has(scan) || (back && gone.includes(scan))).forEach(scan => {
				const made = audit.findings.find(entry => !known.has(entry.id) && marks(entry.description).includes(`scan${scan}x`));
				if (!made) throw new Error(`scan ${scan} did not arrive`);
				model.scans.add(scan);
				model.findings.set(made.id, { texts: new Set([`scan${scan}x`]), notes: new Set(), pictures: new Map([[SCANS[scan], new Set()]]) });
			});
			await reopen(audit);
			return gone.length ? (back ? 'deleted ones back' : 'deleted ones left out') : '';
		},
		async reopen() {
			const audit = app.stored();
			if (next() < 0.5) {
				await reopen(audit);
				return 'reload';
			}
			const read = AuditSchema.read(JSON.parse(JSON.stringify(AuditSchema.create(audit, { exportedAt: '2026-07-15T09:00:00.000Z' }))), app.window.checklistConfig);
			if (!read.ok) throw new Error('the saved file does not open');
			await reopen(read.auditData);
			return 'from a file';
		},
	};

	function verify() {
		const audit = app.stored();
		const got = new Map(audit.findings.map(entry => [entry.id, shape(readFinding(entry))]));
		if (got.size !== audit.findings.length) throw new Error('two findings share an id');
		const want = new Map(ids().map(id => [id, shape(model.findings.get(id))]));
		if (JSON.stringify(sorted(got.keys())) !== JSON.stringify(sorted(want.keys()))) throw new Error(`findings ${[...got.keys()]} should be ${[...want.keys()]}`);
		want.forEach((item, id) => {
			if (JSON.stringify(got.get(id)) !== JSON.stringify(item)) throw new Error(`finding ${id} holds ${JSON.stringify(got.get(id))}\n         should hold ${JSON.stringify(item)}`);
		});
		const people = WorkbenchUtils.peopleCanAdd(audit.projectDetails) || '';
		if (people !== model.people) throw new Error(`people can add content is "${people}", should be "${model.people}"`);
		const coverage = StatementData.deriveCoverage(audit).criteria;
		Object.entries(PASSES).forEach(([id, criterion]) => {
			const check = model.checks[id];
			const record = audit.checklist[id] || {};
			if ((record.answer || '') !== check.answer) throw new Error(`${id} is answered "${record.answer || ''}", should be "${check.answer}"`);
			if (JSON.stringify(marks(record.reportText)) !== JSON.stringify(marks(check.text))) throw new Error(`${id} holds "${record.reportText}", should hold "${check.text}"`);
			const counted = coverage.find(entry => entry.criterion === criterion).status === 'passing';
			const should = check.answer === 'yes' && !check.pending;
			if (counted !== should) throw new Error(`${criterion} ${counted ? 'counts' : 'does not count'} as a pass; answer "${check.answer}", ${check.pending ? 'not confirmed' : 'confirmed'}`);
			if (should) seen.add('a confirmed pass counts');
			if (check.answer === 'yes' && check.pending) seen.add('an unconfirmed pass does not count');
		});
		return { audit, coverage };
	}

	try {
		verify();
		for (const step of only) {
			at = step;
			next = random(seed * 1000 + step);
			const name = pick(Object.keys(moves));
			steps.push(name);
			const said = await moves[name]();
			if (said === null) { steps.pop(); continue; }
			if (said) steps[steps.length - 1] += ` ${said}`;
			seen.add(name);
			verify();
		}
		const { audit, coverage } = verify();
		const report = JSON.stringify(ReportDocument.reportModel({ ...audit, criterionCoverage: coverage }, { now: new Date('2026-08-01T00:00:00Z') }));
		model.findings.forEach((item, id) => {
			item.texts.forEach(text => { if (!report.includes(text)) throw new Error(`the report leaves out ${text} of finding ${id}`); });
			item.notes.forEach(text => { if (report.includes(text)) throw new Error(`the report prints the internal note ${text}`); });
		});
		return null;
	} catch (error) {
		return { text: `seed ${seed}: ${steps.join(', ')}\n       ${error.message}`, only: only.filter(step => step <= at) };
	} finally {
		app.close();
	}
}

/* Leaves out one step at a time for as long as the run still fails. */
async function shortest(seed, base, problem) {
	let left = problem;
	for (const step of [...problem.only].reverse()) {
		if (!left.only.includes(step)) continue;
		const without = await run(seed, base, new Set(), left.only.filter(entry => entry !== step));
		if (without) left = without;
	}
	return left;
}

(async () => {
	console.log(`Saved work in random orders (${RUNS} runs from seed ${FIRST_SEED})`);
	const base = await startRetest();
	const seen = new Set();
	const failed = [];
	for (let seed = FIRST_SEED; seed < FIRST_SEED + RUNS; seed++) {
		const problem = await run(seed, base, seen);
		if (problem) {
			failed.push(problem);
			const short = await shortest(seed, base, problem);
			console.error(`  FAIL ${problem.text}\n     shortest: ${short.text}`);
		}
	}
	const wanted = ['add', 'reword', 'note', 'addPicture', 'removePicture', 'merge', 'remove', 'undo', 'answer', 'clear', 'confirm', 'type', 'people', 'import', 'reopen',
		'a confirmed pass counts', 'an unconfirmed pass does not count'];
	const unseen = RUNS >= 12 ? wanted.filter(name => !seen.has(name)) : [];
	if (unseen.length) console.error(`  FAIL these never happened: ${unseen.join(', ')}`);
	console.log(failed.length || unseen.length ? `\nFAILED (${failed.length} of ${RUNS} runs)` : `  OK ${RUNS} runs of up to ${STEPS} steps lost and doubled nothing`);
	process.exit(failed.length || unseen.length ? 1 : 0);
})();
