/* Focused smoke – the tag strip a captured screenshot carries.
   The worker builds the tags; the annotation card draws them as chips.
   Pinned:
     - the strip names the rule in words, as the finding card does, and
       never carries the axe rule id;
     - a rule name in American spelling is shown in British English;
     - a finding with no rule name carries no rule tag, and a Scanner
       internal rule id never reaches the strip;
     - a best-practice finding says so, and the criteria lead the strip.
   Runs the worker's own captureTagsForFinding, read out of
   background/service-worker.js, in a vm beside the shipped normaliser.

   Run: node extension/tests/smoke_capture_tags.js */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { functionSourceIn } = require(path.join(__dirname, '..', '..', 'tests', 'js', 'helpers', 'source-text.js'));

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else { failures += 1; console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`); }
}

const worker = fs.readFileSync(path.join(ROOT, 'background', 'service-worker.js'), 'utf8');
const source = functionSourceIn(worker, 'captureTagsForFinding');
check('the worker declares captureTagsForFinding', !!source);

const context = { console };
vm.createContext(context);
for (const file of ['finding.js', 'wcag.js', 'descriptions.js', 'normalise.js']) {
	vm.runInContext(fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8'), context, { filename: file });
}
vm.runInContext(`${source}\nthis.captureTagsForFinding = captureTagsForFinding;`, context, { filename: 'service-worker.js (capture tags)' });
const tags = finding => context.captureTagsForFinding(finding);

const DATE = /^\d{1,2} [A-Z][a-z]{2,3} \d{4}$/;

{
	const out = tags({
		ruleId: 'image-alt',
		axeHelp: 'Images must have alternative text',
		wcagCriteria: [{ wcag: '1.1.1' }],
	});
	check('the criteria lead the strip', out[0] === 'WCAG 1.1.1', JSON.stringify(out));
	check('the strip names the rule in words', out.includes('Images must have alternative text'), JSON.stringify(out));
	check('the strip never carries the axe rule id', !out.includes('image-alt'), JSON.stringify(out));
	check('the strip ends with the capture date', DATE.test(out[out.length - 1]), JSON.stringify(out));
}

{
	const out = tags({
		ruleId: 'color-contrast',
		axeHelp: 'Elements must meet minimum color contrast ratio thresholds',
		wcagCriteria: [{ wcag: '1.4.3' }],
	});
	check('a rule name is shown in British English',
		out.includes('Elements must meet minimum colour contrast ratio thresholds'), JSON.stringify(out));
}

{
	const out = tags({ ruleId: 'region', axeHelp: 'All page content should be contained by landmarks', advisory: true, wcagCriteria: [] });
	const plain = tags({ ruleId: 'region', axeHelp: 'All page content should be contained by landmarks', advisory: false, wcagCriteria: [] });
	check('a best-practice finding says so',
		out.length === plain.length + 1 && out[0].trim() !== '' && !/^WCAG\b/.test(out[0])
		&& JSON.stringify(out.slice(1)) === JSON.stringify(plain), JSON.stringify(out));
}

{
	const out = tags({ ruleId: 'scanner-internal-check', wcagCriteria: [{ wcag: '2.4.4' }] });
	check('a finding with no rule name carries no rule tag, and an internal id never shows',
		out.length === 2 && out[0] === 'WCAG 2.4.4' && DATE.test(out[1]), JSON.stringify(out));
}

if (failures) {
	console.error(`\n${failures} check${failures === 1 ? '' : 's'} failed.`);
	process.exit(1);
}
console.log('\nAll capture tag checks passed.');
process.exit(0);
