// why-test: security – a training file must never carry an original, a dropped field or an image
//
// Run: node tests/js/smoke_workbench_training_prep.js
//
// On invented audits (reserved domains, invented names): the preset carries
// only what it names, a closed-set value travels only as a member of its set,
// no listed name or seed reaches the set in any case, spelling or joined
// form, one mapping serves every audit, a surviving original blocks the set
// until the names are extended and the block always clears, donor text can
// never pass for a placeholder, unreadable files are skipped by code, the
// before and after segments rebuild the original and the redacted text, and
// the same input gives the same bytes in any file order.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const Prep = require(path.join(ROOT, 'app', 'workbench-training-prep.js'));
const Redaction = require(path.join(ROOT, 'app', 'workbench-redaction.js'));
const Schema = require(path.join(ROOT, 'app', 'workbench-audit-schema.js'));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log('  OK ' + label);
	} else {
		console.error('  FAIL ' + label + (detail ? `\n       ${detail}` : ''));
		failures++;
	}
}

const file = (name, data) => ({ name, text: JSON.stringify(Schema.create(data)) });

const OBSERVED = 'Tamsin Okoro could not reach the menu with the keyboard.';

function auditA() {
	return {
		projectDetails: {
			'project-title': 'Harbour Service Review',
			'project-url': 'https://harbour-service.example.org/start',
			'tester-name': 'Tamsin Okoro',
			evaluationCommissioner: 'Northgate Trust',
			contacts: [{ name: 'Iolo Penrose', email: 'iolo.penrose@example.org', phone: '01632 960123' }],
		},
		statement: { organisationName: 'Quillfeather Partners', email: 'hello@quillfeather.test' },
		samplePages: [{ id: 'p1', name: 'SAMPLENAMESECRET', url: 'https://harbour-service.example.org/annex-77' }],
		reviewFeedback: [{ comment: 'REVIEWERSECRET' }],
		futureField: 'FUTUREFIELDSECRET',
		findings: [{
			id: 11,
			wcag: '1.1.1',
			wcagText: '1.1.1 Non-text Content',
			wcagCriteria: [{ wcag: '1.1.1', wcagText: '1.1.1 Non-text Content' }],
			description: 'The logo has no text alternative. Write to iolo.penrose@example.org.',
			page: 'FINDINGPAGESECRET',
			pages: ['PAGESSECRET'],
			images: ['data:image/png;base64,PLANTEDIMAGE000'],
			futureNote: 'FINDINGFUTURESECRET',
			severity: 'serious',
		}],
		checklist: {
			'q-p2-keyboard-access': {
				answer: 'no',
				observed: OBSERVED,
				recommendation: 'Make the menu reachable.',
				pages: ['PAGESSECRET'],
				browserResults: [{ text: 'BROWSERRESULTSECRET', image: 'data:image/png;base64,PLANTEDBROWSER' }],
				image: 'data:image/png;base64,PLANTEDCHECK',
				screenshotCaption: 'CAPTIONSECRET',
			},
			'q-p2-pass': { answer: 'yes', passResult: 'Passed for Northgate Trust.' },
			'q-p2-empty': { answer: 'yes', pages: ['PAGESSECRET'] },
			'qx-northgate-trust-logo': { answer: 'no', observed: 'The logo has no alternative.' },
		},
		followUpItems: [{ text: 'Ask Northgate Trust to retest the form.', pages: ['PAGESSECRET'], sourceRecommendations: ['SOURCERECSECRET'] }],
		elementLog: [{ type: 'forms', name: 'Search form', notes: 'Ring 01632 960123 about it.', page: 'FINDINGPAGESECRET' }],
	};
}

