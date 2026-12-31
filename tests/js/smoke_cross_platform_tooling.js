// Focused smoke for the tooling that has to run on Windows as well as on
// Linux and macOS: how the Node tools reach npm, and which Python the smoke
// runner picks. Both decisions are pure functions taking the platform and
// environment as arguments, so every platform is checked from any one.
//
// Run: node tests/js/smoke_cross_platform_tooling.js
'use strict';

const fs = require('fs');
const path = require('path');
const { npmInvocation } = require('../../tools/npm-command');
const { pythonCandidates } = require('./helpers/python-interpreter');

const ROOT = path.join(__dirname, '..', '..');

let failures = 0;
function check(label, condition, detail = '') {
	if (condition) { console.log(`  OK ${label}`); return; }
	console.error(`  FAIL ${label}${detail ? `\n    ${detail}` : ''}`);
	failures += 1;
}
const show = value => JSON.stringify(value);

console.log('Cross-platform tooling');

// ---- npm ----
{
	const windowsCli = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js';
	const invocation = npmInvocation(['pack', 'axe-core@1.2.3'], {
		platform: 'win32',
		env: {},
		execPath: 'C:\\Program Files\\nodejs\\node.exe',
		exists: file => file === windowsCli,
	});
	check('on Windows, npm runs as npm-cli.js through node.exe, with no shell',
		invocation.command === 'C:\\Program Files\\nodejs\\node.exe'
		&& invocation.args[0] === windowsCli
		&& invocation.args.slice(1).join(' ') === 'pack axe-core@1.2.3'
		&& invocation.shell === false, show(invocation));

	const unixCli = '/usr/local/lib/node_modules/npm/bin/npm-cli.js';
	const unix = npmInvocation(['pack', 'x@1.0.0'], {
		platform: 'linux',
		env: {},
		execPath: '/usr/local/bin/node',
		exists: file => file === unixCli,
	});
	check('on Unix, npm runs as npm-cli.js from lib/node_modules beside node',
		unix.command === '/usr/local/bin/node' && unix.args[0] === unixCli && unix.shell === false, show(unix));

	const fromScript = npmInvocation(['pack'], {
		platform: 'win32',
		env: { npm_execpath: 'D:\\tools\\npm\\bin\\npm-cli.js' },
		execPath: 'C:\\node\\node.exe',
		exists: file => file === 'D:\\tools\\npm\\bin\\npm-cli.js',
	});
	check('an npm script\'s own npm_execpath is preferred', fromScript.args[0] === 'D:\\tools\\npm\\bin\\npm-cli.js', show(fromScript));

	const otherManager = npmInvocation(['pack'], {
		platform: 'linux',
		env: { npm_execpath: '/opt/pnpm/bin/pnpm.cjs' },
		execPath: '/usr/bin/node',
		exists: () => false,
	});
	check('a non-npm npm_execpath is ignored, and Unix falls back to the npm command',
		otherManager.command === 'npm' && otherManager.shell === false, show(otherManager));

	const windowsFallback = npmInvocation(['pack'], {
		platform: 'win32', env: {}, execPath: 'C:\\node\\node.exe', exists: () => false,
	});
	check('Windows falls back to npm.cmd through the shell, which .cmd files need',
		windowsFallback.command === 'npm.cmd' && windowsFallback.shell === true, show(windowsFallback));

	const real = npmInvocation(['--version']);
	check('on this machine npm resolves to an entry point that exists or to the npm command',
		real.command === 'npm' || real.command === 'npm.cmd' || fs.existsSync(real.args[0]), show(real));

	// These tools fetch from the registry, so a real run needs the network;
	// what can be checked offline is that each reaches npm through the
	// shared resolver rather than spawning the bare command.
	['fetch-axe.js', 'build-franc.js', 'fetch-docx-libraries.js'].forEach(tool => {
		const source = fs.readFileSync(path.join(ROOT, 'tools', tool), 'utf8');
		check(`tools/${tool} reaches npm through tools/npm-command.js`,
			/require\(['"]\.\/npm-command['"]\)/.test(source) && /runNpm\(/.test(source)
			&& !/execFileSync\(\s*['"]npm/.test(source));
	});
}

// ---- Python for the smoke runner ----
{
	const named = pythonCandidates({ env: { FETTLE_PYTHON: 'C:\\Python311\\python.exe', VIRTUAL_ENV: 'C:\\repo\\.venv' }, platform: 'win32' });
	check('FETTLE_PYTHON is the only candidate when it is set',
		named.length === 1 && named[0].command === 'C:\\Python311\\python.exe' && named[0].source === 'FETTLE_PYTHON', show(named));

	const windowsVenv = pythonCandidates({ env: { VIRTUAL_ENV: 'C:\\repo\\.venv' }, platform: 'win32' });
	check('on Windows an active venv\'s Scripts\\python.exe comes first',
		windowsVenv[0].command === 'C:\\repo\\.venv\\Scripts\\python.exe', show(windowsVenv[0]));
	check('on Windows python and the py launcher come before python3 on PATH',
		windowsVenv.slice(1).map(c => [c.command, ...c.prefix].join(' ')).join(', ') === 'python, py -3, python3',
		show(windowsVenv.slice(1)));

	const unixVenv = pythonCandidates({ env: { VIRTUAL_ENV: '/srv/repo/.venv' }, platform: 'darwin' });
	check('on Unix an active venv\'s bin/python comes first',
		unixVenv[0].command === '/srv/repo/.venv/bin/python', show(unixVenv[0]));
	check('on Unix python3 comes before python on PATH',
		unixVenv.slice(1).map(c => c.command).join(', ') === 'python3, python', show(unixVenv.slice(1)));

	const blank = pythonCandidates({ env: { FETTLE_PYTHON: '  ', VIRTUAL_ENV: '' }, platform: 'linux' });
	check('blank variables are ignored', blank.every(c => c.source === 'PATH') && blank.length === 2, show(blank));

	// run_all.js runs the whole suite at load, so it cannot be required here;
	// this confirms it takes its order from the helper checked above.
	const runner = fs.readFileSync(path.join(ROOT, 'tests', 'run_all.js'), 'utf8');
	check('the smoke runner takes its interpreter order from the helper',
		/require\(['"]\.\/js\/helpers\/python-interpreter['"]\)/.test(runner) && /pythonCandidates\(\)/.test(runner)
		&& runner.includes('FETTLE_PYTHON'));
}

// ---- Line endings for byte-pinned files ----
// A Windows checkout must hand the sync smokes and the digest checks the
// same bytes a Linux one does. Every root module with a Scanner twin, and
// every hash-pinned vendored file, has to resolve to eol=lf by name.
{
	const { spawnSync } = require('child_process');
	const mirrored = fs.readdirSync(path.join(ROOT, 'extension', 'shared'))
		.filter(name => name.endsWith('.js') && fs.existsSync(path.join(ROOT, name)))
		.flatMap(name => [name, `extension/shared/${name}`]);
	const pinned = [
		...fs.readdirSync(path.join(ROOT, 'extension', 'vendor')).map(name => `extension/vendor/${name}`),
		...fs.readdirSync(path.join(ROOT, 'vendor')).filter(name => /\.(?:js|txt)$/.test(name)).map(name => `vendor/${name}`),
		...fs.readdirSync(path.join(ROOT, 'vendor', 'docx'), { recursive: true })
			.filter(name => fs.statSync(path.join(ROOT, 'vendor', 'docx', name)).isFile())
			.map(name => `vendor/docx/${name.split(path.sep).join('/')}`),
		'fonts/fonts.css', 'fonts/fonts.sha256',
	];
	const files = [...mirrored, ...pinned];
	const result = spawnSync('git', ['check-attr', 'text', 'eol', '--', ...files], { cwd: ROOT, encoding: 'utf8' });
	if (result.status !== 0) {
		console.log(`  SKIP line-ending attributes: git check-attr is unavailable here (${(result.stderr || result.error || '').toString().trim()})`);
	} else {
		const attrs = new Map();
		result.stdout.split('\n').filter(Boolean).forEach(line => {
			const [file, attr, value] = line.split(': ');
			attrs.set(`${file} ${attr}`, value);
		});
		const loose = files.filter(file => attrs.get(`${file} text`) !== 'set' || attrs.get(`${file} eol`) !== 'lf');
		check('every mirrored module and hash-pinned vendored file is pinned to text eol=lf in .gitattributes',
			mirrored.length >= 24 && loose.length === 0, loose.join(', ') || `${mirrored.length} mirrored paths`);
	}
}

console.log(failures ? `\nFAILED (${failures})` : '\nCross-platform tooling checks passed');
process.exit(failures ? 1 : 0);
