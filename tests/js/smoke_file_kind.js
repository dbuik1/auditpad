// why-test: security – a chosen file is untrusted, and a key inside one must never be opened, saved or passed on
//
// workbench-file-kind.js says what a file is from what it holds, and
// workbench-setup-file.js refuses a setup file with a key anywhere in it and
// writes none.
//
// Run: node tests/js/smoke_file_kind.js
'use strict';

const { commentedReport } = require('./helpers/invented-comments');
const { makeTemplate, houseTemplate, TEMPLATE_CONTENT_TYPE } = require('./helpers/invented-templates');
const { ROOT, engineView, libraries, memoryStorage, parts, setupDocument } = require('./helpers/invented-setup');
const path = require('path');
const { webcrypto } = require('crypto');

const FileKind = require(path.join(ROOT, 'app', 'workbench-file-kind.js'));
const SetupFile = require(path.join(ROOT, 'app', 'workbench-setup-file.js'));
const SettingsFile = require(path.join(ROOT, 'app', 'workbench-settings-file.js'));
const Keyboard = require(path.join(ROOT, 'app', 'workbench-keyboard.js'));
const TeamBundle = require(path.join(ROOT, 'app', 'workbench-team-bundle.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) { console.log(`  OK ${label}`); return; }
	failures += 1;
	console.log(`  FAIL ${label}${detail === undefined ? '' : `\n       ${String(detail).slice(0, 400)}`}`);
}
const bytesOf = value => (Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)));
const identify = (name, bytes) => FileKind.identify({ name, bytes }, { libraries });
const read = value => SetupFile.read(value, { view: engineView });

// Put a value at a path of a copy of a setup document.
function planted(at, value) {
	const document = setupDocument();
	const steps = at.split('.');
	const last = steps.pop();
	steps.reduce((node, step) => node[step], document)[last] = value;
	return document;
}

