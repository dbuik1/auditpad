'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const registryPath = path.join(ROOT, 'compatibility', 'registry.json');
const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));

let failures = 0;
function check(label, condition, detail) {
	if (condition) console.log(`PASS: ${label}`);
	else {
		failures += 1;
		console.error(`FAIL: ${label}${detail ? ` (${detail})` : ''}`);
	}
}

const entries = Array.isArray(registry.entries) ? registry.entries : [];
const ids = entries.map(entry => entry.id);
check('registry schema and support window are explicit',
	registry.schemaVersion === 1
	&& registry.supportPolicy.minimumMinorReleases === 2
	&& registry.supportPolicy.minimumDocumentedMigrationCycles === 1
	&& registry.supportPolicy.removalRequires.length >= 3);
check('every compatibility entry has ownership, purpose, tests and a retirement condition',
	entries.length > 0 && entries.every(entry => entry.id && entry.kind && entry.value !== undefined
		&& entry.owner && entry.purpose && entry.introduced
		&& Array.isArray(entry.tests) && entry.tests.length
		&& entry.retirement));
check('compatibility entry ids are unique', new Set(ids).size === ids.length);
check('every registered regression test exists', entries.every(entry => entry.tests.every(file => fs.existsSync(path.join(ROOT, file)))));

const sourceFiles = ['app/script.js', 'app/workbench-evidence.js', 'app/workbench-tutorial.js', 'app/workbench-pack-trust.js', 'index.html'];
const source = sourceFiles.map(file => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n');
const discoveredStorageKeys = new Set(source.match(/a11y[A-Za-z0-9_]+/g) || []);
discoveredStorageKeys.delete('a11yWorkbenchBooted');
const registeredStorageKeys = new Set(entries.filter(entry => entry.kind === 'storage-key').map(entry => String(entry.value)));
check('every production a11y-prefixed persistence key is registered',
	Array.from(discoveredStorageKeys).every(key => registeredStorageKeys.has(key)));
check('the registry contains no unused a11y-prefixed persistence key',
	Array.from(registeredStorageKeys).every(key => discoveredStorageKeys.has(key)));

// Scanner storage keys live in chrome.storage.local, outside the Workbench's
// a11y-prefixed namespace, so each registered one must still be named by the
// extension code that reads and writes it.
const scannerStorageSource = ['extension/shared/guided.js', 'extension/shared/organisation-pack.js', 'extension/shared/workbench-pack-trust.js', 'extension/background/service-worker.js', 'extension/sidepanel/sidepanel.js']
	.map(file => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n');
const scannerStorageEntries = entries.filter(entry => entry.kind === 'scanner-storage-key');
check('every registered Scanner storage key is named by the extension code that uses it',
	scannerStorageEntries.length > 0
	&& scannerStorageEntries.every(entry => scannerStorageSource.includes(`'${entry.value}'`)));

// The other direction: every key the extension reads or writes through a
// direct chrome.storage.local or chrome.storage.session call, or through
// shared/ai-session.js's accessor, must be registered, so a new key cannot
// ship unrecorded. A key argument may be a literal, an array or object
// literal, or a constant; a constant resolves to the nearest declaration
// before the call in its file, and a member such as ScannerTutorial.KEY to
// the extension module that declares KEY. A call this cannot resolve fails
// the check, so a key never escapes it by being computed.
function extensionCodeFiles(dir) {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap(item => {
		const full = path.join(dir, item.name);
		if (item.isDirectory()) return ['tests', 'vendor', 'node_modules'].includes(item.name) ? [] : extensionCodeFiles(full);
		return item.name.endsWith('.js') ? [full] : [];
	});
}
const extensionFiles = extensionCodeFiles(path.join(ROOT, 'extension'))
	.map(file => ({ name: path.relative(ROOT, file), text: fs.readFileSync(file, 'utf8') }));

// The text between an opening bracket and its partner, skipping quoted strings.
function balanced(text, open) {
	const pairs = { '(': ')', '[': ']', '{': '}' };
	const stack = [];
	for (let i = open; i < text.length; i += 1) {
		const char = text[i];
		if (char === '\'' || char === '"' || char === '`') {
			for (i += 1; i < text.length && text[i] !== char; i += 1) if (text[i] === '\\') i += 1;
		} else if (pairs[char]) stack.push(pairs[char]);
		else if (char === stack[stack.length - 1]) {
			stack.pop();
			if (!stack.length) return text.slice(open + 1, i);
		}
	}
	return null;
}
function topLevelParts(text) {
	const parts = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i += 1) {
		const char = text[i];
		if (char === '\'' || char === '"' || char === '`') {
			for (i += 1; i < text.length && text[i] !== char; i += 1) if (text[i] === '\\') i += 1;
		} else if ('([{'.includes(char)) depth += 1;
		else if (')]}'.includes(char)) depth -= 1;
		else if (char === ',' && depth === 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts.map(part => part.trim()).filter(Boolean);
}
function declarationOf(file, name, before) {
	const pattern = new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=\\s*`, 'g');
	let found = null;
	let match;
	while ((match = pattern.exec(file.text)) && match.index < before) found = match;
	if (!found) return null;
	const start = found.index + found[0].length;
	const rest = file.text.slice(start);
	if ('[{'.includes(rest[0])) return { file, at: start, text: `${rest[0]}${balanced(file.text, start)}${rest[0] === '[' ? ']' : '}'}` };
	return { file, at: start, text: rest.split(/[;\n]/)[0].trim() };
}
// Undefined when the expression cannot be resolved to key names.
function resolveKeys(expression, file, at) {
	const text = expression.trim();
	const literal = text.match(/^(['"])([^'"]+)\1$/);
	if (literal) return [literal[2]];
	if (text.startsWith('[')) {
		const keys = topLevelParts(text.slice(1, -1)).map(part => resolveKeys(part, file, at));
		return keys.every(Boolean) ? keys.flat() : undefined;
	}
	if (text.startsWith('{')) {
		const keys = topLevelParts(text.slice(1, -1)).map(part => {
			if (part.startsWith('[')) return resolveKeys(balanced(part, 0), file, at);
			const named = part.match(/^(?:(['"])([^'"]+)\1|([A-Za-z_$][\w$]*))\s*(?::|$)/);
			return named ? [named[2] || named[3]] : undefined;
		});
		return keys.every(Boolean) ? keys.flat() : undefined;
	}
	const member = text.match(/^[A-Za-z_$][\w$]*\.([A-Za-z_$][\w$]*)$/);
	if (member) {
		const owners = extensionFiles.map(other => declarationOf(other, member[1], other.text.length)).filter(Boolean);
		return owners.length === 1 ? resolveKeys(owners[0].text, owners[0].file, owners[0].at) : undefined;
	}
	if (/^[A-Za-z_$][\w$]*$/.test(text)) {
		const local = declarationOf(file, text, at);
		return local ? resolveKeys(local.text, local.file, local.at) : undefined;
	}
	return undefined;
}

const storageCall = /\b(?:chrome\.storage\.(local|session)|(sessionArea)\(store\))\.(?:get|set|remove)\(/g;
const discoveredScannerKeys = new Map();
const unresolvedStorageCalls = [];
extensionFiles.forEach(file => {
	let match;
	storageCall.lastIndex = 0;
	while ((match = storageCall.exec(file.text))) {
		const area = match[1] || 'session';
		const args = balanced(file.text, match.index + match[0].length - 1);
		const keys = args === null ? undefined : resolveKeys(topLevelParts(args)[0] || '', file, match.index);
		if (!keys) {
			unresolvedStorageCalls.push(`${file.name}:${file.text.slice(0, match.index).split('\n').length}`);
			continue;
		}
		keys.forEach(key => {
			if (!discoveredScannerKeys.has(key)) discoveredScannerKeys.set(key, new Set());
			discoveredScannerKeys.get(key).add(area);
		});
	}
});
check('every direct Scanner storage call names keys this smoke can resolve',
	unresolvedStorageCalls.length === 0, unresolvedStorageCalls.join(', '));

// A key used in both areas, such as the practice audit an earlier build kept
// in chrome.storage.local, is registered once, under either area's kind.
const scannerKindForArea = { local: 'scanner-storage-key', session: 'scanner-session-storage-key' };
const scannerKeyEntries = entries.filter(entry => Object.values(scannerKindForArea).includes(entry.kind));
const unregisteredScannerKeys = Array.from(discoveredScannerKeys).filter(([key, areas]) => !scannerKeyEntries
	.some(entry => entry.value === key && Array.from(areas).some(area => scannerKindForArea[area] === entry.kind)))
	.map(([key, areas]) => `${key} (${Array.from(areas).join(', ')})`);
check('every key the Scanner keeps in chrome.storage.local or chrome.storage.session is registered under its area',
	discoveredScannerKeys.size > 0 && unregisteredScannerKeys.length === 0, unregisteredScannerKeys.join(', '));
const unusedScannerKeys = scannerKeyEntries.filter(entry => !discoveredScannerKeys.has(entry.value)).map(entry => entry.value);
check('the registry contains no Scanner storage key the extension no longer reads or writes',
	unusedScannerKeys.length === 0, unusedScannerKeys.join(', '));

const scannerSessionSource = ['extension/background/service-worker.js', 'extension/sidepanel/sidepanel.js', 'extension/shared/tutorial.js', 'extension/shared/ai-session.js']
	.map(file => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n');
const scannerSessionEntries = entries.filter(entry => entry.kind === 'scanner-session-storage-key');
check('every registered Scanner session-area key is named by the extension code that uses it',
	scannerSessionEntries.length > 0
	&& scannerSessionEntries.every(entry => scannerSessionSource.includes(`'${entry.value}'`)));

// The managed-policy names are a contract with the administrators who set
// them, so the registry and the extension's managed schema list the same names.
const managedSchema = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension', 'managed_schema.json'), 'utf8'));
const managedPolicyNames = Object.keys(managedSchema.properties || {}).sort();
const registeredPolicyNames = entries.filter(entry => entry.kind === 'scanner-managed-policy-key').map(entry => String(entry.value)).sort();
check('the registered Scanner managed-policy names are the ones its managed schema declares, and the reader uses',
	registeredPolicyNames.length > 0 && JSON.stringify(registeredPolicyNames) === JSON.stringify(managedPolicyNames)
	&& registeredPolicyNames.every(name => fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'workbench-ai-style.js'), 'utf8').includes(`const POLICY_NAME = '${name}'`)));

// The fettle-prefixed session keys and the template database sit outside
// the a11y-prefixed namespace the discovery above reads, so each registered
// one must still be named by the code that reads or writes it.
const readSources = files => files.map(file => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n');
const sessionStorageSource = readSources(['app/script.js', 'app/workbench-report-kits.js', 'app/workbench-team-pack.js', 'team/index.html', 'ai/index.html']);
const sessionStorageEntries = entries.filter(entry => entry.kind === 'session-storage-key');
check('every registered session storage key is named by the Workbench or a gate page',
	sessionStorageEntries.length > 0
	&& sessionStorageEntries.every(entry => sessionStorageSource.includes(`'${entry.value}'`)));
// Every IndexedDB database either product opens must be registered, and each
// registered one must be opened by the module that owns it, so a renamed or
// new database cannot ship unrecorded. An open call is found where its
// receiver is indexedDB itself or a variable declared from it; its name
// argument resolves as the storage keys above do, and one this cannot resolve
// fails the check.
const indexedDatabaseModules = {
	'indexeddb-report-template': 'app/workbench-template-store.js',
	'indexeddb-scanner-pack-folder': 'extension/shared/pack-folder-store.js',
};
const rootCodeFiles = fs.readdirSync(path.join(ROOT, 'app')).filter(name => name.endsWith('.js'))
	.map(name => ({ name: `app/${name}`, text: fs.readFileSync(path.join(ROOT, 'app', name), 'utf8') }));
const databaseOpenCall = /([A-Za-z_$][\w$.]*)\.open\(/g;
const openedDatabases = new Map();
const unresolvedDatabaseOpens = [];
[...rootCodeFiles, ...extensionFiles].forEach(file => {
	let match;
	databaseOpenCall.lastIndex = 0;
	while ((match = databaseOpenCall.exec(file.text))) {
		const receiver = match[1];
		const local = /^[A-Za-z_$][\w$]*$/.test(receiver) ? declarationOf(file, receiver, match.index) : null;
		const isDatabaseFactory = /(?:^|\.)indexedDB$/.test(receiver) || Boolean(local && /\bindexedDB\b/.test(local.text));
		if (!isDatabaseFactory) continue;
		const args = balanced(file.text, match.index + match[0].length - 1);
		const names = args === null ? undefined : resolveKeys(topLevelParts(args)[0] || '', file, match.index);
		const where = `${file.name}:${file.text.slice(0, match.index).split('\n').length}`;
		if (!names) {
			unresolvedDatabaseOpens.push(where);
			continue;
		}
		names.forEach(name => {
			if (!openedDatabases.has(name)) openedDatabases.set(name, new Set());
			openedDatabases.get(name).add(file.name);
		});
	}
});
check('every IndexedDB open call names a database this smoke can resolve',
	openedDatabases.size > 0 && unresolvedDatabaseOpens.length === 0, unresolvedDatabaseOpens.join(', '));
const databaseEntries = entries.filter(entry => entry.kind === 'indexeddb-database');
const databaseKinds = ['indexeddb-database', 'storage-key'];
const unregisteredDatabases = Array.from(openedDatabases.keys())
	.filter(name => !entries.some(entry => databaseKinds.includes(entry.kind) && entry.value === name));
check('every IndexedDB database either product opens is registered',
	unregisteredDatabases.length === 0, unregisteredDatabases.join(', '));
const misplacedDatabases = databaseEntries.filter(entry => {
	const owner = indexedDatabaseModules[entry.id];
	return !owner || !(openedDatabases.get(entry.value) || new Set()).has(owner);
}).map(entry => entry.id);
check('every registered IndexedDB database is opened by the module that owns it',
	databaseEntries.length > 0 && misplacedDatabases.length === 0, misplacedDatabases.join(', '));

// Each registered document identifier must be a literal in the module that
// validates documents of that kind, so a rename there cannot leave the
// registry protecting a name nothing reads.
const documentIdentifierSources = {
	'workbench-audit-schema': ['app/workbench-audit-schema.js'],
	'report-readiness-contract': ['app/report-readiness.js'],
	'profile-schema': ['app/workbench-profile.js'],
	'question-pack-schema': ['app/workbench-question-pack.js'],
	'ai-style-schema': ['app/workbench-ai-style.js'],
	'ai-organisation-format': ['app/workbench-ai-style.js'],
	'exemplar-schema': ['app/workbench-ai-style.js', 'app/ai-exemplars.js'],
	'report-kit-document-schema': ['app/report-content-contract.js'],
	'report-kit-layout-schema': ['app/report-content-contract.js'],
	'team-bundle-format': ['team/index.html', 'tools/encrypt-team-pack.js', 'app/workbench-team-bundle.js'],
	'signed-bundle-format': ['app/workbench-team-bundle.js'],
	'publisher-keys-format': ['app/workbench-team-bundle.js'],
	'signing-key-format': ['app/workbench-team-bundle.js'],
	'encrypted-pack-format': ['team/index.html', 'ai/index.html', 'tools/encrypt-team-pack.js', 'tools/encrypt-ai-config.js'],
	'ai-config-format': ['ai/index.html', 'tools/encrypt-ai-config.js'],
	'profile-overlay-schema': ['tools/encrypt-team-pack.js'],
	'bundle-inputs-format': ['tools/encrypt-team-pack.js'],
	'scanner-settings-file-format': ['extension/shared/settings-file.js'],
	'workbench-settings-file-format': ['app/workbench-settings-file.js'],
	'setup-file-format': ['app/workbench-setup-file.js', 'app/workbench-file-kind.js'],
	'redaction-map-format': ['app/workbench-redaction.js'],
	'training-set-format': ['app/workbench-training-prep.js'],
	'ai-feedback-format': ['app/fettle-ai.js', 'extension/shared/fettle-ai.js'],
	'ai-feedback-set-format': ['app/fettle-ai.js', 'extension/shared/fettle-ai.js'],
};
const documentIdentifierEntries = entries.filter(entry => entry.kind === 'document-identifier');
check('every registered document identifier has a known validating module',
	documentIdentifierEntries.length > 0
	&& documentIdentifierEntries.every(entry => Object.prototype.hasOwnProperty.call(documentIdentifierSources, entry.id)));
check('every registered document identifier is a literal in each module that validates it',
	documentIdentifierEntries.every(entry => (documentIdentifierSources[entry.id] || [])
		.every(file => fs.readFileSync(path.join(ROOT, file), 'utf8').includes(`'${entry.value}'`))));

// Each registered version below is the one its producers write, so a bump in
// code cannot leave the registry protecting a version nothing writes.
const readRoot = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const registeredVersion = id => (entries.find(entry => entry.id === id) || {}).value;
check('the settings file, team bundle, redaction map and AI feedback versions match their producers',
	registeredVersion('scanner-settings-file-version-1') === 1
	&& /const VERSION = 1;/.test(readRoot('extension/shared/settings-file.js'))
	&& registeredVersion('team-bundle-version-1') === 1
	&& /const BUNDLE_VERSION = 1;/.test(readRoot('tools/encrypt-team-pack.js'))
	&& readRoot('team/index.html').includes('payload.format === \'fettle-team-bundle\' && payload.version === 1')
	&& registeredVersion('redaction-map-version-1') === 1
	&& /const MAP_VERSION = 1;/.test(readRoot('app/workbench-redaction.js'))
	&& /^MAP_FORMAT = "fettle-redaction-map"$/m.test(readRoot('tools/redact_report.py'))
	&& /^MAP_VERSION = 1$/m.test(readRoot('tools/redact_report.py'))
	&& registeredVersion('ai-feedback-version-1') === 1
	&& ['app/fettle-ai.js', 'extension/shared/fettle-ai.js'].every(file => /const FEEDBACK_VERSION = 1;/.test(readRoot(file))));

// Feedback on AI results holds audit content and is kept apart from every
// audit: each product registers where it keeps it, the Workbench's
// whole-audit strip refuses both names, and the Scanner's export never names
// its key.
const feedbackEntries = entries.filter(entry => ['storage-ai-feedback', 'scanner-storage-ai-feedback'].includes(entry.id));
const WorkbenchAuditSchema = require(path.join(ROOT, 'app', 'workbench-audit-schema.js'));
check('both products register where feedback on AI results is kept, and no audit document may carry either name',
	feedbackEntries.length === 2
	&& feedbackEntries.every(entry => WorkbenchAuditSchema.CREDENTIAL_KEYS.includes(String(entry.value)))
	&& !fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'export.js'), 'utf8').includes('aiFeedback'));

const scannerExport = fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'export.js'), 'utf8');
const workbench = fs.readFileSync(path.join(ROOT, 'app', 'script.js'), 'utf8');
const auditSchema = fs.readFileSync(path.join(ROOT, 'app', 'workbench-audit-schema.js'), 'utf8');
const auditSchemaDocument = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'fettle-workbench-audit-v1.schema.json'), 'utf8'));
const workbenchSchemaEntry = entries.find(entry => entry.id === 'workbench-audit-schema');
const workbenchVersionEntries = entries.filter(entry => /^workbench-audit-version-\d+$/.test(entry.id));
const highestWorkbenchVersion = Math.max(...workbenchVersionEntries.map(entry => entry.value));
check('the protected Workbench document identity matches its runtime and JSON Schema',
	workbenchSchemaEntry && workbenchVersionEntries.length
	&& auditSchema.includes(`const SCHEMA = '${workbenchSchemaEntry.value}'`)
	&& auditSchema.includes(`const CURRENT_VERSION = ${highestWorkbenchVersion}`)
	&& auditSchemaDocument.properties.schema.const === workbenchSchemaEntry.value
	&& Array.isArray(auditSchemaDocument.properties.schemaVersion.enum)
	&& workbenchVersionEntries.every(entry => auditSchemaDocument.properties.schemaVersion.enum.includes(entry.value)));
const formatEntry = entries.find(entry => entry.id === 'scanner-export-format');
const samplePlan = fs.readFileSync(path.join(ROOT, 'extension', 'shared', 'sample-plan.js'), 'utf8');
check('the protected Scanner format id matches both products and the sample-plan recogniser',
	formatEntry && scannerExport.includes(`'${formatEntry.value}'`) && workbench.includes(`'${formatEntry.value}'`)
	&& samplePlan.includes(`'${formatEntry.value}'`));
check('Scanner export versions 1 and 2 are both registered and implemented',
	entries.some(entry => entry.id === 'scanner-export-version-1' && entry.value === 1)
	&& entries.some(entry => entry.id === 'scanner-export-version-2' && entry.value === 2)
	&& /const EXPORT_VERSION = 1;/.test(scannerExport)
	&& /const EXPORT_VERSION_WITH_ANSWERS = 2;/.test(scannerExport)
	&& /const SCANNER_EXPORT_MAX_VERSION = 2;/.test(workbench));

const storageModule = fs.readFileSync(path.join(ROOT, 'app', 'workbench-storage.js'), 'utf8');
const screenshotRefEntry = entries.find(entry => entry.id === 'storage-screenshot-ref');
check('the protected screenshot reference prefix matches the storage module',
	screenshotRefEntry && storageModule.includes(`const SCREENSHOT_REF_PREFIX = '${screenshotRefEntry.value}'`));

// The tool name is a literal in exactly one Scanner module; every other
// shared module reads it from there, so a rename cannot leave two products
// or two Scanner producers claiming different tools.
const toolName = entries.find(entry => entry.id === 'scanner-tool-name');
const sharedDir = path.join(ROOT, 'extension', 'shared');
const toolNameDefinitions = fs.readdirSync(sharedDir).filter(file => file.endsWith('.js'))
	.filter(file => /const TOOL_NAME = '[^']+'/.test(fs.readFileSync(path.join(sharedDir, file), 'utf8')));
const evidenceModule = fs.readFileSync(path.join(ROOT, 'app', 'workbench-evidence.js'), 'utf8');
check('the Scanner tool name is defined once, in finding.js, and matches the Workbench',
	toolName && JSON.stringify(toolNameDefinitions) === JSON.stringify(['finding.js'])
	&& fs.readFileSync(path.join(sharedDir, 'finding.js'), 'utf8').includes(`const TOOL_NAME = '${toolName.value}'`)
	&& evidenceModule.includes(`const SCANNER_TOOL_NAME = '${toolName.value}'`));
const legacyName = entries.find(entry => entry.id === 'legacy-scanner-tool-name');
check('the former Scanner display name is input-only and allow-listed in production',
	legacyName && JSON.stringify(legacyName.allowedProductionFiles) === JSON.stringify(['workbench-evidence.js'])
	&& evidenceModule.includes(`'${legacyName.value}'`)
	&& !workbench.includes(`'${legacyName.value}'`));
const migrationAliases = entries.filter(entry => entry.kind === 'input-field-alias').map(entry => String(entry.value));
check('registered legacy field aliases remain exercised by migration or fallback code',
	migrationAliases.every(alias => workbench.includes(alias) || fs.readFileSync(path.join(ROOT, 'report-kit', 'generate_report.py'), 'utf8').includes(alias)));

if (failures) console.error(`${failures} compatibility-registry smoke check(s) failed.`);
else console.log('All compatibility-registry smoke checks passed.');
process.exit(failures ? 1 : 0);
