// Focused smoke for the published privacy policy (privacy/index.html) and the
// copy of it in docs/STORE_LISTING.md: the policy covers both products, and
// what it says each one sends matches what the code declares.
//
// The AI claims are checked against the AI_FEATURES manifest in fettle-ai.js,
// the ceiling on what any feature may send. A new Workbench feature fails
// here until the policy names what it sends.
//
// Run: node tests/js/smoke_privacy_policy.js
'use strict';

const fs = require('fs');
const path = require('path');
const FettleAi = require('../../app/fettle-ai.js');
const { stripJsComments } = require('./helpers/source-text');

const ROOT = path.join(__dirname, '..', '..');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

const normalise = text => text
	.replace(/<style>[\s\S]*?<\/style>/g, ' ')
	.replace(/<[^>]+>/g, ' ')
	.replace(/\*\*|`/g, '')
	.replace(/\s+/g, ' ')
	.trim();

const html = fs.readFileSync(path.join(ROOT, 'privacy', 'index.html'), 'utf8');
const policy = normalise(html);
const listing = fs.readFileSync(path.join(ROOT, 'docs', 'STORE_LISTING.md'), 'utf8');

console.log('Privacy policy');

// ---- scope ----
const pageTitle = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
const pageHeading = (html.match(/<h1>([^<]*)<\/h1>/) || [])[1] || '';
check('the page title and heading cover the whole suite, not the Scanner alone',
	pageTitle !== '' && pageTitle === pageHeading && !pageTitle.includes('Scanner'), `${pageTitle} / ${pageHeading}`);
check('the policy says it covers both products',
	policy.includes('Auditpad Scanner') && policy.includes('Auditpad Workbench'));
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const section = pageHeading
	? listing.match(new RegExp(`### ${escapeRegExp(pageHeading)}\\s*\\n([\\s\\S]*?)\\n---`))
	: null;
check('the store listing carries the policy under the same title', Boolean(section));
if (section) {
	// The footer's page links are navigation, not policy text.
	const paragraphs = [...html.replace(/<footer>[\s\S]*?<\/footer>/, '').matchAll(/<(p|li)>([\s\S]*?)<\/\1>/g)]
		.map(match => normalise(match[2]))
		.filter(text => !/^(Last updated|Open Auditpad Workbench|Contact\.)/.test(text));
	const listed = normalise(section[1]);
	const missing = paragraphs.filter(text => !listed.includes(text));
	check('every paragraph of the published policy is in the store listing copy, word for word',
		paragraphs.length > 10 && missing.length === 0, missing.map(text => text.slice(0, 80)).join(' / '));
}

// ---- the Workbench's own network use ----
// The lookup runs inside the Workbench's start-up handler and needs the
// network, so the host it calls is read from the source.
const script = stripJsComments(fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8'));
const fetchedHosts = [...script.matchAll(/fetch\(\s*[`'"]https:\/\/([^/`'"]+)/g)].map(match => match[1]);
check('the Workbench fetches exactly one outside host, the postcode service',
	fetchedHosts.length === 1 && fetchedHosts[0] === 'api.postcodes.io', fetchedHosts.join(', '));
check('the policy names the postcode service, what it is sent and the control that sends it',
	policy.includes('api.postcodes.io') && policy.includes('sends that postcode, and nothing else from your audit')
	&& /Find address/.test(script) && policy.includes('select Find address'));
// The publisher key file request needs a publisher's live site, so where it
// goes and what it carries are read from the source.
const teamBundle = stripJsComments(fs.readFileSync(path.join(ROOT, 'app', 'workbench-team-bundle.js'), 'utf8'));
const teamPack = stripJsComments(fs.readFileSync(path.join(ROOT, 'app', 'workbench-team-pack.js'), 'utf8'));
check('the signed pack check requests only the publisher key file, without credentials or referrer, as the policy says',
	(teamBundle.match(/\bfetcher\(/g) || []).length === 1
	&& teamBundle.includes("const KEY_FILE_PATH = '/.well-known/auditpad-keys.json'")
	&& /return `https:\/\/\$\{publisher\}\$\{KEY_FILE_PATH\}`/.test(teamBundle)
	&& /credentials:\s*'omit'/.test(teamBundle) && /referrerPolicy:\s*'no-referrer'/.test(teamBundle)
	&& !/\bfetch\(/.test(teamPack)
	&& policy.includes('the Workbench requests the publisher\'s key file from the web domain the pack names, at /.well-known/auditpad-keys.json')
	&& policy.includes('The request sends nothing from your audit, no cookies or sign-in, and not the address of the Workbench page')
	&& policy.includes('Signing a pack sends nothing anywhere'));
check('the policy says what an export records of an organisation pack, and that its template stays in the browser',
	policy.includes('records the pack\'s publisher, revision, file digest and signing key')
	&& policy.includes('is left out of every export'));
check('the policy names the host of the published pages and that it may log IP addresses',
	policy.includes('published with GitHub Pages') && policy.includes('IP addresses'));

// ---- AI ----
const features = FettleAi.AI_FEATURES;
const pixelFeatures = features.filter(feature => feature.sendsPixels).map(feature => feature.id);
check('only the image reading and setup from a recording send an image, as the policy says',
	pixelFeatures.slice().sort().join(',') === 'alt-text-vision-check,report-setup-recording'
	&& policy.includes('In the Scanner, only the image reading described next sends an image')
	&& policy.includes('The pictures are sent as they are'), pixelFeatures.join(', '));
check('no feature sends evidence screenshots, as the policy says',
	features.every(feature => !feature.sends.includes('screenshots'))
	&& policy.includes('No feature sends your evidence screenshots'));
// A feature allowed to send where something leads sends a path field, never
// a full address. Pictures from a recording are sent as they are, so the
// policy names the web addresses and page content they can show instead.
const PATH_FIELDS = ['destinationPath', 'candidatePaths', 'pagePath', 'helpLinks'];
const PICTURES_AS_THEY_ARE = 'report-setup-recording';
check('the policy says pictures from a recording can show web addresses and page content',
	FettleAi.featureById(PICTURES_AS_THEY_ARE).sendsPixels
	&& policy.includes('The pictures are sent as they are, with any names, web addresses, page content or results they show'));
const urlFeatures = features.filter(feature => feature.sendsUrls && feature.id !== PICTURES_AS_THEY_ARE);
check('every feature that sends where a link or page leads sends a path, never a page address',
	urlFeatures.length > 0
	&& urlFeatures.every(feature => feature.sends.some(field => PATH_FIELDS.includes(field)))
	&& features.every(feature => !feature.sends.includes('pageAddresses') && !feature.sends.includes('imageAddresses'))
	&& policy.includes('sends its path without the site\'s address'),
	urlFeatures.map(feature => `${feature.id}: ${feature.sends.join(' ')}`).join('; '));
check('the reviewer-comment summary never sends the reviewer, as the policy says',
	FettleAi.featureById('review-feedback-triage').excludes.includes('commentAuthors')
	&& policy.includes('never the reviewer\'s name'));

const WORKBENCH_FEATURE_SENTENCES = {
	'summary-draft': 'A draft of the summary sends',
	'criterion-prose-polish': 'A rewrite or proofread of a check\'s wording sends',
	'finding-description-draft': 'A draft of a finding sends',
	'action-point-phrasing': 'A rewrite of a follow-up action sends',
	'statement-issue-description': 'A draft of statement wording sends',
	'review-item-disposition': 'A suggested outcome for a review item',
	'report-proofread': 'The report proofread sends',
	'action-point-theme-merge': 'Suggested groups of follow-up actions send',
	'answer-cross-check': 'Cross-checking answers against logged findings sends',
	'evidence-gap-sweep': 'Listing the failures with little recorded evidence',
	'statement-narrative-draft': 'A draft of how the website was tested sends',
	'review-feedback-triage': 'A summary of a reviewer comment sends',
	'training-second-check': 'The check for missed names on Prepare audits for training sends',
	'retest-changelog-draft': 'of the retest changelog',
	'testing-coach': 'The Testing coach is a separate switch there',
	'template-mapping-assist': 'Suggested choices for your organisation\'s Word template send',
	'report-setup-assist': 'Suggested answers when you set up your reports send',
	'report-setup-recording': 'Suggested answers with a recording of an audit',
};
const workbenchFeatures = features.filter(feature => feature.product === 'workbench' && feature.built).map(feature => feature.id);
const unnamed = workbenchFeatures.filter(id => !WORKBENCH_FEATURE_SENTENCES[id] || !policy.includes(WORKBENCH_FEATURE_SENTENCES[id]));
check('the policy says what every built Workbench AI feature sends', unnamed.length === 0, unnamed.join(', '));
const pageContent = workbenchFeatures.filter(id => FettleAi.featureById(id).sendsPageContent && id !== PICTURES_AS_THEY_ARE);
check('the one Workbench feature that sends stored page markup is described with it',
	pageContent.join(',') === 'review-item-disposition' && policy.includes('where one was stored, the element\'s markup'),
	pageContent.join(', '));
check('the policy says AI requests go only to the service the auditor set',
	policy.includes('Every AI request from either product goes only to the service address you set, with your own key if it needs one'));

// ---- the Scanner's own network use ----
// The worker's requests need a live site and a service, so where each one
// goes and what it carries is read from the source.
const worker = stripJsComments(fs.readFileSync(path.join(ROOT, 'extension', 'background', 'service-worker.js'), 'utf8'));
check('the sitemap suggestion requests robots.txt and falls back to sitemap.xml, as the policy says',
	worker.includes('/robots.txt`') && worker.includes('/sitemap.xml`')
	&& policy.includes('requests robots.txt from the site you are auditing')
	&& policy.includes('or the site\'s sitemap.xml where it names none'));
const imageCapture = stripJsComments(fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'image-capture.js'), 'utf8'));
check('the image reading requests the image file without credentials, as the policy says',
	/credentials:\s*'omit'/.test(imageCapture)
	&& policy.includes('which the Scanner requests from the address the page loads it from, without your cookies or sign-in'));
const client = stripJsComments(fs.readFileSync(path.join(ROOT, 'app', 'fettle-ai.js'), 'utf8'));
check('the model list and the connection test are named, as requests that carry no audit data',
	client.includes('\'/models\'') && /async function testConnection/.test(client) && /async function checkModel/.test(client)
	&& policy.includes('the Scanner asks that service for its list of models, and Test connection and Check this model each send it a short fixed test message; none of these sends anything from your audit'));
check('the policy names where the Scanner keeps the key, and that it never travels with the audit',
	policy.includes('Your key is kept for that browser session, or in the local extension storage if you tick Remember my key on this device'));

const SCANNER_FIELD_SENTENCES = {
	navigationSequences: 'the navigation and help links of your sample pages',
	helpLinks: 'the navigation and help links of your sample pages',
	planEntries: 'Sample coverage suggestions send the names and page types of your sample pages',
	candidatePaths: 'with the link text and paths of other pages found on the site',
	questionTip: 'a check\'s question, its tip and the kinds of content found on the page',
	elementTypes: 'a check\'s question, its tip and the kinds of content found on the page',
	exampleTexts: 'That draft and a drafted recommendation also send example texts',
	writingStyle: 'any wording preferences that style sets',
	imageHeadings: 'the nearest heading above it',
};
const scannerFields = new Set(features.filter(feature => feature.product === 'scanner' && feature.built)
	.flatMap(feature => feature.sends));
const unnamedFields = Object.keys(SCANNER_FIELD_SENTENCES)
	.filter(field => scannerFields.has(field) && !policy.includes(SCANNER_FIELD_SENTENCES[field]));
check('the policy names the Scanner fields that reach beyond the page under test',
	unnamedFields.length === 0 && Object.keys(SCANNER_FIELD_SENTENCES).every(field => scannerFields.has(field)),
	unnamedFields.join(', '));
check('the policy names the pages the Scanner opens and the links it offers',
	policy.includes('When you select Scan all sample pages') && policy.includes('Open the Workbench opens the Workbench'));

console.log(failures ? `\nFAILED (${failures})` : '\nPrivacy policy checks passed');
process.exit(failures ? 1 : 0);
