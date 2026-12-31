# Auditpad and WCAG-EM 2.0

**Status:** technical reference. This document compares Auditpad's default
audit method with the W3C Website Accessibility Conformance Evaluation
Methodology (WCAG-EM) 2.0. WCAG-EM is guidance, not a requirement: an
organisation's own method, overlay report formats and organisation
templates are not changed by it. Auditpad's default method and default
report format follow it. For the product rules, see [the vision](VISION.md)
and [design decisions](DESIGN_DECISIONS.md).

## Sources and how they were checked

| Source | Address | Checked |
| --- | --- | --- |
| WCAG-EM 2.0, W3C Group Note, 23 July 2026 | https://www.w3.org/TR/2026/NOTE-wcag-em-2-20260723/ | Full text read |
| WCAG-EM 2.0, latest version | https://www.w3.org/TR/wcag-em-2/ | Resolves to the 2026 Note |
| WCAG-EM 1.0, W3C Working Group Note, 10 July 2014 | https://www.w3.org/TR/2014/NOTE-WCAG-EM-20140710/ | Full text read, for the comparison of changes |

WCAG-EM 2.0 is a **Group Note** of the Accessibility Guidelines (AG)
Working Group. Its editors are Hidde de Vries, Jeroen Hulscher and Steve
Faulkner. A Group Note is guidance: it is not a W3C Recommendation, it
carries no conformance requirements of its own, and it is not endorsed
by W3C as a whole. The undated address `https://www.w3.org/TR/WCAG-EM/`
now serves the 2.0 text.

The comparison follows the sample model in `extension/shared/sample-plan.js`,
the checklist in `question-bank.js` and the audit schema in
`schemas/fettle-workbench-audit-v1.schema.json`. The report and statement
models are in `report-document.js` and `statement-document.js`.

### Claims that could not be verified

- **Regulator adoption.** Whether the UK monitoring body (GDS), EN 301 549
  or any national procedure will cite WCAG-EM 2.0 in place of 1.0, and
  from when, could not be confirmed from W3C sources. Treat 1.0 references
  in public-sector procedures as still current until the regulator says
  otherwise. *Unverified.*
- **Sample size beyond the random sample.** WCAG-EM 2.0, like 1.0, gives
  no fixed number for the structured sample. Any number Auditpad prints is
  Auditpad's own guidance, not the methodology's.

## What changed from 1.0 to 2.0

Verified by reading both texts side by side.

- **Scope.** "Websites" and "web pages" become "digital products",
  "views" and "samples". 2.0 adds considerations for web applications,
  native and hybrid mobile apps, kiosks and documents.
- **Numbering.** Lettered sub-steps (1.a to 5.e) become numbered steps:
  1.1 to 1.4, 2.1 to 2.5, 3.1 to 3.3, 4.1 to 4.3 and 5.1 to 5.5. Step 4
  is renamed "Evaluate the selected sample set".
- **Exploration.** Step 2.4 encourages recording the content management
  system, design system and frameworks with their versions. Step 2.5 adds
  sensitive or high-risk functionality as a reason to include a view.
- **Reporting (5.1).** The required contents are unchanged in substance:
  who evaluated and who commissioned, the date, scope, conformance target,
  accessibility support baseline and additional requirements, technologies
  relied upon, the structured and random samples and how they were chosen,
  the complete processes, and the outcomes of steps 4.1 to 4.3. New
  optional items are a version or identifier, a list of evaluation dates,
  the party responsible and the methodology used. A new note suggests issue
  descriptions, steps to reproduce, severity, and screenshots or videos,
  and the report should give at least one example for each unmet
  requirement.
- **Optional "not present" outcome** for success criteria with no
  relevant content.
- **Unchanged:** the random sample of at least 10% of the structured
  sample (3.2); recording the actions between the steps of a complete
  process (3.3); replacing about half the sample when an evaluation is
  re-run; the evaluation statement fields (5.3); the warning that
  aggregated scores can mislead (5.4); the recommendation to use EARL for
  machine-readable reports (5.5); and the caveat that the methodology alone
  usually does not support a conformance claim for a whole product.

## Step-by-step comparison

