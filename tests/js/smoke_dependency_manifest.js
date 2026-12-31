/* Smoke test — dependency pinning. Holds the three artefacts that
   define the toolchain to each other: package.json / package-lock.json,
   requirements.txt and docs/DEPENDENCIES.md. A pin moved
   in one place but not the others fails here, before an install drifts
   from what the inventory describes.
   Run: node tests/js/smoke_dependency_manifest.js */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');

let failures = 0;
function check(label, condition) {
	if (condition) { console.log(`PASS: ${label}`); }
	else { failures += 1; console.error(`FAIL: ${label}`); }
}

// ---- package.json and lockfile ----

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));

check('the npm manifest is private and unversioned (product versioning is D9, not npm)',
	pkg.private === true && pkg.version === '0.0.0');
check('the declared Node support range is the locked jsdom\'s own',
	String(pkg.engines && pkg.engines.node || '')
	=== String(lock.packages['node_modules/jsdom'].engines && lock.packages['node_modules/jsdom'].engines.node || ''));
check('every JavaScript dev dependency is an exact pin',
	Object.values(pkg.devDependencies || {}).length > 0
	&& Object.values(pkg.devDependencies).every(version => /^\d+\.\d+\.\d+$/.test(version)));
check('the lockfile agrees with the manifest pin for jsdom',
	lock.packages && lock.packages['node_modules/jsdom']
	&& lock.packages['node_modules/jsdom'].version === pkg.devDependencies.jsdom);
const lockedPackages = Object.entries(lock.packages || {}).filter(([name]) => name !== '');
check('every locked package carries an integrity hash',
	lockedPackages.length > 0
	&& lockedPackages.every(([, entry]) => typeof entry.integrity === 'string' && entry.integrity.startsWith('sha')));

// ---- requirements.txt ----

const requirements = fs.readFileSync(path.join(ROOT, 'report-kit', 'requirements.txt'), 'utf8');
const logicalLines = requirements
	.split('\n')
	.filter(line => line.trim() && !line.trim().startsWith('#'))
	.join('\n')
	.split(/\\\n/)
	.map(chunk => chunk.replace(/\s+/g, ' ').trim())
	.join(' ')
	.split(/\s(?=[a-zA-Z0-9_.-]+==)/);
const pythonPins = new Map();
for (const entry of logicalLines) {
	const match = entry.match(/^([a-zA-Z0-9_.-]+)==([0-9][^ ]*)/);
	if (!match) continue;
	const hashes = entry.match(/--hash=sha256:[0-9a-f]{64}/g) || [];
	pythonPins.set(match[1].toLowerCase(), { version: match[2], hashes: hashes.length });
}
// The auditor installs into the same interpreter as the pipeline above, so
// its closure is held to the same rule. Only its own name carries an
// inventory row: the closure below it is resolved output, not a chosen
// dependency, and a row per transitive wheel would be noise nobody rereads.
const auditPins = new Map();
for (const entry of fs.readFileSync(path.join(ROOT, 'tools', 'requirements-audit.txt'), 'utf8')
	.split(/\n(?=[A-Za-z0-9])/)) {
	const match = entry.match(/^([a-zA-Z0-9_.-]+)==([0-9][^ \n]*)/);
	if (!match) continue;
	auditPins.set(match[1].toLowerCase(), (entry.match(/--hash=sha256:[0-9a-f]{64}/g) || []).length);
}
check('the auditor closure is pinned exactly and hashed, like the pipeline it shares an interpreter with',
	auditPins.size > 1 && Array.from(auditPins.values()).every(hashes => hashes >= 1));
check('the auditor manifest pins the pip-audit release the workflows install',
	auditPins.has('pip-audit'));

check('every Python requirement is an exact pin with at least one sha256 hash',
	pythonPins.size > 0
	&& Array.from(pythonPins.values()).every(pin => /^\d/.test(pin.version) && pin.hashes >= 1));
check('the direct report-pipeline dependencies are pinned',
	['docxtpl', 'python-docx', 'pillow'].every(name => pythonPins.has(name)));
check('the transitive closure the hash check needs is pinned too',
	['jinja2', 'lxml', 'markupsafe', 'typing_extensions'].every(name => pythonPins.has(name)));

// ---- licence inventory ----