function auditB() {
	return {
		projectDetails: { 'project-title': 'Lantern Library', 'tester-name': 'Tamsin Okoro' },
		checklist: { IDSECRET: { answer: 'ANSWERSECRET', observed: 'The menu is fine.' } },
		elementLog: [{ type: 'ELEMENTSECRET', name: 'Plain widget' }],
		findings: [
			{ id: 1, wcag: '2.4.7', description: 'Tamsin Okoro found that Brindle Court is not announced.', severity: 'minor' },
			{ id: 2, wcag: 'WCAGSECRET', description: 'A second finding.', severity: 'SEVERITYSECRET' },
		],
	};
}

const DONOR_TERMS = 'Northgate Trust = organisation\nBrindle Court = place\n';
const files = [file('b-audit.json', auditB()), file('a-audit.json', auditA())];
const prepared = Prep.prepare({ files, termsText: DONOR_TERMS });
const set = Prep.trainingSet(prepared);
const serial = JSON.stringify(set);
const haystack = serial.toLowerCase();

console.log('Preset');
check('the run is ready and not blocked', prepared.ok === true && prepared.missed.length === 0, JSON.stringify(prepared.missed));
[
	'FUTUREFIELDSECRET', 'FINDINGFUTURESECRET', 'FINDINGPAGESECRET', 'PAGESSECRET', 'SAMPLENAMESECRET', 'REVIEWERSECRET',
	'SOURCERECSECRET', 'BROWSERRESULTSECRET', 'CAPTIONSECRET', 'PLANTEDIMAGE000', 'PLANTEDBROWSER', 'PLANTEDCHECK', 'data:',
	'WCAGSECRET', 'SEVERITYSECRET', 'IDSECRET', 'ANSWERSECRET', 'ELEMENTSECRET', 'wcagText', 'Non-text Content', 'qx-northgate-trust-logo', 'q-p2-empty', 'a-audit.json', 'b-audit.json', 'Harbour Service Review', 'Lantern Library',
].forEach(value => check(`not carried: ${value}`, !haystack.includes(value.toLowerCase())));
['1.1.1', '2.4.7', '"severity":"serious"', '"severity":"minor"', '"answer":"no"', 'q-p2-keyboard-access', '"id":"custom"']
	.forEach(value => check(`carried: ${value}`, haystack.includes(value.toLowerCase())));
const bare = set.records.find(record => record.text.observed === 'The menu is fine.');
check('a check outside the closed sets keeps only its text', !!bare && Object.keys(bare).join() === 'audit,kind,text', JSON.stringify(bare));
const bareElement = set.records.find(record => record.text.name === 'Plain widget');
check('an element outside the closed sets keeps only its text', !!bareElement && Object.keys(bareElement).join() === 'audit,kind,text', JSON.stringify(bareElement));

console.log('Originals');
const originals = [
	'Northgate Trust', 'Brindle Court', 'Tamsin Okoro', 'Iolo Penrose', 'iolo.penrose@example.org', '01632 960123',
	'Quillfeather Partners', 'hello@quillfeather.test', 'https://harbour-service.example.org/start', 'harbour-service.example.org',
];
originals.forEach(value => check(`absent from the set: ${value}`, !haystack.includes(value.toLowerCase())));
const heldBefore = prepared.audits.flatMap(audit => audit.entries).flatMap(entry => entry.fields)
	.flatMap(field => field.before.filter(segment => segment.mark === 'original').map(segment => segment.text));
['Tamsin Okoro', 'Northgate Trust', 'iolo.penrose@example.org', '01632 960123', 'Brindle Court']
	.forEach(value => check(`still in the before segments: ${value}`, heldBefore.includes(value)));

console.log('One mapping');
const placeholderFor = (auditNumber, original) => {
	const fields = prepared.audits[auditNumber - 1].entries.flatMap(entry => entry.fields);
	const field = fields.find(item => item.before.some(segment => segment.mark === 'original' && segment.text === original));
	const index = field.before.findIndex(segment => segment.mark === 'original' && segment.text === original);
	return field.after.filter(segment => segment.mark === 'placeholder')[field.before.slice(0, index).filter(segment => segment.mark === 'original').length].text;
};
// Audits are numbered in file-name order, so "a-audit.json" is audit 1.
const first = placeholderFor(1, 'Tamsin Okoro');
const second = placeholderFor(2, 'Tamsin Okoro');
check('the same name has the same placeholder in both audits', first === second && /^\[Person \d+\]$/.test(first), `${first} / ${second}`);
check('the mapping holds the name once', Prep.mapping(prepared).entries.filter(entry => entry.original === 'Tamsin Okoro').length === 1);

