/* Real-browser proof that the Word report and the Word statement are
   written in the page, by the JavaScript engine, with no network – on a
   served origin, from a file:// copy, and on an organisation's own
   template kept in the browser.

   Run: node tests/js/smoke_browser_generation_e2e.js [--emit <directory>]

   What it asserts:
   - Generate Word report renders as Final report's primary action, and the
     statement action renders, served and file://;
   - Generate Word report opens the generate dialog, with no download
     confirmation, and its primary action writes the report;
   - the statement action writes the statement and says what to do next;
   - an invented organisation template, chosen through the dialog's file
     input, is checked, shows its notes, takes a placement and a field
     mapping, renders the report, names the field it left blank and opens
     the mapping to fill it, and is still chosen after a reload with
     its mapping, until it is removed;
   - a template that cannot be used is refused with its problem, and the
     template in use stays;
   - every document is a Word package offered as one;
   - every request the page makes is same-origin, and nothing is fetched to
     generate.

   `--emit` writes the three documents and the exact export JSON the page
   used, which tests/python/smoke_browser_report_parity.py compares with
   the command line and runs through the accessibility gate.

   Environmental note: needs a local Edge/Chrome/Chromium build; fails with
   its remedy rather than skipping. */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const fs = require('fs');
const http = require('http');
const path = require('path');
const { evaluate, fileUrl, findBrowsers, launchBrowser, markDocument, waitForNewDocument } = require('./helpers/chromium');
const { openFileScript } = require('./helpers/open-file');
const templates = require('./helpers/invented-templates');
const { orderedIn } = require('./helpers/ordering');

const ROOT = path.join(__dirname, '..', '..');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'sample-interface-audit.json');
const runtime = require(path.join(ROOT, 'tools', 'docx-runtime.js'));
const WorkbenchGenerate = require(path.join(ROOT, 'app', 'workbench-generate.js'));
const COPY = WorkbenchGenerate.COPY;
const WRITER_COPY = require(path.join(ROOT, 'app', 'report-docx-writer.js')).COPY;
const VERSION_COPY = require(path.join(ROOT, 'app', 'workbench-copy.js')).reportVersion;
const MENU = WorkbenchGenerate.MENU_BUTTON_ID;
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const emitFlag = process.argv.indexOf('--emit');
const emitDirectory = emitFlag !== -1 ? process.argv[emitFlag + 1] : '';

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

// ---- the origin: a static server over the repository root ------------------

const CONTENT_TYPES = {
	'.css': 'text/css; charset=utf-8',
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.txt': 'text/plain; charset=utf-8',
	'.woff2': 'font/woff2',
};

const served = { paths: [] };

function startServer() {
	const server = http.createServer((request, response) => {
		const requested = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
		const relative = requested.replace(/^\/+/, '') || 'index.html';
		const full = path.join(ROOT, relative);
		served.paths.push(relative);
		if (!full.startsWith(ROOT) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
			response.writeHead(404, { 'Content-Type': 'text/plain' });
			response.end('not found');
			return;
		}
		const body = fs.readFileSync(full);
		response.writeHead(200, {
			'Content-Type': CONTENT_TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream',
			'Content-Length': body.length,
			'Cache-Control': 'no-store',
		});
		response.end(body);
	});
	return new Promise(resolve => {
		server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
	});
}

