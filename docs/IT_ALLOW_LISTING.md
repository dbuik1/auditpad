# Auditpad for IT teams – allow-listing and deployment

This guide is for IT, security and data-protection teams asked to approve
Auditpad. It says what each part is, what runs where, what is stored, what
reaches the network, and how to deploy the browser extension by policy.

The code is the authority: if a permission, a network call or a storage key
changes, this guide changes in the same piece of work.
`tests/js/smoke_public_repository_docs.js` fails when the extension asks
for a permission, or ships an AI feature, that this guide does not name.

Placeholders in angle brackets (`<like this>`) are for you to fill in.

## In short

- Auditpad has **no server, no account, no analytics and no telemetry**.
  Nothing is sent to the developer.
- Audit data – pages, findings, answers, notes and screenshots – is stored
  in the browser on the auditor's own computer, and in files the auditor
  chooses to save. Parts of it leave the computer only through the AI
  features, if the auditor turns them on.
- The only network destinations are the sites the auditor is testing,
  `api.postcodes.io` when the auditor looks up a postcode, an AI service
  **only if the auditor sets one up with their own key**, and, where an
  organisation signs its packs, the publisher's key file when a signed pack
  is loaded or applied from the chosen folder. AI is off until then, and each AI feature is off until it is
  turned on.
- The Scanner asks for access to all websites because the site under test
  cannot be known in advance. It scans when the auditor asks, or as they
  browse while recording is on.

## What Auditpad is

**Auditpad Scanner** is a Manifest V3 browser extension for Chromium-based
browsers: Google Chrome and Microsoft Edge, version 116 or later
(`minimum_chrome_version` in `extension/manifest.json`). It runs in the
browser's side panel. The auditor uses it to build the audit's sample of
pages, scan each page with the bundled axe-core engine, capture evidence
screenshots and work through the guided manual checks beside the live
page.

**Auditpad Workbench** is a static web app: HTML, CSS and JavaScript with no
build step and no backend. It is where the auditor reviews and words the
findings and generates the Word report, the HTML report, the CSV findings
list and the accessibility statement. It runs in an ordinary browser tab,
either from the published site, from your own web server, or opened
straight from a file copy.

**The report kit** (the `auditpad-report-kit` package) is an optional pair
of Node.js commands, `tools/generate-report.js` and
`tools/generate-statement.js`, that generate the same Word documents
outside the browser. Most auditors never need it. Two further optional
tools in it – converting an existing Word report to JSON and re-tagging the
report template – run on Python.

## What runs where

| Part | Runs in | Code it runs |
| --- | --- | --- |
| Scanner panel and settings | The extension's side panel (or its own small window) | Files packaged in the extension |
| Scanner background worker | The extension's service worker | Files packaged in the extension |
| Scanner page logic: axe-core, highlights, the on-page walkthrough card, the manual-test tools | Injected into the tab under test, only when the auditor starts a scan, a capture, a tool or the walkthrough | Files packaged in the extension |
| Hand-off to the Workbench | A script injected into the Workbench tab, only when the auditor selects **Send to Workbench tab** | Files packaged in the extension |
| Workbench | An ordinary browser tab | The files served with `index.html` |
| Report kit | The auditor's own Node.js 22 or later | The package's `tools/` commands, the engine modules beside them, the Word libraries in `vendor/docx/` and the template in `report-kit/` |
| Report kit converter and template re-tagger (optional) | The auditor's own Python 3.11 or later | `report-kit/word_report_to_json.py`, `report-kit/make_tagged_template.py` and the hash-pinned packages in `report-kit/requirements.txt` |

The extension declares no always-on content scripts. Two things run on a
page without a fresh click: while **Record and scan pages as I browse** is
on, each page the auditor visits is scanned, and when the extension starts
it removes any of its own overlays an earlier copy left on open pages.
All code, including axe-core, ships inside
the package. Nothing is fetched and executed at run time.

The Scanner hands an audit to the Workbench only on an address it trusts
(`extension/shared/bridge-origins.js`): the published Workbench address,
`https://auditpad.org`, or the one address the auditor saves under
**Settings**, **Workbench address**. A copy served on the auditor's own
computer, such as `http://localhost:8000`, is refused until it is saved. A web
address is trusted by its origin, so every page on that host and port counts. A
saved file address is trusted only for that file. If you host the Workbench
beside other apps, give it a host of its own.
Any other tab is refused before a script reaches it, and the Workbench asks the
auditor to confirm before it imports anything.