console.log('A survivor blocks');
const SURVIVOR_FILE = file('c.json', {
	projectDetails: { 'project-title': 'Survey' },
	checklist: {},
	findings: [{ id: 1, wcag: '1.4.3', description: 'The contrast fails near Brindlefield station.' }],
});
const blocked = Prep.prepare({ files: [SURVIVOR_FILE], termsText: 'Brindle = place\n' });
check('the surviving string is named', blocked.ok && blocked.missed.length === 1 && blocked.missed[0] === 'Brindlefield', JSON.stringify(blocked.missed));
check('there is no training set', Prep.trainingSet(blocked) === null);
check('saving is refused even when agreed', Prep.canSave(blocked, true) === false);
check('the entry marks the survivor', blocked.audits[0].entries[0].missed === 1
	&& blocked.audits[0].entries[0].fields[0].after.some(segment => segment.mark === 'missed' && segment.text === 'Brindlefield'));
const extended = Prep.addTerms('Brindle = place\n', blocked.missed);
check('the string is added on its own line, once', extended === 'Brindle = place\nBrindlefield\n' && Prep.addTerms(extended, blocked.missed) === extended, JSON.stringify(extended));
const cleared = Prep.prepare({ files: [SURVIVOR_FILE], termsText: extended });
check('nothing is missed after adding it', cleared.ok && cleared.missed.length === 0, JSON.stringify(cleared.missed));
check('saving needs agreement', Prep.canSave(cleared, true) === true && Prep.canSave(cleared, false) === false && Prep.canSave(cleared, undefined) === false);
check('the set holds no Brindlefield', !JSON.stringify(Prep.trainingSet(cleared)).includes('Brindlefield'));

console.log('Closed sets');
// A name that equals a closed-set value neither rewrites the value nor blocks
// the run.
const COLLIDING = Prep.prepare({
	files: [file('c.json', {
		projectDetails: { 'project-title': 'Collide', 'tester-name': 'Minor', evaluationCommissioner: 'Element' },
		checklist: { 'q-p2-keyboard-access': { answer: 'no', observed: 'The menu traps focus.' } },
		findings: [{ id: 1, wcag: '1.1.1', severity: 'minor', description: 'The logo has no text.' }],
		elementLog: [{ type: 'forms', name: 'Search box' }],
	})],
	termsText: 'Check = organisation\nFinding = organisation\n',
});
const collidingRecords = (Prep.trainingSet(COLLIDING) || { records: [] }).records;
check('names equal to labels do not block the run', COLLIDING.ok && COLLIDING.missed.length === 0, JSON.stringify(COLLIDING.missed));
check('the labels are carried as they were', collidingRecords.some(record => record.kind === 'finding' && record.severity === 'minor')
	&& collidingRecords.some(record => record.kind === 'check' && record.id === 'q-p2-keyboard-access' && record.answer === 'no')
	&& collidingRecords.some(record => record.kind === 'element' && record.type === 'forms'), JSON.stringify(collidingRecords));

// Loaded without the Workbench's own lists, the module carries no closed-set
// value at all, and the text still travels redacted.
const sandbox = { WorkbenchRedaction: Redaction, WorkbenchAuditSchema: Schema };
vm.createContext(sandbox);
vm.runInContext(`${fs.readFileSync(path.join(ROOT, 'app', 'workbench-training-prep.js'), 'utf8')}\n;globalThis.loaded = WorkbenchTrainingPrep;`, sandbox);
const bareRun = sandbox.loaded.prepare({ files: [file('c.json', {
	projectDetails: { 'project-title': 'Bare' },
	checklist: { 'q-p2-keyboard-access': { answer: 'no', observed: 'The menu traps focus.' } },
	findings: [{ id: 1, wcag: '1.1.1', severity: 'minor', description: 'The logo has no text.' }],
	elementLog: [{ type: 'forms', name: 'Search box' }],
})], termsText: '' });
const bareSet = sandbox.loaded.trainingSet(bareRun);
check('without the lists no closed-set value is carried', !!bareSet && bareSet.records.length === 3
	&& bareSet.records.every(record => Object.keys(record).join() === 'audit,kind,text'), JSON.stringify(bareSet));

