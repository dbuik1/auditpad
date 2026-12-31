# Product vision

[AGENTS.md](../AGENTS.md) is the contributor contract.
[Design decisions](DESIGN_DECISIONS.md) covers current implementation rules.

## 1. The product thesis

Auditpad supports accessibility audits against WCAG 2.2 AA.

- **Auditpad Scanner** is the testing surface. Choose a sample, run automated
  checks, work through manual checks and log evidence beside the page.
  A scan, review and export also works on its own.
- **Auditpad Workbench** is the reporting surface. It imports testing
  evidence, combines work from different browsers and gives the auditor
  the final say over criterion wording, findings, the Summary and Areas
  to follow up. It generates the report and the accessibility statement.

A complete Scanner audit should normally leave report details, the summary
and follow-up work to finish in the Workbench. Workbench Guided remains a
testing fallback for auditors who cannot install extensions. Develop new
testing tools in the Scanner.

## 2. Types of check

An automated check can detect an issue. An assisted check collects
evidence for the auditor to judge. A manual check gives the auditor the
instruction and records their result. Keep those distinctions when
moving a result between the Scanner and the Workbench.

## 3. The walkthrough

### 3.1 Step types

Milestones are for setup and other tasks that need the panel. Checks take
an answer and can carry report wording and evidence. Reviews give the
auditor gathered evidence and suggested outcomes to resolve. The panel,
keyboard commands and experimental on-page card share the Scanner's
guided session state. The card starts off. **Next check** skips answered
checks and still stops at briefs and reviews. **Previous** moves back one
step at a time.

### 3.2 The stage stream

1. Brief the auditor on the task, the sample and the relevant tool.
2. Prepare a read-only tool where appropriate. Ask before changing the
   page or handing over focus.
3. Let the auditor test on the live page and record observations.
4. Review the evidence before logging findings or applying proposed
   answers. Keep automatically detected items identifiable.

### 3.3 Keyboard testing

Start the tab-stop recorder through an explicit action. State what will
happen to the panel and focus before the auditor starts. Let the
auditor stop recording and inspect stops and flags in the review.
Replaying a stop moves focus to the element on request.

### 3.4 Guidance

The Auditpad preset changes the amount of help. Evidence and export
semantics stay the same. Keep consequential actions and safety messages
available at every guidance level.

### 3.5 Page and focus etiquette

The auditor initiates page changes and focus moves. Use polite status
announcements for routine updates. In AT-safe mode, block page
instrumentation and silence automatic walkthrough announcements. Give shortcut actions a
visible counterpart. Keep the experimental card out of audit captures and
scans.

### 3.6 Shortcuts

Use modifier chords for suggested browser-wide shortcuts. Avoid
browser and assistive technology conflicts. Plain-letter conveniences
belong to a focused panel. Keep command identifiers stable and let
auditors change bindings in the browser.

## 4. The testing-complete export

Carry answers, wording, scope, evidence and provenance. Use explicit
auditor input, recorded evidence and curated templates to prepare
criterion wording. The auditor can edit it in the Workbench.

When a session contains work, allow it to be sent or exported from
Scanning. Incomplete checks can travel as incomplete. The Workbench is
where the auditor writes the summary and follow-up actions and generates
the reports.

## 5. Sampling and scope

Cover distinct templates, relevant content and the steps of essential
processes. Keep structured sample pages, random checks and process steps
identifiable. Cross-page consistency needs evidence from across the
sample. Keep those conclusions separate from single-page outcomes.

Auditpad's default method follows the structure described in
[WCAG-EM alignment](WCAG_EM_ALIGNMENT.md). Auditors remain responsible
for the chosen scope, tools and conclusions.

## 6. Copy standards for all user-facing text

1. Address the auditor directly. State what an action will do when the
   effect needs explanation.
2. Give one action per step. Name the location first when it helps.
3. Use one idea per sentence and keep sentences under 25 words.
4. Write in British English and sentence case. Spell out words such as
   “cannot” and “do not”.
5. Name the outcome on a button, such as **Log a finding**.
6. Put the destination or subject first in a link.
7. Use one term per concept. Follow the
   [interface termbase](DESIGN_DECISIONS.md#interface-termbase).
8. State what happened and what the auditor can do next.
9. Spell out “accessibility” in prose. Keep existing code identifiers for
   compatibility.
10. Use spaced en dashes for breaks in a sentence.

Add a hint when it tells the auditor something the label cannot. Keep
copy in [the Workbench catalogue](../app/workbench-copy.js) or
[the Scanner catalogue](../extension/shared/copy.js). Put design
constraints in documentation and keep code comments independent of
planning discussions.

## 7. Naming

Use Auditpad Scanner and Auditpad Workbench for the full product names.
Use Scanner and Workbench when the context is clear. Keep the machine
identifiers documented in the
[compatibility registry](../compatibility/registry.json).

## 8. Contributor starting points

Check that a proposed change belongs on the right side of the testing and
reporting boundary. Start with the [Scanner technical reference](../extension/CLAUDE.md)
for testing changes and the [report generator guide](REPORT_GENERATOR.md)
for report changes.

## 9. Organisation setup

Start with neutral defaults. [Question packs](QUESTION_PACKS.md) adjust the
checks. [Profiles](PROFILES.md) supply settings and defaults. Keep
organisation policy separate from guidance on WCAG requirements.
