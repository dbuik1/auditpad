/* Smoke test — workbench-profile.js, the profile layer composition.
   Drives the module directly in Node: document validation against the
   typed value definitions, layer precedence (jurisdiction < organisation
   < audit over the neutral defaults), per-value provenance, duplicate and
   invalid documents, and the cannot-weaken guarantees — profile values
   have no reach into normative WCAG checks, and the JSON Schema document
   stays in step with the runtime definitions and the compatibility
   registry.
   Run: node tests/js/smoke_profile_layers.js */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const WorkbenchProfile = require(path.join(ROOT, 'app', 'workbench-profile.js'));
const AuditQuestionBank = require(path.join(ROOT, 'app', 'question-bank.js'));
const { orderedIn } = require('./helpers/ordering.js');

let failures = 0;
function check(label, condition) {
	if (condition) { console.log(`PASS: ${label}`); }
	else { failures += 1; console.error(`FAIL: ${label}`); }
}

function layerDocument(layer, id, values) {
	return { schema: 'fettle-profile', schemaVersion: 1, layer, id, values };
}

// ---- document validation ----

check('a well-formed organisation document validates',
	WorkbenchProfile.validateProfileDocument(
		layerDocument('organisation', 'org-example', { platforms: ['Windows'] })
	).ok);
check('a wrong schema id is rejected',
	!WorkbenchProfile.validateProfileDocument(
		{ schema: 'something-else', schemaVersion: 1, layer: 'audit', id: 'x', values: {} }
	).ok);
check('a future schema version is refused rather than guessed at',
	!WorkbenchProfile.validateProfileDocument(
		{ schema: 'fettle-profile', schemaVersion: 2, layer: 'audit', id: 'x', values: {} }
	).ok);
check('an unknown layer is rejected',
	!WorkbenchProfile.validateProfileDocument(layerDocument('national', 'x', {})).ok);
check('an unknown profile value is rejected by name',
	WorkbenchProfile.validateProfileDocument(
		layerDocument('audit', 'x', { reportAnchors: [] })
	).errors.some(error => error.includes('reportAnchors')));
check('a mistyped known value is rejected by the question bank rules',
	!WorkbenchProfile.validateProfileDocument(
		layerDocument('audit', 'x', { accessibilityStatementReviewMonths: 0 })
	).ok);
check('inherited object names do not pass as defined profile values',
	['constructor', 'toString', 'hasOwnProperty'].every(key =>
		!WorkbenchProfile.validateProfileDocument(
			layerDocument('audit', 'x', { [key]: true })
		).ok));
check('an own __proto__ key from parsed JSON is rejected too',
	!WorkbenchProfile.validateProfileDocument(
		layerDocument('audit', 'x', JSON.parse('{"__proto__": {}}'))
	).ok);
check('unknown document fields are rejected, matching the published schema',
	!WorkbenchProfile.validateProfileDocument(
		Object.assign(layerDocument('audit', 'x', { platforms: ['Windows'] }), { notes: 'x' })
	).ok);
