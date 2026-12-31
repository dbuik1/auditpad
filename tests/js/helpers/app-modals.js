// Shared driver for the Workbench's accessible confirm/notice modals in
// jsdom smokes. The app replaced native confirm()/alert() at its import
// decision points with in-page dialogs, so smokes answer them by clicking
// the rendered buttons. watchAppModals polls for an open dialog, records
// its message text, and answers it: confirm dialogs follow state.confirmAnswer
// (true clicks the confirming action, false the cancelling one), notice
// dialogs are dismissed.
'use strict';

function watchAppModals(window, options = {}) {
	const state = {
		confirmAnswer: options.confirmAnswer !== false,
		dialogs: [],
	};
	const timer = setInterval(() => {
		if (!window.document) { clearInterval(timer); return; }
		const confirmOverlay = window.document.querySelector('.app-confirm-overlay');
		if (confirmOverlay) {
			state.dialogs.push(confirmOverlay.querySelector('p')?.textContent || '');
			confirmOverlay.querySelector(state.confirmAnswer ? '[data-act="confirm"]' : '[data-act="cancel"]')?.click();
			return;
		}
		const noticeOverlay = window.document.querySelector('.app-notice-overlay');
		if (noticeOverlay) {
			state.dialogs.push(noticeOverlay.querySelector('p')?.textContent || '');
			noticeOverlay.querySelector('[data-act="close"]')?.click();
		}
	}, 25);
	if (typeof timer.unref === 'function') timer.unref();
	return { state, stop: () => clearInterval(timer) };
}

module.exports = { watchAppModals };
