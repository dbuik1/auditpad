# WCAG report generator

Turns an Auditpad audit into a filled Word report, on Auditpad's report template
or on an organisation's own Word template, locally on your machine.

There are three ways to run it, and they share one engine:

- **In the Workbench.** **Generate Word report** in Final report writes the report
  in the page, and **Download Word statement** writes the statement. Both
  work from a served copy and from an `index.html` opened from disk; nothing
  is fetched or uploaded.
- **Node command line.** `node tools/generate-report.js` and
  `node tools/generate-statement.js` write the same documents from a JSON
  export, with no install beyond Node 22 or later. This is the command
  line the `auditpad-report-kit` and `auditpad-suite` packages ship.
- **Python command line.** `report-kit/generate_report.py` and
  `report-kit/generate_statement.py` are the reference generators the
  JavaScript engine is checked against. They stay in the repository and
  are not in any distribution package.

The engine is `report-document.js` (the report's content),
`statement-document.js` (the statement's), `report-docx-writer.js` (the Word
package, through the PizZip and docxtemplater builds in `vendor/docx/`) and
`report-template-check.js` (an organisation template's check and mapping).
`report-template-data.js` embeds `report-kit/report_template_tagged.docx` as
a classic script so a `file://` page can read it; rebuild it with
`node tools/embed-report-template.js` after the template changes, and
`tests/js/smoke_report_template_data.js` fails while it is stale.

## Generate in the Workbench

Choose **Generate Word report** at the end of Final report, then **Generate Word report** in the dialog. The Word
file is saved to your downloads, named as below.

### Use your organisation's template

In the same dialog, **Use your organisation's template…** opens a `.docx` or
`.dotx` from disk. The Workbench checks it in the page and refuses one it
cannot use, naming each problem: a file that is not a Word document, a
document saved as Strict Open XML, a macro-enabled document, a document
that links to content outside the file
(a linked picture, object, frame, subdocument or data source), a body
anchor that appears more than once, sits inside a paragraph or ends a
section, fields that cannot be read, or a template the report cannot be
laid out in. Hyperlinks are not refused and keep their addresses.
It lists what the report will look like there as notes: heading styles,
the list style or a table style the template lacks, a base-style colour
that overrides a table style's header colour, and a template attached to
another template outside the file. The report leaves out that link: the
relationship, the `w:attachedTemplate` element and the **Automatically
update document styles** setting. The template you keep still has them.

Mark where the report goes with a paragraph holding only `{{@body}}`, or a
block content control tagged `auditpad:body`. A template with neither gets
**Report placement and fields**: the report goes at the end of the
document, or in place of a paragraph you pick. The same disclosure maps
each of the template's own `{{ }}` fields and content controls to one of
Auditpad's cover values (report title, project title, report month,
publication date, tester name, tester department, organisation, project
address, contact line, standard, report version), suggested from the field's name, or
leaves it blank. Fields named as Auditpad's own template names them are filled
directly.

With the AI feature **Suggest where the report goes in your organisation's
template, and what fills its fields** switched on (Settings › AI help; off
by default), the disclosure also offers **Suggest choices with AI**. It
sends an outline of the template – paragraph ids, style names, heading
levels, short excerpts and the names of its fields and content controls,
never the document or the audit's values – with Auditpad's cover value names,
and asks where the report goes when there is no `{{@body}}` anchor and what
fills each field (`workbench-template-ai.js`). Each suggestion is checked
against the outline and discarded when it does not fit. The rest fill the
choices, each marked **AI suggestion**; nothing is stored and the report
cannot be generated until you select **Keep these choices** or **Discard
suggestions**. Without AI the name-matching suggestion is unchanged.
`tools/eval_template_mapping.js` scores a live service against the invented
templates in `tests/fixtures/template-mapping/` when `FETTLE_AI_KEY` is set. Nothing else in the template changes: its styles, numbering,
headers, footers and section layout are kept, and only a link to an
attached template is left out.

The template and its mapping are kept in this browser's IndexedDB
(`workbench-template-store.js`), not with the audit, so they are not part of
a JSON export and another browser does not see them. **Remove template**
returns to Auditpad's report template.

An organisation can carry its template and mapping in a signed
Auditpad pack instead (see "Signed Auditpad packs" in
`PROFILES.md`). Loading the pack puts the template through the same check
(`WorkbenchGenerate.keepTemplate`) and keeps it in the same store,
replacing any template kept there; a template that fails the check
refuses the whole pack. It still never travels with an audit or in an
export.

## Node command line

```
node tools/generate-report.js audit-export.json [output.docx | folder]
node tools/generate-report.js audit-export.json --template organisation-template.docx
node tools/generate-report.js audit-export.json --template organisation-template.docx --mapping mapping.json
node tools/generate-statement.js audit-export.json [output.docx | folder]
```

The report command takes the Python generator's `--generation-date` and
`--report-kit` options (`--kit` is the same option), answers with the same exit codes and messages, and
writes the same generation manifest. With `--template`, the manifest adds
`organisationTemplate`: the template's file name; `unfilledFields`, every
template field the report left blank – mapped to **Leave blank**, mapped to
nothing, or mapped to a value the audit does not hold – each as
`{name, kind, mapped}`, the same list the Workbench names after generating;
`missingFields`, kept for compatibility, which lists only the fields the
writer found no value for; and `notes`, the template check's notes on how
the report looks in the template – the ones the Workbench's dialog lists –
each as `{code, message}`. When any field is left blank, the command also
prints a line naming them, for example
`Template field left blank: Reference (content control).` It writes each
note to standard error on a line of its own, for example
`Note: The template is attached to another template outside the file. The report leaves out that link.`
Notes do not change the exit code. Without `--mapping` the template is
checked for its notes alone, so `unfilledFields` holds only the fields the
writer found no value for. `--mapping` reads a mapping in
the form the Workbench stores
(`{"placement": {"mode": "end"}, "fields": {"client_name": "organisation"}}`,
or `{"mode": "replace", "paragraph": n, "text": "..."}` for the placement),
checks the template as the Workbench does, and records the mapping it
applied in the manifest. Without `--mapping`, the template must carry its
own body anchor.

Every template the command renders onto – a format's own or one given
with `--template` – is held to the Workbench's rules on links outside the
file: one that links to a picture, object, frame, subdocument or data
source outside the file is refused with exit code 1 and the same message,
and no report is written; the report leaves out a link to an attached
template, and the template file is not changed. A template saved as
Strict Open XML, a format's own or one given with `--template`, is
refused the same way, with exit code 1 and the Workbench's message,
with or without `--mapping`.

## Command line setup and use

1. Install Node.js 22 or later from https://nodejs.org – nothing else is
   installed: the Word libraries are committed in `vendor/docx/`, and the
   packages carry them.
2. In the Workbench, choose **Review and export** in Final report, then
   **Download audit JSON** in the final audit review.
3. In PowerShell, from the repository or package folder:
   `node tools\generate-report.js audit-export.json`
4. Open the generated report in `report-kit\generated-reports\` and edit
   as normal.

The command line reads `report-kit/report_template_tagged.docx` and the
engine modules from the folder above `tools/`, so keep the `tools`,
`vendor` and `report-kit` folders together as the packages ship them.

By default, the generated Word file is named:

```
Project title Accessibility Evaluation Report dd.mm.yyyy.docx
```

A publication date given as a month names the file by the month, such as
`Accessibility Evaluation Report January 2027.docx`.

If your JSON filename contains spaces, wrap it in quotes:

```powershell
node tools\generate-report.js "Project title Accessibility Evaluation Report dd.mm.yyyy.json"
```

You can still choose a specific output path:

```powershell
node tools\generate-report.js audit-export.json generated-reports\my-report.docx
```

If the output folder does not exist, the command creates it.

## Python reference generators

`report-kit/generate_report.py` and `report-kit/generate_statement.py`
take the same arguments as the Node command lines. They stay in the
repository as the reference the JavaScript engine is checked against; no
distribution package ships them. To run
them from a checkout, install Python 3.11 or later and the pinned
packages once (see `docs/DEPENDENCIES.md`):

```powershell
py -3 -m pip install --require-hashes -r report-kit\requirements.txt
py -3 report-kit\generate_report.py audit-export.json
```

`generate_report.py` refuses a format's template that links to content
outside the file and leaves out a link to an attached template, as the
Node command line does (`tests/python/smoke_template_external_links.py`).
It refuses a format's template saved as Strict Open XML with the same
message and exit code as the Node command line
(`tests/python/smoke_template_strict_format.py`).

The same pinned packages serve `report-kit/word_report_to_json.py` and
`report-kit/make_tagged_template.py`, the two Python tools the packages
still carry.

## Choose the report format

One Word report format ships as a *report kit*:

| Format | `reportKit` id | Shape |
|---|---|---|
| Twelve test areas | `twelve-area` (default) | Document control, executive summary, scope and conformance target, methodology, sample, conformance summary, automated findings, detailed findings in twelve test areas, severity definitions, follow-up, statement inputs, appendices |

An organisation that keeps its own report format supplies it as a
further kit from its overlay folder (see *Formats from an overlay*
below). That format never ships in the public repository, the share
packages, the Scanner store archive or the Pages site.

The Workbench carries the choice in the report details, beside the
report writing style, and stores it with the audit as
`preferences.reportKit`. The Workbench and both command lines read it
from the export, so the same audit produces the same
document either way. To generate one report in another format without
changing the audit, name the format's id with `--kit` (or
`--report-kit`). Both command lines write the shipped format and every
format the overlay supplies, such as the invented `example-sections`:

```powershell
node tools\generate-report.js audit-export.json --kit example-sections
```

A format name neither the kit nor the overlay supplies stops the run and
lists the names it does, rather than falling back to the default.

### How a kit is put together

`report-kit/report-kits.json` is the registry of shipped formats: each
format's id, the name the Workbench shows, the content-contract schema
version it loads, and the files it needs. `question-bank.js` mirrors the
ids and labels for the Workbench, and `tests/python/smoke_report_kits.py`
pins the two together.

A format is data the composer reads, not code: its *content contract*
says which checks sit under which anchor and what each section is
called, and its *layout* (`fettle-report-kit-layout`) says how the
template is shaped – the template fields and headings it must carry,
the markers and the headings that bound them, each anchor kind's
heading path (a heading level matched by its leading number, its whole
text or its first word), how a template check names a heading it cannot
find, where the browser customisation check prints, and the question
headings. The shipped format's layout is `DEFAULT_LAYOUT` in
`report-content-contract.js`; `report-document.js` composes every
format from its contract and layout, with no format-specific code.

The default format's files stay where they have always been –
`report-content-contract.json` and `report_template_tagged.docx` beside
the generator.

A format renders whatever checks the audit answers and anchors; a
section whose checks the audit did not answer is marked
`[to be completed – no check in this area has been answered yet]`.

### Formats from an overlay

An organisation's own format lives outside the public repository, in an
overlay folder: the folder `FETTLE_OVERLAY` names, or, when that setting
is absent, a `fettle-private` checkout beside this repository, or else
the `private/` folder in this one. Setting `FETTLE_OVERLAY` to an empty
value turns the overlay off. Each format is
a folder under `<overlay>/report-kit/kits/<id>/` holding:

- `kit.json` – `{"schema": "fettle-report-kit", "schemaVersion": 1,
  "id", "label", "contractSchemaVersion", "module", "contract",
  "layout", "template", "files"}`. The id is lower-case words joined by
  hyphens; `contract`, `layout` and `template` name the format's content
  contract, its layout and its tagged Word template, which the Node
  command line and the Workbench read; `module` names the Python file
  below, which the Python reference generator reads; and `files` lists
  every file the format reads;
- the contract and the layout, as JSON. A layout may say
  `"extends": "twelve-area"` and give only the keys it changes;
- the module, which defines `build_report_kit(record, ReportKit)` and
  returns the format's `ReportKit`, and may define
  `converter_section_maps()` so `word_report_to_json.py` can read a
  report in that shape back into an export;
- the files `kit.json` lists.

Both generators refuse an overlay format whose id repeats another, is
not in that form, or lists a file that is missing or outside its folder;
the Node command line also refuses one that does not name its contract,
layout or template. `tools/report-kit-loader.js` reads the folders for
the Node tools.
`tests/fixtures/invented-overlay/` holds an invented format the public
smokes load this way; nothing in it comes from any organisation's
report.

The Workbench offers a further format only when the page supplies a
report kit document for it (`window.FettleReportKitDocuments`); a
profile naming a format the page does not offer is refused. The page
sets that value in a file of its own, loaded by its own script tag
before `workbench-report-kits.js`: the modules that offer formats read it
as they load, so a value set in `organisation-config.js`, which loads
after them, is never offered. A version 2
report kit document carries the whole format – contract, layout and the
tagged template, base64-encoded – so the Workbench writes it with
nothing else installed. The team edition delivers it: give
`tools/encrypt-team-pack.js` the format's `kit.json` and the Auditpad pack
carries the document; the gate stores it for the session and
`workbench-report-kits.js` hands it to the Workbench as it loads (see
`docs/PROFILES.md`).

A version 4 document also carries a `structure`: the report's parts in
the order they print, as sections, text, images, lists, tables and parts
that repeat for each browser, page, finding or other record.
`report-structure.js` checks a structure and turns it into report parts,
and the Word report, the HTML report and the preview all read those same
parts. Only the Workbench reads version 4; the Python command line does
not. The final review names any finding the structure leaves out.
`tests/js/smoke_report_structure.js` checks the parts and the refusals
with invented formats.

`report-draft.js` works out such a structure from a Word template,
filled-in reports or both, without a model. `readOutline` in
`report-docx-writer.js` reads each document's headings, paragraphs,
lists, tables and images, and `report-known-words.js` holds the wordings
it recognises. The draft marks every part as settled or tied to a
question.

**Report setup** in the Tools menu, and **Use your own format** beside the
report format choice, put this to work. A person adds a Word template,
finished reports or both, and sees the report they will get, filled from
an invented audit (`workbench-setup-sample.js`), with the open questions
beside it. `workbench-report-setup.js` holds the state and
`workbench-report-setup-ui.js` the three screens: upload, check and
finish. Finishing saves the format in this browser as the local setup
does (`saveLocalSetup` in `workbench-pack-wizard.js`) and keeps a copy of
the Word template, through the same check every template passes, with the
report's own text taken out of the copy and its body placed there. Gaps on
the cover and in the headers and footers become fields. A setup left with
questions open is kept in the browser until they are answered. The choices
that depend on how people work are asked there too
(`workbench-setup-choices.js`), filled in from a statement, checklist, style
guide or Auditpad file added beside the Word files, and a finished setup can be
signed as a pack from the same screen.
`tests/js/smoke_report_setup.js` drives it from the uploads to the Word
report.

`node tools/eval_report_drafts.js [<set>] [--lines]` scores it against
the invented documents in `tests/fixtures/report-drafts/`, and
`tests/js/smoke_report_drafts.js` checks that nothing is settled wrongly
and that no client's name reaches the draft.

With `report-setup-assist` on, a connected model suggests answers to the
questions the rules leave open (`workbench-setup-ai.js`). With a video or
transcript of an audit added, `report-setup-recording` sends still pictures
and redacted sentences from it too (`workbench-setup-recording.js`), and
each answer can name the moment that settled it.
`tools/eval_report_setup.js` scores a live service against the same
documents when `FETTLE_AI_KEY` is set, and counts a wrong answer given as
sure apart from one given as unsure.

`tests/python/smoke_js_report_parity.py` and
`tests/python/smoke_js_report_parity_overlay.py` check that the Node
command line writes the shipped and the invented overlay format exactly
as the Python reference does; an overlay keeps the same check for its
own formats beside them.

## Report dates

The report models three dates separately, so a document generated weeks after
testing still describes when the testing happened.

| Date | Where it comes from | What it drives |
|---|---|---|
| Audit date | **Date testing was carried out** in Project details | The report's testing date line |
| Publication date | **Date the report is issued** in Project details | The document's modified property and the default filename date |
| Generation date | Today, or `--generation-date` | The document's created property |

The default filename's date is the publication date, which falls back to
the generation date when unset – so regenerating an unchanged audit on a
later day keeps the same filename. The Workbench's JSON export follows
the same rule.

An organisation's content profile uses `reportDates` to set the testing
and issue dates for the report and planned fix dates for the accessibility
statement. The two report dates default to month and year, with testing
required. Planned fixes default to optional own words. See [Report and
statement dates](PROFILES.md#report-and-statement-dates) for the options.

A missing testing date prints blank and is listed as missing. A blank issue
date uses the generation date instead – the generation manifest records which dates were supplied and
which were defaulted, so a report never hides the substitution.

To make a report reproducible, pin the generation date:

```powershell
node tools\generate-report.js audit-export.json report.docx --generation-date 2026-03-20
```

The same export and the same pinned date produce identical document metadata.
A date the script cannot read stops generation rather than quietly falling back.

The generator also rebuilds the output's core properties – title, subject,
author, category, keywords and revision – instead of inheriting whatever the
template carried, so no template author or revision history reaches a reader.

## HTML report and CSV issue list

More formats come straight from the Workbench, with no Python and no
report kit, so they work from a `file://` copy as well as a hosted one.
All are in Final report, under **More formats** beside the Word report.

- **Download HTML report** saves one web page named like the Word file,
  with `.html`, with the screenshots inside the page, so it can be
  opened, printed or shared on its own. The findings areas, their order
  and headings, and the statement inputs heading come from the chosen
  report format's content contract, as in the report preview; the
  severity scale and each finding's severity appear only when that format
  prints severity, and the scale only once a finding has a severity. Like
  the Word report, it fills Document control, the
  scope list, the methodology and the Sample section from the audit, with
  [to be completed] where the audit has nothing yet.
- **Print or save as PDF** opens the same page in a new tab with the print
  window. Chrome and Edge write a tagged PDF: headings, table headers, lists,
  links and image descriptions carry across. It makes no PDF/UA claim.
- **Download findings list (CSV)** saves `<name> issues.csv`: one row per
  failing check and per logged finding, with the issue ID, type, title,
  status, severity, WCAG criteria and level, report section, check,
  pages and their addresses, page state, component, description,
  observed behaviour, user impact, browsers, tool, recommendation and the
  number of screenshots. It opens in a spreadsheet and imports into
  trackers such as Jira or Azure DevOps, which map the columns by
  header. A cell that would start a formula begins with an apostrophe.
- **Download method record (CSV)** saves `<name> method record.csv`: the
  WCAG-EM method record as one table – the evaluation fields (scope,
  commissioner, evaluator, conformance target, technologies relied upon,
  dates), one row per sample page with its sample, selection reason, page
  states and processes, and one row per process step. It uses the issue
  list's quoting and formula guard. An audit with no method record saves
  nothing and says where to record one.
- **Download EARL results (JSON-LD)** saves `<name> EARL results.jsonld`:
  W3C EARL 1.0 results in the WCAG-EM Report Tool's format, one assertion
  per success criterion for the sample and one per page for each failure
  found on it, for tools that read EARL. A finding the auditor logged is
  marked as a manual result.

## Generate an accessibility statement

The Workbench's **Accessibility statement** step, after **Phase 7 –
Final report**, carries the statement inputs and can download the
statement as a web page or copy its HTML for a content management
system. For the verification round, produce a Word version
from the same audit.

In the Workbench, choose **Download Word statement** in the statement's
export actions: the statement is written in your browser, served or from
`file://`, and nothing is uploaded. It is always on Auditpad's own statement
layout, not an organisation template.

From the command line:

```powershell
node tools\generate-statement.js audit-export.json
```

The Python reference generator, `report-kit/generate_statement.py`, takes
the same arguments. The statement generators build its document from the audit's derived
statement data and reads no report template or report contract, so the
chosen report format does not change it.

The export must come from a current Workbench (it carries the derived
`statementData`); an export without it is refused rather than turned
into a hollow statement. The document follows the GOV.UK model
statement, with the legally required wording verified against the model
statement; review the bracketed placeholders before sharing it.

## Generate an Accessibility Conformance Report

An Accessibility Conformance Report (ACR) states, criterion by criterion,
how far a product meets WCAG 2.2 Level A and AA. Auditpad writes the WCAG
edition, in the shape of VPAT® version 2.5, from the audit export alone:

```powershell
node tools\generate-acr.js audit-export.json generated-reports\acr.docx
node tools\generate-acr.js audit-export.json generated-reports\acr.html
```

In the Workbench, **Download conformance report (ACR)** in Final report,
under **More formats**, saves the same report as a web page from the audit open in the browser,
and its confirmation names the blank details to fill in.

An output ending `.html` is written as one web page; anything else is
Word, on the report kit's tagged template. Without an output, the Word
file goes to `report-kit/generated-reports/`.

- **Report details** come from Project details: the product name and
  description (with its address), the report date, the first contact,
  the executive summary as notes, and the evaluation methods – the sample
  size, the WCAG-EM method record, the automated tools, the testers, the
  browsers and the assistive technology. The product version is the
  optional field above **Download conformance report (ACR)** in the
  Workbench, kept with the audit as `projectDetails['product-version']`.
  It takes any text. A **Format** disclosure beside it offers semantic
  version, date, build or release name, no version and Other, where the
  auditor gives an example of their own scheme; the choice sets the
  field's example and is kept as `product-version-scheme` (and
  `product-version-format` for Other). A format never rejects a value. No
  version leaves the line out of the ACR instead of leaving it blank.
  The command names every detail still blank, to fill in before sharing.
