/* Auditpad smoke runner – runs every focused smoke test and reports one
   exit code. Pass and fail come from each child's exit code. The output is
   read for one thing only: a smoke that exits 0 after printing a line that
   starts with SKIP did not exercise what it covers, so it is counted and
   named as skipped rather than as a pass. Usage:

     node tests/run_all.js               # all JS smokes (Workbench + Scanner)
     node tests/run_all.js --python      # also run the Python generator smokes
     node tests/run_all.js --no-browser  # skip smokes that launch a real browser
     node tests/run_all.js --jobs 2      # cap concurrent smoke processes
     node tests/run_all.js --lane unit   # one lane: unit, dom, browser or python
     node tests/run_all.js --changed     # only the smokes the changes reach
     A11Y_SMOKE_REQUIRE_BROWSER=1 node tests/run_all.js
                                         # a real-browser smoke that skips fails

   Lanes sort smokes by cost: unit smokes never build a DOM and the lane
   finishes in seconds, dom smokes load jsdom (every Workbench boot),
   browser smokes drive a real browser, and python is every Python smoke.
   --lane takes one lane or a comma-separated list, and may be repeated;
   --python adds the python lane to it. Without --lane the run is the
   whole suite, as above.

   --changed runs only the smokes that read a file changed since the merge
   base with master, committed or not, including untracked files; --base
   <ref> measures from another ref instead. It combines with --lane and
   --no-browser, and it runs Python smokes only when the python lane is
   chosen. When the selection is unsure the whole suite runs, and the
   runner says why. tests/js/helpers/smoke-selection.js holds the lane and
   selection rules.

   The Python smokes use FETTLE_PYTHON when it is set, then an active
   virtual environment's interpreter, then the first Python on PATH.

   Smokes run concurrently, several at a time, because each one is an
   isolated child process; the concurrency default is one per core, capped
   by the memory in reach at about 1 GiB a smoke, which is what a Workbench
   smoke under jsdom peaks at. Real-browser smokes are recognised by their
   use of tests/js/helpers/chromium.js, or by a needs-browser marker
   comment where the browser is reached through another smoke. They run
   one at a time after the rest, and where no test Chromium or Chrome for
   Testing is installed the pinned Playwright release's Chromium is installed first,
   exactly as the full check does. A browser that
   never started is retried once; every other failure is final, so an
   intermittent product failure turns the run red instead of being
   retried into a pass. Smokes that pin private documents run wherever
   they are: tests/private/js and tests/private/python while they are in
   the repository, and tests/js and tests/python inside the overlay
   tools/fettle-overlay.js finds (FETTLE_OVERLAY, else a fettle-private
   folder beside the repository, else private/). Every smoke runs with
   FETTLE_ROOT set to this repository, which is how an overlay smoke finds
   the product. tests/js/helpers/smoke-discovery.js holds the discovery
   rule.
   jsdom must be installed at the repo root first: npm ci (the pinned
   toolchain from package-lock.json) */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const chromium = require('./js/helpers/chromium');
const { pythonCandidates } = require('./js/helpers/python-interpreter');
const selection = require('./js/helpers/smoke-selection');
const { discoverSmokes, smokeEnvironment } = require('./js/helpers/smoke-discovery');

const ROOT = path.join(__dirname, '..');

// ---- Environment preflight ----
// A wrong toolchain fails here with the remedy, not thirty smokes deep
// with a cryptic stack trace.
const MIN_NODE_MAJOR = 22;
if (Number(process.versions.node.split('.')[0]) < MIN_NODE_MAJOR) {
	console.error(`Node ${process.versions.node} cannot run the smoke suite: the real-browser smokes need the global WebSocket that arrived in Node ${MIN_NODE_MAJOR}. Install Node ${MIN_NODE_MAJOR} or later and re-run.`);
	process.exit(1);
}
try {
	require.resolve('jsdom');
} catch {
	console.error('jsdom is not installed. Run: npm ci   (installs the pinned test toolchain from package-lock.json)');
	process.exit(1);
}

