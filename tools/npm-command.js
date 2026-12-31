/* How a Node tool runs npm on every platform.

   On Windows npm is npm.cmd, a batch file: execFileSync('npm') fails with
   ENOENT, and current Node refuses to spawn a .cmd without a shell. Running
   npm's own JavaScript entry point with the running Node avoids both the
   shell and the platform difference. The entry point is found from
   npm_execpath when an npm script launched the tool, then beside the
   running Node in the Windows layout (node_modules/npm next to node.exe)
   and the Unix layout (lib/node_modules/npm one level up). Only when none
   exists does it fall back to the npm command itself: through the shell on
   Windows, so the arguments must be fixed strings the caller controls.

   npmInvocation is pure, so a smoke can check it for every platform. */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function npmInvocation(args, {
	platform = process.platform,
	env = process.env,
	execPath = process.execPath,
	exists = fs.existsSync,
} = {}) {
	const paths = platform === 'win32' ? path.win32 : path.posix;
	const nodeDir = paths.dirname(execPath);
	const candidates = [
		env.npm_execpath,
		paths.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
		paths.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
	].filter(candidate => candidate && /npm-cli\.js$/.test(candidate));
	const cli = candidates.find(candidate => exists(candidate));
	if (cli) return { command: execPath, args: [cli, ...args], shell: false };
	if (platform === 'win32') return { command: 'npm.cmd', args, shell: true };
	return { command: 'npm', args, shell: false };
}

function runNpm(args, options = {}) {
	const invocation = npmInvocation(args);
	return execFileSync(invocation.command, invocation.args, { ...options, shell: invocation.shell });
}

module.exports = { npmInvocation, runNpm };
