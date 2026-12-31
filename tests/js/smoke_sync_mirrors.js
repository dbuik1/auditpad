// Focused smoke for tools/sync-mirrors.js.
//
// The Scanner's copies of the modules in SHARED_MODULES (tools/sync-mirrors.js),
// the WCAG sources snapshot and the typefaces must stay byte-identical to the
// root files; the drift smokes name this tool as the remedy, so the remedy
// itself needs proving. It is exercised in a temporary
// replica of the repository layout and driven as a child process, exactly as
// a contributor runs it, because the assertion that matters is its exit code
// as much as its writes.
//
// Proves: a drifted mirror is restored, a deleted mirror is recreated, root
// is never written to, a second run copies nothing, a filesystem error
// exits non-zero instead of reporting success, and --check reports drift
// with a non-zero exit while writing nothing, including a hand-kept colour
// token that differs from style.css. The list it syncs is the one
// list: every listed module has its line-ending rule, no same-named root and
// Scanner module sits outside it, and the contributor docs point at it
// rather than enumerating their own copy.
//
// Run: node tests/js/smoke_sync_mirrors.js
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const { SHARED_MODULES, VENDOR_FILES, TOKEN_COPIES } = require(path.join(ROOT, 'tools', 'sync-mirrors.js'));
const TOKEN_SOURCE = path.join('app', 'style.css');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) {
		console.log(`PASS: ${label}`);
		return;
	}
	failures += 1;
	console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
}

const temporaries = [];

// A replica carrying only what the tool reads and writes: the tool itself,
// the root modules and vendored files with their mirrors, the two font
// directories, and the panel stylesheet the font mirror list is derived from.
function makeReplica() {
	const replica = fs.mkdtempSync(path.join(os.tmpdir(), 'fettle-sync-mirrors-'));
	temporaries.push(replica);
	const copy = relative => {
		const target = path.join(replica, relative);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.copyFileSync(path.join(ROOT, relative), target);
	};
	const copyTree = relative => {
		fs.readdirSync(path.join(ROOT, relative)).forEach(name => copy(path.join(relative, name)));
	};
	copy(path.join('tools', 'sync-mirrors.js'));
	copy(path.join('extension', 'sidepanel', 'sidepanel.css'));
	SHARED_MODULES.forEach(name => {
		copy(path.join('app', name));
		copy(path.join('extension', 'shared', name));
	});
	copyTree('fonts');
	copyTree(path.join('extension', 'fonts'));
	VENDOR_FILES.forEach(([source, mirror]) => {
		copy(source);
		copy(mirror);
	});
	return replica;
}

function runTool(replica, ...args) {
	return spawnSync(process.execPath, [path.join(replica, 'tools', 'sync-mirrors.js'), ...args], { encoding: 'utf8' });
}

// Each copied file is reported by its mirror path under extension/, so a run
// that names no such path copied nothing.
const namesAMirror = output => /\bextension[\\/]/.test(output);
// The numbers in the last line a run prints, where the tool totals the mirrors.
const lastLineCounts = output => ((output.trim().split(/\r?\n/).pop() || '').match(/\d+/g) || []).join(',');

function sameBytes(replica, source, mirror) {
	return fs.readFileSync(path.join(replica, source)).equals(fs.readFileSync(path.join(replica, mirror)));
}

// --- 1. A clean replica is already in sync ---------------------------------

const replica = makeReplica();
const clean = runTool(replica);
check('a replica with matching mirrors exits zero', clean.status === 0, clean.stderr);
check('a replica with matching mirrors reports that nothing needed copying',
	clean.stdout.trim() !== '' && !namesAMirror(clean.stdout), clean.stdout);
const mirrorTotal = Number(lastLineCounts(clean.stdout));

// --- 2. Drifted, deleted and stale mirrors are restored from root ----------

const drifted = path.join(replica, 'extension', 'shared', 'question-bank.js');
fs.writeFileSync(drifted, fs.readFileSync(drifted, 'utf8') + '\n// drift introduced by the smoke\n');
const deletedFont = path.join(replica, 'extension', 'fonts', 'OFL-atkinsonhyperlegiblenext.txt');
fs.unlinkSync(deletedFont);
const staleFont = path.join(replica, 'extension', 'fonts', 'atkinson-hyperlegible-next-normal-200-800-latin.woff2');
fs.writeFileSync(staleFont, Buffer.from('not a typeface'));

const snapshotMirror = path.join(replica, 'extension', 'vendor', 'wcag-sources.js');
fs.unlinkSync(snapshotMirror);

const rootBefore = SHARED_MODULES.map(name => fs.readFileSync(path.join(replica, 'app', name)));

const repaired = runTool(replica);
check('a drifted replica exits zero after the copy', repaired.status === 0, repaired.stderr);
check('the drifted module is restored byte-for-byte from root',
	sameBytes(replica, path.join('app', 'question-bank.js'), path.join('extension', 'shared', 'question-bank.js')));
