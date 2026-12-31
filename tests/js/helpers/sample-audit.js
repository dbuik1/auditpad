'use strict';

// The full sample audit carries an invented WCAG-EM method record, so its
// method exports work as shipped. Smokes that exercise an audit with no
// method record read the sample through withoutMethodRecord.

const fs = require('fs');
const path = require('path');

const FULL_SAMPLE = path.join(__dirname, '..', '..', 'fixtures', 'sample-full-functionality-audit.json');
const METHOD_DETAIL_FIELDS = Object.freeze([
	'evaluationCommissioner',
	'technologiesReliedUpon',
	'randomSampleMethod',
	'randomSampleNewContent',
	'randomSampleNote',
]);

function withoutMethodRecord(audit) {
	const pd = audit.projectDetails || {};
	METHOD_DETAIL_FIELDS.forEach(field => { delete pd[field]; });
	(audit.samplePages || []).forEach(page => {
		delete page.selection;
		delete page.selectionReason;
	});
	delete audit.processes;
	delete audit.conformanceRequirements;
	return audit;
}

function readFullSample({ methodRecord = true } = {}) {
	const audit = JSON.parse(fs.readFileSync(FULL_SAMPLE, 'utf8'));
	return methodRecord ? audit : withoutMethodRecord(audit);
}

module.exports = { FULL_SAMPLE, METHOD_DETAIL_FIELDS, withoutMethodRecord, readFullSample };
