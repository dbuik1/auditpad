/* Which Python interpreter the smoke runner tries, and in what order.

   FETTLE_PYTHON names the interpreter outright, and is the only candidate
   when it is set: a named interpreter that does not run is an error to
   report, not a cue to fall back to a different Python with different
   packages. Otherwise an active virtual environment (VIRTUAL_ENV) comes
   first, because that is where the report-pipeline packages were
   installed. A Windows venv carries python.exe but no python3.exe, so on
   Windows a bare python3 found elsewhere on PATH would otherwise win; the
   PATH order there is therefore python, the py launcher, then python3.

   Pure: the environment and platform are arguments, so a smoke can check
   the order for every platform from any one. */
'use strict';

const path = require('path');

function pythonCandidates({ env = process.env, platform = process.platform } = {}) {
	const named = String(env.FETTLE_PYTHON || '').trim();
	if (named) return [{ command: named, prefix: [], source: 'FETTLE_PYTHON' }];
	const windows = platform === 'win32';
	const candidates = [];
	const venv = String(env.VIRTUAL_ENV || '').trim();
	if (venv) {
		const command = windows
			? path.win32.join(venv, 'Scripts', 'python.exe')
			: path.posix.join(venv, 'bin', 'python');
		candidates.push({ command, prefix: [], source: 'VIRTUAL_ENV' });
	}
	const onPath = windows
		? [
			{ command: 'python', prefix: [] },
			{ command: 'py', prefix: ['-3'] },
			{ command: 'python3', prefix: [] },
		]
		: [
			{ command: 'python3', prefix: [] },
			{ command: 'python', prefix: [] },
		];
	onPath.forEach(candidate => candidates.push({ ...candidate, source: 'PATH' }));
	return candidates;
}

module.exports = { pythonCandidates };
