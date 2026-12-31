# Offline capability matrix

This states exactly what the Auditpad suite can do with no
network, so "works locally" is a claim a recipient can check rather than an
assumption.

The rule: **every core audit and reporting capability works offline.** Anything
that needs the network is optional, degrades with a message that says what
happened and what to do instead, and is listed below.

## Auditpad Workbench

| Capability | Offline | Notes |
|---|---|---|
| Open the Workbench from `file://` | Yes | No build step, no server |
| Keep audits in the browser | Yes | IndexedDB, from `file://` too where the browser allows it, with every audit listed in All audits; `localStorage` otherwise, which keeps one audit at a time |
| Typography and full visual design | Yes | Fonts are bundled in `fonts/` – see below |
| Guided and Linear audit modes | Yes | |
| Import a Scanner export | Yes | File-based |
| Import or export whole-audit JSON | Yes | |
| Auto-save to a chosen file | Yes | File System Access API, local only |
| Keep audit copies in a chosen folder | Yes | File System Access API, Chromium only. A sync client watching the folder uploads it; the Workbench never does |
| Look in the organisation's pack folder | Yes | File System Access API, read only, no network request; applying a pack fetches the publisher's key file, as the signed pack row says |
| Prepare audits for training | Yes | Reads the saved audit files or folder you choose and saves two files where you choose, or downloads them. Stores nothing in the browser and makes no network request. Its optional AI check for missed names needs the AI service, as the AI row says |
| Report section status and report preview | Yes | |
| Readiness checks | Yes | |
| Postcode → address area lookup | **No** | Optional convenience; see below |
| AI drafting assistance | **No** | Off by default; needs the service you configure – see below |
| Load a signed Auditpad pack | Partly | Fetches the publisher's key file; offline, choose the key file the publisher gave you – see below |
| WCAG 2.2 text for the Testing coach's WCAG sources mode | Yes | Bundled in `vendor/wcag-sources.js` and loaded on demand; the coach's request itself needs the AI service |
| Generate the Word report in the browser | Yes | Word libraries vendored in `vendor/docx/`, template embedded in `report-template-data.js`; works from `file://` |
| Generate the Word report on an organisation's own template | Yes | The template is chosen from disk and kept in this browser's IndexedDB |
| Generate the Word statement in the browser | Yes | Same libraries; works from `file://` |
| Download the HTML report | Yes | Plain JavaScript; works from `file://` |
| Download the Accessibility Conformance Report | Yes | Plain JavaScript; works from `file://` |
| Download the findings list as CSV | Yes | Plain JavaScript; works from `file://` |
| Download the method record as CSV | Yes | Plain JavaScript; works from `file://` |
| Download EARL results as JSON-LD | Yes | Plain JavaScript; works from `file://` |

## Auditpad Scanner

| Capability | Offline | Notes |
|---|---|---|
| Scanning a local or cached page | Yes | axe-core is vendored, not fetched |
| All manual test tools | Yes | |
| Guided walkthrough | Yes | The experimental on-page card is available when enabled in Settings under Walkthrough |
| Export, and the Workbench bridge | Yes | Local messaging |
| Rule help links (Deque) | **No** | Links out; the guidance text itself is bundled |
| Sitemap sample suggestion | **No** | Reads the audited site, so it needs whatever network reaches that site |
| AI-assisted content checks | **No** | Off by default; needs the service you configure – see below |
| Load a signed Auditpad pack | Partly | Fetches the publisher's key file; offline, choose the key file the publisher gave you – see below |
| Look in the organisation's pack folder | Yes | File System Access API, read only, no network request; applying a pack fetches the publisher's key file, as the row above says |
| Reading which language a passage is in | Yes | franc is vendored, not fetched; it narrows before anything is sent |
| WCAG 2.2 text for the Testing coach's WCAG sources mode | Yes | Bundled in `extension/vendor/wcag-sources.js` and loaded by the side panel on demand; the coach's request itself needs the AI service |

## Auditpad Report Kit

| Capability | Offline | Notes |
|---|---|---|
| Generate a Word report | Yes | Node (`tools/generate-report.js`, the vendored Word libraries) |
| Generate a Word statement | Yes | Node (`tools/generate-statement.js`) |
| Template regeneration | Yes | |
| Links written into the report | n/a | The report contains links; producing it needs no network |

