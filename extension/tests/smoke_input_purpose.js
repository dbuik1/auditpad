'use strict';

/* why-test: logic – the purpose a field's wording names, and whether its autocomplete token fits it, decide which fields the input purpose check (1.3.5) puts in front of the auditor

   Smoke test for ScannerInputPurpose. Each case is a field as the page half
   reads it; the expected purpose and flag come from WCAG 2.2's list of input
   purposes and the HTML autofill field names, not from the module. A field
   the reading leaves out expects a null result.
   Run with: node extension/tests/smoke_input_purpose.js */

const path = require('path');
const ScannerInputPurpose = require(path.join(__dirname, '..', 'shared', 'input-purpose.js'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` – ${detail}` : ''}`);
	}
}

// [description, field, expected purpose or null, expected flag]
const CASES = [
	// Wording names the purpose; no token.
	['email label, no token', { label: 'Email address', type: 'text' }, 'email', 'missing'],
	['hyphenated e-mail label', { label: 'E-mail', type: 'text' }, 'email', 'missing'],
	['first name', { label: 'First name' }, 'given-name', 'missing'],
	['surname', { label: 'Surname' }, 'family-name', 'missing'],
	['full name', { label: 'Full name' }, 'name', 'missing'],
	['your name with filler', { label: 'Your name (required)' }, 'name', 'missing'],
	['postcode', { label: 'Postcode' }, 'postal-code', 'missing'],
	['address line 2', { label: 'Address line 2' }, 'address-line2', 'missing'],
	['town or city', { label: 'Town or city' }, 'address-level2', 'missing'],
	['county', { label: 'County' }, 'address-level1', 'missing'],
	['country select', { label: 'Country', type: 'select' }, 'country', 'missing'],
	['phone', { label: 'Phone number', type: 'tel' }, 'tel', 'missing'],
	['organisation', { label: 'Organisation name' }, 'organization', 'missing'],
	['job title', { label: 'Job title' }, 'organization-title', 'missing'],
	['username', { label: 'Username' }, 'username', 'missing'],
	['new password', { label: 'Create a password', type: 'password' }, 'new-password', 'missing'],
	['confirm password', { label: 'Confirm password', type: 'password' }, 'new-password', 'missing'],
	['plain password', { label: 'Password', type: 'password' }, 'current-password', 'missing'],
	['date of birth', { label: 'Date of birth' }, 'bday', 'missing'],
	['date of birth with a format hint is the whole date', { label: 'Date of birth (DD/MM/YYYY)' }, 'bday', 'missing'],
	['birth year', { label: 'Year of birth' }, 'bday-year', 'missing'],
	['card number', { label: 'Card number' }, 'cc-number', 'missing'],
	['name on card', { label: 'Name on card' }, 'cc-name', 'missing'],
	['expiry with a format hint is the whole date', { label: 'Expiry date (MM/YY)' }, 'cc-exp', 'missing'],
	['expiry month', { label: 'Expiry month', type: 'select' }, 'cc-exp-month', 'missing'],
	['security code', { label: 'Security code (CVV)' }, 'cc-csc', 'missing'],
	['gender', { label: 'Gender', type: 'select' }, 'sex', 'missing'],
	['website', { label: 'Website' }, 'url', 'missing'],
	['title drop-down', { label: 'Title', type: 'select' }, 'honorific-prefix', 'missing'],

	// Other sources, read only where the label names nothing.
	['placeholder only', { placeholder: 'Your email' }, 'email', 'missing'],
	['camelCase id', { id: 'firstName' }, 'given-name', 'missing'],
	['snake_case name attribute', { nameAttribute: 'billing_postcode' }, 'postal-code', 'missing'],
	['type alone', { type: 'email' }, 'email', 'missing'],
	['the label wins over the attributes', { label: 'Email', nameAttribute: 'name' }, 'email', 'missing'],
	['a day field takes the birth group', { label: 'Day', context: 'Date of birth' }, 'bday-day', 'missing'],
	['a month field takes the expiry group', { label: 'Month', context: 'Card expiry date', type: 'select' }, 'cc-exp-month', 'missing'],

	// Tokens that fit.
	['email with email', { label: 'Email', autocomplete: 'email' }, 'email', ''],
	['email with username, as sign-in forms use', { label: 'Email', autocomplete: 'username' }, 'email', ''],
	['sectioned billing token', { label: 'Postcode', autocomplete: 'section-a billing postal-code' }, 'postal-code', ''],
	['contact kind before tel', { label: 'Mobile', autocomplete: 'mobile tel' }, 'tel', ''],
	['name accepts a split name token', { label: 'Name', autocomplete: 'given-name' }, 'name', ''],
	['password accepts either password token', { label: 'Password', type: 'password', autocomplete: 'new-password' }, 'current-password', ''],
	['webauthn after the field name', { label: 'Username', autocomplete: 'username webauthn' }, 'username', ''],
	['upper-case token', { label: 'Email', autocomplete: 'EMAIL' }, 'email', ''],
	['token alone on an unworded field', { autocomplete: 'tel' }, 'tel', ''],

	// Tokens that do not fit.
	['email with name', { label: 'Email', autocomplete: 'name' }, 'email', 'mismatch'],
	['first name with family-name', { label: 'First name', autocomplete: 'family-name' }, 'given-name', 'mismatch'],
	['first name with name', { label: 'First name', autocomplete: 'name' }, 'given-name', 'mismatch'],
	['off', { label: 'Email', autocomplete: 'off' }, 'email', 'off'],
	['on counts as no purpose', { label: 'Email', autocomplete: 'on' }, 'email', 'missing'],
	['empty attribute', { label: 'Email', autocomplete: '   ' }, 'email', 'missing'],
	['unknown token', { label: 'Postcode', autocomplete: 'postcode' }, 'postal-code', 'unknown'],

	// Out of the reading.
	['search box', { label: 'Search', nameAttribute: 'q' }, null, null],
	['message', { label: 'Your message', nameAttribute: 'email_body' }, null, null],
	['promo code', { label: 'Promo code' }, null, null],
	['recipient email', { label: 'Recipient’s email' }, null, null],
	['a group about someone else', { label: 'Full name', context: 'Emergency contact' }, null, null],
	['library card number', { label: 'Library card number' }, null, null],
	['country of birth is not an address', { label: 'Country of birth', type: 'select' }, null, null],
	['a title text field', { label: 'Title', type: 'text' }, null, null],
	['nothing to read', { type: 'text' }, null, null],
	['a token that is not a personal detail', { autocomplete: 'one-time-code' }, null, null],
];

CASES.forEach(([description, field, purpose, flag]) => {
	const result = ScannerInputPurpose.evaluateField(field);
	if (purpose === null) {
		check(`${description}: left out`, result === null, JSON.stringify(result));
		return;
	}
	check(`${description}: ${purpose}, ${flag || 'fits'}`,
		!!result && result.purpose === purpose && result.flag === flag,
		JSON.stringify(result));
});

// The suggestion names the purpose; both password tokens where the wording
// leaves the choice open.
{
	const email = ScannerInputPurpose.evaluateField({ label: 'Email', autocomplete: 'name' });
	check('a mismatch suggests the inferred token', email.suggested.join() === 'email');
	const password = ScannerInputPurpose.evaluateField({ label: 'Password', type: 'password' });
	check('a plain password suggests both password tokens', password.suggested.join() === 'current-password,new-password');
}

// The reading groups flagged rows in flag order and proposes only a No.
{
	const rows = [
		{ selector: '#a', flag: '' },
		{ selector: '#b', flag: 'mismatch' },
		{ selector: '#c', flag: 'missing' },
		{ selector: '#d', flag: 'off' },
		{ selector: '#e', flag: 'missing' },
	];
	const reading = ScannerInputPurpose.inputPurposeReading(rows, 5);
	check('flagged rows group in flag order', reading.groups.map(group => group.flag).join() === 'missing,off,mismatch');
	check('a group keeps document order', reading.groups[0].rows.map(row => row.selector).join() === '#c,#e');
	check('fitting rows are the rest', reading.rest.map(row => row.selector).join() === '#a');
	check('a flagged field proposes No', reading.flaggedCount === 4 && reading.proposed === 'no');
	const clean = ScannerInputPurpose.inputPurposeReading([{ selector: '#a', flag: '' }], 1);
	check('a clean reading proposes nothing', clean.proposed === null && clean.flaggedCount === 0);
	const empty = ScannerInputPurpose.inputPurposeReading([], 0);
	check('an empty reading proposes nothing', empty.proposed === null && empty.shown === 0);
	const capped = ScannerInputPurpose.inputPurposeReading(rows, 900);
	check('the true total is kept beside the rows', capped.truncated && capped.total === 900);
}

if (failures) {
	console.error(`\n${failures} input purpose check(s) failed.`);
	process.exit(1);
}
console.log('\nAll input purpose checks passed.');
process.exit(0);