console.log('Donor text');
const DETAILS = { 'project-title': 'Survey', 'tester-name': 'Tamsin Okoro', evaluationCommissioner: 'Northgate Trust' };
const oneFile = description => [file('d.json', { projectDetails: DETAILS, checklist: {}, findings: [{ id: 1, wcag: '1.1.1', description }] })];
const textOf = prep => { const made = Prep.trainingSet(prep); return made ? made.records.map(record => record.text.description).join('\n') : null; };
const collapse = value => value.replace(/\s+/g, ' ');

// Each blocks the set with the text found, and adding that text clears it.
[
	['a name in capitals', 'Mr Hollis Quarrender said no. Later HOLLIS QUARRENDER agreed.', ['HOLLIS QUARRENDER'], ['hollis']],
	['names joined by hyphen, underscore or nothing', 'Ask northgate-trust, Tamsin_Okoro or TamsinOkoro.', ['northgate-trust', 'Tamsin_Okoro', 'TamsinOkoro'], ['northgate', 'okoro']],
	['an address that reads as one only in the written file', 'Visit www.\nsomething soon.', ['www. something'], ['www.']],
	['an address the pattern step does not replace', 'Links that start (www.) are read aloud.', ['(www.)'], ['(www.)']],
	['an address fragment in quotation marks', 'Links that start "www." are read aloud.', ['www.'], ['www.']],
	['a surname or a given name on its own', 'Okoro\'s team agreed; ask tamsin later.', ['Okoro', 'tamsin'], ['okoro', 'tamsin']],
	['names joined by a dot, a slash or a dash', 'Mail tamsin.okoro, Northgate/Trust or Northgate\u2013Trust.', ['tamsin.okoro', 'Northgate/Trust', 'Northgate\u2013Trust'], ['okoro', 'northgate']],
	['a name typed without its accents or with another apostrophe', 'SIAN O\u2019NEILL and sia\u0302n agreed.',
		['SIAN O\u2019NEILL', 'sia\u0302n'], ['sian', 'sia\u0302n', 'neill'], 'Si\u00E2n O\'Neill = person\n'],
].forEach(([label, description, expected, gone, listed = '']) => {
	const blockedRun = Prep.prepare({ files: oneFile(description), termsText: listed });
	check(`${label}: blocked with the text found`, JSON.stringify(blockedRun.missed) === JSON.stringify(expected) && Prep.trainingSet(blockedRun) === null
		&& Prep.canSave(blockedRun, true) === false, JSON.stringify(blockedRun.missed));
	check(`${label}: every missed string is text the donor wrote`, blockedRun.missed.every(item => collapse(description).toLowerCase().includes(item.toLowerCase())));
	const clearedRun = Prep.prepare({ files: oneFile(description), termsText: Prep.addTerms(listed, blockedRun.missed) });
	const clearedText = textOf(clearedRun);
	check(`${label}: adding it clears the block`, clearedRun.missed.length === 0 && Prep.canSave(clearedRun, true) === true
		&& clearedText !== null && gone.every(item => !clearedText.toLowerCase().includes(item)), JSON.stringify([clearedRun.missed, clearedText]));
});

