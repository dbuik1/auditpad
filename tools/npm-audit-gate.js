#!/usr/bin/env node
/* Fails on any npm advisory of high severity or above, except the ones
   named in EXCEPTIONS below. Each exception names one advisory, the one
   package it may reach, why no user receives it, and the date it ends;
   after that date the advisory fails the run again, so it is looked at
   once more rather than forgotten.

   Usage: node tools/npm-audit-gate.js [audit.json]
   With no file it runs `npm audit --json` itself. */
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');

const LEVELS = ['info', 'low', 'moderate', 'high', 'critical'];
const FAIL_AT = LEVELS.indexOf('high');

const EXCEPTIONS = [
	{
		advisory: 'GHSA-wp8c-jm64-5g84',
		package: 'parse5',
		reason: 'parse5 reaches the repository only through jsdom, which the Node smokes use; no published page, report kit or extension package contains it, and no fixed release exists yet.',
		until: '2027-03-31',
	},
];

function readAudit(file) {
	if (file) return JSON.parse(fs.readFileSync(file, 'utf8'));
	try {
		return JSON.parse(execFileSync('npm', ['audit', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
	} catch (error) {
		// npm audit exits non-zero whenever it finds anything; its report is
		// still on stdout.
		if (error && error.stdout) return JSON.parse(error.stdout);
		throw error;
	}
}

function advisoryId(url) {
	const match = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i.exec(String(url || ''));
	return match ? match[0] : '';
}

// One row per advisory a package carries directly; a package listed only
// because a dependency has an advisory adds nothing of its own.
function advisories(audit, today) {
	const rows = [];
	Object.entries(audit.vulnerabilities || {}).forEach(([name, entry]) => {
		(entry.via || []).forEach(via => {
			if (!via || typeof via !== 'object') return;
			if (LEVELS.indexOf(via.severity) < FAIL_AT) return;
			const id = advisoryId(via.url);
			const exception = EXCEPTIONS.find(item => item.advisory === id && item.package === name);
			const excused = !!exception && today <= exception.until;
			rows.push({ name, id: id || via.url || via.title, severity: via.severity, excused, exception });
		});
	});
	return rows;
}

function main() {
	const today = process.env.AUDIT_GATE_TODAY || new Date().toISOString().slice(0, 10);
	const rows = advisories(readAudit(process.argv[2]), today);
	rows.filter(row => row.excused).forEach(row => {
		console.log(`Excepted until ${row.exception.until}: ${row.id} in ${row.name} (${row.severity}). ${row.exception.reason}`);
	});
	const failing = rows.filter(row => !row.excused);
	failing.forEach(row => {
		const lapsed = row.exception ? ` Its exception ended on ${row.exception.until}.` : '';
		console.error(`Advisory ${row.id} in ${row.name} is ${row.severity}.${lapsed}`);
	});
	if (failing.length) process.exit(1);
	console.log('No high or critical advisory outside the named exceptions.');
}

if (require.main === module) main();
module.exports = { advisories, EXCEPTIONS };
