// One invented document for every part of a setup, and the window whose Word
// engine checks a template, for the smokes that open and save setups.
//
// Usage:
//   const { parts, engineView, memoryStorage } = require('./helpers/invented-setup');
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const use = name => require(path.join(ROOT, name));
const Example = use('app/workbench-pack-example.js');
const TeamBundle = use('app/workbench-team-bundle.js');
const { houseTemplate } = require('./invented-templates');
const { inventedReportKitDocument } = require('./invented-report-kit');
const { loadLibraries, loadWriter } = use('tools/docx-runtime.js');

const libraries = loadLibraries();
const engineView = Object.freeze({
	PizZip: libraries.PizZip,
	docxtemplater: libraries.Docxtemplater,
	DOMParser: libraries.DOMParser,
	XMLSerializer: libraries.XMLSerializer,
	FettleDocxWriter: loadWriter(),
	FettleReportDocument: use('app/report-document.js'),
	FettleStatementDocument: use('app/statement-document.js'),
	FettleReportTemplate: use('app/report-template-data.js'),
	FettleTemplateCheck: use('app/report-template-check.js'),
	FettleReportContent: use('app/report-content-contract.js'),
});

const copy = value => JSON.parse(JSON.stringify(value));

// Made once: a zip holds the time it was made, so two are not the same bytes.
const houseBytes = houseTemplate();

function parts() {
	return {
		preferences: { theme: 'dark', reportVersionStyle: 'number', tips: { show: false }, userDefaults: { testerName: 'Alex Example' } },
		report: {
			profile: copy(Example.profile),
			reportKit: inventedReportKitDocument(),
			wordTemplate: { name: 'House report.docx', data: TeamBundle.encodeBase64(houseBytes) },
		},
		checks: copy(Example.questionPack),
		writingStyle: copy(Example.style),
		ai: {
			format: 'fettle-ai-organisation',
			version: 1,
			id: 'example-ai',
			revision: 1,
			service: { baseUrl: 'https://ai.example.org/v1', authentication: 'personal-key' },
			models: { writing: 'example-writer' },
			offeredFeatures: ['summary-draft'],
		},
	};
}

const setupDocument = given => ({ schema: 'fettle-setup', schemaVersion: 1, name: 'Example Organisation', saved: '2026-01-02T03:04:05.000Z', parts: given || parts() });

/* A storage that refuses a write while `state.refuse(key)` is true. */
function memoryStorage(initial) {
	const items = new Map(Object.entries(initial || {}));
	const state = { refuse: () => false, items };
	return {
		state,
		getItem: key => (items.has(key) ? items.get(key) : null),
		setItem: (key, value) => {
			if (state.refuse(key)) throw new Error('QuotaExceededError');
			items.set(key, String(value));
		},
		removeItem: key => { items.delete(key); },
	};
}

module.exports = { ROOT, engineView, libraries, memoryStorage, parts, setupDocument };