| WCAG-EM 2.0 step | What Auditpad does | Alignment |
| --- | --- | --- |
| 1.1 Define the evaluation scope | Audit name, service and URLs are recorded; the content-authoring declaration records third-party content | Partial – no structured scope definition beyond free text |
| 1.2 Define the conformance target | Fixed at WCAG 2.2 Level AA | Partial – A or AAA cannot be chosen |
| 1.3 Define an accessibility support baseline | Assistive technology, browsers with versions and devices are recorded and printed; untested combinations are kept | Matches |
| 1.4 Define additional evaluation requirements | Free text in the Word template | Partial |
| 2.1 Identify common views | Sample target "homepage" and template guidance | Partial – guidance, not a recorded list |
| 2.2 Identify essential functionality | Not modelled | Gap |
| 2.3 Identify variety of view types | Sample targets: forms, tables, documents, images, video, search, settings | Matches |
| 2.4 Identify technologies relied upon | Recorded in the WCAG-EM method record and printed in the default report's scope | Matches |
| 2.5 Identify other relevant views | Targets: help, accessibility, contact, legal | Matches in part – no "sensitive or high-risk" prompt |
| 3.1 Include a structured sample | Sample pages, each with the states scanned on it (dialogs, menus, tabs, form errors) | Matches |
| 3.2 Include a randomly selected sample | Each sample page is marked structured or random, with the selection method and a prompt for 10% of the structured sample; the Scanner keeps its optional nudge | Matches |
| 3.3 Include complete processes | Named processes with ordered steps and the action between steps | Matches – an alternative path is recorded as a process of its own |
| 4.1 Check all initial views | Every sample page and state is tested against the question bank and axe-core | Matches |
| 4.2 Check all complete processes | Each process's outcome is derived: it fails when a failure is recorded on any step's page | Matches |
| 4.3 Compare structured and random samples | The criteria failing only on random pages are derived once those pages are tested, the auditor records whether random pages show new types of content, and the default report prints the comparison | Matches |
| 5.1 Document the outcomes | Word and HTML reports with fixed headings; findings carry severity, steps and screenshots; the default format prints the commissioner, technologies, each page's selection reason, both samples, the processes and the outcomes of 4.1 to 4.3 | Matches for the default format |
| 5.2 Record the evaluation specifics | Tool and browser versions, evidence screenshots, export files | Matches |
| 5.3 Provide an evaluation statement (optional) | UK model accessibility statement; Fully compliant is unavailable while the audit records failing criteria or has checks still open, and a stored full claim prints as partially compliant then | Matches |
| 5.4 Provide an aggregated score (optional) | Deliberately none | Matches the caution in 5.4 |
| 5.5 Provide machine-readable reports (optional) | JSON with a published schema, the findings list and method record as CSV, HTML, and EARL 1.0 results as JSON-LD | Matches |

## What already matches

- **Structured sample by type.** The Scanner's sample asks for a
  homepage, help, forms, tables, documents, images, video, search,
  accessibility, contact, legal and settings pages, which covers steps
  2.1, 2.3 and 2.5.
- **Views, not just addresses.** States of a page such as dialogs, menus,
  tabs and form errors are scanned and recorded under the page they open
  on, each with its own label, findings and result, and the report lists
  the states tested on each page. This is in line with 2.0's move from
  "pages" to "views", although a state is not a sample entry of its own.
- **Accessibility support baseline.** The assistive technology, browsers
  with versions and mobile devices used are printed in the report, and
  untested combinations are recorded (1.3).
- **Honest outcomes.** The conformance summary uses Pass, Fail, Not
  applicable, Not tested (with a reason) and Not covered, and Pass means
  "no failure was found in the sample". This fits 2.0's caveat about
  sample-based evaluation and maps cleanly to its optional "not present"
  outcome.
- **No aggregated score.** Auditpad reports individual outcomes without
  a percentage or score, in line with WCAG-EM 2.0, section 5.4.
- **Issue detail.** Findings carry severity (Critical, Serious, Moderate,
  Minor), steps to reproduce and screenshots, as the new 5.1 note
  suggests.
- **Evaluation specifics.** Tool versions, browser versions and evidence
  files are kept with the audit (5.2), and exports stamp the producing
  Workbench version.
- **Third-party content.** The content-authoring declaration supports the
  partial-conformance reasons named in 5.3.
- **Re-runs.** An earlier audit export can be loaded as the baseline for a
  retest.
- **Conformance target.** Auditpad's fixed WCAG 2.2 Level AA target is
  the level WCAG-EM 2.0 calls "the generally accepted and recommended
  target" (1.2).

## Gaps and how they were closed

These were the gaps found when this comparison was first written, in
order of importance, with what now meets each one. Everything below is
part of Auditpad's default method and default report format only. An
organisation template, or an overlay report format, prints exactly what it
printed before; the new data rides in the audit file and those formats
ignore it.

