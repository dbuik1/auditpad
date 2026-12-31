// Focused smoke for the files a stranger meets first in the repository:
// the README, the contributor, security and conduct pages, the GitHub
// issue and pull request templates, and the third-party notices.
//
// Each template is a place someone may paste from a real audit, so each
// has to warn against client data. The notices have to name every
// licence file that travels with vendored code, so a new vendored
// component without a notice fails here.
//
// Run: node tests/js/smoke_public_repository_docs.js
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const exists = file => fs.existsSync(path.join(ROOT, file));

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}

console.log('Public repository documents');

const REQUIRED = [
	'README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md', 'THIRD_PARTY_NOTICES.md',
	'.github/ISSUE_TEMPLATE/bug_report.md', '.github/ISSUE_TEMPLATE/feature_request.md',
	'.github/ISSUE_TEMPLATE/config.yml', '.github/pull_request_template.md',
	'docs/DEVELOPER_TOOLS.md', 'docs/IT_ALLOW_LISTING.md', 'docs/WCAG_EM_ALIGNMENT.md',
];
const absent = REQUIRED.filter(file => !exists(file));
check('every public-facing document exists', absent.length === 0, absent.join(', '));
if (absent.length) {
	console.log(`\nFAILED (${failures})`);
	process.exit(1);
}

// ---- no client data ----
const CLIENT_DATA_WARNING = /never (?:paste|include|commit) client data/i;
['.github/ISSUE_TEMPLATE/bug_report.md', '.github/ISSUE_TEMPLATE/feature_request.md',
	'.github/ISSUE_TEMPLATE/config.yml', '.github/pull_request_template.md',
	'SECURITY.md', 'CONTRIBUTING.md'].forEach(file => {
	check(`${file} warns never to share client data`, CLIENT_DATA_WARNING.test(read(file)));
});
check('blank issues are off, so every issue starts from a template with the warning',
	/^blank_issues_enabled:\s*false\s*$/m.test(read('.github/ISSUE_TEMPLATE/config.yml')));

// ---- code of conduct ----
const conduct = read('CODE_OF_CONDUCT.md');
check('the code of conduct publishes no email address',
	!/@[a-z0-9-]+\./i.test(conduct));

// ---- README and developer tools ----
const readme = read('README.md');
const tools = read('docs/DEVELOPER_TOOLS.md');
const prompts = [...`${readme}\n${tools}\n${read('CONTRIBUTING.md')}`.matchAll(/Read-Host\b[^\n]*/g)].map(match => match[0]);
check('every PowerShell key prompt hides what is typed',
	prompts.length > 0 && prompts.every(line => /-MaskInput|-AsSecureString/.test(line)), prompts.join(' / '));
check('the developer tools keep the Windows PowerShell 5.1 alternative to -MaskInput',
	tools.includes('-AsSecureString') && tools.includes('SecureStringToBSTR'));

// ---- IT allow-listing guide ----
// IT teams approve Auditpad from this guide, so a permission, AI feature or
// bridge origin added in code without a line here fails.
const itGuide = read('docs/IT_ALLOW_LISTING.md');
const manifest = JSON.parse(read('extension/manifest.json'));
const unlistedPermissions = [...(manifest.permissions || []), ...(manifest.host_permissions || [])]
	.filter(permission => !itGuide.includes(`\`${permission}\``));
check('the IT guide names every Scanner permission and host permission',
	unlistedPermissions.length === 0, unlistedPermissions.join(', '));
check('the IT guide gives the minimum browser version the manifest sets',
	itGuide.includes('minimum_chrome_version') && itGuide.includes(String(manifest.minimum_chrome_version)));
const { AI_FEATURES } = require(path.join(ROOT, 'app', 'fettle-ai.js'));
const unlistedFeatures = AI_FEATURES.map(feature => feature.id).filter(id => !itGuide.includes(`\`${id}\``));
check('the IT guide names every AI feature and what it sends',
	AI_FEATURES.length > 0 && unlistedFeatures.length === 0, unlistedFeatures.join(', '));
const { DEFAULT_ORIGINS } = require(path.join(ROOT, 'extension', 'shared', 'bridge-origins.js'));
const unlistedOrigins = DEFAULT_ORIGINS.filter(origin => !itGuide.includes(origin));
check('the IT guide names every Workbench origin the Scanner trusts by default',
	unlistedOrigins.length === 0, unlistedOrigins.join(', '));
check('the IT guide uses a placeholder, never a real store ID',
	!/\b[a-p]{32}\b/.test(itGuide));

// ---- third-party notices ----
const notices = read('THIRD_PARTY_NOTICES.md');
const noticeText = notices.replace(/\s+/g, ' ');
const licenceFiles = [
	...fs.readdirSync(path.join(ROOT, 'extension', 'vendor')).filter(name => /LICENSE/.test(name)).map(name => `extension/vendor/${name}`),
	...fs.readdirSync(path.join(ROOT, 'fonts')).filter(name => /^OFL-/.test(name)).map(name => `fonts/${name}`),
	...fs.readdirSync(path.join(ROOT, 'vendor', 'docx'), { recursive: true })
		.filter(name => /LICENSE/.test(name)).map(name => `vendor/docx/${name.split(path.sep).join('/')}`),
];
const unnamed = licenceFiles.filter(file => !notices.includes(file));
check('the notices name every licence file that travels with vendored code', unnamed.length === 0, unnamed.join(', '));
const axePin = read('extension/vendor/axe-core.txt').match(/^axe-version\s+(\S+)/m);
check('the axe-core notice names the pinned version and its upstream tag',
	Boolean(axePin) && notices.includes(`axe-core ${axePin[1]}`) && notices.includes(`v${axePin[1]}`), axePin ? axePin[1] : 'no pin');
const docxPins = [...read('vendor/docx-libraries.txt').matchAll(/^package\s+(\S+)\s+(\S+)/gm)].map(match => `${match[1]} ${match[2]}`);
const missingDocx = docxPins.filter(pin => !notices.toLowerCase().includes(pin.toLowerCase()));
check('the notices name every Word library at its pinned version',
	docxPins.length === 4 && missingDocx.length === 0, missingDocx.join(', ') || `${docxPins.length} pins`);
check('the notices describe no browser Python runtime', !/Pyodide|\.whl\b|vendor\/licences/.test(notices));
check('the WCAG text names the W3C licence', noticeText.includes('W3C Document License'));
const devDependencies = Object.entries(JSON.parse(read('package.json')).devDependencies || {});
const missingDev = devDependencies.filter(([name, version]) => !notices.includes(`${name} ${version}`)).map(([name]) => name);
const devSection = notices.slice(notices.indexOf('## Development only'));
check('every npm development dependency is listed as development only',
	devDependencies.length > 0 && missingDev.length === 0
	&& devDependencies.every(([name]) => devSection.includes(name)), missingDev.join(', '));

console.log(failures ? `\nFAILED (${failures})` : '\nPublic repository document checks passed');
process.exit(failures ? 1 : 0);
