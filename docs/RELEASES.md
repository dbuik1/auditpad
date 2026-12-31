# Releases

The Auditpad suite's release history, newest first. Each entry names what a
recipient of that package gets that the previous one did not.

## How versions work

Scanner, Workbench and Report Kit version independently (D9); the suite
version names a combination verified to work together. Each product declares
its own version in the source it ships:

| Product | Declaration |
| --- | --- |
| Scanner | `version` in `extension/manifest.json` |
| Workbench | `WORKBENCH_VERSION` in `workbench-utils.js` |
| Report Kit | `version` in `report-kit/report-kit-version.json` |

`distribution/versions.json` is the packaged record of all four numbers, and
`make_share_package.py` refuses to build when it disagrees with any of the
three declarations. `package.json` stays at `0.0.0` on purpose (RD-04): it
pins the test-only toolchain and is not a product version.

The Workbench stamps its own identity into every whole-audit export, as
`producer: { name, version }` beside the export metadata, and shows the same
number at the foot of its Tools menu. The Scanner has long stamped
`scanner: { name, version }` into its export envelope. Both are additive
fields, so neither identity moves a schema or an envelope version.

## How a release is made

1. Check the last Scanner version the Chrome Web Store accepted, and pick a
   higher number (`docs/STORE_LISTING.md`). An install on the same version
   shows no update notice.
2. In one commit, move `distribution/versions.json` and the three
   declarations above to the new number, add the release to
   `distribution/releases.json`, run `python tools/make_whats_new.py`, and
   add the release's entry to this file. Commit the generated pages with
   them: both package builders refuse to run while the pages disagree with
   the release data.
3. Run the smoke suite green, then build the packages with
   `python make_share_package.py` and the store zip with
   `python tools/make_store_package.py`.
4. Test the exact archives you built, including an update over the
   published version.
5. Tag the release commit on `master` at release time, named for the suite
   version.

## Compatibility removals

`compatibility/registry.json` holds the suite's maintained allow-list of
identifiers, storage keys and document versions, and its `supportPolicy`
requires "release-note and package-manifest updates" before any of them is
removed. This file is where the release-note half of that gate is satisfied:
a removal is not released until the release it ships in names the removed
entry, what replaced it, and what an existing file or install does next. The
package-manifest half is satisfied by rebuilding the packages, whose
`PACKAGE-MANIFEST.json` carries the compatibility identifiers straight from
the registry.

---

## 0.10.1 – 31 December 2026

A fix to the Scanner’s AI settings.

**Scanner**

- A saved AI key now stays with the service you entered it for.

**Workbench**

- No changes in this version.

**Report Kit**

- No changes in this version.

## 0.10.0 – 31 December 2026

Scan different page states, keep several audits in one browser and
compare retest findings in Word.

Saved audits and files from before 0.10.0 are unsupported. Start a new
audit and enter contacts and tools again. The Workbench now uses
`contacts` in place of `contact-name`, `contact-email` and `contact-phone`,
and `automatedToolOther` in place of `automatedToolsOther`.

**Scanner**

- Paste a list of sample pages and scan each state of a page, such as an
  open menu.
- Guided checks open their tools in the step. Next check skips checks
  you have answered.
- Scan at 200% text size and check focus visibility from screenshots.
  Get help checking skip links, language and form labels.
- Inspect the page as a tree of elements. Try different colours, fonts,
  blur and colour vision settings.
- Choose how highlights and annotation cards look. Adjust the panel for
  reading and transfer your settings between browsers.
- Load a signed organisation pack and check its folder for updates.
- If the browser refuses a save, the Scanner tells you and offers to try
  again.
- The Scanner counts app screens separately. It also distinguishes
  addresses where only the case of the query differs.
- If a page redirects during an automatic scan, the Scanner stops
  without counting the planned page as scanned.

**Workbench**

- Keep several audits in one browser. Search them, download individual
  audits or restore copies from a folder you choose.
- A backup counts once the file is saved or you confirm you have the
  download.
- The Workbench protects damaged audits and offers the original data.
- If the database closes during a save, the Workbench reconnects and
  tries once more.
- The Workbench rejects malformed audit files before replacing your
  work. Unrecognised answers no longer count towards progress or a pass.
- Separate app screens and queries that differ only in capitalisation
  count as separate pages.
- The Workbench keeps separate hand-written Scanner findings distinct on
  import. You can edit several findings together, duplicate one or move
  it to another criterion.
- Adjust reading settings and keyboard shortcuts. Use Find to locate
  checks and practise importing Scanner results in the tutorial.
- Build a signed organisation pack in Settings or check a shared folder
  for a newer version.
- Set up a report format from Word files and preview the full report.
  You can export conformance results as OpenACR YAML.