- **Each criterion's level** comes from the same coverage roll-up as the
  report's Conformance summary: passing is Supports, not applicable is
  Not Applicable, and anything not tested or not finished is Not
  Evaluated. A failing criterion is Partially Supports when its failures
  name their pages and cover at most half of the sample, and Does Not
  Support when they cover more, are Site-wide or name no pages.
- **Remarks** list each failing issue once and the pages affected out of
  the pages sampled, or the reason a criterion was not evaluated.

[`report-acr.js`](../app/report-acr.js) implements these rules.

## Import review feedback from a returned draft

When the review team returns the Word draft, select **Tools › Import review
feedback** in the Workbench. Choose the `.docx` file and select **Add
comments**. **Tools › Open a file** also recognises a Word draft with
comments. The comments appear under **Review feedback** in the Final
report section in Linear mode. The import leaves audit answers and findings
as they were.

To make a separate JSON file, use the report kit's converter:

```
python report-kit/word_report_to_json.py "returned draft.docx" feedback.json
```

The JSON's `reviewFeedback` list carries each comment with its author,
text and mapped report section. The same file window accepts this JSON.

## Start a retest

Open **Tools › Start a retest** and choose an earlier whole-audit JSON file.
The Workbench uses that audit as the baseline and records which export it came from.
As you test again, open **Changes since the baseline audit** in **Final report**.
It lists fixed, still failing, new and not retested issues.