1. **The random sample (3.2, 4.3) – met.** In Project details, the WCAG-EM
   method record marks each sample page Structured sample or Random
   sample, records how the random pages were picked, and asks whether the
   random pages show types of content the structured sample lacks. It
   counts the pages and asks for random pages until they reach a tenth of
   the structured sample, rounded up. The comparison is derived once the
   random pages are tested: the
   criteria failing only on random pages are named, and either new
   content or new failures sends the auditor back to the structured
   sample, as 4.3 directs. The default report prints the two samples
   separately and a "Random sample comparison" under Conformance summary.
2. **Complete processes (3.3, 4.2) – met.** The method record groups
   sample pages into named processes with ordered steps and the action
   taken between steps. A process fails when a failure is recorded on any
   of its steps' pages, passes only once every criterion has an outcome
   and every failure names its pages, and is otherwise not determined. The
   default report lists the processes under Sample and their outcomes
   under Conformance summary.
3. **Required report items (5.1, 2.4) – met for the default format.** The
   evaluation commissioner, the technologies relied upon and the reason
   each page was chosen are recorded fields. The default report prints the
   technologies in the scope, the commissioner and the methodology used
   (WCAG-EM 2.0) under Methodology, and each page's reason under Sample.
   An audit with no method record still lists every sample page with
   [to be completed] for its reason, and leaves out the WCAG-EM sentences
   and the conformance requirements; the template's guidance is never
   printed.
4. **Statement honesty (5.3) – met.** While the audit records any failing
   criterion, Fully compliant cannot be chosen: a callout above the status
   control gives the count, names the next action and jumps to the failing
   issues. The Word and HTML statement generators (JavaScript and Python)
   print a stored full claim as partially compliant whenever criteria fail,
   so an older audit cannot publish one either. A criterion that only a
   hand-written finding names blocks the full claim too until the auditor
   sets its result, and the callout names each such criterion. The same holds
   while checks are unanswered or a criterion still needs a result: the
   callout counts them and jumps to the first.
5. **The five conformance requirements (WCAG 2.2, section 5.2) – met.**
   Conformance level and complete processes are derived from the answers;
   full pages, only accessibility-supported ways of using technologies and
   non-interference are recorded once per audit with a note, along with any
   conforming alternate version relied on. The default report prints all
   five in a table under Conformance summary.
6. **Lower priority.**
   - Retests – met. A retest records last year's sample pages; Project
     details says how many of this year's pages are carried over and, while
     more than half are, asks for about half to be replaced.
   - `docs/VISION.md` now cites WCAG-EM 2.0.
   - EARL export (5.5) – met. Final report, More formats, **Download EARL results
     (JSON-LD)** writes W3C EARL 1.0 in the WCAG-EM Report Tool's
     evaluation shape: one assertion per Level A and AA success criterion
     for the sample, its outcome mapped from the coverage status (failing
     to `earl:failed`, passing to `earl:passed`, not applicable to
     `earl:inapplicable`, partly answered to `earl:cantTell`, and not
     tested, unanswered or not covered to `earl:untested`), and one
     `earl:failed` assertion per page for each failure attributed to that
     page. A pass is asserted for the sample only, because a check is
     answered once for the whole sample. **Download method record (CSV)**
     writes the method record as one spreadsheet table: the evaluation
     fields, each sample page with its sample and reason, and each process
     step.
   - The conformance target is fixed at Level AA (1.2).
   - No list of essential functionality (2.2) or prompt for sensitive or
     high-risk functionality (2.5).
   - The Scanner does not record the random sample; it is recorded in the
     Workbench.
   - Native apps, kiosks and standalone documents are only partly
     supported; the Scanner tests web pages.

## Where it lives

- `workbench-method.js` holds the method record's model, the derived
  outcomes and the report wording shared by the Word and HTML reports.
- `workbench-exports-method.js` builds the method record CSV and the EARL
  results; `script.js` offers both in Final report, under More formats.
- `report-document.js` prints it in the default Word format;
  `workbench-generate.js` and `tools/generate-report.js` switch it off for
  an organisation template.
- `statement-data.js` (`publishableComplianceStatus`) and
  `report-kit/generate_statement.py` hold the statement rule.
- The audit document stamps schema version 5 when it carries a method
  record; see `schemas/fettle-workbench-audit-v1.schema.json`.
- Smokes: `tests/js/smoke_wcag_em_method.js`,
  `tests/js/smoke_wcag_em_workbench.js`, `tests/js/smoke_method_exports.js`,
  `tests/python/smoke_method_record_overlay.py`, and the statement checks
  in `tests/js/smoke_statement_document.js` and
  `tests/python/smoke_js_statement_parity.py`.