const inventory = fs.readFileSync(path.join(ROOT, 'docs', 'DEPENDENCIES.md'), 'utf8');
check('every Python pin has an inventory row carrying its exact version',
	Array.from(pythonPins.entries()).every(([name, pin]) =>
		new RegExp(`\\|\\s*${name.replace('.', '\\.')}\\s*\\|\\s*${pin.version.replace(/\./g, '\\.')}\\s*\\|`, 'i').test(inventory)));
check('every JavaScript pin has an inventory row carrying its exact version',
	Object.entries(pkg.devDependencies).every(([name, version]) =>
		new RegExp(`\\|\\s*${name}\\s*\\|\\s*${version.replace(/\./g, '\\.')}\\s*\\|`).test(inventory)));
const dependencyTables = inventory.slice(inventory.indexOf('## JavaScript test toolchain'));
check('the inventory names no Python dependency the manifest does not pin',
	(dependencyTables.match(/^\|\s*([a-z0-9_.-]+)\s*\|\s*\d+\.\d+/gim) || [])
		.map(row => row.replace(/^\|\s*/, '').split(/\s*\|/)[0].toLowerCase())
		.every(name => pythonPins.has(name) || auditPins.has(name) || Object.keys(pkg.devDependencies).includes(name)));
check('the redistributed assets keep their licence entries',
	/axe-core\s*\|\s*\d+\.\d+\.\d+\s*\|\s*MPL-2\.0/.test(inventory) && /OFL-1\.1/.test(inventory));

// ---- the vendored axe-core ----
// The file is committed, so nothing installs it. Its manifest pins the npm
// release by tarball integrity and the two files by digest; the committed
// bytes, the version the file announces, and the inventory row have to be
// that one release.
const crypto = require('crypto');
const axeManifest = fs.readFileSync(path.join(ROOT, 'extension', 'vendor', 'axe-core.txt'), 'utf8');
const axeVersion = (axeManifest.match(/^axe-version\s+(\d+\.\d+\.\d+)\s*$/m) || [])[1] || '';
const axeIntegrity = (axeManifest.match(/^integrity\s+(sha512-\S+)\s*$/m) || [])[1] || '';
const axeDigests = new Map(Array.from(axeManifest.matchAll(/^file\s+(\S+)\s+sha256:([0-9a-f]{64})\s*$/gm)).map(m => [m[1], m[2]]));
check('the axe manifest pins a version, a tarball integrity and both file digests',
	/^\d+\.\d+\.\d+$/.test(axeVersion) && axeIntegrity.length > 40
	&& axeDigests.has('axe.min.js') && axeDigests.has('AXE-CORE-LICENSE.txt'));
axeDigests.forEach((digest, name) => {
	const file = path.join(ROOT, 'extension', 'vendor', name);
	const actual = fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : '';
	check(`extension/vendor/${name} is the pinned file`, actual === digest);
});
const axeSource = fs.readFileSync(path.join(ROOT, 'extension', 'vendor', 'axe.min.js'), 'utf8');
check('the vendored axe announces the pinned version',
	axeSource.includes(`axe.version="${axeVersion}"`) && axeSource.startsWith(`/*! axe v${axeVersion}`));
check('the inventory row for axe-core carries the pinned version',
	new RegExp(`\\|\\s*axe-core\\s*\\|\\s*${axeVersion.replace(/\./g, '\\.')}\\s*\\|\\s*MPL-2\\.0`).test(inventory));
const axeFetch = fs.readFileSync(path.join(ROOT, 'tools', 'fetch-axe.js'), 'utf8');
check('the axe fetch tool verifies the tarball integrity and refuses to write without --refresh',
	axeFetch.includes('axe-core.txt') && axeFetch.includes('--refresh') && axeFetch.includes('integrityOf(tarball)'));

// ---- the vendored language identifier ----
// The wrapper is committed, so nothing installs it and the lockfile cannot
// hold it honest. What can is the build tool that produced it: its pins and
// the inventory's rows have to be the same four versions, and the licence
// text has to be beside the file it covers.
const francBuild = fs.readFileSync(path.join(ROOT, 'tools', 'build-franc.js'), 'utf8');
const francPins = Array.from(francBuild.matchAll(/name: '([^']+)',\s*\n\s*version: '([^']+)',\s*\n\s*integrity: '(sha512-[^']+)'/g))
	.map(match => ({ name: match[1], version: match[2], integrity: match[3] }));
check('the identifier build pins four packages, each with a sha512 integrity',
	francPins.length === 4 && francPins.every(pin => pin.integrity.length > 40));
