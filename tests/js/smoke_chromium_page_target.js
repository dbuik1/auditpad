// why-test: bug – a browser that answers on its debugging port before it lists a page crashed the launch
//
// Focused smoke for the page-target lookup in tests/js/helpers/chromium.js.
// A browser can accept connections on its debugging port a moment before its
// first tab exists, so the first target list may be empty. The lookup is fed
// a stand-in target list here; no browser starts.
//
// Run: node tests/js/smoke_chromium_page_target.js
'use strict';

const path = require('path');
const { waitForPageTarget } = require(path.join(__dirname, 'helpers', 'chromium.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  PASS ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

// Answers with each list in turn, then repeats the last one.
function lister(...lists) {
	let calls = 0;
	const list = async () => lists[Math.min(calls++, lists.length - 1)];
	list.calls = () => calls;
	return list;
}

const page = (url, id) => ({ type: 'page', url, id, webSocketDebuggerUrl: `ws://127.0.0.1/devtools/page/${id}` });
const worker = { type: 'service_worker', url: 'chrome-extension://abc/worker.js', id: 'w', webSocketDebuggerUrl: 'ws://127.0.0.1/devtools/page/w' };
const quick = { timeoutMs: 200, intervalMs: 1 };

async function main() {
	console.log('Page target lookup');

	{
		const list = lister([], [], [page('about:blank', 'p1')]);
		let target = null;
		let message = '';
		try { target = await waitForPageTarget(list, 'about:blank', quick); } catch (error) { message = error.message; }
		check('an empty first list is asked again until a page is listed', Boolean(target) && target.id === 'p1' && list.calls() === 3, message);
	}

	{
		const list = lister([page('about:blank', 'p1'), page('http://127.0.0.1:9/a.html', 'p2')]);
		const target = await waitForPageTarget(list, 'http://127.0.0.1:9/a.html', quick);
		check('the page showing the requested address is preferred', target.id === 'p2');
		const first = await waitForPageTarget(list, 'http://127.0.0.1:9/other.html', quick);
		check('with no page at the address the first page is taken at once', first.id === 'p1' && list.calls() === 2);
	}

	{
		const list = lister([worker], [worker, page('about:blank', 'p1')]);
		const target = await waitForPageTarget(list, undefined, quick);
		check('a list with no page yet is asked again', target.id === 'p1');
	}

	{
		const target = await waitForPageTarget(lister([worker]), undefined, { timeoutMs: 20, intervalMs: 1 });
		check('when no page ever appears the first target is used', target.id === 'w');
	}

	{
		let message = '';
		try { await waitForPageTarget(lister([]), 'about:blank', { timeoutMs: 20, intervalMs: 1 }); } catch (error) { message = error.message; }
		check('a browser that never lists a target is reported, not dereferenced', /listed no page/.test(message), message);
	}

	{
		const refused = async () => { throw new Error('connect ECONNREFUSED'); };
		let message = '';
		try { await waitForPageTarget(refused, 'about:blank', { timeoutMs: 20, intervalMs: 1 }); } catch (error) { message = error.message; }
		check('a target list that cannot be read reports its own error', /ECONNREFUSED/.test(message), message);
	}

	console.log(failures ? `\nFAILED (${failures})` : '\nAll page target checks passed');
	process.exit(failures ? 1 : 0);
}

main().catch(error => { console.error(error.stack || String(error)); process.exit(1); });
