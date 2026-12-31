// Focused smoke for importing an AI writing style in the Workbench's AI
// settings.
//
// Boots the real Workbench in jsdom against the local OpenAI-compatible mock
// and pins:
//   - Writing help names the style in force on its row: neutral with nothing
//     loaded, the imported style by name, a supplied style ahead of an
//     imported one, and a stored imported document this build refuses;
//   - Open a writing style reads a file, refuses one that is not JSON or
//     not a valid style document and stores nothing, and remembers a valid one
//     in this browser's AI settings – never in the audit data;
//   - a request made after the import is built from the imported style;
//   - Remove forgets it, says so, names the style that now applies and moves
//     focus to the import control; Remove AI settings forgets it too.
//
// Run: node tests/js/smoke_ai_writing_style_import.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const fs = require('fs');
const path = require('path');
const { bootAiWorkbench, chatReply, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');

const ROOT = path.join(__dirname, '..', '..');
const copy = require(path.join(ROOT, 'app', 'workbench-settings-ai.js')).COPY;
const { openSettingsPage, closeSettings: closeWindow } = require('./helpers/settings-pages');
const { chooseFile, pressFound } = require('./helpers/open-file');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const TEAM_STYLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'org-style-invented.json'), 'utf8'));
const TEAM_NAME = 'Example organisation style';
const TEAM_REF = `${TEAM_STYLE.id}@${TEAM_STYLE.version}`;
// A second valid document, for a page that supplies a style of its own.
const PAGE_STYLE = {
	schema: 'fettle-ai-style', schemaVersion: 1, layer: 'organisation', id: 'page-supplied-style', version: 1,
	directives: { actionPoint: { maxWords: 20 } },
};

const storedSettings = kit => JSON.parse(kit.window.localStorage.getItem('a11yAiSettings') || 'null') || {};

function openSettings(kit) {
	openSettingsPage(kit.document, 'ai');
	return kit.document.querySelector('.ai-settings-overlay');
}

const closeSettings = kit => closeWindow(kit.document);

const statusOf = overlay => overlay.querySelector('[data-ai-card="writing"] > .settings-card > .settings-card-status').textContent;
const styleOf = overlay => overlay.querySelector('#ai-writing-style-name').textContent;
const styleRow = overlay => overlay.querySelector('#ai-writing-style-rows').textContent;
const removeControl = overlay => overlay.querySelector('[data-act="style-remove"]');

async function chooseStyle(kit, overlay, text) {
	kit.window.WorkbenchOpenFile.close();
	return chooseFile(kit.window, text, { name: 'style.json', opener: overlay.querySelector('[data-act="style-import"]') });
}

async function useStyle(kit, overlay) {
	const found = await chooseStyle(kit, overlay, JSON.stringify(TEAM_STYLE));
	pressFound(found.dialog, 'setup');
	await kit.until(() => !found.dialog.isConnected);
}

async function rephrase(kit) {
	installExecCommand(kit.window);
	kit.click(kit.document.querySelector('.follow-up-manager .fu-organise'));
	const organiser = await kit.until(() => kit.document.querySelector('.followup-organiser-overlay'));
	const btn = await kit.until(() => organiser.querySelector('.ai-action-point-slot[data-index="0"] .ai-action-btn'));
	const before = kit.completions().length;
	kit.click(btn);
	await kit.until(() => kit.completions().length > before
		&& kit.document.querySelector('.ai-action-point-slot[data-index="0"] .ai-suggestion'));
	return kit.sentBody(kit.completions().length - 1);
}

const ensureReply = () => chatReply({ rewritten: 'Ensure each logo image has a text alternative.', verb: 'Ensure', uncertain: false });