check('every pinned identifier package has an inventory row carrying its exact version',
	francPins.every(pin =>
		new RegExp(`\\|\\s*${pin.name}\\s*\\|\\s*${pin.version.replace(/\./g, '\\.')}\\s*\\|`).test(inventory)));
check('the vendored identifier and its licence text are both committed',
	fs.existsSync(path.join(ROOT, 'extension', 'vendor', 'franc.js'))
	&& fs.existsSync(path.join(ROOT, 'extension', 'vendor', 'FRANC-LICENSE.txt')));
const francLicence = fs.readFileSync(path.join(ROOT, 'extension', 'vendor', 'FRANC-LICENSE.txt'), 'utf8');
check('the licence text names every package the wrapper carries, at its pinned version',
	/MIT License/.test(francLicence)
	&& francPins.every(pin => francLicence.includes(`${pin.name} ${pin.version}`)));
const francFile = fs.readFileSync(path.join(ROOT, 'extension', 'vendor', 'franc.js'), 'utf8').slice(0, 2000);
check('the vendored file records the pins it was built from and how to rebuild it',
	francPins.every(pin => francFile.includes(pin.integrity))
	&& francFile.includes('tools/build-franc.js'));
// The header check above reads only the first lines, so the whole file is
// pinned by digest: an edit anywhere in it that the build did not make fails.
const francDigestPath = path.join(ROOT, 'extension', 'vendor', 'franc.txt');
const francDigest = fs.existsSync(francDigestPath)
	? ((fs.readFileSync(francDigestPath, 'utf8').match(/^file\s+franc\.js\s+sha256:([0-9a-f]{64})\s*$/m) || [])[1] || '')
	: '';
check('extension/vendor/franc.txt pins the vendored identifier by sha256',
	francDigest.length === 64);
check('extension/vendor/franc.js is the pinned file',
	crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'extension', 'vendor', 'franc.js'))).digest('hex') === francDigest);
check('the identifier build records the digest of the file it writes',
	francBuild.includes("'franc.txt'") && francBuild.includes("createHash('sha256')"));

// ---- the bundled WCAG sources ----
// Text, not code, and committed like the identifier above. Its manifest pins
// the file by digest and names the dated Recommendation it was taken from;
// the committed bytes, the build tool's pin and the inventory row have to
// describe that one build.
const wcagManifest = fs.readFileSync(path.join(ROOT, 'vendor', 'wcag-sources.txt'), 'utf8');
const wcagField = name => (wcagManifest.split('\n').map(line => line.trim().split(/\s+/)).find(parts => parts[0] === name) || [])[1] || '';
const wcagSources = wcagManifest.split('\n').map(line => line.trim().split(/\s+/)).filter(parts => parts[0] === 'source').map(parts => parts[1]);
const wcagDigest = (wcagManifest.match(/^file\s+wcag-sources\.js\s+sha256:([0-9a-f]{64})\s*$/m) || [])[1] || '';
const wcagFile = fs.readFileSync(path.join(ROOT, 'vendor', 'wcag-sources.js'));
check('the WCAG sources manifest pins a version, a date, a retrieval date, the dated source and the file digest',
	/^\d+\.\d+$/.test(wcagField('wcag-version')) && /^\d{4}-\d{2}-\d{2}$/.test(wcagField('wcag-date'))
	&& /^\d{4}-\d{2}-\d{2}$/.test(wcagField('retrieved')) && wcagDigest.length === 64
	&& wcagSources.some(url => /^https:\/\/www\.w3\.org\/TR\/\d{4}\/REC-WCAG22-\d{8}\/$/.test(url)));
check('vendor/wcag-sources.js is the pinned file',
	crypto.createHash('sha256').update(wcagFile).digest('hex') === wcagDigest);
const wcagBuild = fs.readFileSync(path.join(ROOT, 'tools', 'build-wcag-sources.js'), 'utf8');
check('the WCAG sources build tool fetches the sources the manifest names, and rewrites only with --refresh',
	wcagBuild.includes(`date: '${wcagField('wcag-date')}'`) && wcagBuild.includes('--refresh')
	&& wcagSources.length > 0 && wcagSources.every(url => wcagBuild.includes(url)));
const wcagHeader = wcagFile.toString('utf8').slice(0, 2500);
check('the bundled sources carry the W3C notice and say how to rebuild them',
	wcagHeader.includes('Copyright © 2023 W3C®') && wcagHeader.includes('tools/build-wcag-sources.js'));