// Cleaned or turned into ordinary text, never blocking and never reaching the set.
[
	['an invisible character inside a name', 'Ask Tam​sin Okoro or Northgate​ Trust.', ['tam', 'okoro', 'northgate', 'trust'], 2],
	['a placeholder-shaped original', 'See [Page: tamsin okoro] and [Page: northgate trust] for Tamsin.', ['tamsin', 'okoro', 'northgate'], 3],
	['literal placeholders', 'Replace [Person 1] and [Organisation] with Tamsin Okoro.', ['tamsin', 'okoro'], 1],
	['a name listed with a sharp s and typed with ss', 'Ask dagny strauss or Dagny Strau\u00DF.', ['strau'], 2, 'Dagny Strau\u00DF = person\n'],
].forEach(([label, description, absent, replacements, listed = '']) => {
	const run = Prep.prepare({ files: oneFile(description), termsText: listed });
	const text = textOf(run);
	check(`${label}: not blocked and absent from the set`, run.missed.length === 0 && text !== null && absent.every(item => !text.toLowerCase().includes(item)), JSON.stringify([run.missed, text]));
	const entry = run.audits[0].entries[0];
	const originals = entry.fields[0].before.filter(segment => segment.mark === 'original').length;
	check(`${label}: only real replacements are counted`, entry.replaced === replacements && originals === replacements, JSON.stringify([entry.replaced, originals]));
});

// A page's type is free text, so no placeholder carries one.
const TYPED = Prep.prepare({ files: oneFile('See the Contact page.'), termsText: 'Contact page = page: tamsin okoro\n' });
check('a page type never reaches the set', TYPED.missed.length === 0 && textOf(TYPED) === 'See the [Page].', JSON.stringify([TYPED.missed, textOf(TYPED)]));

// A word the donor keeps is not searched for as part of a name.
const KEPT = Prep.prepare({ files: oneFile('The okoro pattern is fine.'), termsText: 'Okoro = keep\n' });
check('a kept part of a listed name does not block', KEPT.missed.length === 0 && textOf(KEPT) === 'The okoro pattern is fine.', JSON.stringify([KEPT.missed, textOf(KEPT)]));

// A name learned only from a later audit still clears the earlier one.
const LATER = Prep.prepare({
	files: [
		file('a.json', { projectDetails: { 'project-title': 'A' }, checklist: {}, findings: [{ id: 1, wcag: '1.1.1', description: 'The page by Hollis Quarrender is fine.' }] }),
		file('b.json', { projectDetails: { 'project-title': 'B' }, checklist: {}, findings: [{ id: 1, wcag: '1.1.1', description: 'Mr Hollis Quarrender said the menu fails.' }] }),
	],
	termsText: '',
});
check('a name found in a later audit is replaced in an earlier one', LATER.missed.length === 0
	&& !JSON.stringify(Prep.trainingSet(LATER)).toLowerCase().includes('quarrender'), JSON.stringify(LATER.missed));

console.log('Terms and the gate');
// A string the terms format would read as a rule is added as a plain term.
['x = keep', 'a=person', 'p = page: foo', 'Okoro = keep'].forEach(missedString => {
	const terms = Prep.addTerms('', [missedString]);
	const run = Prep.prepare({ files: oneFile(`Say ${missedString} here, as Tamsin Okoro does.`), termsText: terms });
	const text = textOf(run);
	check(`added as a plain term: ${missedString}`, run.missed.length === 0 && text !== null && !text.includes('=') && !text.includes('Okoro'), JSON.stringify([terms, text]));
});
check('only non-empty strings are added', Prep.addTerms('A = person\n', [null, 5, {}, '', '   ', ['x']]) === 'A = person\n');
const original = Prep.prepare({ files: [file('x.json', auditB())], termsText: '' });
check('a copied, hand-built or failed run gives nothing and never throws', [
	() => Prep.trainingSet(Object.assign({}, original)) === null,
	() => Prep.trainingSet({ ok: true, missed: [] }) === null,
	() => Prep.trainingSet(null) === null,
	() => Prep.mapping({ ok: false }) === null,
	() => Prep.mapping(Object.assign({}, original)) === null,
	() => Prep.canSave(Object.assign({}, original), true) === false,
	() => Prep.canSave({ ok: true, missed: [] }, true) === false,
	() => Prep.canSave(Prep.prepare({ files: [], termsText: '' }), true) === false,
	() => Prep.trainingSet(original) !== null && Prep.mapping(original).entries.length > 0 && Prep.canSave(original, true) === true,
].every(attempt => { try { return attempt(); } catch (error) { return false; } }));

