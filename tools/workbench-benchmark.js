#!/usr/bin/env node
// Workbench responsiveness benchmark: drives common actions in a real
// Chromium on a large audit and reports, for each one, the time from the
// input to the next paint (Event Timing) and the long tasks it caused, at
// normal speed and under a CPU throttle.
//
// A developer tool, not a smoke: timings vary by machine, so it asserts
// nothing and tests/run_all.js never runs it.
//
//   node tools/workbench-benchmark.js                 # 1x and 4x, every action
//   node tools/workbench-benchmark.js --rates 4       # 4x only
//   node tools/workbench-benchmark.js --only tools,expand --runs 5
//   node tools/workbench-benchmark.js --json out.json # also write the figures
//   node tools/workbench-benchmark.js --list          # name every action
//   node tools/workbench-benchmark.js --only expand --rates 4 --profile
//                                    # where one run's time went: script
//                                    # functions by self time, and the
//                                    # browser's style, layout and paint
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { evaluate, fileUrl, findBrowsers, launchBrowser, markDocument, navigateSeeded, waitForNewDocument } = require('../tests/js/helpers/chromium');
const { openFileScript } = require('../tests/js/helpers/open-file');

const ROOT = path.join(__dirname, '..');
const APP_URL = fileUrl(path.join(ROOT, 'index.html'));
const SOURCE_FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'sample-full-functionality-audit.json');

const PAGE_COUNT = 20;
const FINDING_COUNT = 150;

function parseArgs(argv) {
	const options = { rates: [1, 4], runs: 3, only: null, json: '', list: false, profile: false };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--rates') options.rates = argv[++i].split(',').map(Number).filter(n => n >= 1);
		else if (arg === '--runs') options.runs = Math.max(1, Number(argv[++i]) || 1);
		else if (arg === '--only') options.only = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
		else if (arg === '--json') options.json = argv[++i];
		else if (arg === '--list') options.list = true;
		else if (arg === '--profile') options.profile = true;
		else throw new Error(`Unknown option ${arg}`);
	}
	return options;
}

// A deterministic generator, so every run benchmarks the same audit.
function seededRandom(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 0x100000000;
	};
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
function crc32(buffer) {
	let c = 0xffffffff;
	for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([length, body, crc]);
}

// A screenshot-sized PNG with noisy content, so each data URL is tens of
// kilobytes and distinct, as real screenshots are.
function screenshotDataUrl(random, width = 240, height = 150) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8; header[9] = 2; header[10] = 0; header[11] = 0; header[12] = 0;
	const raw = Buffer.alloc((width * 3 + 1) * height);
	const tint = [random() * 255, random() * 255, random() * 255];
	for (let y = 0; y < height; y += 1) {
		const row = y * (width * 3 + 1);
		raw[row] = 0;
		for (let x = 0; x < width; x += 1) {
			for (let c = 0; c < 3; c += 1) raw[row + 1 + x * 3 + c] = (tint[c] + ((x >> 2) * 7 + (y >> 2) * 13) % 64 + (random() < 0.08 ? random() * 60 : 0)) & 0xff;
		}
	}
	const png = Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		pngChunk('IHDR', header),
		pngChunk('IDAT', zlib.deflateSync(raw)),
		pngChunk('IEND', Buffer.alloc(0)),
	]);
	return `data:image/png;base64,${png.toString('base64')}`;
}