(async () => {
	console.log('What each file is');
	const all = parts();
	const { signingKey, keyFile } = await TeamBundle.createSigningKey(webcrypto.subtle, 'example.org');
	const bundle = {
		format: 'fettle-team-bundle', version: 2, name: 'Example pack', publisher: 'example.org', revision: 1, minFettleVersion: '0.9.0',
		profileLayers: [all.report.profile], questionPacks: [all.checks], reportKits: [all.report.reportKit], aiOrganisation: all.ai,
	};
	const audit = { projectDetails: {}, checklist: {} };
	const feedback = [{ text: 'Which pages?' }, { text: ' ' }, { text: 'Please check.' }];
	const scanner = version => ({ format: 'accessibility-audit-scanner-export', version, findings: [{}, {}, {}] });
	const expected = [
		['an audit from before versions', audit, { kind: 'audit', version: 0 }],
		...[1, 2, 3, 4, 5].map(version => [`a version ${version} audit`, { schema: 'fettle-workbench-audit', schemaVersion: version, ...audit }, { kind: 'audit', version }]),
		['a version 1 Scanner export', scanner(1), { kind: 'scannerExport', count: 3 }],
		['a version 2 Scanner export', scanner(2), { kind: 'scannerExport', count: 3 }],
		['converted feedback', { convertedFromWordReportAt: '2026-01-02', reviewFeedback: feedback, ...audit }, { kind: 'feedback', count: 2 }],
		['feedback alone', { reviewFeedback: feedback }, { kind: 'feedback', count: 2 }],
		['a converted report with no comments', { convertedFromWordReportAt: '2026-01-02', reviewFeedback: [], ...audit }, { kind: 'audit' }],
		['a setup file', setupDocument(), { kind: 'setup', format: 'fettle-setup' }],
		['a settings file', SettingsFile.build(() => null), { kind: 'setup', format: 'fettle-workbench-settings' }],
		['a profile', all.report.profile, { kind: 'setup', format: 'fettle-profile' }],
		['a report format', all.report.reportKit, { kind: 'setup', format: 'fettle-report-kit-document' }],
		['a question pack', all.checks, { kind: 'setup', format: 'fettle-question-pack' }],
		['a writing style', all.writingStyle, { kind: 'setup', format: 'fettle-ai-style' }],
		['AI settings', all.ai, { kind: 'setup', format: 'fettle-ai-organisation' }],
		['an unsigned pack', bundle, { kind: 'setup', format: 'fettle-team-bundle' }],
		['a signed pack', { format: 'fettle-signed-bundle', version: 1 }, { kind: 'signedPack' }],
		['a locked pack', { format: 'fettle-encrypted-pack', version: 1 }, { kind: 'lockedPack' }],
		['a publisher key file', keyFile, { kind: 'publisherKeys' }],
		['a Word report with comments', commentedReport(['One', 'Two', '']), { kind: 'wordComments', count: 2 }],
		['a Word report without comments', houseTemplate(), { kind: 'wordReport' }],
		['a Word template', makeTemplate({ contentType: TEMPLATE_CONTENT_TYPE }), { kind: 'wordTemplate' }],
	];
	const pdf = await identify('statement.docx', bytesOf('%PDF-1.7\n'));
	check('a PDF is refused, because Report setup cannot read one', !pdf.ok && pdf.code === 'pdf', JSON.stringify(pdf));
	const spaced = await Promise.all([['notes.txt', '\uFEFF\n%PDF-1.4\n'], ['statement.pdf', 'Not a PDF inside']].map(([name, text]) => identify(name, bytesOf(text))));
	check('a PDF is known by its name, or by its first words after blank space', spaced.every(found => !found.ok && found.code === 'pdf'), JSON.stringify(spaced));
	for (const [label, content, wanted] of expected) {
		const bytes = bytesOf(content);
		const found = [await identify('report.docx', bytes), await identify('notes.json', bytes), await identify('', bytes)];
		check(`${label}, whatever its name`, found.every(result => result.ok && Object.entries(wanted).every(([key, value]) => result[key] === value)),
			JSON.stringify(found.map(({ document, comments, ...rest }) => rest)));
	}
	for (const [name, content, medium] of [
		['guide.txt', 'Plain words', 'text'], ['guide.md', '[A link](https://example.test)', 'text'], ['page.html', '<h1>Example</h1>', 'webPage'],
		['talk.vtt', 'WEBVTT', 'transcript'], ['talk.webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0]), 'recording'],
	]) {
		const found = await identify(name, bytesOf(content));
		check(`${name} is for Report setup`, found.kind === 'setupSource' && found.medium === medium, JSON.stringify(found));
	}
	const file = new File([bytesOf(all.checks)], 'checks.json');
	check('a browser File is read the same way', (await FileKind.identify(file)).format === 'fettle-question-pack');

	console.log('\nA pack key');
	const key = await identify('fettle-signing-key.json', bytesOf(signingKey));
	check('is recognised, and nothing of it is passed on', key.kind === 'packKey' && !JSON.stringify(key).includes(signingKey.privateKey) && !('document' in key), JSON.stringify(key));
	const asSetup = await read(signingKey);
	check('is refused as a setup without showing it', !asSetup.ok && asSetup.code === 'key' && !JSON.stringify(asSetup).includes(signingKey.privateKey), JSON.stringify(asSetup));

	console.log('\nFiles that are refused');
	const deep = '['.repeat(100000) + ']'.repeat(100000);
	for (const value of [audit, scanner(1), { reviewFeedback: feedback }, SettingsFile.build(() => null), all.writingStyle, bundle, setupDocument()]) {
		const found = await identify('fenced.json', bytesOf('```json\n' + JSON.stringify(value) + '\n```'));
		check('the file reader refuses Markdown fences around JSON', !found.ok && found.code === 'damaged');
	}
	const oversized = await identify('setup.json', bytesOf(' '.repeat(SetupFile.MAX_BYTES) + JSON.stringify(setupDocument({ preferences: { theme: 'dark' } }))));
	check('setup file size includes the original padding', !oversized.ok && oversized.code === 'too-large');
	for (const [label, name, content, code] of [
		['a spreadsheet', 'holiday.xlsx', Buffer.from([0x50, 0x4b, 3, 4, 0, 0]), 'unknown'],
		['a broken Word file', 'report.docx', Buffer.from([0x50, 0x4b, 3, 4, 0, 0]), 'unreadable'],
		['an old Word file', 'report.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0]), 'old-word'],
		['a program named as a video', 'film.mp4', Buffer.from('MZ\0\0\0\0\0\0'), 'unknown'],
		['a program named as text', 'notes.txt', Buffer.from('MZ\0\0'), 'unknown'],
		['an empty file', 'empty.json', '', 'damaged'],
		['JSON cut short', 'audit.json', '{"schema":"fettle-setup"', 'damaged'],
		['JSON of another program', 'other.json', '{"a":1}', 'unknown'],
		['a list', 'list.json', '[1,2]', 'unknown'],
		['very deep nesting', 'deep.json', deep, 'damaged'],
		['a __proto__ field', 'proto.json', '{"schema":"fettle-profile","values":{"__proto__":{"ok":true}}}', 'damaged'],
		['an audit from a newer Auditpad', 'audit.json', { schema: 'fettle-workbench-audit', schemaVersion: 6, ...audit }, 'newer'],
		['a setup from a newer Auditpad', 'setup.json', { schema: 'fettle-setup', schemaVersion: 2, parts: {} }, 'newer'],
		['a Scanner export with no findings list', 'scan.json', { format: 'accessibility-audit-scanner-export', version: 1, findings: 'x' }, 'damaged'],
		['a stored AI key', 'ai.json', { format: 'fettle-ai-config', version: 1, apiKey: 'x' }, 'key'],
	]) {
		const found = await identify(name, bytesOf(content));
		check(label, !found.ok && found.code === code && found.message.length > 0, JSON.stringify(found));
	}
	for (const odd of [undefined, null, 7, 'text', {}, { name: 'x', bytes: 'text' }]) {
		const found = await FileKind.identify(odd).catch(error => `threw ${error}`);
		check(`${JSON.stringify(odd)} instead of a file`, found.ok === false, found);
	}

	console.log('\nA key anywhere refuses the whole setup file');
	check('the sample opens without one', (await read(setupDocument())).ok, JSON.stringify(await read(setupDocument())));
	const secret = `sk-${'a1b2'.repeat(8)}`;
	const short = 'Vq7Lm2Xc9Rt4';
	const long = `${short}Hb8Nd3Ws`;
	for (const [at, value] of [
		['apiKey', short], ['parts.preferences.api_key', short], ['parts.preferences.userDefaults.testerName', secret],
		['parts.report.profile.values.privateKey', short], ['parts.report.reportKit.token', long], ['parts.report.wordTemplate.password', short],
		['parts.checks.operations.0.guidance', `Use Bearer ${'a1b2'.repeat(8)}`], ['parts.writingStyle.guidance.Authorization', long],
		['parts.ai.service.apiKey', 'x'], ['parts.ai.service.accessCode', 'x'], ['parts.ai.anything', 'x'],
		['name', `-----BEGIN ${'PRIVATE'} KEY-----`],
	]) {
		const found = await read(planted(at, value));
		check(at, !found.ok && found.code === 'key' && !found.setup, JSON.stringify(found));
	}
	const alone = await read({ ...all.ai, service: { ...all.ai.service, apiKey: secret } });
	check('and an older document on its own', !alone.ok && alone.code === 'key');
	const shortcuts = await read(setupDocument({ preferences: { keyBindings: { [Keyboard.ACTIONS[0].id]: '' } } }));
	check('a shortcut setting is no key', shortcuts.ok, JSON.stringify(shortcuts));

	console.log('\nA saved setup');
	const localStorage = memoryStorage({
		a11yAiSettings: JSON.stringify({ version: 2, baseUrl: 'https://ai.example.org/v1', model: 'example-writer', features: {}, apiKey: secret, promptChoices: { 'summary-draft': { source: 'own', task: 'My own words' } } }),
		a11yAiKey: secret,
		a11yAiKeyOrigin: 'https://ai.example.org',
		a11yLocalSetupQuestionPack: JSON.stringify(all.checks),
	});
	const sessionStorage = memoryStorage({ fettleAiConfig: JSON.stringify({ apiKey: secret }) });
	const collected = await SetupFile.collect({ localStorage, sessionStorage });
	const saved = await SetupFile.write(collected, { view: engineView });
	check('holds the AI service without its key or the prompt edits', saved.ok && Boolean(saved.document.parts.ai)
		&& !saved.text.includes(secret) && !/apiKey/i.test(saved.text) && !saved.text.includes('My own words'), JSON.stringify(saved));
	const stray = parts();
	stray.checks.apiKey = secret;
	const cleaned = await SetupFile.write({ name: '', parts: stray }, { view: engineView });
	check('leaves out a field named for a key', cleaned.ok && !cleaned.text.includes(secret), JSON.stringify(cleaned));
	const typed = parts();
	typed.preferences.userDefaults.testerName = secret;
	const inText = await SetupFile.write({ name: '', parts: typed }, { view: engineView });
	check('is not made while a key is in its text', !inText.ok && inText.code === 'key' && !JSON.stringify(inText).includes(secret), JSON.stringify(inText));

	console.log(failures ? `\n${failures} check(s) failed` : '\nAll file reader checks passed');
	process.exit(failures ? 1 : 0);
})().catch(error => { console.error(error); process.exit(2); });