## Data on the device

Neither product sends audit data anywhere unless the auditor uses a
feature described under [Network destinations](#network-destinations).
Exports, reports and statements are files the auditor saves; where they go
next is up to your own policies.

Stored audits are not encrypted by Auditpad. Anyone who can use the auditor's
browser profile can read them, and can use an AI key the auditor chose to
remember on the device. Protect the profile as you would any other work
files.

## Network destinations

These are the requests the two products make.

| Destination | Product | When | What is sent |
| --- | --- | --- | --- |
| The site being tested | Scanner | When the auditor scans, captures or walks a page – the browser's own page load, made by the auditor or by **Scan all sample pages**, which opens each sample page in a tab | Ordinary page requests from the auditor's browser, with the auditor's own session |
| The site being tested: `robots.txt` and the sitemap files it names, or `/sitemap.xml`; or a sitemap address the auditor types, and the sitemap files it lists | Scanner | Only when the auditor selects **Suggest a sample from the sitemap** or **Read sitemap** | The request itself and nothing else |
| The addresses of images on the page being tested, which can be on another host | Scanner | Only for the AI image reading of alt text, which needs its own consent (see below) | The request for the image file, sent without cookies or other credentials |
| `https://api.postcodes.io` | Workbench | Only when the auditor enters a postcode for a statement contact and selects **Find address** | That postcode and nothing else |
| A publisher's key file, such as `https://example.org/.well-known/auditpad-keys.json` | Both | When the auditor loads a signed pack or applies a folder revision in Settings | The request itself and nothing else, sent without cookies, other credentials or the page's address |
| The AI service the auditor sets up | Both | Only when AI is set up: when a feature is used, and when Settings reads the model list, checks the connection or reads the account's spend – see [AI features](#ai-features) | That feature's inputs, under the auditor's own key. The requests from Settings carry no audit data |
| The host serving the Workbench | Workbench | Loading the app. The published site is hosted on GitHub Pages, which receives each request as any web host does | Ordinary page requests |
| Rule documentation on the axe-core author's website | Scanner | Only when the auditor follows a rule's help link, which opens a normal tab | An ordinary page visit |

Fonts are bundled. Neither product loads anything from a content delivery
network.

An organisation's signed packs can reach staff through a synced folder or
shared drive that each auditor chooses once in **Settings › Team** in the
Workbench or **Settings › My setup** in the Scanner. Looking in that folder
makes no network request, and the
publisher's key file is fetched only when a pack is applied or imported by
hand (see [Packs from a chosen folder](#packs-from-a-chosen-folder)). The
passphrase pages remain as a fallback.

On the published site, two optional passphrase pages, `team/` and `ai/`,
fetch an encrypted file from the same site and decrypt it in the browser.
They exist only where the site owner has added the encrypted file, and
neither sends anything elsewhere.

### AI features

AI assistance is optional and off by default. There is no built-in AI
service, model or key (`fettle-ai.js` holds no address). To use it, the
auditor enters a service address, a model and their own key, separately in
the Scanner's **Settings** and in the Workbench's **Settings › AI**. Each
feature is then off until the auditor turns it on, and
the settings show what a feature sends before it is turned on, with
options to leave parts out. Features marked *coach* below also need the
**Testing coach** switch, which is off until it is turned on.

Every request goes only to the address the auditor set. The service must
offer an OpenAI-compatible interface: Auditpad calls
`POST <address>/chat/completions`, `GET <address>/models` and, where the
service offers it, `GET <address>/costs`, with the key as a bearer token.
Choose a service your organisation has approved for the data described
below, and treat the key as a credential.

No feature sends evidence screenshots. No feature sends the web addresses
of sample pages. A feature that sends where a link or page leads sends its
path without the site's address. Only two features send images: the
Scanner's image reading, and the Workbench's report setup suggestions
with a recording, which sends still pictures from the video as they are.
The full wording is in the [privacy policy](../privacy/index.html), and the
`AI_FEATURES` list in `fettle-ai.js` is the ceiling on what each feature
may send.

| Feature | Product | Kind | What it sends |
| --- | --- | --- | --- |
| `summary-draft` | Workbench | writing | The checks and findings left to cover in the summary with their wording, criteria, breadth and severity; sample page names; the summary so far; audit counts, dates, standard and compliance status; the checks not tested and why; changes since the last audit; the service name only if switched on |
| `criterion-prose-polish` | Workbench | writing | A check's question, the answer and its report wording |
| `finding-description-draft` | Workbench | writing | A finding's component, observation, impact, expected behaviour and notes; the check's question and criteria; sample page names; whether a screenshot is attached; browser results; the kinds of content users add |
| `action-point-phrasing` | Workbench | writing | A follow-up action's wording, the checks it came from and the kinds of content users add |
| `statement-issue-description` | Workbench | writing | One issue's report wording and criteria, and the planned fix and who controls it |
| `statement-narrative-draft` | Workbench | writing | The compliance status, the failing criteria names, the follow-up actions, the test date, the tools recorded and the number of sample pages, or the kinds of content users add |
| `report-proofread` | Workbench | writing | Every piece of report wording in the audit |
| `template-mapping-assist` | Workbench | writing | An outline of the organisation's Word template (paragraph style names, heading levels, short excerpts, field names), never the document itself; Auditpad's cover value labels, never the audit's values. No audit data, page content or address |
| `report-setup-assist` | Workbench | writing | The headings of the report format drafted from the organisation's files; each open question with its answers; short excerpts with the names, addresses and contact details found replaced. Never the files, audit data or page addresses. Where a file is a filled-in report, only to a model on the person's computer, the organisation's servers or a service under contract |
| `report-setup-recording` | Workbench | writing | The same as `report-setup-assist`, with up to 12 still pictures from a video of an audit, sent as they are with anything they show, and sentences from its transcript with the names found replaced. Never the video or its sound. Needs the consent to send images, and always only to a model on the person's computer, the organisation's servers or a service under contract |
| `action-point-theme-merge` | Workbench | writing | The wording of every follow-up action |
| `review-feedback-triage` | Workbench | writing | A reviewer's comment, the report section it is about and that section's wording – never the reviewer's name |
| `training-second-check` | Workbench | writing | Text from a prepared training set, with every name the page found already replaced – never the audit files, the names list or the redaction map |
| `retest-changelog-draft` | Workbench | writing | The criteria newly failing and now passing, the count unchanged and both audit dates |
| `review-item-disposition` | Workbench | coach | A review item's description, the rule name, page and screenshot state, the related check's question and any stored markup |
| `answer-cross-check` | Workbench | coach | For each answer: the question, the answer, its report wording and the findings mapped to the same criterion |
| `evidence-gap-sweep` | Workbench | coach | For each failing criterion: whether wording, page scope, a screenshot and a recommendation are recorded, and the first words of its wording |
| `testing-coach` | Workbench | coach | One check's question, answer, criteria, report wording and failure details; whether a screenshot is attached; automated findings for the same criteria; WCAG passages bundled with Auditpad |
| `scanner-prose-draft` | Scanner | writing | A check's question, the answer and the report wording typed, sample page names and the markup of attached evidence |
| `wrong-check-detection` | Scanner | writing | A check's question, criteria and report wording, and the audit's other checks as ids, questions and criteria. Reads wording the auditor types only with its own consent |
| `recommendation-draft` | Scanner | writing | The rule name, its help text and the element's markup |
| `page-state-naming` | Scanner | writing | The page title, its path and the dialog's name and role |
| `tab-stop-flag-review` | Scanner | coach | The order, roles and positions of keyboard tab stops, the flags raised and nearby markup |
| `link-text-second-opinion` | Scanner | coach | Link wording, the sentence around it and the path it leads to |
| `page-title-quality` | Scanner | coach | Page titles and headings |
| `language-of-parts` | Scanner | coach | The declared language and passages of page text |
| `page-language-check` | Scanner | coach | The declared language and a sample of the page's main text |
| `heading-outline-quality` | Scanner | coach | The heading outline and the page title |
| `error-message-quality` | Scanner | coach | Error messages, field labels and how they are associated, and field constraints – never what is typed in a field |
| `consistency-flag-review` | Scanner | coach | Navigation sequences and help-link paths across the sample, and the flags raised |
| `sample-coverage-advisor` | Scanner | coach | The sample pages and candidate pages' link text, paths and detected content types |
| `needs-review-triage` | Scanner | coach | The rule name, its help text and the element's markup |
| `accessible-name-quality` | Scanner | coach | Visible labels, accessible names, roles and states of controls |
| `sensory-instruction-check` | Scanner | coach | Sentences of instruction text |
| `code-view-reading` | Scanner | coach | An element's markup and the check's question |
| `check-guidance` | Scanner | coach | The check's question, its tip and the content types detected – no page content |
| `scanner-testing-coach` | Scanner | coach | One check's question, answer, criteria and report wording; whether a screenshot is attached; findings for the same criteria; WCAG passages bundled with Auditpad |
| `table-semantics` | Scanner | coach | A table's structure, caption and the text of its first rows |
| `alt-text-context-check` | Scanner | coach | Images' alt text, file names and the words around them – no image |
| `alt-text-vision-check` | Scanner | coach | A smaller copy of one image per request, with its alt text, file name and the words around it – never the image's or page's address. Needs its own consent to send images, and sends at most 10 images an audit unless the auditor raises it, to at most 25 |

Writing features also send Auditpad's built-in example texts and any writing
preferences a team pack sets. These are invented examples, not audit
content, and the auditor can leave them out. In the Workbench, where the
organisation or the auditor has overridden a writing feature's prompt,
that prompt is sent in place of Auditpad's.

**Where the key is kept.** Both products keep the key for the browser
session only, unless the auditor ticks **Remember my key on this device**:

- Scanner: in `chrome.storage.session`, or also in `chrome.storage.local`
  when remembered;
- Workbench: in the tab's `sessionStorage`, or also in `localStorage`
  under `a11yAiKey` when remembered.

The key is never written into an audit, an export, a backup or an
auto-save file.

**Setting AI for an organisation.** One settings document, which never
holds a key, names the AI service, the model for each kind of feature, the
models auditors may choose instead, the features on offer and any
writing-feature prompt the organisation overrides; each auditor may still
edit those prompts, or return to Auditpad's, in their own AI settings. The
Workbench reads it from a script file beside the page, `organisation-config.js`
setting `window.FettleAiOrganisation`, or from the organisation's signed
pack. **Settings › AI › Organisation settings files** in the Workbench checks
a document and writes both that script file and a policy file for the
Scanner, which reads that policy from managed browser storage (see
"Organisation AI settings" below). Staff turn on what the document offers in one action
and can only narrow it. A document holding anything that looks like a key
is refused whole, and AI settings name it with the reason. Where the
service is a cloud service under contract that may receive client material,
such as a filled-in report or a recording, set
`service.contractedForClientMaterial` to `true`. Each auditor still says on
**Settings › AI** where the model runs, and without both the Workbench
treats the service as one that may not receive client material. To stop AI
altogether, offer no features and block AI services at your proxy.

## Extension permissions

From `extension/manifest.json`:

| Permission | Why the Scanner needs it |
| --- | --- |
| `host_permissions`: `<all_urls>` | Auditors test whichever site they are engaged to audit, so the sites cannot be listed in advance. The Scanner reads and analyses the page under test, draws highlights on it and captures screenshots of it. The same access lets the background worker read a site's sitemap, read image files for the AI image reading, and reach the AI service the auditor set up. It acts on a tab only when the auditor starts something from the panel. |
| `scripting` | Injects axe-core and the Scanner's page logic into the tab under test on demand, instead of running content scripts on every page. |
| `tabs` | Reads the active tab's address to record which page a finding belongs to and to match it against the sample. Opens, updates and closes tabs when scanning several sample pages, and resizes the window for the reflow check. |
| `storage` | Keeps the audit session in the browser on the auditor's own computer, so an audit survives closing the browser. |
| `unlimitedStorage` | Evidence screenshots are stored with the audit, and a full audit's screenshots exceed the default storage quota. |
| `sidePanel` | The Scanner's interface is a side panel, so the page under test stays in view. |

Keyboard shortcuts are declared under `commands`, which needs no
permission. The defaults are Ctrl+Shift+Y, Ctrl+Shift+X, Ctrl+Shift+E and
Ctrl+Shift+K; users can change them at `chrome://extensions/shortcuts` or
`edge://extensions/shortcuts` if they clash with your own.

Browsers do not let extensions read their own internal pages or the
extension stores, so the Scanner cannot scan those.

## Storage used

Everything below is on the auditor's own computer. Nothing is synchronised
through a browser account: the Scanner does not use `chrome.storage.sync`.

**Scanner** – extension storage, removed with the extension:

| Area | Keys | Holds |
| --- | --- | --- |
| `chrome.storage.local` | `session` | The audit: sample, findings, answers, notes and screenshots |
| `chrome.storage.local` | `panelSettings`, `theme`, `scanState`, `autoDrive`, `autoDriveCancel`, `recording`, `sitemapSuggestion`, `tutorialState`, `notTestedReasons` | Settings, progress and the auditor's saved reasons a check could not be tested |
| `chrome.storage.local` | `questionPack`, `organisationPack`, `a11yPackKeys` | A question pack or a signed Auditpad pack the auditor imported, and the public signing keys of the publishers whose packs they accepted |
| `chrome.storage.local` | `aiConfig`, `aiModels`, `aiFeedback`, `aiVisionUsage`, `aiPromptVersionsSeen` | AI settings, including the auditor's own prompt edits (and the key, only if remembered), the service's model list, the auditor's ratings of AI results with what was sent, the image-reading count, and the organisation prompt versions this device has seen |
| `chrome.storage.managed` | `aiOrganisation` | The organisation's AI settings document, read only, when set by policy |
| IndexedDB, a database of the extension's own | `fettleScannerPackFolder` | The handle of the organisation's pack folder, if the auditor chose one. Extension storage cannot hold a folder handle, so the Scanner keeps it here |
| `chrome.storage.session` | `aiKey`, the tutorial's practice audit and short-lived panel state | Held in memory for the browser session |

**Workbench** – storage belonging to the address the Workbench is served
from, so a file copy, a local server and a hosted copy each keep their own:

| Area | Keys | Holds |
| --- | --- | --- |
| IndexedDB `a11yAudit`, store `kv` | `a11yAuditData`, `a11yAuditData_backup` | The open audit and its backup. Where the browser cannot open the database, both stay in `localStorage` under the same keys, and the browser keeps one audit |
| IndexedDB `a11yAudit`, store `kv` | `library:` and a random slot | Every other audit this browser keeps, listed on the All audits page |
| `localStorage` | `a11yAuditStore`, `a11yAuditSlot`, `a11yAuditFolderMark` and other `a11y*` keys | The store and slot of the open audit, and when the folder of audit copies last took a copy. Also the mode, theme, layout and saved reasons a check could not be tested |
| `localStorage` | `a11yAiSettings`, `a11yAiKey` | AI settings without the key, including the auditor's own prompt edits, and the key only if remembered |
| `localStorage` | `fettleQuestionPackDocuments`, `fettleProfileLayerDocuments`, `fettleAiStyleDocuments`, `fettleReportKitDocuments`, `fettleAiOrganisationDocuments`, `fettleTeamBundleProvenance` | The documents and provenance of a signed Auditpad pack loaded on Settings › Organisation, kept for every Workbench tab in that browser until **Remove this Auditpad pack** |
| `sessionStorage` | `fettleAiConfig` and short-lived messages | The AI key for this session, status messages across a reload, and this tab's copy of an Auditpad pack's documents and provenance |
| IndexedDB | `a11yAudit` | Screenshots. Where the auditor chose them, the handles of the auto-save file, the folder of audit copies (`auditFolderHandle`) and the organisation's pack folder (`packFolderHandle`) |
| IndexedDB `a11yAudit`, store `kv` | `a11yReportSetupDraft` | A part-finished report setup: the Word template and finished reports the auditor added, which may name clients, and the answers so far. Removed when the last question is answered, when the files are removed or by **Clear all data** |
| IndexedDB | `fettleReportTemplate` | An organisation's own Word template, if the auditor chose one |
| IndexedDB | `a11yAiFeedback` | The auditor's feedback on AI suggestions, with what was sent |
| A file the auditor chooses | – | Optional auto-save, through the browser's file picker |
| A folder the auditor chooses | – | Optional, set up from the All audits page. It holds a copy of every audit, one file per audit in the format Export JSON writes. Copies are written as audits change and read back to restore them |
| A folder the auditor chooses | – | Optional: the organisation's pack folder, read through the browser's folder picker, never written to (see [Packs from a chosen folder](#packs-from-a-chosen-folder)) |
| A folder or files the auditor chooses | – | Optional: the saved audit files that **Prepare audits for training**, on the All audits page, reads. It saves two files, a training set and a redaction map, into a folder the auditor chooses or as downloads. It keeps nothing in browser storage. It makes no network request unless the auditor turns on and runs its AI check for missed names, which goes to the AI service above |

`compatibility/registry.json` lists every maintained storage key and what
it holds. **Clear all data** in the Workbench deletes every audit the browser
keeps, a part-finished report setup and the AI feedback; **Clear all results** in the Scanner deletes the
audit and the AI feedback.

## Packs from a chosen folder

An organisation can save each revision of its signed pack into a synced
folder or shared drive. Each auditor chooses that folder once under
**Settings › My setup** in the Scanner or **Settings › Team** in
the Workbench, with the browser's folder picker.

- **What is read.** At each start, and when that page opens, Auditpad looks
  in the folder. It reads only the folder's top level, only files named
  `*.json`, at most 200 of them, none over 20 MB. It offers a revision
  higher than the one in use from the same publisher; with no pack in use,
  it offers the highest revision when the folder's packs name one
  publisher, and nothing when they name more than one. Nothing is applied
  until the auditor selects **Apply revision N**, which runs the pack
  through the same signature check and install as a hand import.
- **Read-only, and the folder's own access.** Auditpad asks the browser for
  read access only and never writes to the folder. It reads what that
  auditor's computer can read. A person removed from the folder's group
  therefore receives no further revisions, but access control is the
  folder's: Auditpad adds none and cannot test it, and no route recalls a
  pack someone has already read.
- **No request.** Looking in the folder makes no network request. The
  publisher's key file is fetched only when a pack is applied or imported
  by hand, as under [Network destinations](#network-destinations). Where
  the key file cannot be fetched, because the organisation hands it out
  instead of publishing it, Apply then asks for it under **Import a pack
  file instead**.
- **After a restart.** The browser keeps the choice of folder but asks
  for permission again, and allows asking only from a click. The card then
  shows "Action needed" with **Allow folder access**, and Auditpad never asks
  by itself.
- **Browsers.** The folder is read through the File System Access API,
  which Chrome and Edge offer. In another browser the page shows no
  folder control and keeps the hand import, and the passphrase pages
  remain.
- **Removing.** **Remove this Auditpad pack** also forgets the chosen folder. A pack
  already in use is not checked again for a revoked key.

## Packs on the organisation's own site behind a sign-in

An organisation can keep its signed packs on its own web server, behind its
own sign-in. Auditpad runs nothing for this and has no account of its own, so
the sign-in belongs to whatever the organisation puts in front of its
files. Two patterns:

- [oauth2-proxy](https://github.com/oauth2-proxy/oauth2-proxy), released
  under the MIT License, in front of an internal web server.
- [Azure Static Web Apps](https://learn.microsoft.com/en-us/azure/static-web-apps/authentication-authorization),
  where limiting sign-in to one tenant needs
  [custom authentication](https://learn.microsoft.com/en-us/azure/static-web-apps/authentication-custom),
  a feature of the paid Standard plan
  ([plans](https://learn.microsoft.com/en-us/azure/static-web-apps/plans)).

Staff then either sign in, download the signed pack from the site and
import it under **Settings › My setup** in the Scanner or
**Settings › Team** in the Workbench. They can also sync the site's files to
the folder each auditor has chosen.

Keep the publisher's key file at `/.well-known/auditpad-keys.json` readable
without sign-in. Auditpad fetches it without cookies or other credentials
(`fetchKeyFile` in `workbench-team-bundle.js`), so a key file behind the
sign-in cannot be read; **Choose the publisher's key file** then takes a
copy the publisher hands over.

## Deploying the Scanner by policy

This version of the Scanner isn't in the Chrome Web Store yet, so these
policies apply once it is. Policies refer to it by its ID. Find the 32-character ID at
the end of the store listing's address, and use it wherever
`<scanner-extension-id>` appears below. The Chrome Web Store
update address is `https://clients2.google.com/service/update2/crx`.

### Chrome

Choose one:

- **Install it for everyone** with `ExtensionInstallForcelist`, one entry:
  `<scanner-extension-id>;https://clients2.google.com/service/update2/crx`
- **Let users install it** where other extensions are blocked: add
  `<scanner-extension-id>` to `ExtensionInstallAllowlist`, alongside an
  `ExtensionInstallBlocklist` of `*`.
- **Use `ExtensionSettings`** if you already manage extensions with it:

  ```json
  {
    "<scanner-extension-id>": {
      "installation_mode": "force_installed",
      "update_url": "https://clients2.google.com/service/update2/crx",
      "toolbar_pin": "force_pinned"
    }
  }
  ```

  Use `"installation_mode": "allowed"` to permit installation without
  forcing it.

Set these through Group Policy (Administrative Templates, Google Chrome,
Extensions), the Google Admin console, a macOS configuration profile for
`com.google.Chrome`, or a JSON file under `/etc/opt/chrome/policies/managed/`
on Linux.

### Microsoft Edge

Edge installs Chrome Web Store extensions by policy with the same update
address. Under Administrative Templates, Microsoft Edge, Extensions:

- **Control which extensions are installed silently**
  (`ExtensionInstallForcelist`):
  `<scanner-extension-id>;https://clients2.google.com/service/update2/crx`
- **Allow specific extensions to be installed**
  (`ExtensionInstallAllowlist`): `<scanner-extension-id>`
- **Configure extension management settings** (`ExtensionSettings`): the
  JSON above.

### Organisation AI settings

The Scanner reads the organisation's AI settings document from managed
storage, under one policy name, `aiOrganisation`, whose value is the
document as text. It accepts the policy file the Workbench writes,
`{"aiOrganisation": {"Value": "<the document as text>"}}`, as uploaded in
the Google Admin console, and also the document text written directly as
a string policy named `aiOrganisation`, as a registry or profile route
writes it. The policy never holds a key: each auditor adds their own in
the Scanner's AI settings, where the top line names the organisation's
policy as the source, a setting the policy fixes shows as fixed, and a
document the Scanner refuses is named with the reason. The routes to
deliver it are being proven and will be listed here once they are.

### Policies that stop the Scanner working

- `runtime_blocked_hosts` in `ExtensionSettings` stops the Scanner on the
  matching sites. Auditors cannot scan a site listed there, and if the
  Workbench's address is listed, the hand-off to it fails too.
- Blocking any of the permissions above with `blocked_permissions` stops
  the Scanner installing or running.

### Other ways to install

- **Load unpacked** from the `auditpad-scanner` package or the `extension/`
  folder needs Developer mode. It suits evaluation, not managed
  deployment, and a load-unpacked copy has a different ID from the store
  item.
- **Self-hosting.** Auditpad publishes no packed extension file or update
  manifest. If you must host it yourself, pack the reviewed source with
  your own key and serve your own update manifest; the ID is then yours,
  and you take on updates.

## The Workbench – published, hosted internally or from a file

**Published site.** `https://auditpad.org/workbench/` (the
`dbuik1.github.io` address redirects there). Allow that address through
your proxy. Hosting is GitHub Pages; GitHub receives each request and may
log visitors' IP addresses under its own privacy statement. Auditpad adds no
analytics, cookies or tracking.

**Hosted internally.** The Workbench is static files and needs no
server-side code:

1. Build the package with `python make_share_package.py auditpad-workbench`
   from a reviewed checkout. It writes `dist/auditpad-workbench-<version>/`
   and a zip of it. `python tools/make_pages_site.py <folder>` builds the
   full published site instead, with the privacy, support and
   accessibility pages.
2. Serve the folder from any web server, over HTTPS.
3. In the Scanner, each auditor enters the Workbench's address under
   **Settings**, **Workbench address**, so the hand-off is accepted. Auditpad
   has no policy setting for this; include it in your setup guidance.

**From a file copy.** Unzip the `auditpad-workbench` or `auditpad-suite`
package and open `index.html`. Everything works offline except the
postcode lookup and AI (see `docs/OFFLINE_CAPABILITY.md`). For the
Scanner's hand-off to a file copy, the auditor saves the file's full
address under **Settings**, **Workbench address**, and turns on **Allow
access to file URLs** in the Scanner's details page in
`chrome://extensions` or `edge://extensions`. Serving the folder instead
avoids the file URLs setting: run `python -m http.server 8000 --bind 127.0.0.1`
in the folder, open `http://localhost:8000`, and save that address once under
**Workbench address**. `--bind 127.0.0.1` keeps the server to that computer;
without it, anyone on the network can read every file in the folder, so
exported audits belong in a folder outside the served one.

Storage belongs to the address, so an audit started in one copy does not
appear in another. Auditors move an audit by exporting the JSON and
importing it in the other copy.

### Content Security Policy

If your server adds a Content Security Policy to the Workbench, it needs:

| Directive | Value | Why |
| --- | --- | --- |
| `default-src` | `'self'` | All code, styles and fonts are served with the app |
| `script-src` | `'self'` and the hashes of the two inline scripts in `index.html` | The first carries the Workbench's storage across its own reloads, passing it through `window.name` and emptying that before any other script runs; the second sets the colour theme before the page paints. Copy both `sha256-` values from the `script-src` of the `Content-Security-Policy` meta element in the release you deploy, because each changes when its script changes. `'unsafe-eval'` is not needed |
| `style-src` | `'self' 'unsafe-inline'` | Some generated elements carry inline `style` attributes |
| `img-src` | `'self' data: blob:` | Screenshots are shown as `data:` and `blob:` images |
| `media-src` | `blob:` | A video added to report setup is played from a `blob:` address on the device to take still pictures |
| `connect-src` | `'self' https://api.postcodes.io`, the origin of any AI service your auditors use, and the origin of each publisher whose signed packs your staff load | The postcode lookup, AI requests and checking pack signatures |
| `font-src` | `'self'` | Bundled fonts |

The optional `team/` and `ai/` passphrase pages carry their own inline
scripts; leave them out of an internal deployment unless you need them.

### Proxies

- AI requests from the **Workbench** come from the Workbench's own address,
  so the AI service has to accept cross-origin requests from it. Requests
  from the **Scanner** come from the extension, which its site access
  allows.
- Drafts can arrive as a streamed response (`text/event-stream`). A proxy
  that holds the whole response before passing it on still works, but the
  auditor sees nothing until the draft is complete.
- A proxy that inspects TLS has to be trusted by the browser, as for any
  other site.

## Verifying versions and integrity

- **Versions.** `distribution/versions.json` records the Scanner,
  Workbench, report kit and suite versions. The Scanner's version is shown
  in `chrome://extensions` and comes from `extension/manifest.json`. The
  Workbench shows its version at the foot of its **Tools** menu and stamps
  it into every export as `producer.version`. `docs/RELEASES.md` records
  what each release contains, and each release is tagged in the repository
  with the suite version.
- **Store installs.** The browser checks the store's signature on every
  install and update. Compare the installed version with
  `docs/RELEASES.md`.
- **Packages.** Every package carries `PACKAGE-MANIFEST.json`, which lists
  each file with its SHA-256. Check a file with
  `Get-FileHash <file> -Algorithm SHA256` in PowerShell or
  `sha256sum <file>` on Linux and macOS. Packages build reproducibly:
  rebuilding the tagged release with `python make_share_package.py`
  produces the same zip, given the same checkout newline setting
  (`git clone -c core.autocrlf=false`).
- **Dependencies.** `THIRD_PARTY_NOTICES.md` lists every bundled
  third-party component with its version and licence; `docs/DEPENDENCIES.md`
  lists runtimes and pinned dependencies. Python packages install only
  with `--require-hashes`.

## Security contact

Report security problems privately through the repository's GitHub
private vulnerability reporting, as [SECURITY.md](../SECURITY.md)
describes. Never include client data – audit exports, screenshots,
addresses of audited sites, contacts or keys – in a report. Fixes are made
against the latest release.

Questions about data handling are answered by the
[privacy policy](../privacy/index.html), which is the authority on what
each product stores and sends.
