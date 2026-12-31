// why-test: Format changes and partial date entry must preserve a recorded planned fix across storage and statement outputs.
'use strict';

const assert = require('node:assert/strict');
const { bootWorkbench } = require('./helpers/boot-workbench.js');
const { openSettingsPage, closeSettings } = require('./helpers/settings-pages.js');

const SOURCE = 'check:q-p1-alttext-exists';
const RELATED = 'check:q-p5-pdf-accessible';
const SOURCE_TEXT = 'The route map has no text alternative.';
const WORDS = 'the next  website release';

async function waitFor(read, expected) {
	const end = Date.now() + 5000;
	while (read() !== expected) {
		assert.ok(Date.now() < end, `Expected ${expected}, received ${read()}`);
		await new Promise(resolve => setTimeout(resolve, 20));
	}
}

async function main() {
	const { window, document, close } = bootWorkbench({
		beforeScripts(win) {
			win.localStorage.setItem('a11yAuditMode', 'linear');
			win.localStorage.setItem('a11yAuditData', JSON.stringify({
				projectDetails: { 'project-title': 'Test station' },
				checklist: {
					'q-p1-alttext-exists': { answer: 'no', reportText: SOURCE_TEXT },
					'q-p5-pdf-accessible': { answer: 'no', reportText: 'The leaflet is an image.' },
				},
				statement: {
					siteName: 'Test station', organisationName: 'Example organisation', complianceStatus: 'partially',
					burdenClaimed: 'no', outOfScopeClaimed: 'no',
					issuePlans: { [RELATED]: { plannedFix: '2027-05-01' } },
				},
			}));
		},
	});
	try {
		const find = selector => document.querySelector(selector);
		const planned = part => find(`.statement-issue-row [data-plan-field="plannedFix"]${part ? `[data-date-part="${part}"]` : ''}`);
		const stored = () => JSON.parse(window.localStorage.getItem('a11yAuditData')).statement.issuePlans[SOURCE];
		const date = () => stored()?.plannedFix;
		const values = () => JSON.parse(window.localStorage.getItem('a11yLocalSetupProfile'))?.values.reportDates;
		const preview = () => find('.statement-live-preview').innerHTML;
		const savedDate = () => find('[data-recorded-fix-date]:not([hidden])');
		const fire = (element, name) => element.dispatchEvent(new window.Event(name, { bubbles: true }));
		const input = (element, value) => {
			element.value = value;
			fire(element, 'input');
		};
		async function setting(show, required = false) {
			openSettingsPage(document, 'version');
			const select = find('[data-date="fixes"]');
			const box = find('[data-date-required="fixes"]');
			select.value = show;
			fire(select, 'change');
			await waitFor(() => values()?.fixes.show, show);
			if (box.checked !== required) {
				box.checked = required;
				fire(box, 'change');
			}
			await waitFor(() => values()?.fixes.required, required);
			closeSettings(document);
		}

		let downloaded = '';
		const NativeBlob = window.Blob;
		window.Blob = class extends NativeBlob {
			constructor(parts, options) {
				super(parts, options);
				downloaded = parts.find(part => typeof part === 'string') || '';
			}
		};
		window.URL.createObjectURL = () => 'blob:fix-date-smoke';
		window.URL.revokeObjectURL = () => {};
		window.HTMLAnchorElement.prototype.click = () => {};
		const exportReview = () => {
			find('#export-json-btn').click();
			return find('.final-review-overlay');
		};

		assert.equal(planned().type, 'text');
		assert.equal(planned().required, false);
		input(planned(), WORDS);
		await waitFor(date, WORDS);
		assert.ok(preview().includes(WORDS));

		await setting('day', true);
		assert.ok(savedDate().textContent.includes(WORDS));
		assert.ok(preview().includes(WORDS));
		assert.ok(find('.statement-derived-more-text').textContent.includes('1 May 2027'));
		input(find('[data-plan-field="controlledBy"]'), 'supplier');
		await waitFor(() => stored()?.controlledBy, 'supplier');
		assert.equal(date(), WORDS);
		for (const [part, value] of [['day', '31'], ['month', '2'], ['year', '2027']]) input(planned(part), value);
		assert.equal(planned('day').getAttribute('aria-invalid'), 'true');
		assert.equal(date(), WORDS);
		assert.ok(preview().includes(WORDS));
		input(planned('month'), '3');
		await waitFor(date, '2027-03-31');
		assert.equal(savedDate(), null);
		assert.ok(preview().includes('31 March 2027'));

		await setting('month', true);
		assert.equal(planned('month').tagName, 'SELECT');
		assert.ok(savedDate().textContent.includes('2027-03-31'));
		assert.ok(preview().includes('2027-03-31'));
		input(planned('month'), '03');
		input(planned('year'), '2027');
		await waitFor(date, '2027-03');
		assert.ok(preview().includes('March 2027'));
		assert.ok(!preview().includes('31 March 2027'));

		await setting('quarter', true);
		assert.equal(planned('quarter').tagName, 'SELECT');
		assert.ok(savedDate().textContent.includes('2027-03'));
		input(planned('quarter'), 'Q1');
		input(planned('year'), '2027');
		await waitFor(date, '2027-Q1');
		const quarter = 'between January and March 2027';
		assert.ok(preview().includes(quarter));
		assert.ok(!preview().includes(`by ${quarter}`));
		exportReview().querySelector('[data-act="anyway"]').click();
		const exported = JSON.parse(downloaded);
		assert.equal(exported.contentProfile.reportDates.fixes.show, 'quarter');
		const word = JSON.stringify(window.FettleStatementDocument.compose(exported).model);
		assert.ok(word.includes(quarter));
		assert.ok(!word.includes('2027-Q1'));

		input(find('[data-plan-field="sentence"]'), `We plan to describe the map ${quarter}.`);
		await setting('none');
		assert.equal(planned(), null);
		assert.equal(date(), '2027-Q1');
		assert.ok(stored().sentence.includes(quarter));
		assert.ok(!preview().includes(quarter));
		assert.ok(!find('.statement-derived-more-text').textContent.includes('2027-05-01'));

		await setting('quarter', true);
		assert.equal(planned('quarter').value, 'Q1');
		assert.equal(planned('year').value, '2027');
		input(planned('quarter'), '');
		input(planned('year'), '');
		await waitFor(date, undefined);
		const review = exportReview();
		assert.ok(review.textContent.includes(window.WorkbenchCopy.statement.issues.plannedFixMissing(1)));
		assert.ok(review.querySelector('[data-act="anyway"]'));
		review.querySelector('[data-act="back"]').click();
		find('[data-act="statement-download"]').click();
		assert.ok(downloaded.includes(SOURCE_TEXT));
		console.log('PASS: fix date settings, input, fallback, required review, web and Word');
	} finally {
		close();
	}
}

main().then(() => process.exit(0), error => {
	console.error(error);
	process.exit(1);
});
