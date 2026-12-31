/* why-test: bug – the first look in a slow organisation folder wiped the
   refusal of a pack imported meanwhile, and a dialog's second focus move took
   the focus back from a control that had just been given it.

   Run: node tests/js/smoke_team_pack_slow_folder.js   (requires jsdom) */
'use strict';

const { VirtualConsole } = require('jsdom');
const { bootWorkbench } = require('./helpers/boot-workbench');
const { openSettingsPage } = require('./helpers/settings-pages');
const { chooseFile } = require('./helpers/open-file');

let failures = 0;
function check(label, condition, detail) {
	if (!condition) failures += 1;
	console.log(`  ${condition ? 'OK' : 'FAIL'} ${label}${condition || !detail ? '' : `\n    ${detail}`}`);
}
const turn = () => new Promise(resolve => setTimeout(resolve, 0));
async function until(ready) {
	for (let i = 0; i < 500 && !ready(); i += 1) await turn();
	return ready();
}

(async () => {
	const { window, document, close } = bootWorkbench({
		virtualConsole: new VirtualConsole(),
		beforeScripts(win) {
			win.localStorage.setItem('a11yWorkingWith', 'team');
			win.showDirectoryPicker = async () => { throw new Error('not used'); };
		},
	});
	// The Workbench hands its own dialog functions to the page it opens.
	const TeamPack = window.WorkbenchTeamPack;
	let host = null;
	window.WorkbenchTeamPack = Object.assign({}, TeamPack, {
		settingsPage(given) {
			host = Object.assign({}, given, { packFolderHandle: () => new Promise(resolve => { answerFolder = resolve; }) });
			return TeamPack.settingsPage(host);
		},
	});
	let answerFolder;
	openSettingsPage(document, 'organisation');
	const dialog = document.querySelector('.team-pack-overlay');
	const { openModal, closeModal } = host;
	const chosen = await chooseFile(window, '{}', { name: 'pack.signed.json', opener: dialog.querySelector('[data-act="load"]') });
	const failure = chosen.dialog.querySelector('#open-file-error');
	check('an unrecognised file is refused while the folder is still being read', !!chosen.error);
	const refusal = failure.textContent;
	const focused = document.activeElement;
	answerFolder(undefined);
	check('the folder control appears once the folder has been read', await until(() => dialog.querySelector('[data-act="choose-folder"]')));
	await turn();
	check('the refusal stays on screen', !failure.hidden && failure.textContent === refusal && !!refusal, failure.textContent);
	check('the focus stays on the file control', document.activeElement === focused && focused.dataset.act === 'choose', document.activeElement.outerHTML.slice(0, 120));
	window.WorkbenchOpenFile.close();
	document.querySelector('.settings-close').click();

	const overlay = document.createElement('div');
	overlay.className = 'modal-overlay';
	overlay.innerHTML = '<div class="modal"><button type="button">First</button><button type="button">Second</button></div>';
	document.body.appendChild(overlay);
	openModal(overlay, null);
	const [first, second] = overlay.querySelectorAll('button');
	check('a dialog opens with the focus on its first control', document.activeElement === first);
	second.focus();
	await turn();
	await turn();
	check('a focus move made straight after the dialog opens is kept', document.activeElement === second);
	closeModal(overlay, { remove: true });

	close();
	process.exit(failures ? 1 : 0);
})().catch(error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