// Generous because smokes share the machine: the slowest smoke takes
// over a minute alone, and concurrent neighbours can roughly triple
// that. The timeout exists to catch hangs, not to police slowness.
const CHILD_TIMEOUT_MS = 360000;

const DISCOVERED = discoverSmokes(ROOT);
const CHILD_ENV = smokeEnvironment(ROOT);

// Where a browser is installed on purpose, a real-browser smoke that skips
// means the layer went unexercised, and the run must go red.
const REQUIRE_BROWSER = process.env.A11Y_SMOKE_REQUIRE_BROWSER === '1';
const SKIP_LINE = /^\s*SKIP\b.*$/m;

// A JavaScript smoke that loads the shared Chromium helper launches a real
// browser. A Python smoke reaches a browser by shelling out to one of those
// JavaScript smokes instead, so it declares the need with a needs-browser
// marker comment. Both are read from the source, so the fast lane and the
// retry rule stay accurate when a smoke is added, without a hand-kept list.
function usesRealBrowser(file) {
	return selection.usesRealBrowser(fs.readFileSync(path.resolve(ROOT, file), 'utf8'));
}

function runSync(command, args) {
	const result = require('child_process').spawnSync(command, args, { cwd: ROOT, env: CHILD_ENV, encoding: 'utf8', timeout: CHILD_TIMEOUT_MS });
	return { code: result.status === null ? 1 : result.status, output: `${result.stdout || ''}${result.stderr || ''}` };
}

function runAsync(command, args) {
	return new Promise(resolve => {
		const child = spawn(command, args, { cwd: ROOT, env: CHILD_ENV });
		let output = '';
		let settled = false;
		const finish = code => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve({ code, output });
		};
		const timer = setTimeout(() => {
			child.kill('SIGKILL');
			output += `\n(timed out after ${CHILD_TIMEOUT_MS} ms and was killed)`;
			finish(1);
		}, CHILD_TIMEOUT_MS);
		child.stdout.on('data', chunk => { output += chunk; });
		child.stderr.on('data', chunk => { output += chunk; });
		child.on('error', error => {
			output += `\n${error.message}`;
			finish(1);
		});
		child.on('close', code => finish(code === 0 ? 0 : (code === null ? 1 : code)));
	});
}

// Every value that follows a flag, so a flag may be repeated.
function flagValues(name) {
	const values = [];
	process.argv.forEach((arg, i) => {
		if (arg === name && i + 1 < process.argv.length) values.push(process.argv[i + 1]);
	});
	return values;
}

const skipBrowser = process.argv.includes('--no-browser');
const onlyChanged = process.argv.includes('--changed');
const baseRef = flagValues('--base').pop() || '';
// A Workbench smoke under jsdom peaks near 1 GiB, so the default runs as
// many at a time as the memory in reach allows, up to one per core.
// process.availableMemory() honours a cgroup's cap, which a kit runner's
// check lane sets far below the machine's total; one smoke per core there
// swaps, and every smoke then runs out its timeout.
const SMOKE_MEMORY_BYTES = 1024 * 1024 * 1024;
function defaultJobs(cpus, memoryBytes) {
	return Math.max(1, Math.min(cpus, Math.floor(memoryBytes / SMOKE_MEMORY_BYTES)));
}
const memoryInReach = typeof process.availableMemory === 'function' ? process.availableMemory() : os.freemem();
const jobsFlag = process.argv.indexOf('--jobs');
const jobs = jobsFlag !== -1
	? Math.max(1, Number(process.argv[jobsFlag + 1]) || 1)
	: defaultJobs(os.availableParallelism(), memoryInReach);