The **Accessibility statement** step shows what changed by criterion.
The dated entry in both statement outputs uses the statement's reviewed date.
Update the statement dates before publishing. When the next retest starts from
this audit's export, it keeps the entry and starts a new one.
The Word and HTML reports compare issues in **Changes since the last audit**.

A retest export uses whole-audit schema version 3; an older Workbench
refuses the file whole rather than dropping the retest record, so update
every Workbench that needs to open it.

## Convert an existing Word report for testing

If you have an older `.docx` report and want a JSON file you can import into the
tool for testing, use the best-effort converter. This is useful when you want to
exercise the interface or generator with content from a real finished report:

```
python report-kit/word_report_to_json.py "existing report.docx" "converted-audit.json"
```

If you omit the output path, the converter writes a JSON file next to the Word
document using the original filename plus `-converted-audit.json`.

What the converter does:

- Preserves source paragraphs and images in `sourceReport`. This is a
  pre-import archive: keep the converter's JSON file if you want that
  record, because the Workbench deliberately strips `sourceReport` at
  import to protect browser storage, and nothing downstream reads it.
- Extracts recognisable project details, browser names and versions, contacts,
  summary text and follow-up items.
- Maps obvious numbered report sections into the closest checklist report text.
- Leaves automated findings empty, because a finished Word report does not always
  contain enough structured information to rebuild the original finding records.

