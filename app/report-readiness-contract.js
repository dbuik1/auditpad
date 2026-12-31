const FETTLE_REPORT_READINESS_CONTRACT_JSON = String.raw`{
	"schema": "fettle-report-readiness",
	"schemaVersion": 1,
	"statuses": ["draft", "review-ready", "publication-ready"],
	"checks": {
		"finalSummary": { "issueCode": "final-summary-missing" },
		"unresolvedReviews": {
			"issueCode": "unresolved-review-disposition-missing",
			"dispositions": ["appendix", "omit"]
		},
		"templateAnchors": {
			"issueCode": "template-anchors-not-ready",
			"statuses": ["not-checked", "passed", "failed"]
		},
		"imageDisclosure": { "issueCode": "image-disclosure-incomplete" },
		"aiDraftedUnreviewed": { "issueCode": "ai-drafted-unreviewed", "advisory": true }
	}
}`;
const FETTLE_REPORT_READINESS_CONTRACT = Object.freeze(JSON.parse(FETTLE_REPORT_READINESS_CONTRACT_JSON));
globalThis.FettleReportReadinessContract = FETTLE_REPORT_READINESS_CONTRACT;
if (typeof module === 'object' && module.exports) module.exports = FETTLE_REPORT_READINESS_CONTRACT;