// V8 sizes its heap by the machine's physical memory, not by a cgroup's
// cap or the memory in reach: on a small machine the default is about a
// quarter of the memory, below what the heaviest Workbench smokes need, and
// under a cap below the default it lets garbage pile up past the cap. Either
// way the smokes die out of memory although their live data fits, so each
// smoke's heap is set to its share of the memory in reach less headroom for
// jsdom's native side. The bound never drops below the heaviest smoke's
// measured need, since a lower one fails the same smokes just as surely.
const MIB = 1024 * 1024;
const HEAP_FLOOR_MIB = 1280;
const HEAP_HEADROOM_MIB = 384;
function heapCapArgs(memoryBytes, jobCount) {
	const shareMib = Math.floor(memoryBytes / jobCount / MIB);
	return [`--max-old-space-size=${Math.max(HEAP_FLOOR_MIB, shareMib - HEAP_HEADROOM_MIB)}`];
}
const nodeArgs = heapCapArgs(memoryInReach, jobs);

const laneArgs = flagValues('--lane').flatMap(value => value.split(',')).map(lane => lane.trim().toLowerCase()).filter(Boolean);
if (process.argv.includes('--lane') && !laneArgs.length) {
	console.error(`--lane needs a lane name: ${selection.LANES.join(', ')}.`);
	process.exit(1);
}
const unknownLanes = laneArgs.filter(lane => !selection.LANES.includes(lane));
if (unknownLanes.length) {
	console.error(`Unknown lane ${unknownLanes.join(', ')}. Choose from ${selection.LANES.join(', ')}, for example --lane unit,dom.`);
	process.exit(1);
}
const lanes = laneArgs.length ? new Set(laneArgs) : null;
if (lanes && process.argv.includes('--python')) lanes.add('python');
const includePython = lanes ? lanes.has('python') : process.argv.includes('--python');

let jsSmokes = [...DISCOVERED.js];
// Python smokes are filtered here rather than at the end, because one of
// them drives a real browser: --no-browser has to skip it, and the retry
// rule has to cover it, exactly as for the JavaScript browser smokes.
let pySmokes = includePython ? [...DISCOVERED.python] : [];
if (lanes) {
	const laneOf = selection.lanesFor(ROOT, jsSmokes);
	jsSmokes = jsSmokes.filter(file => lanes.has(laneOf.get(file)));
	console.log(`Lane${lanes.size > 1 ? 's' : ''}: ${selection.LANES.filter(lane => lanes.has(lane)).join(', ')}`);
}
const browserSmokes = new Set([...jsSmokes, ...pySmokes].filter(usesRealBrowser));
if (skipBrowser) {
	const skipped = [...jsSmokes, ...pySmokes].filter(file => browserSmokes.has(file));
	jsSmokes = jsSmokes.filter(file => !browserSmokes.has(file));
	pySmokes = pySmokes.filter(file => !browserSmokes.has(file));
	skipped.forEach(file => console.log(`skip (real-browser smoke, --no-browser): ${file}`));
}

// Change-based selection runs after the lane and browser filters, but it
// weighs every smoke, Python included, so that a change only a Python
// smoke reads is recognised as covered rather than as unknown.
if (onlyChanged) {
	const base = selection.resolveBase(ROOT, baseRef);
	const changed = base && selection.changedFiles(ROOT, base.sha);
	const tracked = changed && selection.trackedFiles(ROOT);
	const everyChosen = lanes || skipBrowser ? 'every smoke the other options choose runs' : 'the whole suite runs';
	if (!base) {
		console.log(baseRef
			? `--changed: git does not know the ref ${baseRef}, so ${everyChosen}.`
			: `--changed: no merge base with master or main was found, so ${everyChosen}. Name one with --base <ref>.`);
	} else if (!changed || !tracked) {
		console.log(`--changed: git could not list the changed files, so ${everyChosen}.`);
	} else if (!changed.length) {
		console.log(`--changed: nothing has changed since ${base.label}, so no smoke runs.`);
		jsSmokes = [];
		pySmokes = [];
	} else {
		const everySmoke = [...DISCOVERED.js, ...DISCOVERED.python];
		const result = selection.selectForChanges({ root: ROOT, smokes: everySmoke, changed, knownFiles: tracked });
		if (result.full) {
			console.log(`--changed: ${changed.length} file(s) changed since ${base.label}, but ${result.reason}, so ${everyChosen}.`);
		} else {
			const chosen = new Set(result.selected);
			const keep = file => chosen.has(selection.toPosix(file));
			const python = result.selected.filter(file => /\.py$/.test(file));
			jsSmokes = jsSmokes.filter(keep);
			pySmokes = pySmokes.filter(keep);
			console.log(`--changed: ${changed.length} file(s) changed since ${base.label}; ${jsSmokes.length + pySmokes.length} smoke file(s) in this run read them.`);
			if (python.length && !includePython) {
				console.log(`--changed: ${python.length} Python smoke file(s) also read them; add --python to run those too.`);
			}
		}
	}
}