// The sample audit grown to PAGE_COUNT pages and FINDING_COUNT findings,
// each finding with its own screenshot, and every scoped answer spread over
// the larger sample.
function buildAudit() {
	const random = seededRandom(20261127);
	const source = JSON.parse(fs.readFileSync(SOURCE_FIXTURE, 'utf8'));
	const audit = JSON.parse(JSON.stringify(source));
	const pages = [];
	for (let i = 0; i < PAGE_COUNT; i += 1) {
		const base = source.samplePages[i % source.samplePages.length];
		if (i < source.samplePages.length) pages.push({ ...base });
		else pages.push({ ...base, id: `${base.id}-${i}`, name: `${base.name} ${i}`, url: `${base.url}/${i}` });
	}
	audit.samplePages = pages;
	const pageIds = pages.map(page => page.id);
	const somePages = () => {
		const count = 1 + Math.floor(random() * 4);
		const chosen = new Set();
		while (chosen.size < count) chosen.add(pageIds[Math.floor(random() * pageIds.length)]);
		return [...chosen];
	};
	for (const answer of Object.values(audit.checklist)) {
		if (answer && Array.isArray(answer.pages) && answer.pages.length) answer.pages = somePages();
	}
	const findings = [];
	for (let i = 0; i < FINDING_COUNT; i += 1) {
		const base = source.findings[i % source.findings.length];
		const scoped = somePages();
		const shot = screenshotDataUrl(random);
		findings.push({
			...JSON.parse(JSON.stringify(base)),
			id: 202606160901 + i * 7,
			description: `${base.description} (occurrence ${i + 1})`,
			page: scoped[0],
			pages: scoped,
			image: shot,
			images: [shot],
		});
	}
	audit.findings = findings;
	return audit;
}



// Collects Event Timing and long task entries from the first script on,
// so nothing the page does before an action is missed.
const OBSERVER_SCRIPT = `(() => {
	if (window.top !== window) return;
	const bench = window.__bench = { events: [], longTasks: [] };
	try {
		new PerformanceObserver(list => { for (const e of list.getEntries()) bench.events.push({ name: e.name, start: e.startTime, duration: e.duration, processing: e.processingEnd - e.processingStart, interaction: e.interactionId || 0 }); })
			.observe({ type: 'event', durationThreshold: 16, buffered: true });
		new PerformanceObserver(list => { for (const e of list.getEntries()) bench.longTasks.push({ start: e.startTime, duration: e.duration }); })
			.observe({ type: 'longtask', buffered: true });
	} catch (e) { bench.unsupported = String(e); }
})();`;

// Shown while no modal, Find or menu is open over the audit.
const SOMETHING_OPEN = `!!(document.querySelector('.modal-overlay:not(.is-hidden), dialog[open], .menu:not([hidden])') || document.body.dataset.view === 'audits')`;

const ensureOpen = selector => `(() => {
	const section = document.querySelector(${JSON.stringify(selector)});
	const toggle = section?.querySelector('.legend-toggle');
	if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
	return true;
})()`;
const ensureClosed = selector => `(() => {
	const section = document.querySelector(${JSON.stringify(selector)});
	const toggle = section?.querySelector('.legend-toggle');
	if (toggle && toggle.getAttribute('aria-expanded') === 'true') toggle.click();
	return true;
})()`;
// Expand and collapse all sections live in the Tools menu, so it opens first.
const OPEN_TOOLS = `(() => { const tools = document.getElementById('tools-btn'); if (tools.getAttribute('aria-expanded') !== 'true') tools.click(); return true; })()`;
// The first checklist question in a phase with Yes, No and N/A answers.
const QUESTION = `#fs-phase2 .checklist-item:has(input[type=radio][value=no])`;

