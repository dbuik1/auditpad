// Focused smoke test for the keyless postcode → area lookup on contact addresses.
// Mocks postcodes.io so the test is offline and deterministic, and exercises the
// success path, the "append to existing text" behaviour, a not-found postcode, and
// a network failure.
//
// Run: node tests/js/smoke_postcode.js   (requires jsdom)
process.on('uncaughtException', e => { console.error('UNCAUGHT:', e && e.stack || e); process.exit(2); });
const { bootWorkbench } = require('./helpers/boot-workbench');

let failures = 0;
function assert(cond, msg) {
	if (cond) { console.log('  ✓ ' + msg); }
	else { console.error('  ✗ ' + msg); failures++; }
}

// Mock postcodes.io. The fixture mirrors the real area-level shape (no house/street).
let fetchMode = 'ok';

const { window } = bootWorkbench({
	beforeScripts(win) {
		win.localStorage.clear();
		win.fetch = async (url) => {
			if (fetchMode === 'network') throw new Error('offline');
			if (fetchMode === '404') return { ok: false, status: 404, json: async () => ({ status: 404, error: 'Invalid postcode' }) };
			return {
				ok: true,
				status: 200,
				json: async () => ({
					status: 200,
					result: { postcode: 'SW1A 1AA', admin_ward: "St James's", admin_district: 'Westminster', region: 'London', country: 'England' },
				}),
			};
		};
	},
});

console.log('Postcode lookup');

const row = window.document.querySelector('#fs-details .contact-row');
assert(!!row, 'a contact row with a postcode lookup is rendered');
const name = row.querySelector('.ct-name');
assert(name.required && name.getAttribute('aria-required') === 'true', 'the contact name is required from the start under the one-method default');
assert(!name.classList.contains('is-invalid'), 'a blank contact row is not flagged before anything is entered');
assert((row.querySelector('.ct-hint')?.textContent || '') === '', 'an untouched blank contact shows no hint at all');
name.value = 'Digital Accessibility Team';
name.dispatchEvent(new window.Event('input', { bubbles: true }));
const emailMethod = row.querySelector('.ct-method[value="email"]');
const phoneMethod = row.querySelector('.ct-method[value="phone"]');
const postMethod = row.querySelector('.ct-method[value="post"]');
assert(!!postMethod, 'postal address is offered as an explicit contact method');
assert(row.querySelector('.ct-field-post')?.classList.contains('is-hidden'), 'postal address fields are hidden until postal address is selected');
assert(row.querySelector('.ct-postcode-lookup')?.classList.contains('is-hidden'), 'postcode lookup is hidden until postal address is selected');
emailMethod.focus();
emailMethod.checked = true;
emailMethod.dispatchEvent(new window.Event('change', { bubbles: true }));
assert(window.document.activeElement === emailMethod, 'selecting email keeps focus on the email checkbox');
phoneMethod.focus();
phoneMethod.checked = true;
phoneMethod.dispatchEvent(new window.Event('change', { bubbles: true }));
assert(window.document.activeElement === phoneMethod, 'selecting phone keeps focus on the phone checkbox');
postMethod.focus();
postMethod.checked = true;
postMethod.dispatchEvent(new window.Event('change', { bubbles: true }));
assert(window.document.activeElement === postMethod, 'selecting postal address keeps focus on the postal address checkbox');
const visibleRow = window.document.querySelector('#fs-details .contact-row');
const pcInput = visibleRow.querySelector('.ct-postcode');
const btn = visibleRow.querySelector('.ct-postcode-btn');
const other = visibleRow.querySelector('.ct-other');
const status = visibleRow.querySelector('.ct-postcode-status');
assert(!!visibleRow.querySelector('[data-method-status="email"] .req'), 'the first selected contact method is required under the one-method default');
assert(!!visibleRow.querySelector('[data-method-status="phone"] .opt'), 'a second selected contact method stays optional');
assert(!!visibleRow.querySelector('[data-method-status="post"] .opt'), 'a third selected contact method is optional');
const email = visibleRow.querySelector('.ct-email');
const phone = visibleRow.querySelector('.ct-phone');
const hint = visibleRow.querySelector('.ct-hint');
assert(email.required && email.getAttribute('aria-required') === 'true', 'the first selected contact field is programmatically required under the one-method default');
assert(!phone.required && phone.getAttribute('aria-required') === 'false', 'a second selected contact field is programmatically optional');
assert(!other.required && other.getAttribute('aria-required') === 'false', 'a third selected contact field is programmatically optional');
email.value = 'not-an-email';
email.dispatchEvent(new window.Event('input', { bubbles: true }));
assert(email.classList.contains('is-invalid') && hint.textContent.includes(window.WorkbenchUtils.emailValidationMessage('not-an-email')), 'invalid email format is flagged inline');
email.value = 'digital.accessibility@example.test';
email.dispatchEvent(new window.Event('input', { bubbles: true }));
phone.value = '12345';
phone.dispatchEvent(new window.Event('input', { bubbles: true }));
assert(phone.classList.contains('is-invalid') && hint.textContent.includes(window.WorkbenchUtils.phoneValidationMessage('12345')), 'phone numbers must start with + country code or 0');
phone.value = '01632 960004';
phone.dispatchEvent(new window.Event('input', { bubbles: true }));
assert(!phone.classList.contains('is-invalid'), 'UK-style phone numbers starting with 0 are accepted');
phone.value = '01632 960003';
phone.dispatchEvent(new window.Event('input', { bubbles: true }));
assert(!phone.classList.contains('is-invalid'), 'international phone numbers with + country code are accepted');
assert(!!pcInput && !!btn && !!other && !!status, 'postcode input, button, address field and status are present');
assert(other.tagName.toLowerCase() === 'textarea', 'the address field is a larger multi-line textarea');
assert(!row.querySelector('.ct-address-preset') && !row.querySelector('.ct-preset-btn'), 'the removed organisation address presets stay removed');