const targets = jsSmokes.map(file => ({ file, command: process.execPath, prefix: nodeArgs }));
if (includePython && pySmokes.length) {
	// The order and the FETTLE_PYTHON and VIRTUAL_ENV rules live in
	// tests/js/helpers/python-interpreter.js. A missing interpreter and
	// missing packages are different problems and get different remedies.
	const candidates = pythonCandidates();
	const interpreter = candidates.find(candidate => runSync(candidate.command, [...candidate.prefix, '-c', 'import sys']).code === 0);
	if (!interpreter) {
		if (candidates[0] && candidates[0].source === 'FETTLE_PYTHON') {
			console.error(`FETTLE_PYTHON is set to ${candidates[0].command}, which did not run. Point it at a working Python 3.11 or later, or unset it, then re-run.`);
		} else {
			console.error('No Python interpreter was found on PATH. Install Python 3.11 or later, or set FETTLE_PYTHON to its path, then re-run.');
		}
		process.exit(1);
	}
	console.log(`Python smokes use: ${[interpreter.command, ...interpreter.prefix].join(' ')}`);
	const preflight = runSync(interpreter.command, [...interpreter.prefix, '-c', 'import docxtpl, docx, PIL']);
	if (preflight.code !== 0) {
		console.error('The Python report-pipeline dependencies are missing. Run: pip install --require-hashes -r report-kit/requirements.txt');
		process.exit(1);
	}
	pySmokes.forEach(file => targets.push({ file, command: interpreter.command, prefix: interpreter.prefix }));
}

// A browser that failed to start is the one failure a re-run can honestly
// clear, and it names itself in the child's output. Every other failure is
// the product's, and a retry there would hide a smoke that fails half the
// time behind a green exit code, so only the start-up signature is retried
// and a pass that needed it is still named in the summary.
const BROWSER_STARTUP_FAILURE = /did not expose a debugging endpoint|Failed to launch|browser did not start|ECONNREFUSED .*devtools|spawn .*(?:chrome|chromium).* ENOENT/i;
async function runTarget({ file, command, prefix }) {
	let result = await runAsync(command, [...(prefix || []), file]);
	let retried = false;
	if (result.code !== 0 && browserSmokes.has(file) && BROWSER_STARTUP_FAILURE.test(result.output)) {
		console.log(`retry: ${file} (exit ${result.code} – the browser did not start; one retry allowed for that alone)`);
		result = await runAsync(command, [...(prefix || []), file]);
		retried = true;
	}
	const skipLine = result.code === 0 ? (result.output.match(SKIP_LINE) || [''])[0].trim() : '';
	if (skipLine) {
		console.log(`skip (the smoke reported a skip): ${file} – ${skipLine}`);
	} else if (result.code === 0) {
		console.log(retried ? `ok (on retry): ${file}` : `ok: ${file}`);
	} else {
		console.error(`FAIL (exit ${result.code}): ${file}`);
		// A smoke carries on past a failed check, so the failure can sit far
		// above the last lines: each one is printed with its detail line.
		const lines = result.output.trim().split('\n');
		const tailStart = Math.max(0, lines.length - 12);
		const failed = [];
		lines.slice(0, tailStart).forEach((line, index) => {
			if (!/^\s*(?:FAIL|UNCAUGHT)\b/.test(line)) return;
			failed.push(line);
			const detail = lines[index + 1];
			if (index + 1 < tailStart && /^\s{4,}\S/.test(detail)) failed.push(detail.slice(0, 600));
		});
		const shown = failed.slice(0, 40).concat(failed.length ? ['...'] : [], lines.slice(tailStart)).join('\n');
		if (shown) console.error(shown.replace(/^/gm, '    '));
	}
	return { file, code: result.code, retried, skipped: !!skipLine };
}