// Each action: `setup` runs unmeasured before every run (page expressions
// or functions of the driver), then `input` is the measured input.
const ACTIONS = [
	{ id: 'tools', label: 'Open Tools', input: { click: '#tools-btn' }, closeAfter: true },
	{ id: 'collapse', label: 'Collapse all', setup: [`(document.getElementById('expand-all-btn').click(), true)`, OPEN_TOOLS], input: { click: '#collapse-all-btn' } },
	{ id: 'expand', label: 'Expand all', setup: [`(document.getElementById('collapse-all-btn').click(), true)`, OPEN_TOOLS], input: { click: '#expand-all-btn' } },
	{ id: 'open-phase2', label: 'Open Phase 2', setup: [ensureClosed('#fs-phase2')], input: { click: '#fs-phase2 .legend-toggle' } },
	{ id: 'open-phase1', label: 'Open Phase 1 (findings)', setup: [ensureClosed('#fs-phase1')], input: { click: '#fs-phase1 .legend-toggle' } },
	{ id: 'open-report', label: 'Open Final report', setup: [ensureClosed('#fs-summary')], input: { click: '#fs-summary .legend-toggle' } },
	{ id: 'answer-no', label: 'Answer a check No', setup: [ensureOpen('#fs-phase2'), `(document.querySelector('${QUESTION} input[type=radio][value=yes]').click(), true)`], input: { click: `${QUESTION} input[type=radio][value=no]` } },
	{ id: 'answer-yes', label: 'Answer a check Yes', setup: [ensureOpen('#fs-phase2'), `(document.querySelector('${QUESTION} input[type=radio][value=no]').click(), true)`], input: { click: `${QUESTION} input[type=radio][value=yes]` } },
	{ id: 'type-check', label: 'Type in a check field', setup: [ensureOpen('#fs-phase2'), `(document.querySelector('${QUESTION} input[type=radio][value=no]').click(), true)`], input: { typeInto: `${QUESTION} textarea`, text: 'a' } },
	{ id: 'page-scope', label: 'Tick a page in scope', setup: [ensureOpen('#fs-phase2')], input: { click: `${QUESTION} input.page-scope-cb` } },
	{ id: 'page-filter', label: 'Filter the page list', setup: [ensureOpen('#fs-phase2'), `(() => { const f = document.querySelector('${QUESTION} input.page-scope-filter'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`], input: { typeInto: `${QUESTION} input.page-scope-filter`, text: 's' } },
	{ id: 'preview-fold', label: 'Open a report preview', setup: [ensureOpen('#fs-phase2'), `(() => { const d = [...document.querySelectorAll('#fs-phase2 details')].find(d => /Preview of Word report text/.test(d.querySelector('summary')?.textContent || '')); d.open = false; d.dataset.bench = '1'; return true; })()`], input: { click: '#fs-phase2 details[data-bench] > summary' } },
	{ id: 'title', label: 'Type in the project title', setup: [ensureOpen('#fs-details')], input: { typeInto: '#project-title', text: 'a' } },
	{ id: 'env-chip', label: 'Add a screen reader chip', setup: [ensureOpen('#fs-details')], input: { click: '#fs-details .env-chip' } },
	{ id: 'add-page', label: 'Add a sample page', setup: [ensureOpen('#fs-details'), `(() => {
		const name = document.querySelector('#fs-details .sp-add-name');
		const url = document.querySelector('#fs-details .sp-add-url');
		name.value = 'Benchmark page';
		url.value = 'https://example.test/benchmark/' + Math.random().toString(36).slice(2);
		[name, url].forEach(field => field.dispatchEvent(new Event('input', { bubbles: true })));
		return true;
	})()`], input: { click: '#fs-details .sp-add-btn' } },
	{ id: 'statement-type', label: 'Type in the statement', setup: [ensureOpen('#fs-statement')], input: { typeInto: '#statement-howAccessible', text: 'a' } },
	{ id: 'summary-type', label: 'Type in the summary', setup: [ensureOpen('#fs-summary'), `(() => { document.querySelectorAll('#fs-summary details').forEach(d => { d.open = true; }); return true; })()`], input: { typeInto: '#s-summary-text', text: 'a' } },
	{ id: 'summary-editor', label: 'Open the summary editor', setup: [ensureOpen('#fs-summary'), `(() => { document.querySelectorAll('#fs-summary details').forEach(d => { d.open = true; }); return true; })()`], input: { click: '#fs-summary .summary-editor-open-btn' }, closeAfter: true },
	{ id: 'organiser', label: 'Open the follow-up organiser', setup: [ensureOpen('#fs-summary'), `(() => { document.querySelectorAll('#fs-summary details').forEach(d => { d.open = true; }); return true; })()`], input: { click: '#fs-summary .fu-organise' }, closeAfter: true },
	{ id: 'log-finding', label: 'Open Log a finding', input: { click: '#add-evidence-btn' }, closeAfter: true },
	{ id: 'edit-finding', label: 'Open Edit finding', setup: [ensureOpen('#fs-phase1')], input: { click: '#fs-phase1 .edit-finding-btn' }, closeAfter: true },
	{ id: 'find', label: 'Open Find', input: { click: '#find-btn' }, closeAfter: true },
	{ id: 'find-type', label: 'Type in Find', setup: ['find-open'], input: { typeInto: 'dialog[open] input', text: 'l' }, closeAfter: true },
	{ id: 'settings', label: 'Open Settings', input: { click: '#linear-workspace-settings-btn' }, closeAfter: true },
	{ id: 'all-audits', label: 'Open All audits', input: { click: '#all-audits-btn' }, after: 'back-to-audit' },
	{ id: 'guided', label: 'Switch to Guided', setup: ['linear'], input: { click: '#tab-guided' }, after: 'linear' },
	{ id: 'linear', label: 'Switch back to Linear', setup: ['guided'], input: { click: '#tab-linear' } },
];

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const median = values => {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
};

