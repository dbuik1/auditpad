/* Smoke test: a recording of an audit, added to a report setup, sends only
   what the person can see in What is sent, and only as client material.

   why-test: client material leaving the device – a recording shows and says a client's names

   Covered, with invented files and no live service:
     - a setup keeps the stills and sentences read from a video, never the
       video itself;
     - a blank template alone may go to any service, and the same template
       with a recording may not;
     - a sentence naming the client or a speaker stays out of the request,
       and a plain one goes;
     - a transcript written without capitals gives no sentences at all;
     - a picture the person removed is gone from the setup and the request;
     - a reply citing a moment the request never gave is not taken as sure;
     - a screen shown twice, or with only typing on it, is one picture.

   Run: node tests/js/smoke_setup_recording.js */
'use strict';

process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });

const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const FettleAi = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const Setup = require(path.join(ROOT, 'app', 'workbench-report-setup.js'));
const SetupAi = require(path.join(ROOT, 'app', 'workbench-setup-ai.js'));
const Recording = require(path.join(ROOT, 'app', 'workbench-setup-recording.js'));
const contract = JSON.parse(require(path.join(ROOT, 'app', 'report-content-contract.js')).rawJson);
const drafts = require(path.join(ROOT, 'tools', 'eval_report_drafts.js'));

const OPTIONS = { contract, label: 'Report format' };
const WORDING = { ask: () => 'Which tools were used to test?', answer: (_, choice) => choice };
const FIELDS = FettleAi.contextFieldsFor(SetupAi.RECORDING_FEATURE_ID, {});

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`);
	}
}

// An invented blank template: headings and empty tables, no client.
const template = drafts.readDocuments({ documents: [{ name: 'Audit template.docx', blocks: [
	{ p: 'Accessibility audit', style: 'Title' },
	{ h: 1, text: 'Scope' },
	{ p: '[Pages tested]' },
	{ h: 1, text: 'How we tested' },
	{ p: '[Tools and assistive technology used]' },
	{ h: 1, text: 'Findings' },
	{ h: 2, text: '[Issue title]' },
	{ p: '[What fails and why]' },
] }] }).readings[0];

const transcript = Recording.readTranscript([
	'WEBVTT',
	'',
	'00:00:04.000 --> 00:00:09.000',
	'<v Orla Brindlecombe>I always test with NVDA and Firefox first, then VoiceOver on an iPhone.',
	'',
	'00:00:12.500 --> 00:00:18.000',
	'<v Orla Brindlecombe>This one is for Quorvane Holdings, so their name goes on the cover.',
	'',
	'00:01:02.000 --> 00:01:07.000',
	'<v Orla Brindlecombe>I delete the severity table from every report before it goes out.',
].join('\n'));
const still = (at, held) => ({ at, held, image: `data:image/jpeg;base64,${Buffer.from(`still at ${at}`).toString('base64')}` });
const video = { looksLike: 'recording', stills: [still(5, 4), still(40, 9)], passages: [], speakers: [], bytes: Buffer.from('not kept') };

const withTemplate = Setup.withFile(Setup.create(), 'Audit template.docx', { outline: template.outline });
const withRecording = Setup.withFile(Setup.withFile(withTemplate, 'audit.webm', video), 'audit.vtt', Object.assign({ looksLike: 'recording' }, transcript));
const kept = withRecording.files.find(file => file.name === 'audit.webm');

check('a setup keeps a video\'s stills and never the video itself',
	kept && kept.stills.length === 2 && !('bytes' in kept) && !JSON.stringify(withRecording).includes('not kept'));
check('a blank template alone may go to any service', Setup.privacy(withTemplate).clientMaterial === false);
check('the same template with a recording is client material', Setup.privacy(withRecording).clientMaterial === true);

const outlineOf = state => SetupAi.outline(Setup.draft(state, OPTIONS), Setup.privacy(state), WORDING, Setup.recordings(state));
const view = outlineOf(withRecording);
const sent = view.safe ? SetupAi.request(view, FIELDS, Setup.privacy(withRecording).clientMaterial) : null;
const words = sent ? JSON.stringify(sent.context) + sent.user : '';

check('a recording request is safe to build and asks as the recording feature', !!sent && sent.feature === SetupAi.RECORDING_FEATURE_ID && sent.clientMaterial === true);
check('a sentence naming the client or a speaker stays out', !/Quorvane|Orla|Brindlecombe/.test(words), words);
check('a plain sentence from the recording goes', /NVDA and Firefox/.test(words), words);
check('the request carries each picture the setup keeps', !!sent && Array.isArray(sent.images) && sent.images.length === 2);

const lower = Recording.readTranscript('WEBVTT\n\n00:00:01.000 --> 00:00:04.000\ni always test with nvda for quorvane holdings.\n');
const quiet = Setup.withFile(withTemplate, 'lower.vtt', Object.assign({ looksLike: 'recording' }, lower));
check('a transcript without capitals gives no sentences', outlineOf(quiet).speech.length === 0);

const fewer = Setup.withoutStill(withRecording, kept.id, 40);
const fewerView = outlineOf(fewer);
check('a removed picture is gone from the setup and the request',
	fewer.files.find(file => file.id === kept.id).stills.length === 1
	&& SetupAi.request(fewerView, FIELDS, true).images.length === 1);

// ---- what a reply may claim ----

const asked = view.questions[0];
const choice = asked && asked.answers[0] && asked.answers[0].id;
const reply = moment => ({ answers: [{ question: asked.id, answer: choice, sure: true, moment }] });
const invented = SetupAi.verify(reply('s99'), view);
const real = SetupAi.verify(reply('s1'), view);
check('a reply needs a question to answer', !!asked && !!choice);
check('a moment the request never gave is not taken as sure', invented.suggestions.length === 1 && invented.suggestions[0].sure === false && invented.suggestions[0].moment === null);
check('a moment the request gave stays sure and points at its place',
	real.suggestions[0].sure === true && real.suggestions[0].moment && real.suggestions[0].moment.name === 'audit.webm' && real.suggestions[0].moment.at === 5);

// ---- which moments of a video are kept ----

const screen = shade => Array.from({ length: 96 * 54 }, (_, at) => (at < 2000 ? shade : 0));
const typing = (shade, cells) => screen(shade).map((value, at) => (at >= 3000 && at < 3000 + cells ? 255 : value));
const moments = Recording.pickMoments([
	{ at: 0, held: 2, thumb: screen(200) },
	{ at: 2, held: 2, thumb: typing(200, 40) },
	{ at: 4, held: 2, thumb: screen(80) },
	{ at: 6, held: 2, thumb: screen(200) },
], 12);
check('a screen shown twice, or with only typing on it, is one picture, kept as last seen',
	moments.length === 2 && moments.some(moment => moment.at === 6 && moment.held === 6), JSON.stringify(moments));
check('over the limit, the screens shown longest are kept', Recording.pickMoments([
	{ at: 0, held: 1, thumb: screen(200) },
	{ at: 1, held: 9, thumb: screen(80) },
	{ at: 10, held: 3, thumb: screen(20) },
], 2).map(moment => moment.at).join() === '1,10');

if (failures) {
	console.error(`\n${failures} check(s) failed.`);
	process.exit(1);
}
console.log('\nAll setup recording checks passed.');
