/* why-test: security – a capture shoots whichever tab is in front of the
   window, so a tab switched to during a scan must never become another
   page's evidence. Pins that the one capture choke point refuses a picture
   unless the scanned tab is in front both before and after it, and that
   every caller names the tab it means. */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..');
const { functionSource, stripJsComments } = require(path.join(REPO, 'tests', 'js', 'helpers', 'source-text.js'));
const ScannerContent = require(path.join(ROOT, 'shared', 'copy.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`  ok   ${label}`);
	else { failures += 1; console.error(`  FAIL ${label}${detail ? ` (${detail})` : ''}`); }
}

const workerText = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');

function makeWorld() {
	const world = { active: 1, shots: 0, onShot: null, messages: [] };
	const context = vm.createContext({
		ScannerContent,
		Error,
		Promise,
		setTimeout,
		Number,
		Date,
		CAPTURE_INTERVAL_MS: 0,
		lastCaptureAt: 0,
		getCardTabId: async () => null,
		sendToTab: async () => ({ ok: true }),
		sendToFrame: async (tabId, frameId, message) => { world.messages.push(message.type); return { ok: true }; },
		chrome: {
			tabs: {
				query: async () => [{ id: world.active, windowId: 7 }],
				captureVisibleTab: async () => {
					world.shots += 1;
					if (world.onShot) world.onShot();
					return `data:image/png;base64,TAB${world.active}`;
				},
			},
		},
	});
	const source = [
		'let captureQueue = Promise.resolve();',
		functionSource('codedError', 'scanner-worker'),
		functionSource('capturedTabId', 'scanner-worker'),
		functionSource('throttledCapture', 'scanner-worker'),
	].join('\n');
	vm.runInContext(source, context, { filename: 'service-worker.js (capture)' });
	return { world, context };
}

(async () => {
	const tab = { id: 1, windowId: 7, url: 'https://example.invalid/' };

	{
		const { world, context } = makeWorld();
		const shot = await context.throttledCapture(tab);
		check('the scanned tab in front throughout gives its picture', shot === 'data:image/png;base64,TAB1' && world.shots === 1, String(shot));
		check('an evidence capture conceals and reveals the recording bar',
			world.messages.join(',') === 'helper:bar-conceal,helper:bar-reveal');
		world.messages.length = 0;
		await context.throttledCapture(tab, { preservePageUi: true });
		check('a focus picture leaves the recording bar visible', world.shots === 2 && world.messages.length === 0);
	}

	{
		const { world, context } = makeWorld();
		world.active = 2;
		let refused = null;
		try { await context.throttledCapture(tab); } catch (err) { refused = err; }
		check('another tab in front before the capture refuses it', refused && refused.code === 'screenshot-tab-changed', refused && refused.message);
		check('and takes no picture at all', world.shots === 0);
	}

	{
		const { world, context } = makeWorld();
		world.onShot = () => { world.active = 2; };
		let refused = null;
		let shot = null;
		try { shot = await context.throttledCapture(tab); } catch (err) { refused = err; }
		check('a tab switch during the capture throws the picture away', refused && refused.code === 'screenshot-tab-changed' && shot === null, refused ? refused.message : String(shot));
	}

	{
		const { context } = makeWorld();
		let refused = null;
		try { await context.throttledCapture(7); } catch (err) { refused = err; }
		check('a capture that names no tab is refused', !!refused);
	}

	const code = stripJsComments(workerText);
	const calls = code.match(/throttledCapture\(([^,)]*)/g) || [];
	const bad = calls.filter(call => call.slice('throttledCapture('.length).trim() !== 'tab');
	check('every capture in the worker names the tab it means', calls.length > 5 && bad.length === 0, bad.join('; '));

	let sentence = '';
	try { sentence = ScannerContent.text('error.screenshotTabChanged'); } catch (err) { sentence = ''; }
	check('the refusal has its own sentence', sentence.length > 0);

	console.log(failures ? `\nFAILED (${failures})` : '\nAll capture tab guard rules passed');
	process.exit(failures ? 1 : 0);
})();