async function keyPress(cdp, key, code, keyCode, text) {
	const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
	await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...base });
	await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

// Waits until the page has painted and its main thread has been quiet for
// a while, so the work an action schedules after paint is counted too.
const QUIET = `new Promise(resolve => {
	let last = performance.now();
	const watch = new PerformanceObserver(list => { for (const e of list.getEntries()) last = Math.max(last, e.startTime + e.duration); });
	try { watch.observe({ type: 'longtask' }); } catch (e) {}
	const check = () => {
		if (performance.now() - last > 400) { watch.disconnect(); resolve(true); return; }
		setTimeout(check, 100);
	};
	requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(check, 100)));
})`;

async function quiet(cdp) {
	await evaluate(cdp, QUIET, 120000);
}

async function closeEverything(cdp) {
	for (let i = 0; i < 4 && await evaluate(cdp, SOMETHING_OPEN); i += 1) {
		if (await evaluate(cdp, `document.body.dataset.view === 'audits'`)) {
			await evaluate(cdp, `(document.querySelector('#audits-page-list [data-audit-current] button, #audits-page-list button')?.click(), true)`);
		} else {
			await keyPress(cdp, 'Escape', 'Escape', 27);
		}
		await quiet(cdp);
	}
}

async function runStep(cdp, step) {
	if (step === 'find-open') {
		if (!await evaluate(cdp, `!!document.querySelector('dialog[open]')`)) {
			await evaluate(cdp, `(document.getElementById('find-btn').click(), true)`);
		}
		await evaluate(cdp, `(() => { const i = document.querySelector('dialog[open] input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); return true; })()`);
	} else if (step === 'guided' || step === 'linear') {
		await evaluate(cdp, `(() => { const tab = document.getElementById('tab-${step}'); if (!tab.classList.contains('is-active')) tab.click(); return true; })()`);
	} else if (step === 'back-to-audit') {
		await closeEverything(cdp);
	} else {
		await evaluate(cdp, step, 60000);
	}
	await quiet(cdp);
}

// Where the input lands: the element is scrolled into view and focused
// before the clock starts, so only the action itself is timed. With
// `scroll` false the point is read where the element now is.
async function aim(cdp, selector, focus, scroll = true) {
	return evaluate(cdp, `(() => {
		const node = document.querySelector(${JSON.stringify(selector)});
		if (!node) return null;
		if (${scroll}) node.scrollIntoView({ block: 'center' });
		if (${focus}) { node.focus(); if ('selectionStart' in node) { try { node.setSelectionRange(node.value.length, node.value.length); } catch (e) {} } }
		const box = node.getBoundingClientRect();
		return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
	})()`);
}

