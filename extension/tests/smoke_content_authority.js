/* Focused smoke for content authority and profile contracts.
   Run: node extension/tests/smoke_content_authority.js */
'use strict';

const fs = require('fs');
const path = require('path');
const bank = require(path.join(__dirname, '..', 'shared', 'question-bank.js'));

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

console.log('Shared content authority proof');

const coverage = bank.validateAuthorityCoverage();
check(coverage.length === 0, `every user-facing check has valid metadata${coverage.length ? `: ${coverage.join(' | ')}` : ''}`);

const questions = Object.values(bank.checklistConfig).flat().flatMap(question => (
	question && question.subQuestion ? [question, question.subQuestion] : [question]
)).filter(Boolean);
check(questions.every(question => question.contentAuthority === bank.checkAuthority(question.id)), 'metadata is attached to each question and sub-question');

const represented = new Set(questions.map(question => question.contentAuthority.category));
check(bank.AUTHORITY_CATEGORIES.every(category => represented.has(category)), 'all five approved authority categories are represented');
check(questions.every(question => bank.AUTHORITY_SOURCES[question.contentAuthority.source]), 'every check references a declared source');

let invalidCategoryRejected = false;
try {
	bank.createAuthorityMetadata({ authority: 'advisory', category: 'opinion', source: 'accessibility-usability-practice' });
} catch (error) {
	invalidCategoryRejected = error instanceof TypeError && error.message.includes('opinion');
}
check(invalidCategoryRejected, 'an invalid authority category is rejected');

let mismatchedAuthorityRejected = false;
try {
	bank.createAuthorityMetadata({ authority: 'normative', category: 'usability-guidance', source: 'accessibility-usability-practice' });
} catch (error) {
	mismatchedAuthorityRejected = error instanceof TypeError && error.message.includes('normative') && error.message.includes('usability-guidance');
}
check(mismatchedAuthorityRejected, 'a mismatched authority level and category are rejected');

let invalidSourceRejected = false;
try {
	bank.createAuthorityMetadata({ authority: 'normative', category: 'wcag-requirement', source: 'unknown-standard' });
} catch (error) {
	invalidSourceRejected = error instanceof TypeError && error.message.includes('unknown-standard');
}
check(invalidSourceRejected, 'an undeclared authority source is rejected');

const defaultProfile = bank.effectiveContentProfile();
check(defaultProfile.id === 'fettle-default-uk' && defaultProfile.version === 1, 'the effective profile carries a stable id and version');
check(JSON.stringify(defaultProfile.values.assistiveTechnologies) === JSON.stringify(['NVDA']), 'the neutral assistive-technology baseline is an explicit profile value – one free screen reader, the licensed tools opt-in');
check(defaultProfile.values.accessibilityStatementReviewMonths === 12 && defaultProfile.values.minimumBodyTextPixels === 16, 'current jurisdictional and advisory thresholds are explicit profile values');
check(defaultProfile.values.alternativeFormatContactPolicy.minimumMethods === 1
	&& defaultProfile.values.alternativeFormatContactPolicy.recommendedMethods === 2, 'the current alternative-format contact rule is an explicit profile value – one method required, a second recommended');
check(/recommended/i.test(defaultProfile.values.alternativeFormatContactPolicy.wording.missingExport)
	&& !/organisation/i.test(defaultProfile.values.alternativeFormatContactPolicy.wording.missingExport), 'the default contact wording is advisory and claims no organisation authority');

const localProfile = bank.effectiveContentProfile({
	id: 'organisation-example',
	version: 3,
	values: {
		assistiveTechnologies: ['NVDA', 'VoiceOver'],
		accessibilityStatementRequired: false,
	},
});
check(localProfile.id === 'organisation-example' && localProfile.version === 3, 'profile identity can be overridden');
check(JSON.stringify(localProfile.values.assistiveTechnologies) === JSON.stringify(['NVDA', 'VoiceOver']) && localProfile.values.accessibilityStatementRequired === false, 'policy values can be overridden without changing defaults');
check(JSON.stringify(bank.DEFAULT_CONTENT_PROFILE.values.assistiveTechnologies) === JSON.stringify(['NVDA']), 'profile resolution does not mutate the shared default');