// ---- instrumentation, installed before the page's own scripts run ----------
//
// buildAuditExportDocument lives inside script.js's DOMContentLoaded
// closure, so the export the page generates from is taken at the seam
// script.js already uses: the context object it passes this module. The
// produced documents are taken from the Blob the download step creates.
const INSTRUMENTATION = `(() => {
	window.__fettleRun = { blobs: [], names: [], exports: [] };
	const createObjectURL = URL.createObjectURL.bind(URL);
	URL.createObjectURL = value => { window.__fettleRun.blobs.push(value); return createObjectURL(value); };
	const click = HTMLAnchorElement.prototype.click;
	HTMLAnchorElement.prototype.click = function () {
		if (this.download) window.__fettleRun.names.push(this.download);
		return click.call(this);
	};
	const record = context => {
		if (!context || typeof context.buildDocument !== 'function') return context;
		const build = context.buildDocument;
		return Object.assign({}, context, {
			buildDocument: async () => {
				const document = await build();
				window.__fettleRun.exports.push(JSON.stringify(document));
				return document;
			},
		});
	};
	let module;
	Object.defineProperty(window, 'WorkbenchGenerate', {
		configurable: true,
		get() { return module; },
		set(value) {
			module = Object.freeze(Object.assign({}, value, {
				openDialog: context => value.openDialog(record(context)),
				runStatement: context => value.runStatement(record(context)),
			}));
		},
	});
})();`;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(cdp, expression, { timeoutMs = 60000, label = expression } = {}) {
	const begun = Date.now();
	while (Date.now() - begun < timeoutMs) {
		if (await evaluate(cdp, expression)) return true;
		await delay(150);
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
}

async function readBlobs(cdp) {
	return evaluate(cdp, `(async () => {
		const out = [];
		for (const blob of window.__fettleRun.blobs) {
			const bytes = new Uint8Array(await blob.arrayBuffer());
			let binary = '';
			for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
			out.push({ type: blob.type, base64: btoa(binary) });
		}
		return out;
	})()`);
}

function isWordPackage(buffer) {
	return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4B && buffer.includes(Buffer.from('word/document.xml'));
}

function documentText(buffer) {
	const { PizZip } = runtime.loadLibraries();
	const zip = new PizZip(buffer);
	const parts = ['word/document.xml', 'word/header1.xml'].map(name => zip.file(name)).filter(Boolean);
	return parts.map(part => Array.from(part.asText().matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)).map(m => m[1]).join('')).join('\n');
}

const dialog = '.generate-report-overlay';
const openDialog = cdp => evaluate(cdp, `document.getElementById('${MENU}').click(); true`)
	.then(() => waitFor(cdp, `!!document.querySelector('${dialog} [data-act="generate"]')`, { timeoutMs: 20000, label: 'the generate dialog' }));
const closeDialog = cdp => evaluate(cdp, `document.querySelector('${dialog} [data-act="close"]')?.click(); true`)
	.then(() => waitFor(cdp, `!document.querySelector('${dialog}')`, { timeoutMs: 10000, label: 'the dialog closing' }));
const templateLine = cdp => evaluate(cdp, `document.querySelector('${dialog} .generate-template-line')?.textContent || ''`);

async function generate(cdp, count) {
	await evaluate(cdp, `document.querySelector('${dialog} [data-act="generate"]').click(); true`);
	await waitFor(cdp, `window.__fettleRun.blobs.length >= ${count} || !!document.querySelector('${dialog} .generate-report-failure')`,
		{ label: 'the report to be generated' });
	return evaluate(cdp, `({
		status: document.querySelector('${dialog} .generate-report-status')?.textContent || '',
		failure: document.querySelector('${dialog} .generate-report-failure')?.textContent || '',
		close: document.querySelector('${dialog} [data-act="close"]')?.textContent || '',
		focused: document.activeElement?.getAttribute('data-act') || '',
		next: document.querySelector('${dialog} [data-act="next-step"]')?.textContent || '',
	})`);
}

// The status line a finished report shows: the done line, the version the
// report printed (read from the document it was generated from), then any
// further lines in order.
async function doneStatus(cdp, ...rest) {
	const version = await evaluate(cdp, `(() => {
		const built = window.__fettleRun.exports[window.__fettleRun.exports.length - 1];
		return built ? ((JSON.parse(built).projectDetails || {})['report-version'] || '') : '';
	})()`);
	return [COPY.statusDone, version ? VERSION_COPY.issued(version) : '', ...rest].filter(Boolean).join(' ');
}

async function chooseTemplate(cdp, bytes, name) {
	await evaluate(cdp, `(() => {
		const input = document.querySelector('${dialog} input[type="file"]');
		const binary = atob(${JSON.stringify(Buffer.from(bytes).toString('base64'))});
		const data = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
		const transfer = new DataTransfer();
		transfer.items.add(new File([data], ${JSON.stringify(name)}, { type: '${DOCX_TYPE}' }));
		input.files = transfer.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));
		return true;
	})()`);
}