const wcagRow = inventory.split('\n').find(line => line.startsWith(`| WCAG ${wcagField('wcag-version')} `)) || '';
check('the inventory row for the WCAG sources carries the pinned Recommendation date, the retrieval date and the W3C licence',
	wcagRow.includes(wcagField('wcag-date')) && wcagRow.includes(wcagField('retrieved'))
	&& wcagRow.includes('W3C Document License') && wcagRow.includes('vendor/wcag-sources.js'), wcagRow);

// ---- the vendored Word document libraries ----
// Committed browser builds, so nothing installs them. Their manifest pins
// each npm release by tarball integrity and each file by digest; the
// committed bytes, the inventory rows and the notices have to describe
// those releases.
const docxManifest = fs.readFileSync(path.join(ROOT, 'vendor', 'docx-libraries.txt'), 'utf8');
const docxPackages = Array.from(docxManifest.matchAll(/^package\s+(\S+)\s+(\d+\.\d+\.\d+)\s+(sha512-\S+)\s*$/gm))
	.map(m => ({ name: m[1], version: m[2], integrity: m[3] }));
const docxFiles = Array.from(docxManifest.matchAll(/^file\s+(\S+)\s+(package\/\S+)\s+(\S+)\s+sha256:([0-9a-f]{64})\s*$/gm))
	.map(m => ({ name: m[1], vendored: m[3], digest: m[4] }));
check('the Word library manifest pins PizZip, docxtemplater, pako and @xmldom/xmldom by tarball integrity',
	['pizzip', 'docxtemplater', 'pako', '@xmldom/xmldom'].every(name => docxPackages.some(p => p.name === name && p.integrity.length > 40)));
check('every file the Word library manifest names belongs to a pinned package',
	docxFiles.length > 0 && docxFiles.every(file => docxPackages.some(p => p.name === file.name)));
docxFiles.forEach(file => {
	const target = path.join(ROOT, 'vendor', ...file.vendored.split('/'));
	const actual = fs.existsSync(target) ? crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex') : '';
	check(`vendor/${file.vendored} is the pinned file`, actual === file.digest);
});
const docxRowName = { pizzip: 'PizZip', docxtemplater: 'docxtemplater', pako: 'pako', '@xmldom/xmldom': '@xmldom/xmldom' };
check('every pinned Word library has an inventory row carrying its exact version and the MIT License',
	docxPackages.every(p => new RegExp(`\\|\\s*${docxRowName[p.name].replace('/', '\\/')}\\s*\\|\\s*${p.version.replace(/\./g, '\\.')}\\s*\\|\\s*MIT`).test(inventory)));
const notices = fs.readFileSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
check('the third-party notices name every pinned Word library at its version',
	docxPackages.every(p => notices.includes(`${p.name}@${p.version}`)));
check('each Word library ships with its licence text',
	['PIZZIP-LICENSE.txt', 'DOCXTEMPLATER-LICENSE.txt', 'PAKO-LICENSE.txt', 'pizzip.min.js.LICENSE.txt', 'xmldom/XMLDOM-LICENSE.txt']
		.every(name => docxFiles.some(file => file.vendored === `docx/${name}`)));
const bundledPako = (fs.readFileSync(path.join(ROOT, 'vendor', 'docx', 'pizzip.min.js.LICENSE.txt'), 'utf8').match(/pako (\d+\.\d+\.\d+)/) || [])[1];
check('the pako licence pinned is for the pako release PizZip\'s build bundles',
	!!bundledPako && docxPackages.some(p => p.name === 'pako' && p.version === bundledPako));
const docxFetch = fs.readFileSync(path.join(ROOT, 'tools', 'fetch-docx-libraries.js'), 'utf8');
check('the Word library fetch tool verifies tarball integrity and rewrites only with --refresh',
	docxFetch.includes('docx-libraries.txt') && docxFetch.includes('--refresh') && docxFetch.includes('integrityOf(tarball)'));

// ---- environment preflight ----

const runner = fs.readFileSync(path.join(ROOT, 'tests', 'run_all.js'), 'utf8');
check('the runner refuses Node majors below the declared floor',
	/MIN_NODE_MAJOR = 22/.test(runner) && runner.includes('process.versions.node'));
check('the runner reports missing toolchains with the install remedy',
	runner.includes('npm ci') && runner.includes('--require-hashes -r report-kit/requirements.txt'));

if (failures) {
	console.error(`${failures} dependency-manifest smoke check(s) failed.`);
} else {
	console.log('All dependency-manifest smoke checks passed.');
}
process.exit(failures ? 1 : 0);
