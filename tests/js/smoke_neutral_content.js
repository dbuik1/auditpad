// Repository neutrality and privacy scan.
//
// Run: node tests/js/smoke_neutral_content.js
//
// AGENTS.md: "Never put identifying contacts, URLs, page content, screenshots,
// or local evidence into source, tests, documentation, commits, logs, or
// distributions." This scan is that rule's enforcement.
//
// It is deliberately pattern-based rather than a list of values to avoid: it
// looks for any email address, host or telephone number that is not
// demonstrably synthetic or an allow-listed third party. A denylist only ever
// catches what someone already thought to add to it, and writing one would
// mean recording the very values the rule exists to keep out.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { isKitInstalled } = require('./helpers/kit-files');

const ROOT = path.join(__dirname, '..', '..');

// Outside the neutrality contract even though it is tracked: vendored
// third-party code is licensed as-is, not authored here.
const SKIP_DIRS = new Set(['vendor']);

// Files exempted with a stated reason. Anything here is a debt, not a licence.
const EXEMPT_FILES = new Map([
	// This file necessarily contains deliberately non-neutral probe strings, so
	// that it can prove its own patterns still match. The probes are asserted
	// against at the end of the run rather than scanned over.
	['tests/js/smoke_neutral_content.js', 'contains the scan\'s own self-test probes'],
]);

const SCANNED_EXTENSIONS = /\.(js|py|json|md|html|css|txt|yml|yaml)$/i;

// A host is neutral when it is reserved for documentation or testing
// (RFC 2606 / RFC 6761), or is a third party this project genuinely depends on
// or links to. Every entry names why it is here.
const ALLOWED_HOSTS = [
	{ pattern: /^(.*\.)?example\.(com|org|net|test)$/i, why: 'RFC 2606 reserved for documentation' },
	{ pattern: /^(.*\.)?example\.[a-z.]+$/i, why: 'example-prefixed synthetic host' },
	{ pattern: /^(.*\.)?example$/i, why: 'RFC 2606 reserved .example top-level domain' },
	{ pattern: /^(.*\.)?(test|invalid|localhost)$/i, why: 'RFC 6761 reserved for testing' },
	{ pattern: /^127(?:\.\d{1,3}){3}$/, why: 'loopback (127.0.0.0/8)' },
	{ pattern: /^(.*\.)?w3\.org$/i, why: 'WCAG and OOXML specifications' },
	{ pattern: /^(.*\.)?(deque\.com|dequeuniversity\.com)$/i, why: 'axe-core rule help links' },
	{ pattern: /^(.*\.)?webaim\.org$/i, why: 'WAVE tool link in the report contract' },
	{ pattern: /^(.*\.)?(github\.com|githubusercontent\.com)$/i, why: 'source and issue links' },
	{ pattern: /^www\.contributor-covenant\.org$/i, why: 'the code of conduct this project adopts' },
	{ pattern: /^dbuik1\.github\.io$/i, why: 'the project\'s GitHub Pages origin, which redirects to the owner\'s domain' },
	{ pattern: /^(.*\.)?auditpad\.org$/i, why: 'the owner\'s domain, where the Workbench and the privacy policy are published' },
	{ pattern: /^(.*\.)?(mozilla\.org|nodejs\.org|npmjs\.com|crbug\.com)$/i, why: 'platform documentation' },
	{ pattern: /^(.*\.)?npmjs\.org$/i, why: 'npm registry resolution URLs in package-lock.json' },
	{ pattern: /^(.*\.)?opencollective\.com$/i, why: 'dependency funding links npm records in the lockfile' },
	{ pattern: /^(.*\.)?(google\.com|googleapis\.com|gstatic\.com|youtube\.com)$/i, why: 'font host and media-embed detection' },
	{ pattern: /^(.*\.)?soundcloud\.com$/i, why: 'media-embed detection fixture' },
	{ pattern: /^(.*\.)?microsoft\.com$/i, why: 'Word and accessibility documentation' },
	{ pattern: /^(.*\.)?gov\.uk$/i, why: 'GDS guidance and legislation' },
	{ pattern: /^(.*\.)?section508\.gov$/i, why: 'Trusted Tester methodology citations in the research record' },
	{ pattern: /^section508coordinators\.github\.io$/i, why: 'Trusted Tester published test pages cited in the research record' },
	{ pattern: /^(.*\.)?digitalaccessibilitycentre\.org$/i, why: 'published auditor methodology cited in the research record' },
	{ pattern: /^(.*\.)?legalservicesboard\.org\.uk$/i, why: 'published public-body audit report cited in the research record' },
	{ pattern: /^(.*\.)?(tpgi\.com|tetralogical\.com|levelaccess\.com|barrierbreak\.com|vispero\.com|adrianroselli\.com)$/i, why: 'methodology and assistive-technology sources cited in the research record' },
	{ pattern: /^(.*\.)?bdadyslexia\.org\.uk$/i, why: 'British Dyslexia Association style guide, the provenance of the readability checks' },
	{ pattern: /^(.*\.)?equalityadvisoryservice\.com$/i, why: 'EASS link the model accessibility statement legally requires' },
	{ pattern: /^(.*\.)?equalityni\.org$/i, why: 'ECNI link for the Northern Ireland PSBAR accessibility statement preset' },
	{ pattern: /^(.*\.)?postcodes\.io$/i, why: 'postcode lookup service the product calls' },
	{ pattern: /^(.*\.)?pypi\.org$/i, why: 'package index the report kit is pinned against' },
	{ pattern: /^(.*\.)?accessibilityinsights\.io$/i, why: 'researched reference product' },
	{ pattern: /^(.*\.)?(nngroup\.com|cs\.ubc\.ca|faculty\.washington\.edu|itsaccessibility\.syr\.edu|podfeet\.com)$/i, why: 'accessibility tool guides and interface-design studies' },
	{ pattern: /^(.*\.)?(anthropic\.com|claude\.ai)$/i, why: 'contributor tooling references' },
	{ pattern: /^(.*\.)?openrouter\.ai$/i, why: 'the worked example of an OpenAI-compatible service in the AI settings hint and the research record' },
	{ pattern: /^api\.(groq\.com|mistral\.ai)$/i, why: 'AI services offered by name in the AI settings' },
	{ pattern: /^(.*\.)?(typesafe\.ai|truefoundry\.com|arxiv\.org|aireiter\.com|huggingface\.co|springer\.com|acm\.org|iclr\.cc)$/i, why: 'model and literature sources cited in the classifier research record' },
	{ pattern: /^(.*\.)?(developer\.chrome\.com|docs\.vllm\.ai|zenodo\.org)$/i, why: 'browser, model-serving and dataset sources cited in the alt-text research record' },
	{ pattern: /^(.*\.)?(ico\.org\.uk|ai-act-service-desk\.ec\.europa\.eu|spdx\.org|docs\.litellm\.ai|labs\.cloudsecurityalliance\.org|developers\.openai\.com|attack\.mitre\.org)$/i, why: 'regulatory, licence, security and AI-service sources cited in planning documents' },
	{ pattern: /^(.*\.)?(json-schema\.org|purl\.org|purl\.oclc\.org|openoffice\.org|oasis-open\.org|openxmlformats\.org)$/i, why: 'schema, OOXML and Strict OOXML (ISO/IEC 29500) namespaces' },
	{ pattern: /^(.*\.)?creativecommons\.org$/i, why: 'licence reference' },
	{ pattern: /^(.*\.)?sitemaps\.org$/i, why: 'sitemap protocol namespace, which every sitemap file names' },
	{ pattern: /^(.*\.)?(sil|openfontlicense)\.org$/i, why: 'SIL Open Font License canonical text' },
];

