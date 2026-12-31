'use strict';

// The agent kit installs its tooling, rules and guides and replaces them on
// every kit update. This repository may not edit them and they never reach
// the public copy, so a repo-wide scan leaves them out. Files at the top of
// .kit/ are this repository's own config and records, and the agents without
// a kit prefix are its own too.
function isKitInstalled(relative) {
	const parts = relative.split('/');
	if (parts[0] === '.kit') return parts.length > 2;
	if (parts[0] !== '.claude') return relative === 'bin/check';
	if (['hooks', 'rules', 'skills'].includes(parts[1])) return true;
	return parts[1] === 'agents' && /^(?:kit|tune)-/.test(parts[2] || '');
}

module.exports = { isKitInstalled };