check('a document that sets nothing is rejected rather than renaming the profile',
	!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', {})).ok);

// ---- string values (statement wording) ----

check('a statement wording string is accepted',
	WorkbenchProfile.validateProfileDocument(
		layerDocument('organisation', 'org-example', { statementOrganisationName: 'Example Organisation' })
	).ok);
check('every statement wording value is a defined string value',
	['statementOrganisationName', 'statementFeedbackContact', 'statementEmail', 'statementPhone',
		'statementTestedBy', 'statementDisproportionateBurden', 'statementOutOfScope',
		'statementImprovements', 'statementMethodology', 'statementOtherContact', 'statementResponseDays',
		'statementUserContent', 'statementAssurance']
		.every(key => AuditQuestionBank.PROFILE_VALUE_DEFINITIONS[key].type === 'string'
			&& AuditQuestionBank.DEFAULT_CONTENT_PROFILE.values[key] === ''));
check('an empty or whitespace string is rejected rather than stored as wording',
	!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', { statementEmail: '' })).ok
	&& !WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', { statementEmail: '   ' })).ok);
check('a non-string value is rejected for a string value',
	[42, true, null, ['a'], { text: 'a' }].every(value =>
		!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', { statementPhone: value })).ok));
const wordingComposed = WorkbenchProfile.composeProfileLayers([
	layerDocument('organisation', 'org-example', { statementOutOfScope: 'Documents published before 23 September 2018 are out of scope.' }),
]);
check('a composed string value reaches the effective profile, attributed to its layer',
	wordingComposed.ok
	&& wordingComposed.profile.values.statementOutOfScope === 'Documents published before 23 September 2018 are out of scope.'
	&& wordingComposed.provenance.statementOutOfScope.layer === 'organisation'
	&& wordingComposed.provenance.statementDisproportionateBurden.layer === 'neutral');

// ---- statement sections beyond the model ----
// A team may publish more than the model's own sections. The two shapes that
// carry it are validated here rather than trusted, and both are empty in the
// neutral defaults, so an unconfigured Workbench publishes the model alone.

check('the added-section values are empty lists in the neutral defaults',
	['statementCustomSections', 'statementStandardLinks', 'summaryInserts'].every(key =>
		Array.isArray(AuditQuestionBank.DEFAULT_CONTENT_PROFILE.values[key])
		&& !AuditQuestionBank.DEFAULT_CONTENT_PROFILE.values[key].length));
check('a well-formed custom section is accepted',
	WorkbenchProfile.validateProfileDocument(layerDocument('organisation', 'org-example', {
		statementCustomSections: [{ heading: 'How we tested this website', body: 'One paragraph.\n\nAnother paragraph.' }],
	})).ok);
check('a custom section carrying markup is refused',
	!WorkbenchProfile.validateProfileDocument(layerDocument('organisation', 'org-example', {
		statementCustomSections: [{ heading: 'Heading', body: '<p>Markup</p>' }],
	})).ok);
check('a custom section missing a heading or a body is refused',
	[[{ heading: '', body: 'Text.' }], [{ heading: 'Heading', body: '   ' }], [{ heading: 'Heading' }]].every(value =>
		!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', { statementCustomSections: value })).ok));
check('a custom section carrying an unknown key is refused',
	!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', {
		statementCustomSections: [{ heading: 'Heading', body: 'Text.', html: 'no' }],
	})).ok);
check('an empty section list is refused rather than stored as an adaptation',
	!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', { statementCustomSections: [] })).ok);
check('a well-formed standing link is accepted',
	WorkbenchProfile.validateProfileDocument(layerDocument('organisation', 'org-example', {
		statementStandardLinks: [{ label: 'Accessibility help', url: 'https://www.example.com/accessibility' }],
	})).ok);
check('a standing link that is not an http or https address is refused',
	['javascript:alert(1)', 'mailto:someone@example.com', '/accessibility', ''].every(url =>
		!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', {
			statementStandardLinks: [{ label: 'Accessibility help', url }],
		})).ok));
const adapted = WorkbenchProfile.composeProfileLayers([
	layerDocument('organisation', 'org-example', {
		statementCustomSections: [{ heading: 'Our commitment', body: 'We review this statement every year.' }],
		summaryInserts: ['In summary, the website has some non-compliances.'],
	}),
]);
check('composed added sections and summary sentences reach the effective profile, attributed to their layer',
	adapted.ok
	&& adapted.profile.values.statementCustomSections.length === 1
	&& adapted.profile.values.statementCustomSections[0].heading === 'Our commitment'
	&& adapted.provenance.statementCustomSections.layer === 'organisation'
	&& adapted.profile.values.summaryInserts.length === 1
	&& adapted.provenance.summaryInserts.layer === 'organisation'
	&& adapted.provenance.statementStandardLinks.layer === 'neutral');
check('an empty summary insert list is refused rather than stored',
	!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', { summaryInserts: [] })).ok
	&& !WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', { summaryInserts: ['  '] })).ok);

// ---- report format ----
// A profile picks which Word report format an audit starts on. The value is
// validated against the formats available — the one the report kit ships
// and any a page supplies — so a profile cannot name one the generator would
// refuse at generation time.

check('the shipped report format is the neutral default, and no other ships',
	AuditQuestionBank.REPORT_KIT_IDS.join(',') === AuditQuestionBank.DEFAULT_REPORT_KIT_ID
	&& AuditQuestionBank.DEFAULT_REPORT_KIT_ID === 'twelve-area'
	&& AuditQuestionBank.DEFAULT_CONTENT_PROFILE.values.reportKit === AuditQuestionBank.DEFAULT_REPORT_KIT_ID,
	AuditQuestionBank.REPORT_KIT_IDS.join(', '));
check('a shipped report format is accepted from a profile document',
	AuditQuestionBank.REPORT_KIT_IDS.every(id =>
		WorkbenchProfile.validateProfileDocument(layerDocument('organisation', 'org-example', { reportKit: id })).ok));
const unknownKit = WorkbenchProfile.validateProfileDocument(
	layerDocument('organisation', 'org-example', { reportKit: 'wide-margin' })
);
check('an unknown report format is refused, naming the formats available',
	!unknownKit.ok && unknownKit.errors.some(error =>
		error.includes('reportKit') && AuditQuestionBank.REPORT_KIT_IDS.every(id => error.includes(id))),
	(unknownKit.errors || []).join('; '));
check('a non-string report format is refused',
	[42, true, null, ['twelve-area'], { id: 'twelve-area' }].every(value =>
		!WorkbenchProfile.validateProfileDocument(layerDocument('audit', 'x', { reportKit: value })).ok));
const kitComposed = WorkbenchProfile.composeProfileLayers([
	layerDocument('organisation', 'org-example', { reportKit: 'twelve-area' }),
]);
check('a composed report format reaches the effective profile, attributed to its layer',
	kitComposed.ok && kitComposed.profile.values.reportKit === 'twelve-area'
	&& kitComposed.provenance.reportKit.layer === 'organisation');

// ---- composition ----

const neutral = AuditQuestionBank.DEFAULT_CONTENT_PROFILE;
const empty = WorkbenchProfile.composeProfileLayers([]);
check('no documents compose to the neutral defaults',
	empty.ok && empty.profile.id === neutral.id
	&& JSON.stringify(empty.profile.values.platforms) === JSON.stringify(neutral.values.platforms));
check('every neutral value carries neutral provenance',
	empty.ok && Object.values(empty.provenance).every(from => from.layer === 'neutral' && from.id === neutral.id));

const jurisdiction = layerDocument('jurisdiction', 'uk-public-sector', { accessibilityStatementReviewMonths: 6 });
const organisation = layerDocument('organisation', 'org-example', { platforms: ['Windows', 'macOS'], accessibilityStatementReviewMonths: 3 });
const audit = layerDocument('audit', 'audit-override', { assistiveTechnologies: ['NVDA'] });
const composed = WorkbenchProfile.composeProfileLayers([audit, jurisdiction, organisation]);
check('layers compose regardless of the order documents are supplied',
	composed.ok && composed.layers.map(entry => entry.layer).join(',') === 'jurisdiction,organisation,audit');
check('the most specific layer wins a contested value',
	composed.ok && composed.profile.values.accessibilityStatementReviewMonths === 3
	&& composed.provenance.accessibilityStatementReviewMonths.layer === 'organisation');
check('an uncontested override applies over the defaults',
	composed.ok && JSON.stringify(composed.profile.values.assistiveTechnologies) === JSON.stringify(['NVDA'])
	&& composed.provenance.assistiveTechnologies.layer === 'audit');
check('untouched values keep the neutral defaults and say so',
	composed.ok && composed.profile.values.windowsMagnifierMaximumPercent === neutral.values.windowsMagnifierMaximumPercent
	&& composed.provenance.windowsMagnifierMaximumPercent.layer === 'neutral');
check('the effective profile is named after the most specific layer',
	composed.ok && composed.profile.id === 'audit-override');

const duplicate = WorkbenchProfile.composeProfileLayers([organisation, layerDocument('organisation', 'second-org', { platforms: ['Windows'] })]);
check('two documents for one layer are refused', !duplicate.ok && duplicate.errors.some(error => error.includes(organisation.id)));
const withInvalid = WorkbenchProfile.composeProfileLayers([layerDocument('audit', 'x', { nonsense: true })]);
check('one invalid document fails the whole composition', !withInvalid.ok);

// ---- accent colour overrides ----

const VALID_ACCENTS = {
	light: { accent: '#1d4ed8', accentFill: '#1d4ed8' },
	dark: { accent: '#8ab4f8', accentFill: '#8ab4f8' },
};
check('a well-formed accent pair is accepted as a profile value',
	WorkbenchProfile.validateProfileDocument(
		layerDocument('organisation', 'org-brand', { accentColours: VALID_ACCENTS })
	).ok);
check('a malformed accent colour is rejected by shape',
	!WorkbenchProfile.validateProfileDocument(
		layerDocument('organisation', 'org-brand', { accentColours: { light: { accent: 'blue', accentFill: '#1d4ed8' }, dark: VALID_ACCENTS.dark } })
	).ok);
check('unknown accent keys are rejected, matching the published schema',
	!WorkbenchProfile.validateProfileDocument(
		layerDocument('organisation', 'org-brand', { accentColours: { light: { accent: '#1d4ed8', accentFill: '#1d4ed8', hover: '#000000' }, dark: VALID_ACCENTS.dark } })
	).ok
	&& !WorkbenchProfile.validateProfileDocument(
		layerDocument('organisation', 'org-brand', { accentColours: { light: VALID_ACCENTS.light, dark: VALID_ACCENTS.dark, forced: VALID_ACCENTS.dark } })
	).ok);

// The validator runs against the Workbench's real theme surfaces, parsed
// from the stylesheet exactly as the browser boot reads them computed.
const stylesheet = fs.readFileSync(path.join(ROOT, 'app', 'style.css'), 'utf8');
function themeToken(theme, token) {
	const block = theme === 'dark'
		? stylesheet.slice(stylesheet.indexOf(":root[data-theme='dark']"))
		: stylesheet.slice(stylesheet.indexOf(':root {'));
	const match = new RegExp(`${token}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`).exec(block);
	return match ? match[1] : null;
}
const realSurfaces = {};
['light', 'dark'].forEach(theme => {
	realSurfaces[theme] = {
		backgrounds: [themeToken(theme, '--bg'), themeToken(theme, '--bg-card')],
		onFill: themeToken(theme, '--text-on-accent'),
	};
});
check('the stylesheet supplies the surfaces the validator needs',
	['light', 'dark'].every(theme => realSurfaces[theme].backgrounds.every(Boolean) && realSurfaces[theme].onFill));
const passVerdict = WorkbenchProfile.validateAccentColours(VALID_ACCENTS, realSurfaces);
check('a compliant accent pair clears every real surface in both themes', passVerdict.ok === true);
const failVerdict = WorkbenchProfile.validateAccentColours(
	{ light: { accent: '#facc15', accentFill: '#facc15' }, dark: VALID_ACCENTS.dark },
	realSurfaces
);
check('a low-contrast accent pair is refused with the measured ratios',
	!failVerdict.ok && failVerdict.errors.some(error => /\b4\.5:1/.test(error)));
check('the exported contrast floor is the AA text minimum the errors quote',
	WorkbenchProfile.ACCENT_CONTRAST_MINIMUM === 4.5);

// The contrast maths must agree with the Scanner's shared module — one
// WCAG formula across the products, asserted rather than trusted.
const scannerContrast = require(path.join(ROOT, 'extension', 'shared', 'contrast.js'));
const samples = [['#1d4ed8', '#ffffff'], ['#facc15', '#13161a'], ['#2563eb', '#f2f3f5']];
check('the profile contrast maths matches the Scanner contrast module',
	samples.every(([foreground, background]) => {
		const own = WorkbenchProfile.contrastRatio(foreground, background);
		const scanner = scannerContrast.contrastRatio(
			scannerContrast.parseCssColor(foreground), scannerContrast.parseCssColor(background));
		return own !== null && Math.abs(own - scanner) < 0.001;
	}));

// ---- cannot-weaken guarantees ----

const authorities = AuditQuestionBank.CHECK_AUTHORITY;
check('no normative WCAG check exposes a profile value',
	Object.values(authorities).length > 0
	&& Object.values(authorities)
		.filter(metadata => metadata.authority === 'normative')
		.every(metadata => metadata.profileValues.length === 0));
check('every profileable value on any check is a defined typed value',
	Object.values(authorities).every(metadata =>
		metadata.profileValues.every(key => AuditQuestionBank.PROFILE_VALUE_DEFINITIONS[key])));

// ---- schema document consistency ----

const schemaDocument = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'fettle-profile-v1.schema.json'), 'utf8'));
check('the JSON Schema pins the runtime identity',
	schemaDocument.properties.schema.const === WorkbenchProfile.PROFILE_SCHEMA
	&& schemaDocument.properties.schemaVersion.const === WorkbenchProfile.PROFILE_SCHEMA_VERSION);