check('the deleted licence file is recreated', fs.existsSync(deletedFont)
	&& sameBytes(replica, path.join('fonts', 'OFL-atkinsonhyperlegiblenext.txt'), path.join('extension', 'fonts', 'OFL-atkinsonhyperlegiblenext.txt')));
check('the overwritten typeface is restored byte-for-byte from root',
	sameBytes(replica, path.join('fonts', 'atkinson-hyperlegible-next-normal-200-800-latin.woff2'), path.join('extension', 'fonts', 'atkinson-hyperlegible-next-normal-200-800-latin.woff2')));
check('the report names each file it copied', /question-bank\.js/.test(repaired.stdout)
	&& /OFL-atkinsonhyperlegiblenext\.txt/.test(repaired.stdout)
	&& /atkinson-hyperlegible-next-normal-200-800-latin\.woff2/.test(repaired.stdout), repaired.stdout);
check('the deleted WCAG sources mirror is recreated from the root snapshot', fs.existsSync(snapshotMirror)
	&& sameBytes(replica, path.join('vendor', 'wcag-sources.js'), path.join('extension', 'vendor', 'wcag-sources.js')));
// Four mirrors were drifted, overwritten or deleted above; the rest matched.
check('the untouched mirrors are reported as already matching',
	mirrorTotal > 4 && lastLineCounts(repaired.stdout) === String(mirrorTotal - 4), repaired.stdout);

// Root is the source of truth, so the tool must only ever write towards the
// mirror — including the mirror it found newer than root.
check('no root source is written to',
	SHARED_MODULES.every((name, index) => fs.readFileSync(path.join(replica, 'app', name)).equals(rootBefore[index])));

// Workbench-only files in fonts/ are not part of the Scanner's mirror.
['fonts.css', 'README.md'].forEach(name => {
	check(`fonts/${name} is not copied into the Scanner's font directory`,
		!fs.existsSync(path.join(replica, 'extension', 'fonts', name)));
});

// --- 3. Running it again changes nothing -----------------------------------

const again = runTool(replica);
check('a second run exits zero', again.status === 0, again.stderr);
check('a second run copies nothing',
	again.stdout.trim() !== '' && !namesAMirror(again.stdout) && lastLineCounts(again.stdout) === String(mirrorTotal), again.stdout);

// --- 4. Filesystem errors exit non-zero ------------------------------------

const missingRoot = makeReplica();
fs.unlinkSync(path.join(missingRoot, 'app', 'report-prose.js'));
const missing = runTool(missingRoot);
check('a missing root source exits non-zero', missing.status !== 0);
check('a missing root source names the file and the remedy',
	/report-prose\.js/.test(missing.stderr) && /sync-mirrors\.js/.test(missing.stderr), missing.stderr);

const blocked = makeReplica();
const blockedMirror = path.join(blocked, 'extension', 'shared', 'report-prose.js');
fs.unlinkSync(blockedMirror);
fs.mkdirSync(blockedMirror);
const unwritable = runTool(blocked);
check('an unwritable mirror path exits non-zero', unwritable.status !== 0);
check('an unwritable mirror path reports what failed',
	/report-prose\.js/.test(unwritable.stderr), unwritable.stderr);

// --- 5. --check reports drift and writes nothing ---------------------------

const checked = makeReplica();
const inSync = runTool(checked, '--check');
check('--check on matching mirrors exits zero', inSync.status === 0, inSync.stderr);
const checkedMirror = path.join(checked, 'extension', 'shared', 'workbench-coach.js');
const driftedBytes = Buffer.concat([fs.readFileSync(checkedMirror), Buffer.from('\n// drift introduced by the smoke\n')]);
fs.writeFileSync(checkedMirror, driftedBytes);
const checkedFont = path.join(checked, 'extension', 'fonts', 'OFL-jetbrainsmono.txt');
fs.unlinkSync(checkedFont);
const drift = runTool(checked, '--check');
check('--check on a drifted mirror exits non-zero', drift.status === 1, `exit ${drift.status}`);
check('--check names each differing mirror and the remedy',
	/workbench-coach\.js/.test(drift.stderr) && /OFL-jetbrainsmono\.txt/.test(drift.stderr) && /sync-mirrors\.js/.test(drift.stderr), drift.stderr);
check('--check leaves the drifted mirror as it found it', fs.readFileSync(checkedMirror).equals(driftedBytes));
check('--check does not recreate a deleted mirror', !fs.existsSync(checkedFont));

// --- 6. One list of mirrors ------------------------------------------------

check('the tool exports its list of shared modules',
	Array.isArray(SHARED_MODULES) && SHARED_MODULES.length > 0 && SHARED_MODULES.every(name => /^[\w-]+\.(?:js|css)$/.test(name)));
