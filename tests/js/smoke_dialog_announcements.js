// why-test: bug – a message sent as a dialog opened or closed could land where a screen reader never reads it, or replace a newer one.
'use strict';

const assert = require('node:assert/strict');
const { bootWorkbench } = require('./helpers/boot-workbench');

const END = '}); // end DOMContentLoaded';
const { window, document, close } = bootWorkbench({ beforeScripts(win) {
	// script.js keeps its functions to itself, so the ones under test are
	// handed out as it finishes.
	const run = win.eval;
	win.eval = source => run(source.replace(END, `Object.assign(window, { announceChange, announceAi, openModal, closeModal });\n${END}`));
	// jsdom has no modal <dialog>; these stand in for the parts the app uses.
	win.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
	win.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
} });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const page = document.getElementById('app-announcer');

function openTestDialog(tag) {
	const overlay = document.createElement(tag);
	overlay.className = 'modal-overlay';
	overlay.setAttribute('role', 'dialog');
	overlay.setAttribute('aria-modal', 'true');
	overlay.innerHTML = '<div class="modal"><button type="button">Suggest</button></div>';
	document.body.appendChild(overlay);
	window.openModal(overlay, 'button');
	return overlay;
}

// Every message on a live region a person can reach: inside the top dialog
// while one is open, otherwise on the page.
function heard() {
	const top = [...document.querySelectorAll('.modal-overlay')].filter(overlay => !overlay.classList.contains('is-hidden')).pop();
	const regions = top ? [...top.querySelectorAll('[aria-live="polite"]')] : [page];
	return regions.map(region => region.textContent).filter(Boolean);
}

// Waits for the messages to be exactly these, however slow the machine is.
async function settles(expected, message) {
	const deadline = Date.now() + 10000;
	while (JSON.stringify(heard()) !== JSON.stringify(expected) && Date.now() < deadline) await wait(20);
	assert.deepEqual(heard(), expected, message);
}

async function main() {
	await wait(50);
	for (const tag of ['dialog', 'div']) {
		for (const remove of [true, false]) {
			const how = `${tag}, ${remove ? 'removed' : 'hidden'} on close`;

			let overlay = openTestDialog(tag);
			window.announceChange('General message');
			await settles(['General message'],`${how}: a general message is read inside the open dialog`);
			window.announceAi('AI message', overlay.querySelector('button'));
			for (let left = 500; left && !heard().includes('AI message'); left -= 1) await wait(20);
			assert.ok(heard().includes('AI message'), `${how}: an AI message is read inside the open dialog`);
			window.announceAi('Closing message', overlay.querySelector('button'));
			window.closeModal(overlay, { remove });
			await settles(['Closing message'],`${how}: an AI message sent as the dialog closes is read on the page`);

			overlay = openTestDialog(tag);
			window.announceAi('Old', overlay.querySelector('button'));
			await wait(40);
			window.closeModal(overlay, { remove });
			window.announceChange('New');
			await wait(300);
			await settles(['New'],`${how}: a late AI message does not replace a newer one`);

			// A second dialog opened on top is where the person now is.
			overlay = openTestDialog(tag);
			window.announceAi('Below', overlay.querySelector('button'));
			const upper = openTestDialog(tag);
			await settles(['Below'],`${how}: an AI message is read in the dialog now on top`);
			window.closeModal(upper, { remove });
			window.closeModal(overlay, { remove });
			document.querySelectorAll('.modal-overlay.is-hidden:not([id])').forEach(old => old.remove());
		}
	}
	close();
}

main().then(() => process.exit(0), error => {
	console.error(error);
	process.exit(1);
});