async function main() {
	// Real-browser smokes run one at a time, after everything else. A
	// Chromium starting its extension service worker while the rest of the
	// suite holds every core can miss its start-up window, which reads as a
	// product failure on a loaded runner and burns a full re-run.
	const queue = targets.filter(t => !browserSmokes.has(t.file));
	const browserQueue = targets.filter(t => browserSmokes.has(t.file));
	const failures = [];
	const retriedPasses = [];
	const skips = [];
	const record = ({ file, code, retried, skipped }) => {
		if (code !== 0) failures.push(file);
		else if (skipped) skips.push(file);
		else if (retried) retriedPasses.push(file);
	};
	if (targets.length) {
		console.log(`${queue.length} smoke file(s), ${Math.min(jobs, queue.length) || 0} at a time, then ${browserQueue.length} real-browser smoke file(s) one at a time`);
		console.log(`Each JavaScript smoke runs with ${nodeArgs.join(' ')}: ${Math.floor(memoryInReach / MIB)} MiB is in reach`);
	}
	const workers = Array.from({ length: Math.min(jobs, queue.length) }, async () => {
		while (queue.length) record(await runTarget(queue.shift()));
	});
	await Promise.all(workers);
	if (browserQueue.length && !chromium.findBrowsers().length) {
		console.log(`No test Chromium or Chrome for Testing is installed: installing Playwright ${chromium.PLAYWRIGHT_VERSION}'s Chromium for the real-browser smokes`);
		const install = chromium.installPlaywrightChromium();
		if (install.code !== 0) {
			console.error(`Playwright's Chromium did not install (exit ${install.code}), so the real-browser smokes fail:\n${install.output.replace(/^/gm, '    ')}`);
		}
	}
	for (const target of browserQueue) record(await runTarget(target));

	console.log('');
	if (!targets.length) {
		console.log('No smoke file was selected, so none ran.');
		process.exit(0);
	}
	if (retriedPasses.length) {
		console.log(`${retriedPasses.length} smoke file(s) passed only after the browser was started again – check the runner's browser set-up:`);
		retriedPasses.sort().forEach(file => console.log(`  ${file}`));
	}
	if (skips.length) {
		console.log(`skip: ${skips.length} smoke file(s) exited 0 without running their checks:`);
		skips.sort().forEach(file => console.log(`  ${file}`));
	}
	const requiredSkips = REQUIRE_BROWSER ? skips.filter(file => browserSmokes.has(file)) : [];
	if (requiredSkips.length) {
		failures.push(...requiredSkips);
		console.error(`${requiredSkips.length} real-browser smoke file(s) skipped while A11Y_SMOKE_REQUIRE_BROWSER=1 is set. Set A11Y_SMOKE_BROWSER to a Chromium or Chrome for Testing binary, or unset the flag where no browser is installed.`);
	}
	if (failures.length) {
		console.error(`${failures.length} of ${targets.length} smoke files failed:`);
		failures.sort().forEach(file => console.error(`  ${file}`));
		process.exit(1);
	}
	const ran = targets.length - skips.length;
	console.log(skips.length
		? `All ${ran} smoke files that ran passed; ${skips.length} skipped.`
		: `All ${targets.length} smoke files passed.`);
	process.exit(0);
}

main();
