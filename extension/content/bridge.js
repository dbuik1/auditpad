/* Auditpad Scanner — Workbench bridge content script.
   Injected on demand into a tab that may be running the Workbench. It
   relays between the service worker and the page: pushing an export in via
   window.postMessage, or asking the Workbench for its sample-page list.
   The Workbench never imports anything without the auditor accepting its
   own confirmation prompt, so this script stays a dumb courier. */
(function () {
	'use strict';

	if (window.__a11yScannerBridgeLoaded) return;
	window.__a11yScannerBridgeLoaded = true;

	function isWorkbench() {
		return document.documentElement.getAttribute('data-a11y-workbench') === '1';
	}

	const NOT_WORKBENCH_ERROR = 'This tab is not running Auditpad Workbench. Open Auditpad Workbench in a tab and try again.';

	function awaitReply(type, timeoutMs, stillWaiting) {
		return new Promise(resolve => {
			let settled = false;
			let timer = setTimeout(onTimeout, timeoutMs);
			function onTimeout() {
				if (settled) return;
				if (stillWaiting && stillWaiting()) {
					timer = setTimeout(onTimeout, timeoutMs);
					return;
				}
				settled = true;
				window.removeEventListener('message', onMessage);
				resolve(null);
			}
			function onMessage(e) {
				if (settled || e.source !== window) return;
				if (!e.data || e.data.type !== type) return;
				settled = true;
				clearTimeout(timer);
				window.removeEventListener('message', onMessage);
				resolve(e.data);
			}
			window.addEventListener('message', onMessage);
		});
	}

	chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
		if (!message || typeof message.type !== 'string') return undefined;
		switch (message.type) {
			case 'bridge:check':
				sendResponse({ ok: true, workbench: isWorkbench() });
				return undefined;
			case 'bridge:send-export': {
				// Re-verify right before posting: the tab could have navigated
				// since the panel's pre-check, and the export carries findings
				// and screenshots that must not be broadcast to another page.
				if (!isWorkbench()) {
					sendResponse({ ok: false, error: NOT_WORKBENCH_ERROR });
					return undefined;
				}
				// Pin the message to this page's own origin where it has a real
				// one (a hosted Workbench); a file:// Workbench reports no
				// usable origin, so fall back to '*' there — still same-tab,
				// just not origin-pinned.
				const targetOrigin = /^https?:$/.test(location.protocol) ? location.origin : '*';
				// Both import and clean coverage can wait for a decision.
				const reply = awaitReply('a11y-workbench-import-result', 60000,
					() => document.querySelector('dialog.app-confirm-overlay[open]'));
				window.postMessage({ type: 'a11y-scanner-export', payload: message.payload }, targetOrigin);
				reply.then(result => {
					if (!result) sendResponse({ pending: true });
					else sendResponse({ ok: !!result.ok, summary: result.summary || '', error: result.error || '' });
				});
				return true;
			}
			case 'bridge:request-pages': {
				if (!isWorkbench()) {
					sendResponse({ ok: false, error: NOT_WORKBENCH_ERROR });
					return undefined;
				}
				const targetOrigin = /^https?:$/.test(location.protocol) ? location.origin : '*';
				const reply = awaitReply('a11y-workbench-pages', 10000);
				window.postMessage({ type: 'a11y-scanner-request-pages' }, targetOrigin);
				reply.then(result => {
					if (!result) sendResponse({ ok: false, error: 'The Workbench did not reply with its sample pages – reload the Workbench tab, then try again.' });
					else sendResponse({ ok: true, samplePages: Array.isArray(result.samplePages) ? result.samplePages : [] });
				});
				return true;
			}
			default:
				return undefined;
		}
	});
}());
