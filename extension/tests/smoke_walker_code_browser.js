'use strict';

/* Real-browser smoke for the walker's code-only view.
   Run with: node extension/tests/smoke_walker_code_browser.js

   The jsdom smokes (smoke_injected_surfaces.js, smoke_panel_views.js) drive
   the real content script and the real panel, but they stub every rectangle:
   the partition between "the walker can visit this" and "this is in the code
   only" is decided by getBoundingClientRect and getClientRects, so in jsdom it
   is decided by the fixture. Layout stubs are stubs. What needs a real engine:

   - the partition itself. A display: none image and an image behind the hidden
     attribute really do fall out of the walker's half, the rendered ones
     really do stay in it, and the two halves really do add up to everything
     the detector found — no instance counted twice, none lost.
   - what the detector can reach. An <img> inside a <template> is in neither
     half, because template content is a separate document fragment that
     document.querySelectorAll never walks.
   - the capture. A code-only instance has no box to point at, so the evidence
     is the annotation card the page pins with the markup on it. Only a real
     engine paints that card, gives it a non-zero rectangle, and lets the crop
     be measured against the viewport it came out of.
   - the injection rule. Page-controlled markup reaches the card as text and is
     never parsed into elements — proved here against a real HTML parser.

   Standalone, no test framework — asserts and exits explicitly, matching the
   root project's smoke convention. Needs a local Chromium-family browser that
   can load an unpacked extension (see AGENTS.md, Verification); it reports a
   SKIP rather than a failure when the browser ignores --load-extension,
   exactly as smoke_card_browser.js does. Every fixture is synthetic. */

process.on('uncaughtException', e => { console.error('UNCAUGHT:', (e && e.stack) || e); process.exit(2); });

const http = require('http');
const path = require('path');
const { evaluate, launchBrowser, setViewport, settle, waitForWorkerReady } = require('../../tests/js/helpers/chromium.js');
const { missingExtension } = require('./helpers/browser-smoke.js');

const EXTENSION_DIR = path.join(__dirname, '..');
const OVERLAY_ID = '__a11y-scanner-overlay';
const OUTLINE_ID = '__a11y-scanner-walker-outline';
const VIEWPORT = { width: 900, height: 700 };

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

// ---- Fixture page ------------------------------------------------------

/* Four images the detector finds, in two known halves, plus one it cannot
   reach at all. The icon pair is the same shape one type over, so the
   partition is proved on more than a single detector. Nothing here is taken
   from a real site. */
const IMG = `data:image/svg+xml;base64,${Buffer.from(
	'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#446688"/></svg>'
).toString('base64')}`;
const GLYPH = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect width="16" height="16" fill="currentColor"/></svg>';

const PAGE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Walker code fixture</title>
<style>
	body { font-family: Arial, Helvetica, sans-serif; margin: 0; padding: 16px; }
	.off { display: none; }
</style></head>
<body>
	<main>
		<h1>Walker code fixture</h1>
		<img id="shown-one" src="${IMG}" width="120" height="80" alt="A specimen photograph">
		<img id="shown-two" src="${IMG}" width="120" height="80" alt="A second specimen photograph">
		<div class="off"><img id="code-display-none" src="${IMG}" width="120" height="80" alt="A specimen diagram in a hidden block"></div>
		<div hidden><img id="code-hidden-attribute" src="${IMG}" width="120" height="80" alt="A specimen diagram behind the hidden attribute"></div>
		<button id="shown-icon" type="button" aria-label="Specimen action">${GLYPH}</button>
		<button id="code-icon" class="off" type="button" aria-label="Specimen hidden action">${GLYPH}</button>
		<template id="specimen-template"><img src="${IMG}" width="120" height="80" alt="A specimen photograph inside a template"></template>
	</main>
