/* Auditpad report-readiness evaluator. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory(require('./report-readiness-contract.js'));
	} else {
		root.FettleReportReadiness = factory(root.FettleReportReadinessContract);
	}
}(typeof globalThis !== 'undefined' ? globalThis : this, function (contract) {
	'use strict';

	if (!contract || contract.schema !== 'fettle-report-readiness') throw new Error('Report readiness contract is unavailable.');

	function nonNegativeInteger(value) {
		const number = Number(value);
		return Number.isInteger(number) && number >= 0 ? number : 0;
	}

	function normaliseSignals(source) {
		const input = source && typeof source === 'object' ? source : {};
		const reviews = input.unresolvedReviews && typeof input.unresolvedReviews === 'object' ? input.unresolvedReviews : {};
		const template = input.templateAnchors && typeof input.templateAnchors === 'object' ? input.templateAnchors : {};
		const images = input.imageDisclosure && typeof input.imageDisclosure === 'object' ? input.imageDisclosure : {};
		const aiDrafts = input.aiDraftedUnreviewed && typeof input.aiDraftedUnreviewed === 'object' ? input.aiDraftedUnreviewed : {};
		return {
			finalSummary: { present: input.finalSummary?.present === true },
			unresolvedReviews: {
				count: nonNegativeInteger(reviews.count),
				disposition: String(reviews.disposition || '').trim(),
			},
			templateAnchors: {
				status: contract.checks.templateAnchors.statuses.includes(template.status) ? template.status : 'not-checked',
				errorCount: nonNegativeInteger(template.errorCount),
			},
			imageDisclosure: {
				required: nonNegativeInteger(images.required),
				disclosed: nonNegativeInteger(images.disclosed),
			},
			aiDraftedUnreviewed: { count: nonNegativeInteger(aiDrafts.count) },
		};
	}

	function evaluate(source) {
		const checks = normaliseSignals(source);
		const issues = [];
		if (!checks.finalSummary.present) issues.push(contract.checks.finalSummary.issueCode);
		if (checks.unresolvedReviews.count > 0 && !contract.checks.unresolvedReviews.dispositions.includes(checks.unresolvedReviews.disposition)) {
			issues.push(contract.checks.unresolvedReviews.issueCode);
		}
		if (checks.templateAnchors.status === 'failed') issues.push(contract.checks.templateAnchors.issueCode);
		if (checks.imageDisclosure.disclosed < checks.imageDisclosure.required) issues.push(contract.checks.imageDisclosure.issueCode);
		// Advisory codes are reported beside the blocking ones and never
		// reach `issues`, which is what sets the status. Export is not
		// blocked while warnings remain.
		const advisories = [];
		if (checks.aiDraftedUnreviewed.count > 0) advisories.push(contract.checks.aiDraftedUnreviewed.issueCode);
		let status = 'draft';
		if (!issues.length) status = checks.templateAnchors.status === 'passed' ? 'publication-ready' : 'review-ready';
		return {
			schema: contract.schema,
			schemaVersion: contract.schemaVersion,
			status,
			issues,
			advisories,
			checks,
		};
	}

	// Screenshot states that disclose a missing screenshot. `not-required`
	// removes the requirement instead; `present` without an image and `lost`
	// (no screenshot taken yet) leave it outstanding.
	const DISCLOSING_IMAGE_STATES = ['declined', 'unsupported', 'failed'];

	function asObject(value) {
		return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
	}

	function recordedImageState(record) {
		const r = asObject(record);
		return String(r.screenshotState || asObject(r.screenshotEvidence).state || '').trim();
	}

	function hasEmbeddedImage(record) {
		const images = Array.isArray(record.images) ? record.images : [];
		return [...images, record.image].some(value => typeof value === 'string' && value.startsWith('data:image/'));
	}

	// Counts the screenshots the report needs and how many of the missing
	// ones carry a disclosure: automated findings and failing
	// screenshot-required answers (judged against `data.criteriaSnapshot`)
	// without an image, and unresolved Scanner review items whose capture
	// was declined, unsupported or failed, which the unresolved-review
	// disposition discloses.
	function imageDisclosureSignals(data) {
		const audit = asObject(data);
		const checklist = asObject(audit.checklist);
		const criteria = asObject(audit.criteriaSnapshot);
		const disposition = String(asObject(audit.reportReadinessOptions).unresolvedReviewDisposition || '').trim();
		let required = 0;
		let disclosed = 0;
		const count = record => {
			const state = recordedImageState(record);
			if (state === 'not-required') return;
			required += 1;
			if (DISCLOSING_IMAGE_STATES.includes(state)) disclosed += 1;
		};
		(Array.isArray(audit.findings) ? audit.findings : []).forEach(finding => {
			const record = asObject(finding);
			if (record.section !== 'p1-automated' || hasEmbeddedImage(record)) return;
			count(record);
		});
		Object.keys(checklist).forEach(qid => {
			const answer = checklist[qid];
			if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return;
			const config = asObject(criteria[qid]);
			// A follow-up whose parent no longer holds its failing answer is
			// not in the report, so it needs no screenshot.
			const parentFailOn = asObject(criteria[config.parent]).failOn;
			if (parentFailOn && asObject(checklist[config.parent]).answer !== parentFailOn) return;
			if (!config.screenshotRequired || !config.failOn || answer.answer !== config.failOn || hasEmbeddedImage(answer)) return;
			count(answer);
		});
		(Array.isArray(audit.scannerReviewItems) ? audit.scannerReviewItems : []).forEach(review => {
			const record = asObject(review);
			if (record.disposition !== 'unresolved' || !DISCLOSING_IMAGE_STATES.includes(recordedImageState(record))) return;
			required += 1;
			if (contract.checks.unresolvedReviews.dispositions.includes(disposition)) disclosed += 1;
		});
		return { required, disclosed };
	}

	// Findings an automated tool logged sit in this section; every other
	// finding was logged by the auditor.
	const AUTOMATED_SECTION = 'p1-automated';

	/* The audit's results as every surface counts them: failed checks,
	   automated findings and findings the auditor logged by hand, with their
	   total. `failedChecks` is a count or a list; `findings` is the audit's
	   findings, or any subset a surface counts. */
	function resultCounts(source) {
		const input = asObject(source);
		const failedChecks = Array.isArray(input.failedChecks) ? input.failedChecks.length : nonNegativeInteger(input.failedChecks);
		let automated = 0;
		let logged = 0;
		(Array.isArray(input.findings) ? input.findings : []).forEach(finding => {
			if (!finding || typeof finding !== 'object') return;
			if (finding.section === AUTOMATED_SECTION) automated += 1;
			else logged += 1;
		});
		return { failedChecks, automated, logged, total: failedChecks + automated + logged };
	}

	/* The Summary's state: complete only when the summary text exists and
	   every item to cover is covered in it; in progress while text exists
	   or anything is covered; otherwise not started. `toCover` and `covered`
	   are counts of the items waiting for the summary. */
	function summaryStatus(source) {
		const input = asObject(source);
		const present = input.present === true;
		const toCover = nonNegativeInteger(input.toCover);
		const covered = Math.min(nonNegativeInteger(input.covered), toCover);
		const notCovered = toCover - covered;
		let status = 'not-started';
		if (present && notCovered === 0) status = 'complete';
		else if (present || covered > 0) status = 'in-progress';
		return { status, present, toCover, covered, notCovered };
	}

	return Object.freeze({ contract, evaluate, imageDisclosureSignals, resultCounts, summaryStatus });
}));
