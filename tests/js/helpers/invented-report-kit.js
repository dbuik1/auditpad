/* An invented report format for the smokes that need a second one.

   The public Workbench ships a single report format. Choosing, saving and
   restoring a format, and the previews redrawing for it, can only be
   exercised with two, so these smokes supply this invented format through
   the FettleReportKitDocuments global, the route report-content-contract.js
   reads. It is built from the shipped contract: the same twelve areas under
   different section names, with one check left unmapped, so a smoke can
   tell the two formats apart. Nothing in it comes from any organisation's
   report. */
'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

const INVENTED_KIT_ID = 'example-sections';
const INVENTED_KIT_LABEL = 'Example sections';
// Mapped by the shipped format and deliberately left out of this one.
const INVENTED_UNMAPPED_QID = 'q-p1-text-contrast';

function inventedReportKitDocument() {
	// A fresh require each time: the module reads the global at load, and
	// callers must get a contract free of any document they supplied.
	const shipped = JSON.parse(require(path.join(ROOT, 'app', 'report-content-contract.js')).rawJson);
	const contract = JSON.parse(JSON.stringify(shipped));
	contract.manual.areas.forEach(area => {
		const number = area.anchor.kind === 'area' ? area.anchor.area : null;
		area.label = number ? `${number}. Example section ${String.fromCharCode(64 + number)}` : `${area.label} (example)`;
		area.questionIds = area.questionIds.filter(id => id !== INVENTED_UNMAPPED_QID);
	});
	return {
		schema: 'fettle-report-kit-document',
		schemaVersion: 1,
		id: INVENTED_KIT_ID,
		label: INVENTED_KIT_LABEL,
		contract,
	};
}

// Supply the invented format to a page before its scripts run. The document
// is rebuilt in the page's own realm, as a page would build it, so the
// contract module's plain-object checks see the page's Object.
function supplyInventedReportKit(win) {
	win.FettleReportKitDocuments = win.JSON.parse(JSON.stringify([inventedReportKitDocument()]));
}

module.exports = { INVENTED_KIT_ID, INVENTED_KIT_LABEL, INVENTED_UNMAPPED_QID, inventedReportKitDocument, supplyInventedReportKit };