- Each check counts only for the evidence it provides about each WCAG
  criterion. Criteria that no check can settle say “Needs your
  decision”.
- You can set a criterion’s result by hand and record your reason. The
  Workbench flags it for review when the evidence changes.

**Report Kit**

- Word reports compare retest findings with the previous audit, issue by
  issue.
- Reports include page states and show which page view you used for each
  labelled screenshot.
- You can generate a WCAG Accessibility Conformance Report from the
  command line.

## 0.9.0 – 20 October 2026

Scanner, Workbench, Report Kit and suite moved to 0.9.0 together.

**Scanner**

- AI drafts follow the configured house style, and a Proofread only
  writing mode corrects the auditor's own wording without drafting
  anything.
- The Testing coach comes to guided checks, grounded in a bundled WCAG 2.2
  sources snapshot, with notes in their own card.
- Page inspectors for hover content, key shortcuts, tables, media, status
  messages, multiple ways and reading order, shown on the checks they
  serve; the card's suggested checks are worked on the current page.
- The tab-stop recorder marks a flagged stop's badge on the page, and
  covers the focus-not-obscured and on-focus checks.
- Contrast suggests a passing text colour for each element measured below
  its requirement, and the eyedropper can show the page in greyscale.
- Experimental image reading for alt text: one image a request, under its
  own opt-in, with an optional read after each scan.
- Could not test, with a reason, and combinations not tested on the card;
  needs-review items merge their duplicates, the queue filters to
  unresolved checks, and review notes travel to the Workbench.
- A normative 4.1.2 name, role and value check.
- Operating instructions moved out of the panel and card into the
  tutorial, which now teaches the inspectors, the flag badge and reading
  order; interface text was trimmed throughout.

*(Annotated 1 November 2026: the Scanner now calls its page inspectors and
manual test helpers "tools", and the table inspector is now Data and layout
tables.)*

**Workbench**

- The summary drafts itself from richer audit data when the editor opens,
  and the summary can be proofread on its own.
- The Testing coach, an importable AI writing style with the Proofread
  only mode, and one model list shared with the Scanner.
- Could not test and combinations not tested; a Linear check past six
  sample pages picks its pages from the shared picker.
- Working dialogs open as full-screen sheets, the seven phases group into
  three named bands, and the tutorial is taught in the interface.

**Report Kit**

- The report carries checks that could not be tested and combinations
  not tested, and maps the new 4.1.2 check.

## 0.8.0 – 31 August 2026

The first release with AI assistance, and the first the Workbench ships
with a version identity of its own.

**Scanner**

- The interactive tutorial: three panel-taught chapters over a bundled
  practice page, plus a live card chapter, all in a scratch session that
  can never touch a real audit. *(Annotated 2026-09-24: the scratch session
  is superseded. Tutorials now practise in memory, and leaving or reloading
  discards the practice.)*
- The walker's code-only view: elements that exist only in code are
  counted, listed as escaped snippets, and capturable as evidence.
- The 1.4.6 enhanced-contrast comparison, off by default, gated on the
  measured tier's own refusal guards.
- AI assistance, off until configured: eighteen advisory evaluators —
  tab-stop flag review from the recording alone, link text, page titles,
  language of parts corroborated by the vendored franc, and the wave-two
  set — every one explicit, labelled, and unable to become a finding on
  its own.

**Workbench**

- Phase 7 writes first and checks second, under one sidebar task list
  that replaced the misleading percentage bar; issues by page lists the
  findings its counts promised.