// Telephone numbers reserved for fiction, so a test can never dial a person.
// Ofcom reserves 01632 960000-960999; NANP reserves 555-0100 to 555-0199.
const FICTIONAL_PHONE = /(^|\D)(01632\s?960\d{3}|\+?\d{1,3}[\s-]?555[\s-]?01\d{2})(\D|$)/;
// UK-shaped numbers that are not from the fictional range.
const UK_PHONE = /(^|[^\d+])(0\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4})(?!\d)/g;
// International form with the trunk zero in brackets - "+44 (0)1632 960001".
// The plain UK pattern cannot see these: it needs a 0 followed by digits, and
// here the 0 is closed off by the bracket. Two real numbers reached the tree
// through exactly this gap.
const INTERNATIONAL_PHONE = /\+\d{1,3}\s?\(0\)\s?(\d[\d\s-]{7,})/g;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_HOST = /https?:\/\/([A-Za-z0-9.-]+)/g;
// Bare domains written without a scheme - the form the URL host pattern
// cannot see. Confined to tests and fixtures, where a real domain would
// stand in for a real site; documentation legitimately names bare hosts.
const BARE_HOST = /(?<![\w@.-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|edu|gov|eu|us|de|fr|app|dev|info|biz|online|site|uk))(?![\w.-])/gi;

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

function hostIsNeutral(host) {
	return ALLOWED_HOSTS.some(entry => entry.pattern.test(host));
}