// `hooks.before` and `hooks.after` run just inside the measured span, for a
// profiler or a trace to wrap the action alone.
async function measure(cdp, action, hooks = {}) {
	await closeEverything(cdp);
	for (const step of action.setup || []) await runStep(cdp, step);
	const selector = action.input.click || action.input.typeInto;
	// Cards drawn as they near the view take their real height, which can
	// move the target after the scroll, so it is aimed at again until the
	// input would land on it.
	let point = null;
	for (let attempt = 0; attempt < 5 && !point; attempt += 1) {
		if (!await aim(cdp, selector, !!action.input.typeInto)) throw new Error(`${action.id}: nothing matches ${selector}`);
		await quiet(cdp);
		const candidate = await aim(cdp, selector, false, false);
		const hit = await evaluate(cdp, `(() => {
			const node = document.querySelector(${JSON.stringify(selector)});
			const at = document.elementFromPoint(${candidate.x}, ${candidate.y});
			return !!at && (at === node || node.contains(at) || at.contains(node) || at.closest('label')?.control === node);
		})()`);
		if (hit) point = candidate;
	}
	if (!point) throw new Error(`${action.id}: ${selector} is covered or out of view where the input would land`);
	if (hooks.before) await hooks.before();
	const start = await evaluate(cdp, 'performance.now()');
	if (action.input.click) {
		const base = { x: point.x, y: point.y, button: 'left', clickCount: 1 };
		await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...base });
		await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
		await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base });
	} else {
		const ch = action.input.text;
		await keyPress(cdp, ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), ch);
	}
	await quiet(cdp);
	if (hooks.after) await hooks.after();
	const result = await evaluate(cdp, `(() => {
		const since = ${start};
		const events = window.__bench.events.filter(e => e.start >= since && e.interaction);
		const tasks = window.__bench.longTasks.filter(t => t.start >= since);
		return {
			paint: events.reduce((m, e) => Math.max(m, e.duration), 0),
			longest: tasks.reduce((m, t) => Math.max(m, t.duration), 0),
			blocked: tasks.reduce((s, t) => s + Math.max(0, t.duration - 50), 0),
		};
	})()`);
	if (action.closeAfter) await closeEverything(cdp);
	if (action.after) await runStep(cdp, action.after);
	return result;
}

async function loadAudit(cdp, audit) {
	await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: OBSERVER_SCRIPT });
	await navigateSeeded(cdp, APP_URL, `(() => { localStorage.clear(); localStorage.setItem('a11yAuditMode', 'linear'); })();`,
		`document.readyState === 'complete' && !!document.getElementById('project-title')`);
	// The audit is imported as a person imports one, through Open a file:
	// it is too large for localStorage, and the import stores it where the
	// Workbench keeps large audits.
	await markDocument(cdp);
	const text = JSON.stringify(audit);
	await evaluate(cdp, `window.__auditText = ''; true`);
	for (let i = 0; i < text.length; i += 1e6) await evaluate(cdp, `window.__auditText += ${JSON.stringify(text.slice(i, i + 1e6))}; true`);
	await evaluate(cdp, openFileScript('window.__auditText'));
	await waitForNewDocument(cdp, `document.readyState === 'complete' && (document.getElementById('project-title')?.value || '').length > 0`, 120000);
	await quiet(cdp);
}

// The renderer's main-thread phases a trace names, summed per action.
const RENDER_PHASES = ['UpdateLayoutTree', 'Layout', 'PrePaint', 'Paint', 'Layerize', 'Commit', 'HitTest', 'ParseHTML', 'MajorGC', 'MinorGC'];

// One measured run wrapped in a CPU profile and a trace, summarised as the
// script functions with the most self time and the rendering phases.
async function profileAction(cdp, action) {
	const events = [];
	let traceDone = null;
	cdp.on('Tracing.dataCollected', params => { events.push(...params.value); });
	cdp.on('Tracing.tracingComplete', () => { if (traceDone) traceDone(); });
	await cdp.send('Profiler.enable');
	await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
	let profile = null;
	const result = await measure(cdp, action, {
		before: async () => {
			await cdp.send('Tracing.start', { categories: 'devtools.timeline,v8', transferMode: 'ReportEvents' });
			await cdp.send('Profiler.start');
		},
		after: async () => {
			profile = (await cdp.send('Profiler.stop')).profile;
			const finished = new Promise(resolve => { traceDone = resolve; });
			await cdp.send('Tracing.end');
			await finished;
		},
	});
	const byId = new Map(profile.nodes.map(node => [node.id, node]));
	const parentOf = new Map();
	for (const node of profile.nodes) for (const child of node.children || []) parentOf.set(child, node.id);
	const self = new Map();
	const gaps = profile.timeDeltas || [];
	const describe = frame => `${frame.functionName || '(anonymous)'}${frame.url ? ` ${path.basename(frame.url)}:${frame.lineNumber + 1}` : ''}`;
	(profile.samples || []).forEach((id, i) => {
		const frame = byId.get(id).callFrame;
		// A browser built-in such as querySelectorAll is named with the
		// script function that called it, which is where a fix would go.
		const caller = !frame.url && byId.get(parentOf.get(id))?.callFrame;
		const key = caller && caller.url ? `${describe(frame)} from ${describe(caller)}` : describe(frame);
		self.set(key, (self.get(key) || 0) + (gaps[i + 1] || 0) / 1000);
	});
	const mainThread = events.find(e => e.name === 'thread_name' && e.args?.name === 'CrRendererMain');
	const phases = {};
	for (const e of events) {
		if (!mainThread || e.pid !== mainThread.pid || e.tid !== mainThread.tid || e.ph !== 'X') continue;
		if (RENDER_PHASES.includes(e.name)) phases[e.name] = (phases[e.name] || 0) + e.dur / 1000;
	}
	return { result, functions: [...self].sort((a, b) => b[1] - a[1]).slice(0, 15), phases };
}