function click() { btn.dispatchEvent(new window.Event('click')); }
const tick = () => new Promise(r => setTimeout(r, 0));

(async () => {
	// 1) Success into an empty address field.
	fetchMode = 'ok';
	pcInput.value = 'SW1A 1AA';
	click();
	await tick(); await tick();
	const expected = "St James's, Westminster, London, England, SW1A 1AA";
	assert(other.value === expected, 'area address is composed into the empty address field');
	assert(window.JSON.parse(window.localStorage.getItem('a11yAuditData')).projectDetails.contacts[0].other === expected, 'the composed address is persisted to state');
	assert(status.textContent === window.WorkbenchCopy.contacts.postcode.areaFilled, 'status warns the lookup is area-level only');

	// 2) Looking up again must not duplicate the already-present area.
	click();
	await tick(); await tick();
	assert(other.value === expected, 'a repeat lookup does not duplicate the area');

	// 3) Append to a typed building/street.
	other.value = '10 Downing Street';
	other.dispatchEvent(new window.Event('input'));
	click();
	await tick(); await tick();
	assert(other.value === '10 Downing Street, ' + expected, 'area is appended after a manually typed street');

	// 4) Not-found postcode reports an error and leaves the field untouched.
	fetchMode = '404';
	const before = other.value;
	pcInput.value = 'ZZ99 9ZZ';
	click();
	await tick(); await tick();
	assert(status.classList.contains('is-error') && status.textContent === window.WorkbenchCopy.contacts.postcode.noMatch, 'an unknown postcode shows a not-found error');
	assert(other.value === before, 'the address field is unchanged after a failed lookup');

	// 5) Network failure is handled gracefully.
	fetchMode = 'network';
	click();
	await tick(); await tick();
	assert(status.classList.contains('is-error') && status.textContent === window.WorkbenchCopy.contacts.postcode.unavailable, 'a network failure shows a graceful message');

	// 6) A typed address remains editable and persists.
	other.value = '';
	other.dispatchEvent(new window.Event('input', { bubbles: true }));
	other.value = '1 Example Square\nFAO Digital Accessibility';
	other.dispatchEvent(new window.Event('input', { bubbles: true }));
	assert(/FAO Digital Accessibility/.test(window.JSON.parse(window.localStorage.getItem('a11yAuditData')).projectDetails.contacts[0].other), 'a typed address persists to state and remains editable');

	console.log(failures ? `\nFAILED (${failures})` : '\nAll postcode-lookup checks passed');
	process.exit(failures ? 1 : 0);
})();
