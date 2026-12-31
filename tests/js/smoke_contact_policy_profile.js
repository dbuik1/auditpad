/* Focused smoke for alternative-format contact policy profiles.
   Run: node tests/js/smoke_contact_policy_profile.js */
'use strict';

process.on('uncaughtException', error => {
	console.error('UNCAUGHT:', error && error.stack || error);
	process.exit(2);
});

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const workbenchCopy = fs.readFileSync(path.join(ROOT, 'app', 'workbench-copy.js'), 'utf8');
const questionBank = fs.readFileSync(path.join(ROOT, 'app', 'question-bank.js'), 'utf8');
const workbenchProfile = fs.readFileSync(path.join(ROOT, 'app', 'workbench-profile.js'), 'utf8');
const reportProse = fs.readFileSync(path.join(ROOT, 'app', 'report-prose.js'), 'utf8');
const workbenchUtils = fs.readFileSync(path.join(ROOT, 'app', 'workbench-utils.js'), 'utf8');
const workbenchQuestionPack = fs.readFileSync(path.join(ROOT, 'app', 'workbench-question-pack.js'), 'utf8');
const workbenchEvidence = fs.readFileSync(path.join(ROOT, 'app', 'workbench-page-identity.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
const workbenchAuditSchema = fs.readFileSync(path.join(ROOT, 'app', 'workbench-audit-schema.js'), 'utf8');
const script = fs.readFileSync(path.join(ROOT, 'app', 'report-content-contract.js'), 'utf8') + '\n' +
	fs.readFileSync(path.join(ROOT, 'app', 'report-readiness-contract.js'), 'utf8') + '\n'
	+ fs.readFileSync(path.join(ROOT, 'app', 'report-readiness.js'), 'utf8') + '\n'
	+ fs.readFileSync(path.join(ROOT, 'app', 'picker-markup.js'), 'utf8') + '\n'
	+ fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');

let failures = 0;
function check(condition, message) {
	if (condition) console.log(`  OK ${message}`);
	else {
		console.error(`FAIL ${message}`);
		failures += 1;
	}
}

function boot(neutral) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.on('jsdomError', error => console.error('JSDOM ERROR:', error && error.stack || error));
	const dom = new JSDOM(html, {
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		virtualConsole,
		url: 'http://localhost/',
	});
	const { window } = dom;
	window.scrollIntoView = () => {};
	window.HTMLElement.prototype.scrollIntoView = () => {};
	window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
	window.localStorage.clear();
	window.eval(workbenchCopy);
	window.eval(questionBank);
	window.eval(workbenchProfile);
	if (neutral === 'layered') {
		// The same neutral policy supplied as a validated audit-layer
		// document instead of the single override object, plus an accent
		// pair so the accent override path is exercised end to end.
		window.FettleProfileLayerDocuments = [{
			schema: 'fettle-profile',
			schemaVersion: 1,
			layer: 'audit',
			id: 'neutral-contact-layered',
			values: {
				alternativeFormatContactPolicy: window.AuditQuestionBank.NEUTRAL_CONTACT_METHOD_POLICY,
				accentColours: {
					light: { accent: '#1d4ed8', accentFill: '#1d4ed8' },
					dark: { accent: '#8ab4f8', accentFill: '#1d4ed8' },
				},
			},
		}];
		// jsdom does not cascade the stylesheet's custom properties, so the
		// theme surfaces the boot reads are supplied here instead — per
		// theme, exactly as the stylesheet defines them, because the boot
		// flips data-theme to read both.
		const surfaceTokens = {
			light: { '--bg': '#f2f3f5', '--bg-card': '#ffffff', '--text-on-accent': '#ffffff' },
			dark: { '--bg': '#13161a', '--bg-card': '#1d2126', '--text-on-accent': '#ffffff' },
		};
		const nativeGetComputedStyle = window.getComputedStyle.bind(window);
		window.getComputedStyle = (element, pseudo) => {
			const styles = nativeGetComputedStyle(element, pseudo);
			if (element !== window.document.documentElement) return styles;
			return new Proxy(styles, {
				get(target, property) {
					if (property === 'getPropertyValue') {
						const theme = window.document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
						return name => surfaceTokens[theme][name] || target.getPropertyValue(name);
					}
					const value = target[property];
					return typeof value === 'function' ? value.bind(target) : value;
				},
			});
		};
	} else if (neutral === 'required') {
		window.FettleContentProfileOverrides = {
			id: 'organisation-required-example',
			version: 1,
			values: {
				alternativeFormatContactPolicy: window.AuditQuestionBank.createContactMethodPolicy({
					minimumMethods: 2,
					wording: {
						managerHint: 'Your organisation profile requires at least one contact with two completed contact methods for alternative-format requests. Choose the methods first so only relevant fields are shown.',
						selectionLabel: 'choose at least two – organisation policy',
						chooseMethods: 'Choose at least two contact methods to meet your organisation profile.',
						chooseRemainingMethod: 'Choose one more contact method to meet your organisation profile.',
						completeMethods: 'Add a second contact method to meet your organisation profile.',
						missingExport: 'Your organisation profile requires two completed contact methods for alternative-format requests.',
						incompleteExport: 'Contact {contact} has only one completed contact method; add a second method to meet your organisation profile.',
					},
				}),
			},
		};
	} else if (neutral) {
		window.FettleContentProfileOverrides = {
			id: 'neutral-contact-example',
			version: 1,
			values: {
				alternativeFormatContactPolicy: window.AuditQuestionBank.NEUTRAL_CONTACT_METHOD_POLICY,
			},
		};
	}
	window.eval(reportProse);
	window.eval(workbenchUtils);
	window.eval(workbenchQuestionPack);
	window.eval(workbenchEvidence);
	window.eval(workbenchAuditSchema);

	window.eval(script);
	window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
	return dom;
}

function exportReviewText(window) {
	window.document.getElementById('export-json-btn').dispatchEvent(new window.Event('click', { bubbles: true }));
	return window.document.querySelector('.validation-list')?.textContent || '';
}

// The methods group is a role="group", which cannot carry aria-required, so
// the requirement lives in the name the group is labelled by: the label span
// is marked required or optional and no aria-required attribute is written.
function methodsRequirement(row) {
	const group = row.querySelector('.ct-method-options');
	const label = row.querySelector('#' + group.getAttribute('aria-labelledby'));
	if (group.hasAttribute('aria-required')) return 'aria-required';
	if (label?.querySelector('.req')) return 'required';
	if (label?.querySelector('.opt')) return 'optional';
	return 'unstated';
}

console.log('Contact-method policy profiles');

// The shipped default requires the contact
// name and one completed contact method from the start; a second method
// stays a recommendation, never a requirement.
const defaultDom = boot(false);
const defaultWindow = defaultDom.window;
const defaultRow = defaultWindow.document.querySelector('#fs-details .contact-row');
const defaultManager = defaultRow.closest('.form-group');
check(defaultManager.querySelector('.field-hint').textContent === defaultWindow.AuditQuestionBank.DEFAULT_CONTACT_METHOD_POLICY.wording.managerHint, 'default guidance asks for one completed method and recommends a second');
check(!/organisation|WCAG/i.test(defaultManager.querySelector('.field-hint').textContent), 'default guidance makes no organisation-policy or WCAG claim');
check(methodsRequirement(defaultRow) === 'required', 'default contact methods state their requirement in the group name, not through aria-required, which the group role cannot carry');
check(defaultRow.querySelector('.ct-name').required, 'the contact name is required from the start, before any method is picked');
const defaultName = defaultRow.querySelector('.ct-name');
defaultName.value = 'Accessibility team';
defaultName.dispatchEvent(new defaultWindow.Event('input', { bubbles: true }));
defaultName.dispatchEvent(new defaultWindow.Event('change', { bubbles: true }));
const defaultEmail = defaultRow.querySelector('.ct-method[value="email"]');
defaultEmail.checked = true;
defaultEmail.dispatchEvent(new defaultWindow.Event('change', { bubbles: true }));
let defaultHint = defaultRow.querySelector('.ct-hint');
check(defaultHint.classList.contains('is-error'), 'a chosen but unfilled method is an error under the one-required default');
const defaultEmailValue = defaultRow.querySelector('.ct-email');
defaultEmailValue.value = 'access@example.test';
defaultEmailValue.dispatchEvent(new defaultWindow.Event('input', { bubbles: true }));
defaultEmailValue.dispatchEvent(new defaultWindow.Event('change', { bubbles: true }));
defaultHint = defaultRow.querySelector('.ct-hint');
check(defaultHint.classList.contains('is-recommend') && defaultHint.textContent === defaultWindow.AuditQuestionBank.DEFAULT_CONTACT_METHOD_POLICY.wording.chooseRemainingMethod, 'one completed method draws an advisory recommendation, not an error');
check(!defaultRow.querySelector('.ct-method-options').classList.contains('is-invalid'), 'a single completed method is never marked invalid under the default policy');
const defaultReview = exportReviewText(defaultWindow);
check(defaultReview.includes(defaultWindow.AuditQuestionBank.DEFAULT_CONTACT_METHOD_POLICY.wording.missingExport), 'export review carries the recommendation wording once one method is complete');
check(!/organisation profile requires/i.test(defaultReview), 'export review no longer claims an organisation requirement by default');
defaultDom.window.close();

// An organisation profile can still make two methods a hard requirement.
const policyDom = boot('required');
const policyWindow = policyDom.window;
const policyRow = policyWindow.document.querySelector('#fs-details .contact-row');
const policyManager = policyRow.closest('.form-group');
check(/organisation profile/i.test(policyManager.querySelector('.field-hint').textContent), 'policy-enabled guidance identifies the organisation profile');
check(!/WCAG/i.test(policyManager.textContent), 'policy-enabled guidance is not presented as a WCAG requirement');
check(methodsRequirement(policyRow) === 'required', 'policy-enabled contact methods state their requirement in the group name');
check(policyRow.querySelector('.ct-name').required, 'policy-enabled profiles require a named contact');
const policyReview = exportReviewText(policyWindow);
check(/organisation profile requires two completed contact methods/i.test(policyReview), 'export review uses the policy-owned requirement wording');
check(!/WCAG/i.test(policyReview), 'export review does not describe organisation policy as WCAG');
policyDom.window.close();

const neutralDom = boot(true);
const neutralWindow = neutralDom.window;
const neutralRow = neutralWindow.document.querySelector('#fs-details .contact-row');
const neutralManager = neutralRow.closest('.form-group');
check(neutralManager.querySelector('.field-hint').textContent === neutralWindow.AuditQuestionBank.NEUTRAL_CONTACT_METHOD_POLICY.wording.managerHint, 'neutral guidance treats alternative-format contact details as optional');
check(!/organisation|WCAG/i.test(neutralManager.textContent), 'neutral contact guidance makes no policy or WCAG claim');
check(methodsRequirement(neutralRow) === 'optional', 'neutral contact methods state they are optional in the group name');
check(!neutralRow.querySelector('.ct-method-options').classList.contains('is-invalid'), 'neutral blank contact methods are not marked invalid');
check(!neutralRow.querySelector('.ct-name').required && !neutralRow.querySelector('.ct-name').classList.contains('is-invalid'), 'neutral blank contact names are optional and valid');
const neutralReview = exportReviewText(neutralWindow);
check(!/alternative-format contact|contact method/i.test(neutralReview), 'neutral export review does not enforce an organisation contact-method rule');

const emailMethod = neutralRow.querySelector('.ct-method[value="email"]');
emailMethod.checked = true;
emailMethod.dispatchEvent(new neutralWindow.Event('change', { bubbles: true }));
check(neutralRow.querySelector('.ct-name').required, 'a contact name becomes required when a neutral-profile contact is used');
check(neutralRow.querySelector('[data-method-status="email"]').textContent.includes('optional'), 'selected contact methods remain optional under the neutral profile');
neutralDom.window.close();

const layeredDom = boot('layered');
const layeredWindow = layeredDom.window;
const layeredRow = layeredWindow.document.querySelector('#fs-details .contact-row');
check(methodsRequirement(layeredRow) === 'optional', 'an audit-layer profile document reaches the running UI');
check(!layeredRow.querySelector('.ct-name').required, 'the layered neutral policy makes contact names optional, same as the override object');

// Accent overrides: applied as theme-scoped custom properties only
// after clearing contrast validation.
const accentStyle = layeredWindow.document.getElementById('profile-accent-overrides');
check(!!accentStyle && accentStyle.textContent.includes('--accent: #1d4ed8')
	&& accentStyle.textContent.includes("[data-theme='dark'] { --accent: #8ab4f8"),
	'a validated accent pair lands as theme-scoped custom properties');

// The export records the effective profile and which layer set each value.
let exportedText = '';
const NativeBlob = layeredWindow.Blob;
layeredWindow.Blob = function (parts, options) { exportedText = parts.join(''); return new NativeBlob(parts, options); };
layeredWindow.URL.createObjectURL = () => 'blob:profile-smoke';
layeredWindow.URL.revokeObjectURL = () => {};
layeredWindow.document.getElementById('export-json-btn').dispatchEvent(new layeredWindow.Event('click', { bubbles: true }));
layeredWindow.document.querySelector('.final-review-overlay [data-act="anyway"]')
	.dispatchEvent(new layeredWindow.Event('click', { bubbles: true }));
const exported = exportedText ? JSON.parse(exportedText) : null;
check(!!exported && exported.contentProfile && exported.contentProfile.id === 'neutral-contact-layered',
	'the export names the effective profile');
check(!!exported && JSON.stringify(exported.contentProfile.layers) === JSON.stringify([{ layer: 'audit', id: 'neutral-contact-layered' }]),
	'the export lists the composing layers');
check(!!exported
	&& exported.contentProfile.provenance.alternativeFormatContactPolicy.layer === 'audit'
	&& exported.contentProfile.provenance.accentColours.layer === 'audit'
	&& exported.contentProfile.provenance.platforms.layer === 'neutral',
	'the export attributes each value to the layer that set it');
layeredDom.window.close();

if (failures) {
	console.error(`\n${failures} contact-policy profile smoke check(s) failed.`);
	process.exit(1);
}

console.log('\nAll contact-policy profile checks passed.');
process.exit(0);