</body></html>`;

function startServer() {
	const server = http.createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(PAGE);
	});
	return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---- Driving the extension --------------------------------------------

/* Every tab message goes through the worker's own ensureContentScript and
   sendToTab, so what is measured is the content script as a real render puts
   it on a real page. */
async function toTab(sw, tabId, message) {
	const raw = await evaluate(sw, `(async () => {
		try {
			await ensureContentScript(${tabId});
			const response = await sendToTab(${tabId}, ${JSON.stringify(message)});
			return JSON.stringify({ ok: true, response });
		} catch (err) {
			return JSON.stringify({ ok: false, error: String(err && err.message || err) });
		}
	})()`);
	const parsed = JSON.parse(raw);
	if (!parsed.ok) throw new Error(`${message.type}: ${parsed.error}`);
	return parsed.response;
}

// ---- Run ---------------------------------------------------------------

(async () => {
	console.log('The walker\'s code-only view, real Chromium, real extension');

	const server = await startServer();
	const base = `http://127.0.0.1:${server.address().port}/`;

	let browser;
	try {
		browser = await launchBrowser({
			url: 'about:blank',
			profilePrefix: 'fettle-walker-code-',
			extraArgs: [
				`--disable-extensions-except=${EXTENSION_DIR}`,
				`--load-extension=${EXTENSION_DIR}`,
			],
		});
	} catch (e) {
		console.error(`FAIL: ${e.message}`);
		server.close();
		process.exit(1);
	}

	try {
		const swTarget = await browser.waitForTarget(
			t => t.type === 'service_worker' && t.url.includes('background/service-worker.js'), 90000);
		if (!swTarget) {
			const missing = await missingExtension(browser, EXTENSION_DIR);
			if (missing.skip) {
				console.log(`SKIP: ${missing.message}`);
				await browser.close();
				server.close();
				process.exit(0);
			}
			throw new Error(missing.message);
		}
		const sw = browser.attach(swTarget);
		await sw.send('Runtime.enable');
		await waitForWorkerReady(sw, `typeof chrome === 'object' && !!chrome.storage && typeof getSession === 'function'`);

		await setViewport(browser.cdp, { cssWidth: VIEWPORT.width, cssHeight: VIEWPORT.height });
		await browser.cdp.send('Page.navigate', { url: base });
		await new Promise(resolve => setTimeout(resolve, 800));
		await browser.cdp.send('Page.bringToFront');
		await settle(browser.cdp);

		const tabId = await evaluate(sw, `(async () => {
			const tabs = await chrome.tabs.query({});
			const tab = tabs.find(t => (t.url || '').startsWith(${JSON.stringify(base)}));
			return tab ? tab.id : 0;
		})()`);
		check('the fixture page is a tab the worker can see', !!tabId, `tab id ${tabId}`);
		if (!tabId) throw new Error('the fixture page never became a visible tab');

		// ---- The partition, against real layout ----------------------------

		const detected = await evaluate(browser.cdp, `(() => ({
			images: document.querySelectorAll('img').length,
			templateImages: document.getElementById('specimen-template').content.querySelectorAll('img').length,
			rendered: Array.from(document.querySelectorAll('img')).filter(el => el.getClientRects().length > 0).length,
		}))()`);
		check('the fixture really renders two of its images and hides two',
			detected.images === 4 && detected.rendered === 2,
			JSON.stringify(detected));

		const counted = await toTab(sw, tabId, { type: 'walker:counts', typeIds: ['images', 'icons'] });
		check('the walker counts only the instances a real engine gives a box',
			!!counted && counted.ok === true && counted.counts.images === 2 && counted.counts.icons === 1,
			JSON.stringify(counted && counted.counts));
		check('the code-only remainder is the rest of the same detector run',
			!!counted && !!counted.codeOnly && counted.codeOnly.images === 2 && counted.codeOnly.icons === 1,
			JSON.stringify(counted && counted.codeOnly));
		check('the two halves add up to everything the detector found – nothing counted twice, nothing lost',
			!!counted && counted.counts.images + counted.codeOnly.images === detected.images);
		// The boundary of the detector itself, worth stating: template content
		// is a separate document fragment, so it is in neither half.
		check('the fixture holds an image inside a template', detected.templateImages === 1);
		check('an image inside a template is in neither half of the partition',
			!!counted && counted.counts.images + counted.codeOnly.images === detected.images
			&& detected.images + detected.templateImages === 5);

		const listed = await toTab(sw, tabId, { type: 'walker:code-instances', typeIds: ['images'] });
		const entry = listed && listed.instances && listed.instances.images;
		check('the listing reports both code-only images',
			!!entry && entry.total === 2 && entry.items.length === 2);
		const html = entry ? entry.items.map(item => item.html).join('\n') : '';
		check('the listing carries the hidden markup and not the rendered markup',
			/id="code-display-none"/.test(html) && /id="code-hidden-attribute"/.test(html)
			&& !/id="shown-one"/.test(html) && !/id="shown-two"/.test(html),
			html.slice(0, 200));
		// The caption is evidence-grade context, not a lookup key — but it has
		// to be a selector a real engine accepts.
		const captionsResolve = await evaluate(browser.cdp, `(() => {
			const targets = ${JSON.stringify(entry ? entry.items.map(item => item.target) : [])};
			return targets.every(t => { try { return document.querySelectorAll(t).length > 0; } catch (e) { return false; } });
		})()`);
		check('each caption is a selector the page accepts', captionsResolve === true,
			entry ? entry.items.map(item => item.target).join(' | ') : '');

		// The cap is applied in the page, before anything escapes the snippet.
		await evaluate(browser.cdp, `document.getElementById('code-display-none').setAttribute('alt', 'A specimen diagram ' + 'x'.repeat(400));`);
		const capped = await toTab(sw, tabId, { type: 'walker:code-instances', typeIds: ['images'] });
		check('a long snippet is capped at 300 characters in the page',
			capped.instances.images.items[0].html.length === 300,
			String(capped.instances.images.items[0].html.length));
		await evaluate(browser.cdp, `document.getElementById('code-display-none').setAttribute('alt', 'A specimen diagram in a hidden block');`);
		const restored = await toTab(sw, tabId, { type: 'walker:code-instances', typeIds: ['images'] });

		// ---- The pinned code card ------------------------------------------

		// The walker's outline marks where the walker is and must never reach
		// evidence, so the code card clears it before it draws.
		await toTab(sw, tabId, { type: 'walker:move', payload: { typeId: 'images', index: 0 } });
		check('the walker outlined a rendered instance',
			await evaluate(browser.cdp, `!!document.getElementById(${JSON.stringify(OUTLINE_ID)})`));

		const drawn = await toTab(sw, tabId, {
			type: 'walker:code-card',
			payload: { typeId: 'images', index: 0, description: 'In the page code only – not rendered on this page.' },
		});
		check('a code-only instance reports a real rectangle for the crop',
			!!drawn && drawn.ok === true && drawn.pageLevel === true
			&& drawn.rect.width > 40 && drawn.rect.height > 20,
			JSON.stringify(drawn && drawn.rect));
		check('the card is inside the viewport it will be captured from',
			!!drawn && drawn.rect.x >= 0 && drawn.rect.y >= 0
			&& drawn.rect.x + drawn.rect.width <= VIEWPORT.width
			&& drawn.rect.y + drawn.rect.height <= VIEWPORT.height,
			JSON.stringify(drawn && drawn.rect));
		check('drawing the code card takes the walker outline off the page first',
			await evaluate(browser.cdp, `!document.getElementById(${JSON.stringify(OUTLINE_ID)})`));

		const onCard = await evaluate(browser.cdp, `(() => {
			const overlays = document.querySelectorAll(${JSON.stringify(`#${OVERLAY_ID}`)});
			const card = overlays.length === 1 ? overlays[0].firstElementChild : null;
			const code = card ? card.querySelector('code') : null;
			return {
				overlays: overlays.length,
				description: card && card.firstElementChild ? card.firstElementChild.textContent : '',
				snippet: code ? code.textContent : '',
				elementsInsideTheSnippet: code ? code.querySelectorAll('*').length : -1,
				chips: card ? card.querySelectorAll('span').length : -1,
			};
		})()`);
		check('the code card is the only Scanner overlay on the page', onCard.overlays === 1);
		const codeOnlyDescription = await evaluate(sw, 'CODE_ONLY_CARD_DESCRIPTION');
		check('the code card states what the auditor is looking at',
			typeof codeOnlyDescription === 'string' && codeOnlyDescription.length > 0 && onCard.description === codeOnlyDescription, onCard.description);
		check('the card carries exactly the markup the panel listed for that instance',
			onCard.snippet === restored.instances.images.items[0].html,
			onCard.snippet.slice(0, 160));
		// The one hard rule of the feature, against a real HTML parser: the
		// markup arrives as text and nothing in it ever became an element.
		check('page markup reaches the card as text and is never parsed into it',
			onCard.elementsInsideTheSnippet === 0, String(onCard.elementsInsideTheSnippet));
		// A code-only capture card carries no criterion tags: the card
		// records what is in the page, and the auditor judges.
		check('a code-only capture card carries no criterion tags', onCard.chips === 0, String(onCard.chips));

		const stale = await toTab(sw, tabId, { type: 'walker:code-card', payload: { typeId: 'images', index: 9 } });
		check('an index the page no longer has is refused as stale',
			!!stale && stale.ok === false && stale.stale === true
			&& typeof stale.error === 'string' && stale.error.length > 0,
			JSON.stringify(stale));

		await toTab(sw, tabId, { type: 'scanner:clear-overlay' });
		check('clearing the overlay takes the code card with it',
			await evaluate(browser.cdp, `!document.getElementById(${JSON.stringify(OVERLAY_ID)})`));

		// ---- The capture, end to end ---------------------------------------

		/* The whole route the panel's per-instance button drives: draw the
		   card, shoot the tab, crop to the card, compress, attach to the
		   current check's answer, take the card back down. */
		const captureRaw = await evaluate(sw, `(async () => {
			try {
				const session = await getSession();
				const plan = ScannerGuided.buildGuidedPlan(session);
				const index = plan.findIndex(step => ScannerGuided.stepType(step) === 'check' && step.questionId
					&& ScannerGuided.walkerTypesForQuestion(step.questionId).some(t => t.id === 'images'));
				if (index < 0) return JSON.stringify({ ok: false, error: 'no image-tied check in the guided plan' });
				ScannerGuided.setPlanIndex(session.guided, index);
				await setSession(session);
				const questionId = plan[index].questionId;
				const result = await guidedCaptureEvidence({ codeInstance: { typeId: 'images', index: 0 } });
				const after = await getSession();
				const answer = (after.guided.answers || {})[questionId] || {};
				const image = String(answer.image || '');
				let bitmap = null;
				if (image) {
					const decoded = await createImageBitmap(await (await fetch(image)).blob());
					bitmap = { width: decoded.width, height: decoded.height };
					decoded.close();
				}
				const staleResult = await guidedCaptureEvidence({ codeInstance: { typeId: 'images', index: 9 } });
				return JSON.stringify({
					ok: true, questionId, result, staleResult, bitmap,
					prefix: image.slice(0, 16), length: image.length, value: answer.value || '',
					undoable: !!(after.guided.lastAction && after.guided.lastAction.kind === 'capture'),
				});
			} catch (err) {
				return JSON.stringify({ ok: false, error: String(err && err.message || err) });
			}
		})()`);
		const capture = JSON.parse(captureRaw);
		check('the capture route ran', capture.ok === true, capture.error);
		if (capture.ok) {
			check('a code-only capture attaches evidence to the current check',
				capture.result.ok === true && capture.result.action === 'capture',
				JSON.stringify(capture.result));
			check('the evidence is a compressed image on the answer',
				capture.prefix.indexOf('data:image/') === 0 && capture.length > 1000,
				`${capture.prefix} (${capture.length} bytes)`);
			check('the shot is cropped to the card, not the whole viewport',
				!!capture.bitmap && capture.bitmap.width > 40 && capture.bitmap.width < VIEWPORT.width,
				JSON.stringify(capture.bitmap));
			// Honesty: evidence is attached, the verdict is still the
			// auditor's, and the one existing undo level covers it.
			check('capturing evidence answers nothing on the auditor\'s behalf', capture.value === '', capture.value);
			check('the capture is undoable through the action already recorded', capture.undoable === true);
			check('an instance that has gone is refused through the capture route too',
				capture.staleResult.ok === false && capture.staleResult.stale === true,
				JSON.stringify(capture.staleResult));
		}
		check('the capture leaves nothing of the Scanner on the page',
			await evaluate(browser.cdp, `!document.getElementById(${JSON.stringify(OVERLAY_ID)}) && !document.getElementById(${JSON.stringify(OUTLINE_ID)})`));
	} catch (e) {
		failures += 1;
		console.error(`FAIL: ${(e && e.stack) || e}`);
	} finally {
		await browser.close();
		server.close();
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nWalker code-only browser checks passed');
	process.exit(failures ? 1 : 0);
})();