const neutralProfile = bank.effectiveContentProfile({
	id: 'neutral-example',
	values: { alternativeFormatContactPolicy: bank.NEUTRAL_CONTACT_METHOD_POLICY },
});
check(neutralProfile.values.alternativeFormatContactPolicy.minimumMethods === 0, 'a neutral profile can disable the organisation contact-method rule');
check(!/organisation|WCAG/i.test(neutralProfile.values.alternativeFormatContactPolicy.wording.managerHint), 'neutral contact wording makes no policy or WCAG claim');

let invalidProfileRejected = false;
try {
	bank.effectiveContentProfile({ values: { accessibilityStatementReviewMonths: 0 } });
} catch (error) {
	invalidProfileRejected = error instanceof TypeError && error.message.includes('accessibilityStatementReviewMonths');
}
check(invalidProfileRejected, 'invalid profile values are rejected');

let invalidContactPolicyRejected = false;
try {
	bank.effectiveContentProfile({ values: { alternativeFormatContactPolicy: { minimumMethods: 2, wording: {} } } });
} catch (error) {
	invalidContactPolicyRejected = /wording/.test(error.message);
}
check(invalidContactPolicyRejected, 'an incomplete contact-method policy is rejected');

const statementAuthority = bank.checkAuthority('q-p5-statement-up-to-date');
check(statementAuthority.category === 'uk-regulatory-practice' && statementAuthority.profileValues.includes('accessibilityStatementReviewMonths'), 'UK statement practice points to its profile value');
const helpAuthority = bank.checkAuthority('q-p5-help-section');
check(helpAuthority.category === 'organisation-policy' && helpAuthority.profileValues.includes('consistentHelpContactRequired'), 'the contact-help requirement is not presented as universal WCAG');
const dragonAuthority = bank.checkAuthority('q-p4-dragon-navigation');
check(dragonAuthority.category === 'organisation-policy' && dragonAuthority.profileValues.includes('assistiveTechnologies'), 'brand-named assistive-technology checks are labelled as organisation policy');
const platformAuthority = bank.checkAuthority('q-p3-ios-zoom');
check(platformAuthority.category === 'organisation-policy' && platformAuthority.profileValues.includes('platforms'), 'the platform-specific checks stay tied to the platforms profile value');
check(bank.checkAuthority('q-p3-os-magnifier').category === 'usability-guidance', 'the generic OS-magnifier check is labelled as advisory guidance rather than WCAG conformance');
// The profile values behind the moved checks stay defined, so a profile or a
// question pack can still set them for the checks that now live in a pack.
check(['minimumBodyTextPixels', 'browserSpellcheckRequired', 'browserCustomisationRequired',
	'windowsMagnifierMaximumPercent', 'zoomTextMaximumPercent']
	.every(key => !!bank.PROFILE_VALUE_DEFINITIONS[key]),
	'the profile values the moved checks used stay defined for packs and profiles');
check(bank.checkAuthority('q-p5-transcript').category === 'usability-guidance', 'the all-media transcript check is labelled as broader-than-WCAG guidance');

// The content catalogue exposes one browser global, and every global it
// exposes has a reader; an alias nobody reads is a second entry point that
// only its own comment keeps alive.
console.log('Content catalogue globals');
const EXTENSION = path.join(__dirname, '..');
const copySource = fs.readFileSync(path.join(EXTENSION, 'shared', 'copy.js'), 'utf8');
const copyGlobals = [...copySource.matchAll(/root\.([A-Za-z]+) = /g)].map(match => match[1]);
const readerSources = ['sidepanel', 'background', 'content', 'shared', 'tutorial']
	.flatMap(dir => fs.readdirSync(path.join(EXTENSION, dir)).filter(file => /\.(?:js|html)$/.test(file)).map(file => path.join(dir, file)))
	.filter(file => file !== path.join('shared', 'copy.js'))
	.map(file => fs.readFileSync(path.join(EXTENSION, file), 'utf8'));
check(copyGlobals.length === 1, `copy.js exposes one browser global (${copyGlobals.join(', ')})`);
copyGlobals.forEach(name => {
	const pattern = new RegExp(`\\b${name}\\b`);
	check(readerSources.some(source => pattern.test(source)), `the ${name} global has a reader outside copy.js`);
});

if (failures) {
	console.error(`\n${failures} content-authority smoke check(s) failed.`);
	process.exit(1);
}

console.log('\nAll content-authority checks passed.');
process.exit(0);