- The summary editor is queue-driven full-height prose; Scanner review
  items gained a real editor with a two-way disposition; action points
  materialise one-to-one with page scope carried silently. *(Since
  renamed: action points are now follow-up actions, and the summary
  editor's queue is Checks and findings to cover.)*
- Screenshot evidence moved to an IndexedDB store, removing the
  localStorage ceiling; the audit key, its shape and every export are
  unchanged.
- The statement lists non-accessible content in the report's nested,
  linked shape.
- AI assistance, off until configured: summary drafting from the issue
  queue, prose polish, finding and action-point drafting, statement
  descriptions, review triage, a house-style proofread and the wave-two
  aids — proposals only, provenance-stamped, entering the audit through
  the auditor's own accept paths. Zero data retention is requested by
  default on services that support it. The key is entered per person and
  held for the session unless deliberately remembered on the device.
- The producer field stamps every export; the version shows in Tools.

**Report Kit**

- In-browser generation runs from a vendored, hash-verified Pyodide
  runtime with no CDN; the suite package carries it and leads with the
  browser route. *(Annotated 2026-10-22: the Pyodide runtime has since
  been removed. The Workbench writes the Word documents with its own
  JavaScript engine, and the command lines outside the browser run on
  Node.)*
- The unresolved-review disposition gained a leave-out branch; the
  LGPL-2.1 text travels with every surface redistributing the docxtpl
  wheel.

**Suite**

- The hosted pages publish an accessibility statement, linked from every
  page; interface links hold one colour in both themes.
- The mirror-sync tool, the boot helper, release notes, and the version
  cross-checks that refuse to package a half-bumped suite.

## 0.7.1 – 13 August 2026

**Scanner**

- The on-page walkthrough card was overhauled: it follows the stored theme,
  stays inside the viewport with its own scroll, contributes nothing to the
  audited page's tab order, and answers the focus shortcut aloud when no card
  is showing.
- The card was reshaped around a one-row header, a collapse-to-pill Hide, and
  one filled action per state, so its controls carry a hierarchy.
- Commands Chrome silently refuses to bind were re-keyed, and the keyboard
  help now states the bindings the browser actually holds rather than the
  manifest's guesses.
- Pass and fail vocabulary left the input surfaces: the auditor answers the
  question, and Auditpad derives the outcome.
- The contrast eyedropper was reworked for keyboard truth and typed colours,
  and contrast is now measured by text-mask difference with evidence tiers.
- The wide-surface panel was evened out, helper tiles were bound to the checks
  their evidence serves, and the defects a screenshot audit surfaced were
  fixed.

**Workbench**

- A full browser store now produces actionable guidance: the banner names what
  happened and the remedy by the real control names, clears itself when a save
  succeeds, and re-arms after dismissal.
- Findings carry an auditor-set severity, printed by the twelve-area report.
- The accessibility statement generates in the browser through the shared
  runtime.
- The summary composer and organiser were made lossless by construction, and
  the follow-up data loss, summary paragraph, undo and warning gaps were
  fixed.
- The Tools menu guards the destructive import, drops the redundant entry and
  closes the loop.
- Statement adaptation, the contact overlay and summary inserts landed for the
  team edition.

**Suite**

- One reminder anatomy across both products, and the last brand names swept
  from the neutral copy.
- The smoke suite gained a concurrent runner and a fast CI lane, and was
  hardened against concurrent-run flakes and duplicate CI runs.

0.7.2 was declared briefly during this cycle as a precaution and never
uploaded; the number was settled back to 0.7.1, which the next package
carries.

## 0.7.0 – 11 August 2026

The first store update after the Scanner's initial publication. Scanner,
Workbench, Report Kit and suite moved to one number together.

**Question set and report**

- The question bank was rewritten with independent wording, and the earlier
  voice was kept as an importable question pack.
- The neutral default question set landed across several tranches:
  tool-neutral screen-reader checks with an NVDA-first matrix, 27 missing WCAG
  2.2 AA conformance checks, and the move of doctrine out of the defaults and
  into packs.
- The Word report format became a selectable kit, with the classic report
  restored alongside the twelve-area default. *(Annotated 2026-10-20: that
  format has since moved out of the public kit into an organisation
  overlay.)*
- The report template master was composed from scratch rather than derived
  from any organisation's document.
- The Word report can be generated in the browser through Pyodide.
  *(Annotated 2026-10-22: Pyodide has since been removed; the Workbench
  writes the report with its own JavaScript engine.)*

**Scanner**

- The Scanner gained a store package builder and a privacy policy.
- Recording was rebuilt as a live surface with evidence-safe capture, tab
  stops are recorded in every frame, and the panel finds a running recorder.
- The contrast eyedropper was added as assisted evidence, reflow evidence is
  captured at 320 px, and screenshots are stored once rather than re-encoded
  on every import.
- The panel's settings moved into a header-opened modal dialog, and a question
  pack can be imported there.

**Interface system**

- Both products adopted one set of colour tokens, one size scale, one control
  language, one dialog shell and one disclosure pattern.
- The header was rebuilt as one slim row with an always-collapsed Tools menu.
- Report dates moved to month granularity *(later changed: an organisation
  now sets how precise each date is)*, the date testing was carried out
  became required, and the contact name with one completed method is required
  from the start.

**Distribution**

- The Workbench is deployed to GitHub Pages, with a support page beside the
  privacy policy.
- The password-gated team edition was added to the hosted site, and the team
  bundle published.

## 0.6.0 – August 2026

The Scanner's first numbered version, and the number the tree carried when
the recorded history opens on 31 July 2026. The work that produced it predates
this repository's history, so this entry names only what the history can
support: 0.6.0 is the Scanner of 3 August 2026, carrying criterion-grouped axe-core results, auto-captured screenshots
and page-element logging for audit hand-off, with the Workbench and Report Kit
of the same number beside it.