console.log('Unreadable files');
const mixed = Prep.prepare({
	files: [
		{ name: 'other.json', text: '{"hello":1}' },
		file('a-audit.json', auditB()),
		{ name: 'notes.json', text: 'not json {' },
		{ name: 'future.json', text: JSON.stringify({ schema: 'fettle-workbench-audit', schemaVersion: 99, projectDetails: {}, checklist: {} }) },
	],
	termsText: '',
});
check('three skipped with their codes and one audit prepared', mixed.ok && mixed.audits.length === 1
	&& JSON.stringify(mixed.skipped) === JSON.stringify([
		{ name: 'future.json', code: 'unsupported-version' },
		{ name: 'notes.json', code: 'not-json' },
		{ name: 'other.json', code: 'not-an-audit' },
	]), JSON.stringify(mixed.skipped));
check('a folder with no audit', JSON.stringify(Prep.prepare({ files: [{ name: 'x.json', text: '[]' }], termsText: '' }))
	=== JSON.stringify({ ok: false, code: 'no-audits', skipped: [{ name: 'x.json', code: 'not-an-audit' }] }));
check('an empty folder', Prep.prepare({ files: [], termsText: '' }).code === 'no-audits');

console.log('Segments');
const observedEntry = prepared.audits[0].entries.find(entry => entry.kind === 'check' && entry.label.id === 'q-p2-keyboard-access');
const observedField = observedEntry.fields.find(field => field.key === 'observed');
const observedRecord = set.records.find(record => record.audit === 1 && record.kind === 'check' && record.id === 'q-p2-keyboard-access');
const joined = segments => segments.map(segment => segment.text).join('');
check('before segments rebuild the original', joined(observedField.before) === OBSERVED, joined(observedField.before));
check('after segments rebuild the redacted text', joined(observedField.after) === observedRecord.text.observed, joined(observedField.after));
check('replaced counts the placeholder segments', observedEntry.replaced === observedEntry.fields.reduce((sum, field) => sum + field.after.filter(segment => segment.mark === 'placeholder').length, 0)
	&& observedEntry.replaced >= 1);
// Two mentions of one tester and one of a contact are three people; the
// address is one more replacement.
const counted = Prep.prepare({
	files: [file('count.json', {
		projectDetails: { 'project-title': 'Count', 'tester-name': 'Tamsin Okoro', contacts: [{ name: 'Iolo Penrose' }] },
		checklist: {},
		findings: [{ id: 1, wcag: '1.1.1', description: 'Tamsin Okoro wrote to Iolo Penrose at iolo.penrose@example.org and Tamsin Okoro replied.' }],
	})],
	termsText: '',
});
check('the totals count a small known input', counted.totals.replacements === 4 && counted.totals.entries === 1
	&& JSON.stringify(counted.totals.byKind) === JSON.stringify([{ kind: 'person', count: 3 }, { kind: 'email', count: 1 }]), JSON.stringify(counted.totals));
check('the kinds are counted largest first', prepared.totals.byKind.length > 0
	&& prepared.totals.byKind.every((item, index, all) => item.count > 0 && (index === 0 || all[index - 1].count >= item.count))
	&& prepared.totals.byKind.reduce((sum, item) => sum + item.count, 0) === prepared.totals.replacements);