async function run() {
	console.log('Importing an AI writing style');

	// ---- 0. The copy meets the house style it describes ------------------
	const ReportProse = require(path.join(ROOT, 'app', 'report-prose.js'));
	const rendered = Object.entries(copy).filter(([key]) => /^style[A-Z]/.test(key) && key !== 'styleChoices').map(([, value]) => value).map(value => (typeof value === 'function' ? value(['first problem', 'second problem']) : value));
	const breaches = rendered.map(text => ReportProse.houseStyleIssues(String(text)).filter(issue => issue.kind !== 'length')).filter(list => list.length);
	check('every writing style message meets the mechanical house style', breaches.length === 0, JSON.stringify(breaches));

	// ---- 1. Nothing loaded: the neutral style -------------------------------
	const kit = await bootAiWorkbench({
		audit: sampleAudit(),
		features: { 'action-point-phrasing': true },
		completions: [{ status: 200, json: ensureReply() }, { status: 200, json: ensureReply() }],
	});
	let overlay = openSettings(kit);
	check('Writing help names the neutral style when no team style is loaded', styleOf(overlay) === copy.neutral, styleOf(overlay));
	check('Remove is not offered while nothing is imported', removeControl(overlay).hidden === true);
	const importButton = overlay.querySelector('[data-act="style-import"]');
	kit.click(importButton);
	check('the import control opens the shared file window', !!kit.document.querySelector('.open-file-dialog .open-file-input'));

	// ---- 2. Files that are refused --------------------------------------------
	const malformed = await chooseStyle(kit, overlay, '{ not json');
	check('a file that is not JSON is refused in the shared window', !!malformed.error);
	const invalid = await chooseStyle(kit, overlay, JSON.stringify({ ...TEAM_STYLE, directives: { actionPoint: { opening: 'shout' } } }));
	check('a file with invalid style directives is refused before it can be used', !!invalid.error && !invalid.dialog.querySelector('[data-act="setup"]'));
	check('nothing is stored for a refused file', !('styleDocument' in storedSettings(kit)));

	// ---- 3. A valid file is imported and remembered ---------------------------
	await useStyle(kit, overlay);
	const queued = JSON.parse(kit.window.sessionStorage.getItem('a11yAuditSessionMessage') || '{}');
	check('a valid style is imported and the status line says what now applies',
		queued.message === kit.window.WorkbenchOpenFile.COPY.setupUsed.writingStyle && styleOf(overlay) === TEAM_NAME, styleOf(overlay));
	check('the imported style is kept in this browser\'s AI settings',
		JSON.stringify(storedSettings(kit).styleDocument) === JSON.stringify(TEAM_STYLE));
	check('the imported style never enters the audit data',
		!String(kit.window.localStorage.getItem('a11yAuditData') || '').includes('fettle-ai-style'));
	check('Remove AI writing style is offered once a style is imported', removeControl(overlay).hidden === false);
	closeSettings(kit);
	overlay = openSettings(kit);
	check('reopened, Writing help names the imported style', styleOf(overlay) === TEAM_NAME, styleOf(overlay));
	closeSettings(kit);

	// ---- 4. A request after the import follows it ---------------------------
	const body = await rephrase(kit);
	const system = body ? body.messages[0].content : '';
	check('a request made after the import is built from the imported style',
		/open with Ensure and state that goal/.test(system) && !/do not open with Ensure/.test(system), system.slice(0, 400));
	const flagged = kit.document.querySelector('.ai-action-point-slot[data-index="0"]');
	check('a reply the imported style allows is offered', !!flagged && /Ensure each logo image/.test(flagged.textContent));

	// ---- 5. Remove AI writing style -----------------------------------------
	kit.click(kit.document.querySelector('.followup-organiser-overlay [data-act="close"]'));
	await kit.until(() => !kit.document.querySelector('.followup-organiser-overlay'));
	check('the follow-up actions dialog closes', !kit.document.querySelector('.followup-organiser-overlay'));
	overlay = openSettings(kit);
	kit.click(removeControl(overlay));
	check('removing the style says which style now applies', statusOf(overlay) === copy.styleRemoved && styleOf(overlay) === copy.neutral, statusOf(overlay));
	check('the removed style is forgotten', !('styleDocument' in storedSettings(kit)));
	check('Remove is withdrawn and focus moves to the import control',
		removeControl(overlay).hidden === true && kit.document.activeElement === overlay.querySelector('[data-act="style-import"]'));

	// ---- 6. Remove AI settings forgets it ------------------------------------
	await useStyle(kit, overlay);
	check('the style is imported again', !!storedSettings(kit).styleDocument);
	kit.click(overlay.querySelector('[data-act="remove"]'));
	const after = await kit.until(() => {
		const el = kit.document.querySelector('.ai-settings-overlay');
		return el && !('styleDocument' in storedSettings(kit)) ? el : null;
	});
	overlay = after;
	check('Remove AI settings forgets the imported style with them',
		!('styleDocument' in storedSettings(kit)) && styleOf(overlay) === copy.neutral, styleOf(overlay));
	await kit.close();

	// ---- 7. A supplied style comes first -------------------------------------
	const supplied = await bootAiWorkbench({
		audit: sampleAudit(),
		features: { 'action-point-phrasing': true },
		completions: [{ status: 200, json: chatReply({ rewritten: 'Add a text alternative to each logo image.', verb: 'Add', uncertain: false }) }],
		beforeScripts(window) {
			window.FettleAiStyleDocuments = [PAGE_STYLE];
			const held = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
			held.styleDocument = TEAM_STYLE;
			window.localStorage.setItem('a11yAiSettings', JSON.stringify(held));
		},
	});
	overlay = openSettings(supplied);
	check('a style the page supplies comes before the imported one, and the row says so',
		styleOf(overlay) === 'Page supplied style' && styleRow(overlay).includes(copy.setByPack), styleRow(overlay));
	closeSettings(supplied);
	const suppliedBody = await rephrase(supplied);
	check('the request follows the supplied style',
		!!suppliedBody && /20 words or fewer/.test(suppliedBody.messages[0].content) && /do not open with Ensure/.test(suppliedBody.messages[0].content));
	const offered = supplied.document.querySelector('.ai-action-point-slot[data-index="0"]');
	check('the supplied style\'s reply is offered', !!offered && /alternative to each logo image/.test(offered.textContent));
	await supplied.close();

	// ---- 7a. The person's choice between the supplied style and their own -----
	const chosen = await bootAiWorkbench({
		audit: sampleAudit(),
		features: { 'action-point-phrasing': true },
		completions: [{ status: 200, json: ensureReply() }],
		beforeScripts(window) {
			window.FettleAiStyleDocuments = [PAGE_STYLE];
			const held = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
			held.styleDocument = TEAM_STYLE;
			held.styleChoice = 'own';
			window.localStorage.setItem('a11yAiSettings', JSON.stringify(held));
		},
	});
	overlay = openSettings(chosen);
	check('with their own style chosen, the imported style comes before the supplied one, and the row says so',
		styleOf(overlay) === TEAM_NAME, styleOf(overlay));
	closeSettings(chosen);
	const chosenBody = await rephrase(chosen);
	check('the request follows the imported style the person chose',
		!!chosenBody && /open with Ensure and state that goal/.test(chosenBody.messages[0].content), chosenBody && chosenBody.messages[0].content.slice(0, 400));
	chosen.click(chosen.document.querySelector('.followup-organiser-overlay [data-act="close"]'));
	await chosen.until(() => !chosen.document.querySelector('.followup-organiser-overlay'));
	overlay = openSettings(chosen);
	const choiceControl = overlay.querySelector('#ai-writing-style-choice');
	if (choiceControl) {
		choiceControl.value = 'organisation';
		choiceControl.dispatchEvent(new chosen.window.Event('change', { bubbles: true }));
		await chosen.until(() => storedSettings(chosen).styleChoice === 'organisation');
	}
	check('choosing the organisation\'s style is stored at once, and the row names the supplied style',
		storedSettings(chosen).styleChoice === 'organisation' && styleOf(overlay) === 'Page supplied style', styleOf(overlay));
	chosen.click(removeControl(overlay));
	check('removing the imported style forgets the choice with it',
		!('styleChoice' in storedSettings(chosen)) && !('styleDocument' in storedSettings(chosen)), JSON.stringify(storedSettings(chosen)));
	await chosen.close();

	// ---- 8. A remembered document this build refuses -------------------------
	const stale = await bootAiWorkbench({
		audit: sampleAudit(),
		features: { 'action-point-phrasing': true },
		beforeScripts(window) {
			const held = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
			held.styleDocument = Object.assign({}, PAGE_STYLE, { directives: { actionPoint: { opening: 'shout' } } });
			window.localStorage.setItem('a11yAiSettings', JSON.stringify(held));
		},
	});
	overlay = openSettings(stale);
	check('an imported document that is no longer valid is reported, and the neutral style applies',
		styleRow(overlay).includes(copy.styleInvalid) && styleOf(overlay) === copy.neutral && removeControl(overlay).hidden === false, styleRow(overlay));
	check('the Workbench still starts', !!stale.document.getElementById('settings-tab-ai'));
	await stale.close();

	console.log(failures ? `\nFAILED (${failures})` : `\nAll AI writing style import checks passed (${TEAM_REF})`);
	process.exit(failures ? 1 : 0);
}

run();