## The declared exceptions

Three capabilities need the network: the postcode lookup, AI assistance
where an auditor has turned it on, and the publisher's key file when a signed
Auditpad pack is loaded or applied from the chosen folder. The two entries after them are listed for
completeness rather than as gaps.

### Postcode lookup

`script.js` calls `api.postcodes.io` to turn a postcode into an area for the
contact address. It is a convenience on one optional field.

Offline it fails closed and says so – "Lookup unavailable – check your
connection, or type the address manually." No audit data depends on it, and
the address can always be typed.

### AI assistance

Both products can call an OpenAI-compatible AI service, and neither carries an
address for one. `fettle-ai.js` contains no service address at all, so a build
with nothing configured has nothing it could call. Nothing is contacted until
an auditor sets a service address, a model and their own key, turns AI
assistance on, and turns on the feature they want.

Where the key is held:

- **Workbench** – the API key lives in `sessionStorage` for that browser
  session by default, and on that one device under `a11yAiKey`
  (`storage-ai-remembered-key` in `compatibility/registry.json`) only while
  the auditor ticks **Remember my key on this device**; either way it is left
  out of every export, saved audit, rolling backup and auto-save file. The
  address, the model names and the feature switches the auditor turned on
  live in the `a11yAiSettings` preference key and never hold a key.
- **Scanner** – the address, the model and the feature switches the auditor
  turned on live in the
  extension's own storage under `aiConfig`; the key is held in
  `chrome.storage.session` for that browser session, and inside `aiConfig`
  only while the auditor ticks **Remember my key on this device**. Neither is
  ever written into an audit session, so neither can reach an export.

Feedback on AI results is stored locally and never transmitted. Each product
keeps what the auditor made of an AI result on their own machine: the
**Useful** / **Not right** rating, and in the Workbench also whether a
suggestion was accepted, inserted, dismissed or edited afterwards, each with
the context that was sent and the output.

- **Workbench** – an IndexedDB database of its own, `a11yAiFeedback`
  (`storage-ai-feedback` in `compatibility/registry.json`). It is not part of
  `auditData`, so no export, saved audit, rolling backup or auto-save file
  carries it, and the whole-audit strip refuses its name. A practising
  tutorial page neither opens nor writes it. **Clear all data** empties it with
  the audit, since its records hold audit content; the practice Clear all data
  leaves it alone.
- **Scanner** – the `aiFeedback` key in the extension's own storage
  (`scanner-storage-ai-feedback`), holding the newest 500 records. It is never
  written into an audit session, so it reaches neither an export nor a send to
  the Workbench, and nothing is written while the tutorial runs. **Clear
  all results** removes it with the session.

No request carries a feedback record, and there is no endpoint it could go
to: it leaves the machine only as the JSON file the auditor exports from the
**Feedback** section of AI settings, which is named and headed as holding
audit content. The same section counts the records, deletes them after
asking, and turns capture off. `node tools/score_feedback.js <file>` scores an
exported file on the machine and opens no connection. Capture needs no
network, and with no IndexedDB available the Workbench simply offers no
rating controls.

The Scanner also keeps the list of models its AI service last gave under the
`aiModels` key (`scanner-storage-ai-models`), model names only, so the worker
can tell a model the service has dropped from one it still offers.

What each feature sends is declared in the shared feature manifest in
`fettle-ai.js`, rendered in both products' settings surfaces before a feature
is turned on, and narrowable there – a feature's declaration is the ceiling,
and the settings can only reduce it. Features that would send an image of a
page carry a second opt-in of their own.

One Workbench feature sends images: `report-setup-recording` sends up to 12
still pictures taken on the device from a video of an audit, with its own
switch, the consent to send images and a model allowed client material.

