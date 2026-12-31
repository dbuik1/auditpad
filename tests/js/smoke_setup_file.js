// why-test: data loss – opening a setup replaces stored settings, so a write that fails part way must put every one of them back
//
// workbench-setup-file.js against storages and a template store in memory.
//
// Run: node tests/js/smoke_setup_file.js
'use strict';

const path = require('path');
const { createIndexedDb } = require('./helpers/indexeddb-memory');
const { houseTemplate, makeTemplate, para } = require('./helpers/invented-templates');
const { ROOT, engineView, memoryStorage, parts, setupDocument } = require('./helpers/invented-setup');

const SetupFile = require(path.join(ROOT, 'app', 'workbench-setup-file.js'));
const SettingsFile = require(path.join(ROOT, 'app', 'workbench-settings-file.js'));
const TemplateStore = require(path.join(ROOT, 'app', 'workbench-template-store.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	failures += 1;
	console.log(`  FAIL ${label}${detail === undefined ? '' : `\n       ${String(detail).slice(0, 600)}`}`);
}

const options = { view: engineView };
const now = () => new Date('2026-01-02T03:04:05.000Z');
const EVERY = ['preferences', 'report', 'checks', 'writingStyle', 'ai'];

function browser(local, session) {
	const idb = createIndexedDb({ name: TemplateStore.DB_NAME });
	return {
		idb,
		localStorage: memoryStorage(local),
		sessionStorage: memoryStorage(session),
		templateStore: TemplateStore.create({ indexedDB: idb.indexedDB, now }),
		now,
	};
}

// Everything the browser holds, for comparing before with after.
async function held(env) {
	const template = await env.templateStore.get();
	return JSON.stringify([
		[...env.localStorage.state.items].sort(), [...env.sessionStorage.state.items].sort(),
		template && [template.name, Buffer.from(template.bytes).toString('base64'), template.mapping],
	]);
}

const OLD = {
	a11yTheme: 'light',
	a11yTips: JSON.stringify({ show: true, seen: ['example-tip'] }),
	a11yUserDefaults: JSON.stringify({ testerName: 'Sam Sample' }),
	a11yLocalSetupProfile: JSON.stringify({ id: 'old-profile' }),
	a11yLocalSetupMeta: JSON.stringify({ name: 'Old setup', unsigned: true }),
	a11yAiSettings: JSON.stringify({ version: 2, enabled: true, baseUrl: 'https://old.example.test/v1', model: 'old', features: { 'summary-draft': true }, promptChoices: { kept: true } }),
	a11yAiKey: 'invented-old-key',
	a11yAiKeyOrigin: 'https://old.example.test',
	a11yAuditData: 'an audit',
};
const OLD_SESSION = { fettleAiConfig: JSON.stringify({ apiKey: 'invented-old-key', baseUrl: 'https://old.example.test/v1', model: 'old' }) };

async function usedBrowser() {
	const env = browser(OLD, OLD_SESSION);
	await env.templateStore.put({ name: 'Old.docx', bytes: makeTemplate({ body: para('{{@body}}') }), mapping: null });
	return env;
}

(async () => {
	const opened = await SetupFile.read(JSON.stringify(setupDocument()), options);
	check('the sample setup opens', opened.ok, JSON.stringify(opened));

	console.log('\nSaving and opening');
	const fresh = browser();
	const applied = await SetupFile.apply(opened.setup, EVERY, fresh);
	check('every part is stored', applied.ok && applied.parts.join() === EVERY.join(), JSON.stringify(applied));
	const collected = await SetupFile.collect(fresh);
	const saved = await SetupFile.write(collected, { ...options, now });
	check('nothing stored is left out', collected.ok && !collected.left.length && saved.ok, JSON.stringify([collected.left, saved.ok || saved]));
	const again = await SetupFile.read(saved.text, options);
	const second = browser();
	await SetupFile.apply(again.setup, EVERY, second);
	const revision = env => JSON.parse(env.localStorage.getItem('a11yAiSettings')).connectionRevision;
	check('each browser creates its own connection revision', !!revision(fresh) && !!revision(second) && revision(fresh) !== revision(second));
	const compared = async env => (await held(env)).replace(revision(env), '<connection revision>');
	check('a saved setup opened in another browser stores the same settings', await compared(second) === await compared(fresh));
	const given = parts();
	check('each document is the one that was opened', ['checks', 'writingStyle'].every(part => JSON.stringify(saved.document.parts[part]) === JSON.stringify(given[part]))
		&& ['profile', 'reportKit'].every(field => JSON.stringify(saved.document.parts.report[field]) === JSON.stringify(given.report[field]))
		&& saved.document.parts.report.wordTemplate.data === given.report.wordTemplate.data);
	check('the file is named after the setup', saved.fileName === 'example-organisation-setup.json', saved.fileName);
	const unnamed = await SetupFile.write({ parts: { checks: given.checks } }, options);
	check('or as my own', unnamed.fileName === 'my-setup.json', JSON.stringify(unnamed));

	console.log('\nA write that fails');
	const keys = ['a11yTheme', 'a11yUserDefaults', 'a11yLocalSetupReportKit', 'a11yLocalSetupAiStyle', 'a11yLocalSetupMeta', 'a11yAiSettings'];
	for (const key of keys) {
		const env = await usedBrowser();
		const before = await held(env);
		let writes = 0;
		env.localStorage.state.refuse = asked => asked === key && ++writes === 1;
		const outcome = await SetupFile.apply(opened.setup, EVERY, env);
		check(`at ${key} puts everything back`, !outcome.ok && outcome.code === 'storage' && outcome.restored && await held(env) === before, JSON.stringify(outcome));
	}
	const refusedValue = await usedBrowser();
	const beforeRefusal = await held(refusedValue);
	refusedValue.localStorage.state.refuse = key => key === 'a11yAiSettings';
	const refusal = await SetupFile.apply(opened.setup, EVERY, refusedValue);
	check('rollback preserves the value whose write was refused', !refusal.ok && refusal.restored && await held(refusedValue) === beforeRefusal);
	const template = await usedBrowser();
	const beforeTemplate = await held(template);
	template.idb.failWrites = true;
	const atTemplate = await SetupFile.apply(opened.setup, EVERY, template);
	template.idb.failWrites = false;
	check('at the Word template puts everything back', !atTemplate.ok && atTemplate.restored && await held(template) === beforeTemplate, JSON.stringify(atTemplate));
	const stuck = await usedBrowser();
	let closed = false;
	stuck.localStorage.state.refuse = key => { closed = closed || key === 'a11yLocalSetupMeta'; return closed; };
	const notBack = await SetupFile.apply(opened.setup, EVERY, stuck);
	check('and says so where it cannot', !notBack.ok && notBack.restored === false && notBack.message !== SetupFile.COPY.storage, JSON.stringify(notBack));

	console.log('\nOpening over settings already there');
	const used = await usedBrowser();
	const observed = [];
	const clearSession = used.sessionStorage.removeItem;
	used.sessionStorage.removeItem = key => {
		if (key === 'fettleAiConfig') observed.push(JSON.parse(used.localStorage.getItem('a11yAiSettings')));
		return clearSession(key);
	};
	const over = await SetupFile.apply(opened.setup, EVERY, used);
	const ai = JSON.parse(used.localStorage.getItem('a11yAiSettings'));
	check('a new AI address drops the key held for the old one', over.keyRemoved && used.localStorage.getItem('a11yAiKey') === null
		&& used.localStorage.getItem('a11yAiKeyOrigin') === null && used.sessionStorage.getItem('fettleAiConfig') === null);
	check('credentials change while the old connection is pending, then a fresh revision takes effect',
		observed.length === 1 && !!observed[0].connectionPending && observed[0].baseUrl === 'https://old.example.test/v1'
		&& typeof ai.connectionRevision === 'string' && !ai.connectionPending);
	check('and keeps the prompt edits', ai.promptChoices.kept === true && ai.baseUrl === 'https://ai.example.org/v1');
	check('tips already seen stay seen', JSON.parse(used.localStorage.getItem('a11yTips')).seen.length === 1);
	check('the audit is not touched', used.localStorage.getItem('a11yAuditData') === 'an audit');
	check('the Undo record keeps earlier settings and omits credentials', over.replaced.local.a11yTheme === OLD.a11yTheme
		&& !JSON.stringify(over.replaced).includes(OLD.a11yAiKey)
		&& JSON.parse(over.replaced.session.fettleAiConfig).model === 'old');
	const some = await usedBrowser();
	await SetupFile.apply(opened.setup, ['checks'], some);
	check('a part that was not chosen is not written', some.localStorage.getItem('a11yTheme') === 'light' && some.localStorage.getItem('a11yAiKey') !== null
		&& (await some.templateStore.get()).name === 'Old.docx' && some.localStorage.getItem('a11yLocalSetupQuestionPack') !== null);
	const same = browser({ ...OLD, a11yAiKeyOrigin: 'https://ai.example.org' }, { fettleAiConfig: JSON.stringify({ apiKey: 'invented-old-key', keyOrigin: 'https://ai.example.org', model: 'old' }) });
	const kept = await SetupFile.apply(opened.setup, ['ai'], same);
	check('a key entered for the same address stays', !kept.keyRemoved && same.localStorage.getItem('a11yAiKey') !== null
		&& JSON.parse(same.sessionStorage.getItem('fettleAiConfig')).model === 'example-writer');
	const organisation = await SetupFile.read(parts().ai, options);
	const narrow = browser();
	await SetupFile.apply(organisation.setup, ['ai'], narrow);
	check('an organisation document turns no AI feature on', Object.keys(JSON.parse(narrow.localStorage.getItem('a11yAiSettings')).features).length === 0);
	const forged = await SetupFile.apply({ format: 'fettle-setup', parts: { checks: {} } }, ['checks'], some);
	check('a setup that was not checked is not applied', !forged.ok);

	console.log('\nFiles from before setup files');
	const reportVersionFormat = { version: 1, parts: [{ type: 'date', format: 'long' }, { type: 'number', format: 'whole' }] };
	const modern = await SetupFile.read(JSON.stringify(setupDocument({ preferences: { reportVersionFormat, workingWith: 'team' } })), options);
	const modernBrowser = browser();
	const modernApplied = await SetupFile.apply(modern.setup, ['preferences'], modernBrowser);
	const modernSaved = await SetupFile.collect(modernBrowser);
	check('the complete report version format and the team choice survive saving and reopening',
		modernApplied.ok && modernSaved.parts.preferences.workingWith === 'team'
		&& JSON.stringify(modernSaved.parts.preferences.reportVersionFormat) === JSON.stringify(reportVersionFormat)
		&& modernBrowser.localStorage.getItem('a11yReportVersionStyle') === 'number');
	const today = SettingsFile.build(key => OLD[key] || null);
	const settings = await SetupFile.read(JSON.stringify(today), options);
	const reader = browser();
	await SetupFile.apply(settings.setup, ['preferences'], reader);
	check('a settings file opens and is stored', settings.ok && reader.localStorage.getItem('a11yTheme') === 'light'
		&& JSON.parse(reader.localStorage.getItem('a11yUserDefaults')).testerName === 'Sam Sample', JSON.stringify(settings));
	check('and starts ticked, being all the file holds', SetupFile.summary(settings.setup).map(line => line.ticked).join() === 'true');
	const lines = Object.fromEntries(SetupFile.summary(opened.setup).map(line => [line.part, line]));
	check('beside other parts, preferences and the AI service start unticked', !lines.preferences.ticked && !lines.ai.ticked && lines.report.ticked
		&& lines.ai.address === 'ai.example.org' && lines.preferences.testerNames);
	const alone = await SetupFile.readTemplate('House.dotx', houseTemplate(), options);
	const profile = await SetupFile.read(given.report.profile, options);
	const one = await usedBrowser();
	await SetupFile.apply(profile.setup, ['report'], one);
	check('a profile on its own leaves the Word template', (await one.templateStore.get()).name === 'Old.docx');
	await SetupFile.apply(alone.setup, ['report'], one);
	check('a Word template on its own leaves the profile', (await one.templateStore.get()).name === 'House.dotx' && one.localStorage.getItem('a11yLocalSetupProfile') === JSON.stringify(given.report.profile));

	console.log('\nSetups that are refused');
	for (const [label, value, code] of [
		['an audit', { projectDetails: {}, checklist: {} }, 'not-setup'],
		['parts that are a list', setupDocument([]), 'damaged'],
		['a part Auditpad does not know', setupDocument({ other: {} }), 'damaged'],
		['a part of the wrong type', setupDocument({ checks: 'text' }), 'damaged'],
		['no parts', setupDocument({}), 'empty'],
		['a check that does not pass', setupDocument({ checks: { ...given.checks, operations: 'none' } }), 'invalid'],
		['a Word template that is not one', setupDocument({ report: { wordTemplate: { name: 'x.docx', data: 'AAAA' } } }), 'invalid'],
		['a key inside a long run of letters', setupDocument({ preferences: { userDefaults: { testerName: `${'x'.repeat(1200)} AKIA${'Q'.repeat(16)} ${'x'.repeat(40)}` } } }), 'key'],
		['a file past the size limit', `"${'x'.repeat(SetupFile.MAX_BYTES)}"`, 'too-large'],
		['nothing', undefined, 'damaged'],
	]) {
		const found = await SetupFile.read(value, options).catch(error => ({ threw: String(error) }));
		check(label, found.ok === false && found.code === code && found.message.length > 0, JSON.stringify(found));
	}

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll setup file checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => { console.error(error); process.exit(2); });