console.log('Second reading');
// What a model is given, and what is believed of its reply. The parts hold
// the set's text only after replacement; a reply is kept only where its text
// stands in the part it answers.
const READ_TEXT = 'Tamsin Okoro met Wren Halloran at Marlowe Quay.';
const READ_FILES = () => [file('r.json', {
	projectDetails: DETAILS,
	checklist: {},
	findings: [
		{ id: 1, wcag: '1.1.1', description: READ_TEXT },
		{ id: 2, wcag: '1.1.1', description: READ_TEXT },
		{ id: 3, wcag: '1.1.1', description: 'Tamsin Okoro' },
	],
})];
const READ = Prep.prepare({ files: READ_FILES(), termsText: '' });
const readParts = Prep.secondCheckParts(READ);
const readSerial = JSON.stringify(readParts);
check('the parts hold each replaced string once', readParts.length === 1
	&& readParts[0].filter(text => /^\[Person \d+\] met Wren Halloran at Marlowe Quay\.$/.test(text)).length === 1, readSerial);
check('no original reaches a part', !readSerial.includes('Tamsin') && !readSerial.includes('Okoro'), readSerial);
check('a string that is only a placeholder is left out', !readParts[0].some(text => /^\[Person \d+\]$/.test(text)), readSerial);
check('a blocked run has no parts', Prep.secondCheckParts(blocked).length === 0);
check('a copied or hand-built run has no parts', Prep.secondCheckParts(JSON.parse(JSON.stringify(READ))).length === 0
	&& Prep.secondCheckParts(null).length === 0 && Prep.secondCheckParts({ ok: true }).length === 0);

const LONG = Prep.prepare({ files: oneFile(Array.from({ length: 30 }, (_, index) => `word${index}`).join(' ')), termsText: '' });
const cut = Prep.secondCheckParts(LONG, { items: 2, charsPerItem: 40, chars: 40 });
const cutText = cut.flat();
check('a long string is cut at white space within the limit', cutText.length > 1
	&& cutText.every(piece => piece.length <= 40 && /^word\d+( word\d+)*$/.test(piece)), JSON.stringify(cut));
check('the pieces together hold every word once, in order', cutText.join(' ') === Array.from({ length: 30 }, (_, index) => `word${index}`).join(' '));
check('a part holds no more than its limit of strings', cut.every(part => part.length >= 1 && part.length <= 2), JSON.stringify(cut.map(part => part.length)));
const astral = Prep.secondCheckParts(Prep.prepare({ files: oneFile('ab' + '\u{1F600}'.repeat(12)), termsText: '' }), { charsPerItem: 5 }).flat();
check('a cut never splits one character in two', astral.length > 1 && astral.every(piece => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(piece)), JSON.stringify(astral));

const reply = found => [{ found }];
const foundIn = (found, options) => Prep.secondCheckFound(readParts, reply(found), options || {});
check('a reported name in the part is kept with its kind', JSON.stringify(foundIn([{ text: 'Wren Halloran', kind: 'person' }]))
	=== '[{"text":"Wren Halloran","kind":"person"}]');
check('a name is found in any case and with or without accents', foundIn([{ text: 'WREN  HALLORÁN', kind: 'name' }]).length === 1);
check('a name that is not in the part is dropped', foundIn([{ text: 'Nobody Here', kind: 'person' }]).length === 0);
check('part of a word is not taken for a name', foundIn([{ text: 'Hallo', kind: 'person' }, { text: 'n Hallo', kind: 'person' },
	{ text: 'Wr', kind: 'person' }, { text: 'arlowe Quay', kind: 'place' }, { text: 'me', kind: 'detail' }]).length === 0);
check('one word of a name is kept where it stands whole', JSON.stringify(foundIn([{ text: 'Halloran', kind: 'person' }])) === '[{"text":"Halloran","kind":"person"}]');
check('a name is listed without the punctuation around it', JSON.stringify(foundIn([{ text: '"Marlowe Quay."', kind: 'place' }, { text: '(Wren Halloran)', kind: 'person' }]).map(item => item.text))
	=== '["Marlowe Quay","Wren Halloran"]');