After import, check the answer states, page scopes, screenshots and follow-up
items before using the audit as current report data. This converter is a testing
and migration-review helper, not a perfect reverse generator.

## What gets populated

`report-document.js` composes the report from the audit and the shipped
format's content contract (`report-kit/report-content-contract.json`), laid
out against the paragraphs of `report_template_tagged.docx`.
`report-docx-writer.js` then writes that document model into a Word
template at its body anchor and fills the template's fields. Without
`--template`, `tools/generate-report.js` and the Workbench use the tagged
template itself, reduced to a single `{{@body}}` paragraph that keeps its
styles, numbering, headers, footers and page layout. With an organisation
template, the same report goes at that template's `{{@body}}` paragraph or
`auditpad:body` content control, or where its mapping places it, and its own
fields are filled from the mapping or from their names.

- **Cover and front matter.** The project title (linked to the project
  address when there is one), tester names and departments, including a
  second tester, the report month, the contacts for an alternative format,
  the contact line, the website or application wording and its address,
  the project summary, the browsers sentence with browser versions, the
  assistive technology list, and the iOS and Android devices. The
  executive summary takes the audit's summary text.
- **Conformance summary.** A table of every success criterion with its
  outcome – Pass, Fail, Not applicable, not tested or not covered – and
  the reason for each criterion that could not be tested.