(async () => {
	console.log('In-browser generation, end to end');

	const { server, port } = await startServer();
	const origin = `http://127.0.0.1:${port}`;
	const { cdp, close } = await launchBrowser({ url: 'about:blank', profilePrefix: 'fettle-generate-' });

	const requested = [];
	cdp.on('Network.requestWillBeSent', params => {
		const url = (params.request && params.request.url) || '';
		if (url) requested.push(url);
	});
	try { await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch (e) { /* older builds */ }
	await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENTATION });

	const documents = {};
	const exports = {};
	const house = templates.houseTemplate();
	try {
		// ---- 1. a served origin offers both entries ----------------------------

		await cdp.send('Page.navigate', { url: `${origin}/index.html` });
		await waitFor(cdp, `document.readyState === 'complete' && !!document.getElementById('${MENU}')`,
			{ timeoutMs: 30000, label: 'the Workbench booting with its Generate Word report button' });
		check('Generate Word report renders with its label as the Generate panel\'s primary action',
			await evaluate(cdp, `(() => {
				const button = document.getElementById('${MENU}');
				return button.textContent.includes(${JSON.stringify(COPY.menuLabel)})
					&& !!button.closest('.generate-report-panel') && button.classList.contains('btn-primary');
			})()`));
		check('the statement action renders beside the statement',
			await evaluate(cdp, `!!document.querySelector('[data-act="statement-word"]')`));

		// ---- 2. load an audit through the Workbench's own import --------------

		const fixture = fs.readFileSync(FIXTURE, 'utf8');
		await markDocument(cdp);
		await evaluate(cdp, openFileScript(JSON.stringify(fixture)));
		// The open audit is the empty first-run one, so the import replaces it
		// without asking and reloads with the imported audit.
		await waitForNewDocument(cdp, `document.readyState === 'complete' && !!document.getElementById('${MENU}')
			&& !!document.getElementById('project-title')?.value
			&& document.getElementById('project-title').value === ${JSON.stringify(JSON.parse(fixture).projectDetails['project-title'])}`,
			30000, 'the Workbench reloading with the imported audit');

		// ---- 3. the report on Auditpad's template ------------------------------

		await openDialog(cdp);
		check('Generate Word report opens the generate dialog with no download confirmation',
			await evaluate(cdp, `!document.querySelector('.app-confirm-overlay')`));
		check('the dialog names Auditpad\'s template as the one in use',
			(await templateLine(cdp)).includes(COPY.defaultTemplateName), await templateLine(cdp));
		check('the dialog offers the organisation template and one primary action',
			await evaluate(cdp, `document.querySelector('${dialog} [data-act="choose-template"]')?.textContent === ${JSON.stringify(COPY.chooseTemplate)}
				&& document.querySelectorAll('${dialog} .btn-primary').length === 1`));
		const report = await generate(cdp, 1);
		check('the report is generated and the dialog says where to find it',
			report.status === await doneStatus(cdp) && report.close === COPY.closeLabel, JSON.stringify(report));
		// The statement is still to write here, so the dialog names it as the
		// next step and moves focus there.
		check('the generated dialog names the statement as the next step and focuses it',
			report.next.startsWith('Next: ') && report.focused === 'next-step', JSON.stringify(report));
		await closeDialog(cdp);

		// ---- 4. the statement ------------------------------------------------

		await evaluate(cdp, `document.querySelector('[data-act="statement-word"]').click(); true`);
		await waitFor(cdp, 'window.__fettleRun.blobs.length >= 2', { label: 'the statement to be generated' });
		await waitFor(cdp, `(document.querySelector('[data-act="statement-word"]')?.closest('.audit-share-row')?.querySelector('.audit-share-status')?.textContent || '') === ${JSON.stringify(COPY.statementDone)}`,
			{ timeoutMs: 10000, label: 'the statement status line' });
		check('the statement is generated and the status line says what to review', true);

		// ---- 5. an organisation's own template -------------------------------

		await openDialog(cdp);
		await chooseTemplate(cdp, house, 'House template.docx');
		await waitFor(cdp, `(document.querySelector('${dialog} .generate-template-line')?.textContent || '').includes('House template.docx')`,
			{ timeoutMs: 20000, label: 'the organisation template to be checked' });
		check('the chosen template is named, kept in this browser only',
			(await templateLine(cdp)).includes(COPY.templateKept), await templateLine(cdp));
		const notes = await evaluate(cdp, `document.querySelector('${dialog} .generate-template-notes')?.textContent || ''`);
		check('its notes are a callout above the template controls, naming the colour fix',
			/Automatic/.test(notes) && await evaluate(cdp, `!!(document.querySelector('${dialog} .generate-template-notes').compareDocumentPosition(document.querySelector('${dialog} [data-act="choose-template"]')) & Node.DOCUMENT_POSITION_FOLLOWING)`),
			notes);
		const mapping = await evaluate(cdp, `(() => {
			const details = document.querySelector('${dialog} details.generate-template-mapping');
			if (!details) return null;
			const placement = details.querySelector('[data-role="placement"]');
			const fields = {};
			details.querySelectorAll('[data-role="field"]').forEach(select => { fields[select.dataset.field] = select.value; });
			return { open: details.open, placement: placement && placement.value, options: placement ? Array.from(placement.options).map(o => o.textContent) : [], fields };
		})()`);
		check('the mapping waits behind a disclosure, with the suggested placement and fields',
			mapping && mapping.open === false && mapping.placement === 'end'
			&& JSON.stringify(mapping.fields) === JSON.stringify({ title: 'report_title', client_name: '', report_date: 'publication_date', Auditor: 'tester_name', Reference: '' }),
			JSON.stringify(mapping));
		check('each top-level paragraph is offered as a place for the report',
			mapping && mapping.options.includes(COPY.placementReplace(templates.HOUSE.placeholder)), JSON.stringify(mapping && mapping.options));
		await evaluate(cdp, `(() => {
			const details = document.querySelector('${dialog} details.generate-template-mapping');
			details.open = true;
			const placement = details.querySelector('[data-role="placement"]');
			placement.value = Array.from(placement.options).find(o => o.textContent === ${JSON.stringify(COPY.placementReplace(templates.HOUSE.placeholder))}).value;
			placement.dispatchEvent(new Event('change', { bubbles: true }));
			const client = details.querySelector('[data-field="client_name"]');
			client.value = 'organisation';
			client.dispatchEvent(new Event('change', { bubbles: true }));
			return true;
		})()`);
		const footer = await evaluate(cdp, `(() => {
			const modal = document.querySelector('${dialog} .modal');
			modal.style.maxHeight = '22rem';
			modal.scrollTop = 0;
			const box = modal.getBoundingClientRect();
			const actions = modal.querySelector('.modal-actions').getBoundingClientRect();
			const result = { scrolls: modal.scrollHeight > modal.clientHeight, top: Math.round(actions.top), bottom: Math.round(actions.bottom), modalTop: Math.round(box.top), modalBottom: Math.round(box.bottom) };
			modal.style.maxHeight = '';
			return result;
		})()`);
		check('with the field list open in a short dialog, the body scrolls and Generate Word report and Cancel stay in view',
			footer.scrolls && footer.top >= footer.modalTop && footer.bottom <= footer.modalBottom + 1, JSON.stringify(footer));
		const houseRun = await generate(cdp, 3);
		const blank = COPY.statusUnfilled([COPY.controlLabel('Reference')]);
		check('the report is generated on the organisation template, naming the field left blank and where to fill it',
			houseRun.status === await doneStatus(cdp, blank, COPY.statusUnfilledAction(1)), JSON.stringify(houseRun));
		check('the mapping disclosure opens and takes focus after a report with a blank field',
			await evaluate(cdp, `(() => {
				const details = document.querySelector('${dialog} details.generate-template-mapping');
				return !!details && details.open && document.activeElement === details.querySelector(':scope > summary');
			})()`));
		await closeDialog(cdp);

		// ---- 6. the template and its mapping stay after a reload ---------------

		await cdp.send('Page.navigate', { url: `${origin}/index.html` });
		await waitFor(cdp, `document.readyState === 'complete' && !!document.getElementById('${MENU}')`, { timeoutMs: 30000, label: 'the Workbench reloading' });
		await openDialog(cdp);
		await waitFor(cdp, `(document.querySelector('${dialog} .generate-template-line')?.textContent || '').includes('House template.docx')`,
			{ timeoutMs: 10000, label: 'the stored template' });
		const kept = await evaluate(cdp, `(() => {
			const details = document.querySelector('${dialog} details.generate-template-mapping');
			return { placement: details.querySelector('[data-role="placement"]').selectedOptions[0].textContent, client: details.querySelector('[data-field="client_name"]').value };
		})()`);
		check('after a reload the template is still chosen, with the mapping as left',
			kept.placement === COPY.placementReplace(templates.HOUSE.placeholder) && kept.client === 'organisation', JSON.stringify(kept));
		check('the template is not part of the audit the browser saves',
			await evaluate(cdp, `!(localStorage.getItem('a11yAuditData') || '').includes('House template')`));

		// ---- 7. a template that cannot be used --------------------------------

		await chooseTemplate(cdp, templates.makeTemplate({ contentType: templates.MACRO_CONTENT_TYPE }), 'Macro template.docx');
		await waitFor(cdp, `!!document.querySelector('${dialog} .generate-template-problems')`, { timeoutMs: 20000, label: 'the refusal' });
		const refusal = await evaluate(cdp, `({
			text: document.querySelector('${dialog} .generate-template-problems').textContent,
			role: document.querySelector('${dialog} .generate-template-problems').getAttribute('role'),
			line: document.querySelector('${dialog} .generate-template-line').textContent,
			generate: !document.querySelector('${dialog} [data-act="generate"]').disabled,
		})`);
		check('a macro template is refused with the change to make, and the template in use stays',
			refusal.role === 'alert' && refusal.text.includes('Macro template.docx') && refusal.text.includes(WRITER_COPY.macros)
			&& refusal.line.includes('House template.docx') && refusal.generate, JSON.stringify(refusal));

		// ---- 8. removing it returns to Auditpad's template -----------------------

		await evaluate(cdp, `document.querySelector('${dialog} [data-act="remove-template"]').click(); true`);
		await waitFor(cdp, `(document.querySelector('${dialog} .generate-template-line')?.textContent || '').includes(${JSON.stringify(COPY.defaultTemplateName)})`,
			{ timeoutMs: 10000, label: 'the template being removed' });
		check('removing the template moves focus to the way to choose one',
			await evaluate(cdp, `document.activeElement?.getAttribute('data-act') === 'choose-template'`));
		await closeDialog(cdp);
		await cdp.send('Page.navigate', { url: `${origin}/index.html` });
		await waitFor(cdp, `document.readyState === 'complete' && !!document.getElementById('${MENU}')`, { timeoutMs: 30000, label: 'the Workbench reloading' });
		await openDialog(cdp);
		check('a removed template stays removed after a reload',
			(await templateLine(cdp)).includes(COPY.defaultTemplateName), await templateLine(cdp));
		await closeDialog(cdp);

		// ---- 9. a file:// copy generates too ----------------------------------

		await cdp.send('Page.navigate', { url: fileUrl(path.join(ROOT, 'index.html')) });
		await waitFor(cdp, `document.readyState === 'complete' && !!document.getElementById('${MENU}')`,
			{ timeoutMs: 30000, label: 'the file:// Workbench with its Generate Word report button' });
		check('a file:// copy offers the statement action',
			await evaluate(cdp, `!!document.querySelector('[data-act="statement-word"]')`));
		await openDialog(cdp);
		const fileRun = await generate(cdp, 1);
		check('a file:// copy generates the report', fileRun.status === await doneStatus(cdp), JSON.stringify(fileRun));
		const fileBlobs = await readBlobs(cdp);
		check('the file:// report is a Word package', fileBlobs.length === 1 && isWordPackage(Buffer.from(fileBlobs[0].base64, 'base64')));
		await closeDialog(cdp);
	} catch (error) {
		failures += 1;
		console.error(`  FAIL ${error.message}`);
	} finally {
		// Blobs are read from the served page before the file:// navigation,
		// so they are re-read here only if that page's record was taken.
	}

	// ---- 10. what the served page produced --------------------------------------
	//
	// The served page's blobs were lost with its navigations, so its three
	// documents are regenerated in one more served page from the same audit,
	// in the same order, and read before leaving it.
	try {
		await cdp.send('Page.navigate', { url: `${origin}/index.html` });
		await waitFor(cdp, `document.readyState === 'complete' && !!document.getElementById('${MENU}')`, { timeoutMs: 30000, label: 'the Workbench for the record' });
		await openDialog(cdp);
		await generate(cdp, 1);
		await closeDialog(cdp);
		await evaluate(cdp, `document.querySelector('[data-act="statement-word"]').click(); true`);
		await waitFor(cdp, 'window.__fettleRun.blobs.length >= 2', { label: 'the statement for the record' });
		await openDialog(cdp);
		await chooseTemplate(cdp, house, 'House template.docx');
		await waitFor(cdp, `!!document.querySelector('${dialog} details.generate-template-mapping')`, { timeoutMs: 20000, label: 'the template for the record' });
		await evaluate(cdp, `(() => {
			const placement = document.querySelector('${dialog} [data-role="placement"]');
			placement.value = Array.from(placement.options).find(o => o.textContent === ${JSON.stringify(COPY.placementReplace(templates.HOUSE.placeholder))}).value;
			placement.dispatchEvent(new Event('change', { bubbles: true }));
			return true;
		})()`);
		await generate(cdp, 3);
		await evaluate(cdp, `document.querySelector('${dialog} [data-act="remove-template"]')?.click(); true`);
		const blobs = await readBlobs(cdp);
		const names = await evaluate(cdp, 'window.__fettleRun.names');
		const pageExports = await evaluate(cdp, 'window.__fettleRun.exports');
		check('three documents were produced, each offered as a Word file',
			blobs.length === 3 && blobs.every(blob => blob.type === DOCX_TYPE), blobs.map(blob => blob.type).join(', '));
		const buffers = blobs.map(blob => Buffer.from(blob.base64, 'base64'));
		check('every document is a Word package', buffers.length === 3 && buffers.every(isWordPackage));
		check('the files are named for the report and the statement',
			names.length === 3 && / Accessibility Evaluation Report \d{2}\.\d{2}\.\d{4}\.docx$/.test(names[0]) && /^Accessibility statement .+\.docx$/.test(names[1]),
			JSON.stringify(names));
		[documents.report, documents.statement, documents.organisation] = buffers;
		[exports.report, exports.statement] = pageExports;
		const houseText = documents.organisation ? documentText(documents.organisation) : '';
		check('the organisation report keeps the template\'s own text around the report',
			orderedIn(houseText, 'About this report', 'Executive summary', templates.HOUSE.closing)
			&& !houseText.includes(templates.HOUSE.placeholder), houseText.slice(0, 300));
		check('the organisation report fills the mapped fields and content controls, header included',
			!houseText.includes('{{') && !houseText.includes(templates.HOUSE.controlPlaceholder) && /House report – .+ – Reference/.test(houseText),
			houseText.slice(0, 300));
		check('the statement export carries the derived statement data', !!(exports.statement && JSON.parse(exports.statement).statementData));
	} catch (error) {
		failures += 1;
		console.error(`  FAIL ${error.message}`);
	}

	const offOrigin = [...new Set(requested)].filter(url =>
		!url.startsWith(origin) && !/^(about:|data:|blob:|file:|chrome-extension:)/.test(url));
	check('every request the page made was same-origin', offOrigin.length === 0, offOrigin.slice(0, 10).join('\n       '));
	const generation = served.paths.filter(name => /^report-kit\/|^vendor\/pyodide\//.test(name));
	check('nothing was fetched to generate', generation.length === 0, generation.join(', '));

	close();
	server.close();

	if (emitDirectory && documents.report && documents.statement && documents.organisation && exports.report && exports.statement) {
		fs.mkdirSync(emitDirectory, { recursive: true });
		fs.writeFileSync(path.join(emitDirectory, 'browser-report.docx'), documents.report);
		fs.writeFileSync(path.join(emitDirectory, 'browser-statement.docx'), documents.statement);
		fs.writeFileSync(path.join(emitDirectory, 'browser-organisation-report.docx'), documents.organisation);
		fs.writeFileSync(path.join(emitDirectory, 'report-export.json'), exports.report);
		fs.writeFileSync(path.join(emitDirectory, 'statement-export.json'), exports.statement);
		console.log(`  wrote the produced documents and their inputs to ${emitDirectory}`);
	} else if (emitDirectory) {
		failures += 1;
		console.error('  FAIL nothing could be emitted: the run produced no documents');
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll in-browser generation checks passed');
	process.exit(failures ? 1 : 0);
})();
