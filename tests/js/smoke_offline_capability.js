// Real-browser proof that the Workbench works with no network.
//
// Run: node tests/js/smoke_offline_capability.js
//
// Acceptance gate:
//   "Core audit/reporting works offline with declared optional exceptions."
//
// The existing browser smokes block the font hosts to stay hermetic, which is
// the opposite of asserting the capability - a page that silently loses its
// typeface passes a hermeticity block just as happily as one that never asked.
// This blocks *every* external origin and then checks that the interface came
// up whole, that the bundled fonts actually loaded, and that nothing was
// requested off-origin in the first place.
//
// Environmental note: needs a local Edge/Chrome/Chromium build. If none is
// installed this fails for environmental reasons, not as a regression.
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { evaluate, fileUrl, findBrowsers, launchBrowser, markDocument, setViewport, waitForNewDocument, waitForReady } = require('./helpers/chromium');
const { stripJsComments } = require('./helpers/source-text');
const { openSettingsPageScript } = require('./helpers/settings-pages');

const ROOT = path.join(__dirname, '..', '..');
const APP_URL = fileUrl(path.join(ROOT, 'index.html'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log('  OK ' + label);
	} else {
		console.error('  FAIL ' + label + (detail ? `\n       ${detail}` : ''));
		failures++;
	}
}

// --- Static: the shell declares no remote resource ---------------------------

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const remoteRefs = [...indexHtml.matchAll(/(?:src|href)\s*=\s*"(https?:\/\/[^"]+)"/g)].map(m => m[1]);
check('the application shell requests nothing remote', remoteRefs.length === 0, remoteRefs.join('\n       '));