check('the JSON Schema and the runtime agree on the layers',
	JSON.stringify(schemaDocument.properties.layer.enum) === JSON.stringify(Array.from(WorkbenchProfile.PROFILE_LAYERS)));
check('the JSON Schema and the runtime agree on the profileable values',
	JSON.stringify(Object.keys(schemaDocument.properties.values.properties).sort())
	=== JSON.stringify(Object.keys(AuditQuestionBank.PROFILE_VALUE_DEFINITIONS).sort())
	&& schemaDocument.properties.values.additionalProperties === false);
const schemaWording = schemaDocument.properties.values.properties.alternativeFormatContactPolicy.properties.wording;
check('the JSON Schema requires every wording field the runtime demands',
	JSON.stringify(schemaWording.required.slice().sort())
	=== JSON.stringify(Object.keys(AuditQuestionBank.NEUTRAL_CONTACT_METHOD_POLICY.wording).sort())
	&& schemaWording.additionalProperties === false);
const schemaPolicy = schemaDocument.properties.values.properties.alternativeFormatContactPolicy;
check('the JSON Schema accepts every policy field the runtime accepts',
	JSON.stringify(Object.keys(schemaPolicy.properties).sort())
	=== JSON.stringify(Object.keys(AuditQuestionBank.DEFAULT_CONTACT_METHOD_POLICY).sort())
	&& schemaPolicy.additionalProperties === false);