check('the tool exports its list of vendored mirrors',
	Array.isArray(VENDOR_FILES) && VENDOR_FILES.some(([source]) => source === path.join('vendor', 'wcag-sources.js')));

// A mirror outside the list is never synced or checked, so a same-named
// module on both sides that the list leaves out is drift waiting to happen.
const unlisted = fs.readdirSync(path.join(ROOT, 'extension', 'shared'))
	.filter(name => /\.(?:js|css)$/.test(name) && fs.existsSync(path.join(ROOT, 'app', name)) && !SHARED_MODULES.includes(name));
check('every module the Scanner shares by name with the root is in SHARED_MODULES', unlisted.length === 0, unlisted.join(', '));

const gitattributes = fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf8').split(/\r?\n/).map(line => line.trim());
const withoutRule = SHARED_MODULES.filter(name => !gitattributes.includes(`/app/${name} text eol=lf`));
check('every listed module has a line-ending rule in .gitattributes, so both copies check out with the same bytes',
	withoutRule.length === 0, withoutRule.join(', '));

// The contributor contract points at the list and at the drift check, so it
// cannot fall behind the next module added to the list. A public tree has no
// distribution/public folder: its AGENTS.md is that folder's copy.
const publicSources = path.join('distribution', 'public');
const contracts = ['AGENTS.md', 'CONTRIBUTING.md', path.join('extension', 'CLAUDE.md')];
if (fs.existsSync(path.join(ROOT, publicSources))) contracts.push(path.join(publicSources, 'AGENTS.md'));
contracts.forEach(relative => {
	const text = fs.readFileSync(path.join(ROOT, relative), 'utf8');
	check(`${relative} names SHARED_MODULES and the --check drift command`,
		text.includes('SHARED_MODULES') && text.includes('node tools/sync-mirrors.js --check'));
});

// --- 7. --check holds each hand-kept colour token copy to style.css --------

// A token copy cannot be copied byte for byte, so --check compares values: a
// changed value, in either theme, and a colour token style.css lacks both
// fail, naming the file and the token.
const tokens = makeReplica();
[TOKEN_SOURCE, ...TOKEN_COPIES].forEach(relative => {
	fs.mkdirSync(path.dirname(path.join(tokens, relative)), { recursive: true });
	fs.copyFileSync(path.join(ROOT, relative), path.join(tokens, relative));
});
const tokensClean = runTool(tokens, '--check');
check('--check passes while every token copy matches style.css', tokensClean.status === 0, tokensClean.stderr);
const sourceText = fs.readFileSync(path.join(tokens, TOKEN_SOURCE), 'utf8');
const darkStart = sourceText.search(/:root\[data-theme='dark'\]\s*\{/);
const darkBlock = sourceText.slice(darkStart, sourceText.indexOf('}', darkStart));
const darkBg = darkBlock.match(/--bg:\s*(#[0-9a-f]+)/i)[1];
const lightBorder = sourceText.match(/:root\s*\{[^}]*?--border:\s*(#[0-9a-f]+)/i)[1];
const plant = (relative, from, to) => {
	const file = path.join(tokens, relative);
	const text = fs.readFileSync(file, 'utf8');
	fs.writeFileSync(file, text.split(from).join(to));
	return text.includes(from);
};
const planted = [
	plant(path.join('privacy', 'index.html'), `--bg: ${darkBg};`, '--bg: #010203;'),
	plant(path.join('tools', 'make_whats_new.py'), `--border: ${lightBorder};`, '--border: #888889;'),
	plant(path.join('support', 'index.html'), '--text-secondary:', '--not-a-workbench-token: #123456;\n\t\t\t--text-secondary:'),
];
const tokensDrift = runTool(tokens, '--check');
check('the token drift could be planted in three copies', planted.every(Boolean), planted.join(', '));
check('--check fails on a token copy that differs from style.css', tokensDrift.status === 1, `exit ${tokensDrift.status}`);
check('--check names the file and the token for each drift: a dark value, a light value and a token style.css lacks',
	/privacy[\\/]index\.html --bg \(dark/.test(tokensDrift.stderr)
	&& /make_whats_new\.py --border \(light\)/.test(tokensDrift.stderr)
	&& /support[\\/]index\.html --not-a-workbench-token/.test(tokensDrift.stderr), tokensDrift.stderr);
check('the injected surfaces\' palette is not a token copy', !TOKEN_COPIES.some(copy => /palette\.js$/.test(copy)));

temporaries.forEach(directory => {
	if (directory.startsWith(os.tmpdir()) && /fettle-sync-mirrors-/.test(directory)) {
		fs.rmSync(directory, { recursive: true, force: true });
	}
});

console.log(failures ? `\nFAILED (${failures})` : '\nAll mirror-sync checks passed');
process.exit(failures ? 1 : 0);