const fontsCss = fs.readFileSync(path.join(ROOT, 'fonts', 'fonts.css'), 'utf8');
check('the bundled font stylesheet points only at local files',
	!/url\(\s*['"]?https?:/i.test(fontsCss));

const fontFiles = [...fontsCss.matchAll(/url\(([^)]+)\)/g)].map(m => m[1].replace(/['"]/g, ''));
check('the font stylesheet declares font files', fontFiles.length > 0);
const missingFonts = fontFiles.filter(name => !fs.existsSync(path.join(ROOT, 'fonts', name)));
check('every declared font file is present', missingFonts.length === 0, missingFonts.join(', '));

// The SIL Open Font License requires the licence to travel with the fonts.
['OFL-atkinsonhyperlegiblenext.txt', 'OFL-dmsans.txt', 'OFL-jetbrainsmono.txt'].forEach(name => {
	const file = path.join(ROOT, 'fonts', name);
	check(`the ${name} licence ships with the fonts`,
		fs.existsSync(file) && /SIL OPEN FONT LICENSE/i.test(fs.readFileSync(file, 'utf8')));
});

// fonts/fonts.sha256 pins the reviewed bytes of every font, licence text and
// fonts.css. A file that changed without the manifest is a substitution,
// whichever copy it landed in, and both copies ship in a package.
const pinned = new Map();
fs.readFileSync(path.join(ROOT, 'fonts', 'fonts.sha256'), 'utf8').split('\n').forEach(line => {
	const match = line.trim().match(/^([0-9a-f]{64})\s+(\S.*)$/);
	if (match) pinned.set(match[2].trim(), match[1]);
});
const isPinnable = name => /\.woff2$/.test(name) || /^OFL-.*\.txt$/.test(name) || name === 'fonts.css';
const unpinned = fs.readdirSync(path.join(ROOT, 'fonts')).filter(isPinnable).filter(name => !pinned.has(name));
check('every font, licence text and fonts.css in fonts/ is listed in fonts.sha256', unpinned.length === 0, unpinned.join(', '));
const crypto = require('crypto');
const fontCopies = ['fonts', path.join('extension', 'fonts')];
fontCopies.forEach(dir => {
	const names = dir === 'fonts' ? [...pinned.keys()] : fs.readdirSync(path.join(ROOT, dir)).filter(isPinnable);
	const mismatched = names.filter(name => {
		const file = path.join(ROOT, dir, name);
		if (!pinned.has(name) || !fs.existsSync(file)) return true;
		return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== pinned.get(name);
	});
	check(`every file in ${dir.split(path.sep).join('/')}/ matches its fonts.sha256 digest`, names.length > 0 && mismatched.length === 0,
		mismatched.length ? `missing, unlisted or changed: ${mismatched.join(', ')}` : 'no files listed');
});

// --- Declared exceptions must match the code --------------------------------

const matrix = fs.readFileSync(path.join(ROOT, 'docs', 'OFFLINE_CAPABILITY.md'), 'utf8');
const workbenchSource = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

// Every non-local host the Workbench actually contacts at runtime has to be
// named in the matrix, so a new dependency cannot be added silently.
const fetchedHosts = [...workbenchSource.matchAll(/fetch\(\s*[`'"]https?:\/\/([A-Za-z0-9.-]+)/g)].map(m => m[1]);
const undeclared = [...new Set(fetchedHosts)].filter(host => !matrix.includes(host));
check('every host the Workbench contacts is declared in the capability matrix',
	undeclared.length === 0,
	undeclared.join(', '));
check('the matrix records at least one exception rather than claiming none',
	/postcodes\.io/.test(matrix));

// The host regular expression above only sees a literal address. A service
// address the auditor types is a variable, so it would pass that check while
// the Workbench contacted an undeclared host. Four assertions close that gap.

// 1. One caller. Only the function VARIABLE_FETCHES names calls fetch with
//    anything other than a literal address: the Word generator carries its
//    template as a script and fetches nothing. fettle-ai.js, the one module
//    whose address the auditor supplies, calls no global fetch at all — it
//    takes one by injection, which is also what makes every path testable
//    in Node.
const APP_SCRIPTS = (() => {
	const stripped = indexHtml.replace(/<!--[\s\S]*?-->/g, '');
	return [...stripped.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/g)].map(match => match[1]);
})();
// script.js hands the AI client one fetch, in aiRequestFetch, which refuses a
// request made under settings that have since changed. The matrix declares it
// under "AI assistance".
const VARIABLE_FETCHES = ['app/script.js aiRequestFetch'];
const variableFetches = APP_SCRIPTS.flatMap(file => {
	const source = stripJsComments(fs.readFileSync(path.join(ROOT, file), 'utf8'));
	return [...source.matchAll(/\bfetch\(\s*([^\s,)]+)/g)].filter(match => !/^['"`]/.test(match[1])).map(match => {
		const named = [...source.slice(0, match.index).matchAll(/^(?:async )?function (\w+)/gm)].pop();
		return `${file} ${named ? named[1] : ''}`.trim();
	});
});
check('only the declared functions build a request address at runtime',
	JSON.stringify(variableFetches) === JSON.stringify(VARIABLE_FETCHES),
	variableFetches.join(', '));

// 2. No default endpoint. Nothing configured means nothing callable.
const aiClientSource = fs.readFileSync(path.join(ROOT, 'app', 'fettle-ai.js'), 'utf8');
const aiClientCode = stripJsComments(aiClientSource);
check('the shared AI client builds in no service address at all',
	!/https?:\/\//.test(aiClientCode));
check('the shared AI client reaches for no global fetch of its own',
	!/\bfetch\(/.test(aiClientCode));
const generateSource = stripJsComments(fs.readFileSync(path.join(ROOT, 'app', 'workbench-generate.js'), 'utf8'));
check('the in-browser generator names no address and fetches nothing',
	!/https?:\/\//.test(generateSource) && !/\bfetch\(/.test(generateSource));

// 3. Declared. The matrix names the AI exception, as it names postcodes.io.
check('the matrix says the WCAG text for the Testing coach is bundled and loaded from the files beside the page',
	/vendor\/wcag-sources\.js/.test(matrix));
check('the matrix declares the AI exception and where the key is held',
	/sessionStorage/.test(matrix) && /aiConfig/.test(matrix));

// Injected fetch. Both checks above look for a call named fetch, so a module
// that is handed the page's own fetch calls it under another name and
// neither sees it. Every app script that hands the page's fetch on, or reads
// it from the global object, is one the matrix declares under its own
// exception heading.
const INJECTED_FETCH_EXCEPTIONS = {
	'app/fettle-ai.js': '### AI assistance',
	'app/workbench-team-pack.js': '### Publisher key file',
};
const fetchHandlers = APP_SCRIPTS.filter(file => {
	const source = stripJsComments(fs.readFileSync(path.join(ROOT, file), 'utf8'));
	return /\.fetch\.bind\(|\bglobalThis\.fetch\b|:\s*(?:window|self|globalThis)\.fetch\b/.test(source);
});
const undeclaredHandlers = fetchHandlers.filter(file => !Object.prototype.hasOwnProperty.call(INJECTED_FETCH_EXCEPTIONS, file));
check('every app script that hands the page\'s fetch to a module is a declared exception',
	fetchHandlers.length > 0 && undeclaredHandlers.length === 0, undeclaredHandlers.join(', '));
const missingHeadings = fetchHandlers
	.filter(file => INJECTED_FETCH_EXCEPTIONS[file] && !matrix.includes(INJECTED_FETCH_EXCEPTIONS[file]))
	.map(file => `${file}: ${INJECTED_FETCH_EXCEPTIONS[file]}`);
check('the matrix has the exception heading for each script that hands on the page\'s fetch',
	missingHeadings.length === 0, missingHeadings.join(', '));

// The key file's path is a constant the verifier joins to the publisher's
// domain, so the address never appears as a literal the host check reads.
const keyFilePath = (/const KEY_FILE_PATH = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'app', 'workbench-team-bundle.js'), 'utf8')) || [])[1];
check('the matrix names the path of the publisher key file the verifier requests',
	!!keyFilePath && matrix.includes(keyFilePath), keyFilePath || 'KEY_FILE_PATH not found');

if (!findBrowsers().length) {
	console.error('  FAIL No test Chromium or Chrome for Testing build found (environmental, not a product regression)');
	process.exit(1);
}

// --- Real browser, every external origin blocked -----------------------------

(async () => {
	console.log('Offline capability proof');

	const { cdp, close } = await launchBrowser({ url: APP_URL, profilePrefix: 'fettle-offline-' });
	try {
		// Block everything that is not the local file. The helper already blocks
		// the font hosts; this is deliberately total.
		await cdp.send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });

		const attempted = [];
		await cdp.send('Network.enable');
		cdp.ws.addEventListener('message', event => {
			const message = JSON.parse(event.data);
			if (message.method === 'Network.requestWillBeSent') {
				const url = message.params?.request?.url || '';
				if (/^https?:|^wss?:/i.test(url)) attempted.push(url);
			}
		});

		await setViewport(cdp, { cssWidth: 1280, zoom: 1 });
		await markDocument(cdp);
		await cdp.send('Page.navigate', { url: APP_URL });
		await waitForNewDocument(cdp, `document.readyState === 'complete' && !!document.querySelector('#tools-btn')
			&& !!document.getElementById('project-title')`);
		await evaluate(cdp, `document.getElementById('expand-all-btn')?.click(); true`);
		await waitForReady(cdp, `document.querySelectorAll('.checklist-item').length > 50
			&& !!document.querySelector('#tools-btn')?.getClientRects().length
			&& document.querySelectorAll('.mode-tab').length >= 2`, 15000, 'the offline checklist and header');

		const state = await evaluate(cdp, `(() => {
			const body = getComputedStyle(document.body);
			return {
				checklistItems: document.querySelectorAll('.checklist-item').length,
				headerVisible: !!document.querySelector('#tools-btn')?.getClientRects().length,
				modeTabs: document.querySelectorAll('.mode-tab').length,
				fontFamily: body.fontFamily,
				bodyText: (document.body.textContent || '').replace(/\\s+/g, ' ').trim().length,
			};
		})()`);

		check('the interface renders with no network', state.headerVisible && state.modeTabs >= 2,
			JSON.stringify(state));
		check('the checklist is built with no network', state.checklistItems > 50,
			`${state.checklistItems} checklist items`);
		check('the page has its content with no network', state.bodyText > 2000,
			`${state.bodyText} characters`);

		// document.fonts is the honest test: it reports what the engine actually
		// loaded, not what the stylesheet asked for.
		const fontsLoaded = await evaluate(cdp, `(async () => {
			await document.fonts.ready;
			const loaded = [];
			document.fonts.forEach(face => { if (face.status === 'loaded') loaded.push(face.family); });
			return { loaded: [...new Set(loaded)], size: document.fonts.size };
		})()`);
		check('the bundled fonts load with no network',
			fontsLoaded.loaded.includes('Atkinson Hyperlegible Next'),
			JSON.stringify(fontsLoaded));
		check('the body actually renders in the bundled face',
			/Atkinson Hyperlegible Next/.test(state.fontFamily), state.fontFamily);

		// The Word report is offered from this file:// copy, and its dialog
		// opens with every remote origin blocked.
		const generate = await evaluate(cdp, `(async () => {
			const entry = document.getElementById('generate-report-btn');
			if (!entry) return { entry: false };
			entry.click();
			for (let i = 0; i < 50 && !document.querySelector('.generate-report-overlay'); i++) await new Promise(r => setTimeout(r, 20));
			const overlay = document.querySelector('.generate-report-overlay');
			const result = { entry: true, dialog: !!overlay, primary: overlay ? overlay.querySelector('[data-act="generate"]')?.textContent : '', expected: window.WorkbenchGenerate.COPY.generateLabel };
			overlay?.querySelector('[data-act="close"]')?.click();
			return result;
		})()`);
		check('the Word report is offered from a file:// copy with no network',
			generate.entry && generate.dialog && !!generate.expected && generate.primary === generate.expected, JSON.stringify(generate));

		// 4. Runtime. With nothing configured, the AI settings dialog opens,
		//    renders its whole feature table and contacts nothing.
		await evaluate(cdp, openSettingsPageScript('ai'));
		await waitForReady(cdp, `!!document.querySelector('.ai-settings-overlay .ai-info')?.textContent
			&& !!document.querySelector('.ai-settings-overlay .ai-feature-toggle')`, 15000, 'the offline AI settings and feature list');
		const aiPanel = await evaluate(cdp, `(() => {
			const overlay = document.querySelector('.ai-settings-overlay');
			return {
				opened: !!overlay,
				explained: overlay ? !!overlay.querySelector('.ai-info') && !overlay.querySelector('.ai-connected') : null,
				features: overlay ? overlay.querySelectorAll('.ai-feature-toggle').length : 0,
				enabled: overlay ? !!overlay.querySelector('.ai-feature-toggle:checked:not(:disabled)') : null,
			};
		})()`);
		check('the AI settings dialog opens with no network', aiPanel.opened && aiPanel.features > 0,
			JSON.stringify(aiPanel));
		check('with nothing configured the page says what AI help is, with every feature off',
			aiPanel.explained === true && aiPanel.enabled === false,
			JSON.stringify(aiPanel));

		// 5. Runtime. The bundled WCAG sources are not in the page until they
		//    are asked for, then load from the file beside it with every
		//    remote origin blocked, and passages are chosen on the machine.
		const sources = await evaluate(cdp, `(async () => {
			const result = {
				loadedWithPage: typeof window.WcagSources !== 'undefined',
				scriptsWithPage: document.querySelectorAll('script[data-fettle-wcag-sources]').length,
			};
			try {
				const snapshot = await WorkbenchWcagRetrieval.loadSnapshot(window);
				const found = WorkbenchWcagRetrieval.retrieve(snapshot, { criteria: ['1.4.3'], query: 'the logo text is faint' });
				result.passages = snapshot.passages.length;
				result.first = found.passages.length ? found.passages[0].id : '';
				result.src = document.querySelector('script[data-fettle-wcag-sources]').src;
			} catch (error) {
				result.error = String(error && error.message);
			}
			return result;
		})()`);
		check('the bundled WCAG sources are not loaded with the page',
			sources.loadedWithPage === false && sources.scriptsWithPage === 0, JSON.stringify(sources));
		check('asked for, the bundled WCAG sources load from the local file with no network',
			!sources.error && sources.passages > 100 && /^file:/.test(sources.src || ''), JSON.stringify(sources));
		check('passages are chosen for a check on the machine, the normative text of its criterion first',
			sources.first === 'wcag22/1.4.3/sc', JSON.stringify(sources));

		check('no request to a remote origin was attempted',
			attempted.length === 0,
			[...new Set(attempted)].slice(0, 10).join('\n       '));
	} finally {
		close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll offline capability checks passed');
	process.exit(failures ? 1 : 0);
})();