check('the JSON Schema rejects unknown document fields, matching the runtime',
	schemaDocument.additionalProperties === false);
// A supplied report format may carry any kebab-case id, so the schema
// constrains the shape and leaves availability to the runtime.
const schemaReportKit = schemaDocument.properties.values.properties.reportKit;
const reportKitPattern = new RegExp(schemaReportKit.pattern || '^$');
check('the JSON Schema takes any kebab-case report format id and names no format beyond the shipped one',
	!('enum' in schemaReportKit)
	&& AuditQuestionBank.REPORT_KIT_IDS.every(id => reportKitPattern.test(id))
	&& reportKitPattern.test('example-sections') && !reportKitPattern.test('Not Kebab'),
	JSON.stringify(schemaReportKit));

// ---- registry consistency ----

const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'compatibility', 'registry.json'), 'utf8'));
const byId = Object.fromEntries(registry.entries.map(entry => [entry.id, entry.value]));
check('the profile identity is registered as a protected identifier',
	byId['profile-schema'] === WorkbenchProfile.PROFILE_SCHEMA
	&& byId['profile-version-1'] === WorkbenchProfile.PROFILE_SCHEMA_VERSION);

// ---- delegation seam ----

const scriptSource = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
check('script.js guards on the module and composes layered documents',
	scriptSource.includes('workbench-profile.js must be loaded')
	&& scriptSource.includes('WorkbenchProfile.composeProfileLayers'));
check('index.html loads the module after the question bank and before script.js',
	orderedIn(indexSource, 'question-bank.js', 'workbench-profile.js', 'script.js'));

if (failures) {
	console.error(`${failures} profile-layer smoke check(s) failed.`);
} else {
	console.log('All profile-layer smoke checks passed.');
}
process.exit(failures ? 1 : 0);
