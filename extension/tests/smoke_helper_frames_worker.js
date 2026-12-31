'use strict';

/* Focused smoke for the service worker's half of the multi-frame manual
   helpers: the per-frame injection guard, frame-addressed helper messaging,
   the cross-frame relay routes, and the read-only recorder status the panel
   restores from.

   The service worker cannot be loaded in Node (it needs chrome.* and
   importScripts), so these are source-shape assertions in the style of
   smoke_recording_scan.js. Whether Chrome actually injects into a real
   cross-origin frame, and whether the relay routes carry a recording in the
   order the keyboard took it, is proved end to end against an unpacked
   extension in smoke_tab_recorder_browser.js.

   Run: node extension/tests/smoke_helper_frames_worker.js */

const fs = require('fs');
const path = require('path');
const { functionSource } = require('../../tests/js/helpers/source-text.js');

let failures = 0;
function check(message, condition) {
	if (condition) console.log(`PASS: ${message}`);
	else { console.error(`FAIL: ${message}`); failures += 1; }
}

const ROOT = path.join(__dirname, '..');
const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
const panel = fs.readFileSync(path.join(ROOT, 'sidepanel', 'sidepanel.js'), 'utf8');

// ---- The injection guard is per frame, not a tab-wide race ----

const ensureHelper = functionSource('ensureHelperScript', 'scanner-worker');
check('ensureHelperScript is found in the worker', ensureHelper.length > 200);
check('the helper is injected into every frame, not just the top one',
	/target: \{ tabId, allFrames: true \}/.test(ensureHelper));
check('the guard probes each frame for the helper instead of pinging the tab',
	/window\.__a11yScannerHelpersLoaded/.test(ensureHelper)
	&& !/helper:ping/.test(ensureHelper));
check('no helper:ping guard is left anywhere in the worker',
	!/type: 'helper:ping'/.test(worker));
check('a frame that already has the helper is skipped, and only that frame',
	/if \(probe\.result\) continue;/.test(ensureHelper));
check('frames are injected one at a time so a refused frame cannot stop the rest',
	/frameIds: \[probe\.frameId\]/.test(ensureHelper));
check('a subframe that refuses injection degrades quietly',
	/if \(probe\.frameId === 0\) throw err;/.test(ensureHelper));
check('a page whose frames cannot be probed still gets the top frame',
	/helperFrameIds\.set\(tabId, \[0\]\);/.test(ensureHelper));
check('the frames carrying the helper are remembered for addressing them',
	/helperFrameIds\.set\(tabId, frameIds\);/.test(ensureHelper)
	&& /chrome\.tabs\.onRemoved\.addListener\(tabId => \{ helperFrameIds\.delete\(tabId\); \}\);/.test(worker));

// ---- Helper commands are addressed to named frames ----