// Event Timing reports nothing under 16 ms, so a fast action reads "<16".
const shown = ms => (ms < 16 ? '<16' : String(Math.round(ms)));

async function main() {
	const options = parseArgs(process.argv.slice(2));
	const actions = options.only ? ACTIONS.filter(a => options.only.includes(a.id)) : ACTIONS;
	if (options.list) {
		for (const a of ACTIONS) console.log(`${a.id.padEnd(16)} ${a.label}`);
		process.exit(0);
	}
	if (!actions.length) throw new Error('No action matches --only; --list names them');
	if (!findBrowsers().length) {
		console.error('No test Chromium or Chrome for Testing build was found; install one (see tests/js/helpers/chromium.js).');
		process.exit(1);
	}
	const audit = buildAudit();
	console.log(`Audit: ${audit.samplePages.length} pages, ${audit.findings.length} findings, ${(JSON.stringify(audit).length / 1e6).toFixed(1)} MB; median of ${options.runs} runs`);
	const { cdp, close } = await launchBrowser({ url: APP_URL, profilePrefix: 'fettle-benchmark-' });
	const figures = {};
	try {
		await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
		await loadAudit(cdp, audit);
		for (const rate of options.rates) {
			await cdp.send('Emulation.setCPUThrottlingRate', { rate });
			if (options.profile) {
				for (const action of actions) {
					const { result, functions, phases } = await profileAction(cdp, action);
					console.log(`\n${action.label} at ${rate}x: ${shown(result.paint)} ms to paint, longest task ${Math.round(result.longest)} ms`);
					console.log(`  browser: ${Object.entries(phases).sort((a, b) => b[1] - a[1]).map(([name, ms]) => `${name} ${ms.toFixed(1)}`).join(', ')}`);
					for (const [name, ms] of functions) if (ms >= 0.5) console.log(`  ${ms.toFixed(1).padStart(7)} ms  ${name}`);
				}
				continue;
			}
			console.log(`\nCPU ${rate}x        input to paint   longest task   blocking`);
			for (const action of actions) {
				const runs = [];
				for (let i = 0; i < options.runs; i += 1) runs.push(await measure(cdp, action));
				const row = {
					paint: median(runs.map(r => r.paint)),
					longest: median(runs.map(r => r.longest)),
					blocked: median(runs.map(r => r.blocked)),
				};
				(figures[action.id] ||= { label: action.label })[`${rate}x`] = row;
				console.log(`  ${action.label.padEnd(30)} ${shown(row.paint).padStart(6)} ms ${String(Math.round(row.longest)).padStart(9)} ms ${String(Math.round(row.blocked)).padStart(7)} ms`);
			}
		}
	} finally {
		close();
	}
	if (options.json) fs.writeFileSync(options.json, `${JSON.stringify(figures, null, '\t')}\n`);
	process.exit(0);
}

module.exports = { ACTIONS, APP_URL, buildAudit, loadAudit, measure, quiet };

if (require.main === module) main().catch(error => { console.error((error && error.stack) || error); process.exit(2); });