One Scanner feature sends images: `alt-text-vision-check`, which reads an
image's alt text with the image itself. It needs its own switch under Page
checks and its own consent to send images, each off by default, and runs only
when the auditor asks or, where the auditor has also ticked its after-scan
setting (`visionAutoRead`, off by default), after each Scan this page. It sends one image a request to the configured
service: a smaller JPEG copy made in the extension, from the image file the
worker reads with the extension's own access or, where that gives nothing,
from a capture of the tab cut to the image's own edges. Beside it go that
image's alt text and the words about it on the page, capped and redacted, and
no image or page address. Reading the image file is a request to the site
being audited, like the page's own; the copy is made on the machine. An audit
sends at most 10 images by default and 25 at most, and the count is kept in
extension storage under `aiVisionUsage`. With no network the feature cannot
run and says so, as every AI feature does; the rest of the Scanner is
unaffected.

The Workbench's summary, finding, follow-up action, statement wording and retest
changelog drafts, its rewrites and proofreads of a check's wording, the report
proofread and the suggested groups of follow-up actions also send example texts
beside the request: invented examples that come with
the Workbench, or the ones in an Auditpad pack where it has its own, with any wording preferences
that pack sets. They are declared in the same manifest, the example texts can
be left out per feature, and none of it is audit data. The summary, finding
and follow-up action drafts may be sent, where the audit holds them and each behind its own
option, what the auditor recorded should happen instead, their additional
notes, the browser and assistive-technology results recorded on a check, and
the kinds of content people can add to the platform. Choosing and assembling
the examples happens on the machine and needs no network of its own.

The Testing coach is a second switch in both products, off by default. In
the Workbench, the features that check the evidence or give a second opinion
are offered only while it is on. In the Scanner, the features that check a
page, the evidence or the sample sit under Page checks, each behind its own
switch, and the coach switch governs the coach pass alone. In the Workbench, while the coach and its `testing-coach`
feature are on, each check has a `Check this with the AI Testing coach`
control, and using it sends one request to the same service; no other AI
action sends it. That request carries the check's question, the answer state,
the criteria the check maps to, the structured failure fields, the report
wording, whether a screenshot is attached, the descriptions of automated
findings mapped to the same criteria (which the settings can leave out) and
one kind of grounding text, by the mode the auditor chose: in the WCAG
sources mode, passages of the WCAG 2.2 Recommendation and its Understanding
documents; in the curated mode, the entries of `wcag-exceptions.js` for those
criteria. Both are text bundled with the Workbench, not audit data. It
carries no page name, web address, evidence note, recommendation or image.
Its notes are held in page memory only: nothing is written to the audit, an
export or the report.

The WCAG passages come from `vendor/wcag-sources.js`, a snapshot of W3C's
text that ships with the Workbench (`docs/DEPENDENCIES.md`). The Workbench
loads it as a script beside the page the first time a coach pass needs it –
never at page load, and never from the W3C site – and chooses the passages on
the machine, so the mode works offline and from `file://` exactly as it does
served. The words used to choose them never leave the machine; only the
chosen passages travel, with the check. If the file cannot be loaded, the
coach says so and that pass runs on the curated list instead. A note's link
to its source opens the W3C page, which needs the network like any link.

The Scanner has the same pass under its own manifest entry,
`scanner-testing-coach`: while the coach and that feature are on, each guided
check has a `Check this with the AI Testing coach` control, and using it sends
one request to the service the auditor set. It carries the check's question,
the answer state, the criteria the check maps to, the report wording, whether
a screenshot is attached, the descriptions of automated findings logged
against the check (which the settings can leave out) and the same grounding
text by mode. It carries no page text, page name, web address, observation
note, markup or image, and its notes are held in the side panel's memory
only. The Scanner carries its own copy of the snapshot,
`extension/vendor/wcag-sources.js`; the side panel loads it the first time a
pass needs it and chooses the passages there, so the mode works offline as it
does in the Workbench, and the words used to choose them never leave the
panel. If the file cannot be loaded, the pass runs on the curated list and
the coach card says so.

Failure degrades to the feature being unavailable with a message that says
what happened and what to do. Nothing is written into the audit by a failed
request, and no AI result ever becomes a criterion verdict, a finding or a
coverage fact.

Browser cross-origin rules are the one asymmetry. The Scanner's service worker
holds host permissions and can reach any service. The Workbench is an ordinary
web page, so it can only reach a service that sends
`Access-Control-Allow-Origin` for its origin. `node tools/ai-probe.js
--base-url <address> --check cors` answers that for a given service in one
command. Where a service refuses browser origins, the routes are the Scanner,
a different service, or a reverse proxy the auditor runs themselves – the last
is a local recipe, never product code.

