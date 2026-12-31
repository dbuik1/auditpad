/* Auditpad Scanner — question pack summary.
   Extracts the question-pack record a Workbench audit export carries:
   the lightweight summary (pack layer/id/version plus the removed,
   added and reworded question ids) and, on newer exports, the full pack
   layer documents the Scanner composes through the shared module. An
   export that carries the summary without the documents cannot be
   composed, so for it the guided flow warns which checks the
   organisation's pack removed so surveyors know not to answer them, and
   says which added checks the Scanner cannot show. Pure logic — no
   browser APIs — so Node smoke tests can drive it directly. Loadable in
   the browser (global `ScannerQuestionPack`) and in Node. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./question-bank.js'));
	} else {
		root.ScannerQuestionPack = factory(root.AuditQuestionBank);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (bank) {
	'use strict';

	function stringList(value) {
		return Array.isArray(value) ? value.map(entry => String(entry || '').trim()).filter(Boolean) : [];
	}

	// Session round-trip normalisation: whatever was stored comes back in
	// the one canonical shape, or null when there is no meaningful summary.
	function normalisePackSummary(value) {
		if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
		const packs = (Array.isArray(value.packs) ? value.packs : [])
			.filter(entry => entry && typeof entry === 'object' && String(entry.id || '').trim())
			.map(entry => ({
				layer: String(entry.layer || '').trim(),
				id: String(entry.id).trim(),
				version: Number.isInteger(entry.version) && entry.version > 0 ? entry.version : 1,
				operationCount: Number.isInteger(entry.operationCount) && entry.operationCount >= 0 ? entry.operationCount : 0,
			}));
		if (!packs.length) return null;
		return {
			packs,
			removedQuestionIds: stringList(value.removedQuestionIds),
			addedQuestionIds: stringList(value.addedQuestionIds),
			rewordedQuestionIds: stringList(value.rewordedQuestionIds),
		};
	}

	/* Pull a question pack summary out of an imported JSON file. Only a
	   Workbench whole-audit export is authoritative about the question
	   set that produced an audit:
	   - not a Workbench export → null (nothing learned about packs);
	   - a Workbench export without a pack record → { workbenchExport:
	     true, summary: null, documents: null } (the standard bank – any
	     stored summary is stale and should clear);
	   - a Workbench export with packs → { workbenchExport: true,
	     summary, documents } — `documents` carries the full pack layer
	     documents when the export includes them (newer Workbenches), so
	     the Scanner can compose the same question set; older exports
	     carry the summary alone and fall back to the warning. */
	function extractPackSummary(json) {
		if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
		const isWorkbenchExport = Object.prototype.hasOwnProperty.call(json, 'checklist')
			&& Object.prototype.hasOwnProperty.call(json, 'projectDetails');
		if (!isWorkbenchExport) return null;
		const record = json.questionPacks;
		const documents = record && typeof record === 'object' && Array.isArray(record.documents) && record.documents.length
			? record.documents
			: null;
		return { workbenchExport: true, summary: normalisePackSummary(record), documents };
	}

	// A display name for the composed pack set, such as "example-organisation v2"
	// for one pack, joined with " + " when an audit layer rides on top.
	function packDisplayName(summary) {
		const normalised = normalisePackSummary(summary);
		if (!normalised) return '';
		return normalised.packs.map(entry => `${entry.id} v${entry.version}`).join(' + ');
	}

	// The removed checks resolved against the local (standard) bank, in
	// bank order, for the guided warning list. Ids the local bank does not
	// know – a newer bank on the Workbench side, or an id the pack itself
	// added then removed – still surface, by id, rather than vanishing.
	function removedQuestionDetails(summary) {
		const normalised = normalisePackSummary(summary);
		if (!normalised || !normalised.removedQuestionIds.length) return [];
		const removed = new Set(normalised.removedQuestionIds);
		const details = [];
		const seen = new Set();
		Object.values(bank.checklistConfig).flat().forEach(question => {
			if (!question || !question.id) return;
			if (removed.has(question.id)) {
				details.push({ id: question.id, text: String(question.text || '') });
				seen.add(question.id);
			}
			if (question.subQuestion && removed.has(question.subQuestion.id)) {
				details.push({ id: question.subQuestion.id, text: String(question.subQuestion.text || '') });
				seen.add(question.subQuestion.id);
			}
		});
		normalised.removedQuestionIds.forEach(id => {
			if (!seen.has(id)) details.push({ id, text: '' });
		});
		return details;
	}

	// The set the guided flow consults per question card.
	function removedQuestionIdSet(summary) {
		const normalised = normalisePackSummary(summary);
		return new Set(normalised ? normalised.removedQuestionIds : []);
	}

	return {
		extractPackSummary,
		normalisePackSummary,
		packDisplayName,
		removedQuestionDetails,
		removedQuestionIdSet,
	};
}));