check('a name from another part is dropped', Prep.secondCheckFound([['Nothing here.'], readParts[0]], [{ found: [{ text: 'Wren Halloran', kind: 'person' }] }, { found: [] }]).length === 0);
check('a placeholder and its words are dropped', foundIn([{ text: '[Person 1]', kind: 'person' }, { text: 'Person 1', kind: 'person' }]).length === 0);
check('a name reported twice is listed once', foundIn([{ text: 'Wren Halloran', kind: 'person' }, { text: 'wren halloran', kind: 'person' }]).length === 1);
check('a kept word is dropped', foundIn([{ text: 'Marlowe Quay', kind: 'place' }], { termsText: 'Marlowe Quay = keep\n' }).length === 0);
check('a declined name is dropped', foundIn([{ text: 'Marlowe Quay', kind: 'place' }], { declined: ['marlowe quay'] }).length === 0);
check('an unknown kind and a page are written as a detail', JSON.stringify(foundIn([{ text: 'Wren Halloran', kind: 'celebrity' }, { text: 'Marlowe Quay', kind: 'page' }]).map(item => item.kind))
	=== '["detail","detail"]');
check('a long passage is not taken for a name', foundIn([{ text: 'met Wren Halloran at Marlowe Quay.'.padEnd(90, '.'), kind: 'person' }]).length === 0
	&& Prep.secondCheckFound([['x'.repeat(100)]], reply([{ text: 'x'.repeat(100), kind: 'detail' }])).length === 0);
check('a reply of the wrong shape reports nothing and never throws', [null, 'x', [], [null], [{ found: 'x' }], [{ found: [null, 5, { text: 7 }, { kind: 'person' }] }]]
	.every(replies => Prep.secondCheckFound(readParts, replies).length === 0));

const kinded = Prep.addTerms('', [{ text: 'Wren Halloran', kind: 'person' }, { text: 'Marlowe Quay', kind: 'location' }, { text: 'Home', kind: 'page' }]);
check('a found name is added with its kind', kinded === 'Wren Halloran = person\nMarlowe Quay = place\nHome = detail\n', JSON.stringify(kinded));
const reread = Prep.prepare({ files: READ_FILES(), termsText: kinded });
check('after adding what was found the set holds neither name', reread.missed.length === 0
	&& !JSON.stringify(Prep.trainingSet(reread)).includes('Halloran') && !JSON.stringify(Prep.trainingSet(reread)).includes('Marlowe'));

console.log('Repeatable');
const again = Prep.prepare({ files: files.slice().reverse(), termsText: DONOR_TERMS });
check('the same input gives the same bytes in any file order', JSON.stringify(Prep.trainingSet(again)) === serial);
check('the set holds no date or machine detail', !/\b20\d\d-\d\d-\d\d\b/.test(serial) && Object.keys(set).join() === 'format,version,records');

console.log('Role-like contact names');
{
	const Schema = require('../../app/workbench-audit-schema.js');
	const roleAudit = Schema.create({
		projectDetails: {
			'project-title': 'Harbour Portal',
			'tester-name': 'Tessa Marlow',
			contacts: [{ name: 'Accessibility Contact', email: 'access@example.org' }, { name: 'Disability Officer' }],
		},
		samplePages: [{ name: 'Home', url: 'https://example.org' }],
		checklist: {},
		findings: [
			{ id: 1, title: 'Issue', description: 'Ask Accessibility Contact about web accessibility. Disability Officer checked accessibility.' },
		],
	});
	const res = Prep.prepare({ files: [{ name: 'role-audit.json', text: JSON.stringify(roleAudit) }] });
	const training = Prep.trainingSet(res);
	const desc = training && training.records && training.records[0] && training.records[0].text && training.records[0].text.description;
	check('role-like contact name does not block training prep', res.ok && !res.blocked && Prep.canSave(res, true));
	check('role-like contact is replaced whole while ordinary accessibility text stays intact',
		typeof desc === 'string' && !desc.includes('Accessibility Contact')
			&& !desc.includes('Disability Officer') && desc.includes('web accessibility'));
}

process.exit(failures ? 1 : 0);