// The scan covers what the repository publishes or would publish: tracked
// files plus untracked files that are not ignored. Ignored content - local
// audit exports at the root, virtual environments, generated output - is
// user-local data the retention policy forbids inspecting, so the listing
// comes from git rather than a directory walk. Git also reports forward
// slashes on every platform, which the path-scoped checks below rely on.
let gitListing;
try {
	gitListing = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' });
} catch (error) {
	console.error(`The neutrality scan needs git to list repository files: ${error.message}`);
	process.exit(1);
}
const files = gitListing.split('\0')
	.filter(Boolean)
	.filter(name => SCANNED_EXTENSIONS.test(name))
	.filter(name => !name.split('/').some(part => SKIP_DIRS.has(part)))
	.filter(name => !isKitInstalled(name));
check('the scan found files to inspect', files.length > 50, `${files.length} files`);

const emailFindings = [];
const hostFindings = [];
const phoneFindings = [];
let scanned = 0;

for (const relative of files) {
	if (EXEMPT_FILES.has(relative)) continue;
	let text;
	try { text = fs.readFileSync(path.join(ROOT, relative), 'utf8'); } catch (e) { continue; }
	scanned += 1;

	for (const match of text.matchAll(EMAIL)) {
		const domain = match[0].split('@')[1];
		if (!hostIsNeutral(domain)) emailFindings.push(`${relative}: ${match[0]}`);
	}
	for (const match of text.matchAll(URL_HOST)) {
		if (!hostIsNeutral(match[1])) hostFindings.push(`${relative}: ${match[1]}`);
	}
	// Telephone numbers and bare domains only matter in fixtures and tests,
	// where they stand in for a real contact or site. Documentation and
	// source rarely carry them.
	if (/^tests\/|fixtures\//.test(relative)) {
		for (const match of text.matchAll(BARE_HOST)) {
			if (!hostIsNeutral(match[1])) hostFindings.push(`${relative}: ${match[1]}`);
		}
		for (const match of text.matchAll(UK_PHONE)) {
			const candidate = match[2];
			if (!FICTIONAL_PHONE.test(candidate)) phoneFindings.push(`${relative}: ${candidate}`);
		}
		for (const match of text.matchAll(INTERNATIONAL_PHONE)) {
			// Normalise to the trunk-zero form the fictional ranges are written in.
			const candidate = `0${match[1].trim()}`;
			if (!FICTIONAL_PHONE.test(candidate)) phoneFindings.push(`${relative}: ${match[0]}`);
		}
	}
}

check('the scan inspected the repository', scanned > 50, `${scanned} files scanned`);

check(
	'no email address outside the reserved and allow-listed domains',
	emailFindings.length === 0,
	[...new Set(emailFindings)].slice(0, 20).join('\n  '),
);
check(
	'no host outside the reserved and allow-listed domains',
	hostFindings.length === 0,
	[...new Set(hostFindings)].slice(0, 20).join('\n  '),
);
check(
	'no telephone number outside the ranges reserved for fiction',
	phoneFindings.length === 0,
	[...new Set(phoneFindings)].slice(0, 20).join('\n  '),
);

// Every exemption must still exist, so a stale entry cannot quietly widen the
// scan's blind spot once the file it names is deleted.
for (const [relative, why] of EXEMPT_FILES) {
	check(
		`the exemption for ${relative} still names a real file (${why})`,
		fs.existsSync(path.join(ROOT, relative)),
		'remove the exemption once the file is gone',
	);
}

// Guard the scan itself: a pattern that stopped matching would report a clean
// repository having examined nothing.
const probe = 'contact person@realorg.example-not-reserved.uk at https://realorg.example-not-reserved.uk';
check(
	'the scan still recognises a non-neutral address and host',
	[...probe.matchAll(EMAIL)].some(m => !hostIsNeutral(m[0].split('@')[1]))
	&& [...probe.matchAll(URL_HOST)].some(m => !hostIsNeutral(m[1])),
);
check(
	'the scan still recognises a bare domain written without a scheme',
	[...'seen at realorg-not-reserved.uk in a fixture'.matchAll(BARE_HOST)].some(m => !hostIsNeutral(m[1])),
);
check(
	'the scan still recognises a real-looking telephone number',
	!FICTIONAL_PHONE.test('0113 496 0000') && FICTIONAL_PHONE.test('01632 960001'),
);
const bracketedProbe = 'call +44 (0)113 496 0000 or +44 (0)1632 960001';
const bracketedHits = [...bracketedProbe.matchAll(INTERNATIONAL_PHONE)]
	.filter(match => !FICTIONAL_PHONE.test(`0${match[1].trim()}`));
check(
	'the scan still recognises a bracketed international telephone number',
	bracketedHits.length === 1 && bracketedHits[0][0].includes('113 496 0000'),
);

console.log(failures ? `\nFAILED (${failures})` : '\nNeutral content checks passed');
process.exit(failures ? 1 : 0);