### Publisher key file

Loading a signed Auditpad pack checks its signature against a public
key. Use **Tools › Open a file** in the Workbench or **Settings › My setup**
in the Scanner. This applies to files and folder revisions. Auditpad
requests that file from the web domain the pack names, at
`/.well-known/auditpad-keys.json` (`KEY_FILE_PATH` in
`workbench-team-bundle.js`). The request carries no cookies, no sign-in, no
referrer and nothing from the audit. The fetch function comes in by
injection: `workbench-team-pack.js` hands the page's own to the verifier in
the Workbench, and `extension/sidepanel/sidepanel.js` does the same in the
Scanner.

Offline, the Workbench uses the key file saved beside the pack or a matching
public key already confirmed for the publisher. If neither is available,
choose the key file the publisher gave you. Compare the full 24-character
check code the first time you use a supplied key. Auditpad records the supplied
key route in the audit's pack provenance. When the publisher's website serves
a key file, its list of current and revoked keys takes precedence.

In the Scanner, if the publisher's key file cannot be fetched, choose the
copy the publisher gave you under **Open an Auditpad pack**. Signing
a pack in the Workbench and checking a chosen folder in either product
work offline.

### Outbound links in output

Generated reports and the Scanner's guidance link to WCAG criteria and to rule
documentation. Producing them needs no network; following a link obviously
does. This is a property of any document, not a capability gap.

### Sitemap sample suggestion

Fetching a site's sitemap requires reaching that site. An auditor with no route
to the site under test has nothing to audit, so this is not a meaningful
offline limitation – it is listed for completeness.

## Fonts

Atkinson Hyperlegible Next, DM Sans and JetBrains Mono are bundled under `fonts/` (SIL Open Font
License 1.1, with all three licence files) rather than loaded from a font host.
Remote loading would fail the rule twice: the interface would silently
change appearance in the offline `file://` case it is most used in, and
every load would tell a third party that an auditor had opened the tool,
which is client work.

All three families ship Latin and Latin Extended subsets only, about 190 KB. The
`@font-face` declarations still fall back to the platform's own faces, so a
missing file degrades to a system font rather than to nothing.

## Word generation in the browser

The Workbench writes the Word report and the Word statement itself, with
`report-docx-writer.js` and the PizZip and docxtemplater builds vendored in
`vendor/docx/` (`docs/REPORT_GENERATOR.md`). Auditpad's own template is
embedded in `report-template-data.js`, a classic script, because a page
opened from `file://` cannot fetch a local file. So both entries work from a
double-clicked `index.html` as well as from a served copy, nothing is
fetched to generate, and there is no download to confirm.

An organisation's own Word template is chosen from disk in the generate
dialog. It is checked in the page, then kept in this browser's IndexedDB
with its placement and field mapping; it never leaves the machine and is
not part of the audit the browser saves or exports.

A failure says what went wrong in the dialog, and the command line
(`node tools/generate-report.js`) stays available for the same export.

Earlier versions ran the Python generators in a vendored Pyodide runtime,
which needed a served origin and a 15 MB download on first use.

## Verification

`tests/js/smoke_offline_capability.js` loads the Workbench in a real browser
with **all** external requests blocked and asserts that the interface renders,
the bundled fonts actually load, and no request to a non-local origin is
attempted. It also checks this document against the source, so an exception
added in code without being declared here fails the build.

`tests/js/smoke_browser_generation_e2e.js` serves the repository over
`http://127.0.0.1`, imports an audit, generates the Word report and the Word
statement in a real browser, renders the report on an invented organisation
template chosen through the dialog, and asserts that every request the page
made was same-origin and that nothing was fetched to generate. It then opens
the repository from `file://` and generates there too. That is this page's
Word rows, proved rather than claimed.
`tests/python/smoke_browser_report_parity.py` then compares those documents
with the same audit generated by the Python reference generators, and runs
the reports through the accessibility release gate.

`tests/js/smoke_offline_capability.js` asserts the strongest available form
of the claim: `workbench-generate.js` contains no `http://` or `https://`
literal at all, so there is no host left to declare.
