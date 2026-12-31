// why-test: data-loss – Remove AI settings must keep the person's own prompt edits (promptChoices) while removing the rest
// Focused smoke for the Workbench's Remove AI settings. It removes the
// service, the model, the key and the switches, keeps the person's own prompt
// edits in this browser's AI settings, and the status line says they are kept.
// With no edits it leaves none behind and does not claim any are kept.
//
// Every record is invented, and no request leaves the process.
//
// Run: node tests/js/smoke_ai_remove_keeps_prompts.js
'use strict';

process.on('uncaughtException', error => { console.error('UNCAUGHT:', (error && error.stack) || error); process.exit(2); });
process.on('unhandledRejection', error => { console.error('UNHANDLED:', (error && error.stack) || error); process.exit(2); });

const { bootAiWorkbench, installExecCommand, sampleAudit } = require('./helpers/ai-workbench');
const { openSettingsPage } = require('./helpers/settings-pages');
const PAGE = require('../../app/workbench-settings-ai.js').COPY;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const ACTION_KEY = 'action-point-phrasing:rewrite';
const EDIT = { source: 'fettle' };
const statusOf = kit => kit.document.querySelector('[data-ai-card="connection"] .settings-card-status').textContent;
const canRemove = kit => kit.document.querySelector('.ai-settings-overlay [data-act="remove"]').getAttribute('aria-disabled') !== 'true';

const withEdits = window => {
	const stored = JSON.parse(window.localStorage.getItem('a11yAiSettings'));
	stored.promptChoices = { [ACTION_KEY]: EDIT };
	window.localStorage.setItem('a11yAiSettings', JSON.stringify(stored));
};

async function removeFrom(beforeScripts) {
	const kit = await bootAiWorkbench({ audit: sampleAudit(), features: { 'action-point-phrasing': true }, beforeScripts });
	installExecCommand(kit.window);
	openSettingsPage(kit.document, 'ai');
	const dialog = kit.document.querySelector('.ai-settings-overlay');
	kit.couldRemoveBefore = canRemove(kit);
	kit.click(dialog.querySelector('[data-act="remove"]'));
	return kit;
}

async function run() {
	console.log('Workbench Remove AI settings and prompt edits');

	{
		const kit = await removeFrom(withEdits);
		const stored = JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));
		check('the key is gone from the browser session', kit.window.sessionStorage.getItem('fettleAiConfig') === null);
		check('the service, the model and the switches are gone',
			stored.enabled === false && stored.baseUrl === '' && stored.model === '' && Object.keys(stored.features || {}).length === 0, JSON.stringify(stored));
		check('the person\'s prompt edits are kept', JSON.stringify(stored.promptChoices) === JSON.stringify({ [ACTION_KEY]: EDIT }), JSON.stringify(stored.promptChoices));
		check('the status line says the prompt edits are kept', statusOf(kit).startsWith(`${PAGE.removed} ${PAGE.promptsKept}`), statusOf(kit));
		check('Remove AI settings works while there is a service to remove, and is off once only prompt edits remain',
			kit.couldRemoveBefore && !canRemove(kit), `before ${kit.couldRemoveBefore}, after ${canRemove(kit)}`);
		await kit.close();
	}

	{
		const kit = await removeFrom(null);
		const stored = JSON.parse(kit.window.localStorage.getItem('a11yAiSettings'));
		check('with no edits none is stored', !('promptChoices' in stored), JSON.stringify(stored));
		check('and the status line does not claim any is kept',
			statusOf(kit).startsWith(PAGE.removed) && !statusOf(kit).includes(PAGE.promptsKept), statusOf(kit));
		check('with nothing left to remove, Remove AI settings is off', !canRemove(kit));
		await kit.close();
	}

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
	process.exit(failures ? 1 : 0);
}

run();