- **Automated testing findings.** An introduction naming each selected
  tool, linked to its site, and the limits of automated testing. Logged
  findings are listed tool by tool, grouped by Site-wide or affected-page
  scope (with the page state, where recorded), each with its description,
  its WCAG criteria linked to WCAG 2.2, and its severity.
  Where the Scanner scanned states of a page, such as an open dialog, the
  section also lists the states tested on that page and the issues
  reported in each. A state with none of its own says "no issues
  reported", or "no issues beyond those listed elsewhere for this page"
  where what it showed is already reported on the page. Up to three states
  print on one line and four or more as a list. An audit with no scanned
  states prints nothing here.
  A tool with no logged findings is reported as finding no errors only
  when the auditor confirmed it was run and found none. The findings'
  screenshots follow, each with a caption naming its scope, tool and
  criteria.
- **Detailed findings.** Under each of the twelve test-area headings, the
  answered checks' report wording, with a short heading per check where an
  area holds more than one. The prose-first `reportText` is used when
  present; older structured fields such as `passResult`, `observed`,
  `impact`, `details` and `browserNote` remain supported as fallback. A
  check not tested gives its reason, and a passing or failing check notes
  any browser or device combination left untested. Screenshots follow a
  failing answer, and a passing one when the auditor included it. A
  failing check opens with the criteria it fails ("Criterion failed:" or
  "Criteria failed:") and closes with its recommendation ("What to
  change:"). Each check's heading is a real heading one level below the
  heading it sits under. The desktop customisation check is reported
  browser by browser. An area with no answered checks receives
  `[to be completed – no check in this area has been answered yet]`.
- **Testing limitations.** When any check or combination could not be
  tested, a section before the closing sections lists each one with
  its criteria and reason.
- **Changes since the last audit.** For a retest, a section before
  Areas to follow up lists each issue from the baseline audit as fixed,
  still failing (with the pages it fails on now) or not retested, then
  the issues new in this audit. A check that could not be tested or has
  no answer yet is not retested, never fixed, and a problem carried over
  from the baseline audit is not retested until it is checked again. A criterion
  result set by hand is listed too, in the state the statement gives its
  criterion. Both generators print the section
  from the comparison the Workbench writes into the export
  (`retestIssueComparison`); retests started before last year's issues
  were recorded print no such section.
- **Areas to follow up.** The structured follow-up items with their page
  references, then any check recommendation not already merged into one.
- **Accessibility statement inputs.** The answers to the statement-input
  checks, as for a test area.
- **Unresolved Scanner manual checks.** An appendix listing them, only when the
  auditor chose to report unresolved reviews that way.
- **Document properties.** Title, subject, author, keywords, category and
  revision are rebuilt from the audit, with the created and modified dates
  described under *Report dates*.

Guidance and placeholder text in the template's other sections – such as
the sample, methodology, severity definitions and appendices – is kept as
written for the auditor to complete or remove.

## Re-tagging

`report_template_tagged.docx` is generated from the tracked master,
`report_template_master.docx`. Regenerate the tagged template from a clean
checkout with:

```
python report-kit/make_tagged_template.py
```

Optional input and output paths can be supplied as the first and second
arguments.

`report_template_master.docx` is the canonical template source and is tracked
as such. It is composed from scratch by `make_master.py`: every heading,
guiding prompt and placeholder is written for Auditpad against WCAG 2.2 and the
Auditpad question bank, so the master descends from no organisation's own report
document. Rebuild it and re-tag with:

```
python report-kit/make_master.py
python report-kit/make_tagged_template.py
```

Composition finishes by running the result through the neutraliser, so the
tracked master is a fixed point of it by construction – re-neutralising the
master reproduces it byte for byte, which is what
`tests/python/smoke_neutral_template.py` asserts.

`make_master.py` composes the shipped format only. An overlay format's
templates belong to that overlay and are never composed here; like every
tagged template they are never edited by hand.

`make_neutral_template.py` remains the adopting-organisation path. To build a
neutral master from a different organisation's report template, point the
neutraliser at it and re-tag:

```
python report-kit/make_neutral_template.py "path/to/that-organisation-template.docx"
python report-kit/make_tagged_template.py
```

The neutral-master command removes inherited links, comments, personal
metadata and unused review parts, then applies the Auditpad report identity. It
never modifies its input. Do not edit the tagged template by hand.

## Build the distribution packages

Four named packages are defined. Build them all, or one by name:

```
python make_share_package.py
python make_share_package.py auditpad-suite
```

The script writes a folder and a zip per package to `dist/`:

```
dist/auditpad-scanner-<version>/        # the extension, load-unpacked ready
dist/auditpad-workbench-<version>/      # the no-build web app with fonts
dist/auditpad-report-kit-<version>/     # generator, converter, tagger, templates
dist/auditpad-suite-<version>/          # all three, repository layout
```

Every package embeds a `PACKAGE-MANIFEST.json` naming its product versions (from
`distribution/versions.json`), each file with its sha256, its licences and
the compatibility identifiers it honours from `compatibility/registry.json`.
Packages are named by version, not build date, and zip entries carry a
fixed timestamp and creator, so rebuilding an unchanged tree reproduces
the zip byte for byte on any day. Byte-equality across machines
additionally needs the same checkout newline policy, because git's
newline translation changes the text files being packaged.

The suite package carries the start-here instructions file
(`SHARE_PACKAGE_INSTRUCTIONS.md` – it deliberately restates the generator,
converter and re-tagging commands because it ships standalone; keep the two
files aligned when commands change). All packages deliberately exclude
developer hand-off files, smoke tests, local web report examples, generated
reports, exported audit JSON files and other local working artefacts.

## Checks

After report-generator or report data-model changes, run:

```
python -m py_compile report-kit/generate_report.py report-kit/word_report_to_json.py report-kit/make_master.py report-kit/make_neutral_template.py make_share_package.py
for f in tests/python/smoke_*.py; do python "$f" || echo "FAILED: $f"; done
```

Discover the Python smokes from `tests/python/smoke_*.py` rather than a
fixed list – the set grows as report behaviours gain coverage.