check('the worker can address one named frame',
	/function sendToFrame\(tabId, frameId, message\) \{\s*return chrome\.tabs\.sendMessage\(tabId, message, \{ frameId \}\);/.test(worker));
check('the top frame is addressed explicitly, never "whichever answers first"',
	/function sendToTopFrame\(tabId, message\) \{\s*return sendToFrame\(tabId, 0, message\);/.test(worker));
check('every helper-carrying frame can be addressed one at a time',
	/async function sendToHelperFrames\(tabId, message\)/.test(worker)
	&& /const frameIds = helperFrameIds\.get\(tabId\) \|\| \[0\];/.test(worker));
check('the top frame\'s answer is the page\'s answer, because it aggregates',
	/const top = answers\.find\(answer => answer\.frameId === 0\);/.test(worker));

check('start, stop, the kept stops and clear are the commands that must reach every frame',
	/const HELPER_ALL_FRAME_COMMANDS = new Set\(\['helper:tab-start', 'helper:tab-stop', 'helper:tab-keep', 'helper:clear'\]\);/.test(worker));
const helperRun = ['helperRun', 'sendToOwningFrame'].map(name => functionSource(name, 'scanner-worker')).join('\n');
check('helperRun broadcasts the recorder commands and asks the top frame for the rest',
	/if \(HELPER_ALL_FRAME_COMMANDS\.has\(command\)\) \{\s*response = await sendToHelperFrames\(tab\.id, message\);/.test(helperRun)
	&& /else response = await sendToTopFrame\(tab\.id, message\);/.test(helperRun));
check('a command about one recorded stop goes to the frame that recorded it',
	/else if \(message\.frame\) response = await sendToOwningFrame\(tab\.id, message\);/.test(helperRun)
	&& /const owner = answers\.find\(answer => answer\.response && !answer\.response\.notThisFrame\);/.test(worker));
check('a frame that no longer exists falls back to the top frame\'s own answer',
	/delete fallback\.frame;\s*return sendToTopFrame\(tabId, fallback\);/.test(worker));
check('a frame disowns a stop it did not record instead of acting on it',
	/if \(message\.frame && message\.frame !== FRAME_TOKEN\) \{ sendResponse\(\{ ok: false, notThisFrame: true \}\); return undefined; \}/
		.test(fs.readFileSync(path.join(ROOT, 'content', 'helpers.js'), 'utf8')));

check('no helper command is left on the tab-wide broadcast that resolves on the first answer',
	!/sendToTab\((?:tab\.id|tabId), \{ type: 'helper:/.test(worker));

// ---- The recorder shortcut toggles every frame ----

const toggle = functionSource('handleGuidedToggleRecording', 'scanner-worker');
check('the recording shortcut reads the aggregated status from the top frame',
	/const status = await sendToTopFrame\(tab\.id, \{ type: 'helper:tab-status' \}\)/.test(toggle));
check('the recording shortcut starts and stops every frame',
	/await sendToHelperFrames\(tab\.id, \{ type: 'helper:tab-stop' \}\)/.test(toggle)
	&& /await sendToHelperFrames\(tab\.id, \{ type: 'helper:tab-start', explicit: true, resetPageTabStart: true \}\)/.test(toggle));

// ---- Frames of one tab talk through the worker, not through the page ----

check('a child frame\'s report is relayed to the top frame',
	/case 'scanner:helper-frame-relay':/.test(worker)
	&& /return await sendToTopFrame\(sender\.tab\.id, message\.message\);/.test(worker));
check('the aggregator\'s renumber reaches every frame',
	/case 'scanner:helper-frame-broadcast':/.test(worker)
	&& /await sendToTab\(sender\.tab\.id, message\.message\);/.test(worker));
// Scoped to the two relay cases: other page-originated routes (the contrast
// watchdog's unhide request) authenticate the same way, so a repository-wide
// count would grow with every one of them.
const relayRoutes = worker.slice(
	worker.indexOf("case 'scanner:helper-frame-relay':"),
	worker.indexOf("case 'scanner:recorder-status':")
);
check('both relay routes trust the browser\'s sender, not a claimed tab id',
	(relayRoutes.match(/if \(!sender\.tab \|\| !Number\.isInteger\(sender\.tab\.id\)\) return \{ ok: false \};/g) || []).length === 2);
check('the in-page recorder relays through the worker rather than postMessage',
	!/\.postMessage\(/.test(fs.readFileSync(path.join(ROOT, 'content', 'helpers.js'), 'utf8')));

// ---- The panel's boot restore reads the page without touching it ----

const recorderStatus = worker.slice(
	worker.indexOf("case 'scanner:recorder-status':"),
	worker.indexOf("case 'scanner:helper-log-finding':")
);
check('the recorder-status route is found in the worker', recorderStatus.length > 200);
check('the status query injects nothing – it only asks',
	!/ensureHelperScript|ensureContentScript|executeScript/.test(recorderStatus));
check('a tab that is not a web page reports nothing running',
	/if \(!tab \|\| !\(await tabUrlIsWorkable\(tab\.url\)\)\) return \{ ok: true, present: false \};/.test(recorderStatus));
check('an unreachable page reports nothing running instead of throwing',
	/\} catch \(err\) \{\s*return \{ ok: true, present: false \};/.test(recorderStatus));
check('the status carries what the panel restores',
	/recording: !!status\.recording/.test(recorderStatus)
	&& /explicit: !!status\.explicit/.test(recorderStatus)
	&& /stops: Array\.isArray\(status\.stops\) \? status\.stops : \[\]/.test(recorderStatus)
	&& /pageHasFocus: !!status\.pageHasFocus/.test(recorderStatus));
check('the status query writes no scan-error state on failure',
	/\}\)\(\), \{ scanState: false \}\);/.test(recorderStatus));

// The boot chain gained a tutorial resume between the first render and this
// link, so the restore is pinned by its own position in that chain rather than
// by whatever immediately precedes it.
const bootChain = panel.slice(panel.indexOf('loadState().then('));
check('the panel restores the recorder on boot',
	/\.then\(\(\) => restoreRecorderState\(\)\)/.test(bootChain));

if (failures) {
	console.error(`${failures} multi-frame helper worker smoke check(s) failed.`);
	process.exit(1);
}
console.log('All multi-frame helper worker smoke checks passed.');
process.exit(0);
