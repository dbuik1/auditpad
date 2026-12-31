# Chrome Web Store listing – Auditpad Scanner

**Status: text prepared for the store listing.** This version of Auditpad
Scanner isn't listed in the Chrome Web Store yet, so load it by hand, as the
[Scanner's README](../extension/README.md) describes. This file holds the
listing copy and the checklist for submitting it. It is a drafting surface, not a product contract: nothing here changes Scanner
behaviour, and the manifest remains the authority on what the extension
actually asks for.

Every claim below was checked against the code for the 0.10.0 update.
If a permission, a network call or a storage key changes, correct this
file in the same piece of work – a store listing that no longer matches
the extension is a takedown risk, not a documentation lapse.

Placeholders in angle brackets (`<like this>`) are for the owner to fill
in at submission time. Repository instructions keep identifying
contacts out of tracked files, so the contact stays a placeholder here.

---

## 1. Privacy policy

The Chrome Web Store requires a reachable privacy-policy link on the
listing, and the dashboard will not accept a file, a repository path or
a login-gated page. The hosted Workbench site serves this text at

    https://auditpad.org/workbench/privacy/

The GitHub Pages origin, `dbuik1.github.io`, redirects there, so
the domain form is the listing URL. The page is `privacy/index.html` in the repository;
`tests/python/smoke_pages_site.py` keeps it in step with the text below.

Copy below the rule, adjusting only the placeholders.

---

### Auditpad – privacy policy

Last updated: `<date>`

This policy covers Auditpad Scanner, the browser extension, and Auditpad
Workbench, the reporting app published on this website.

Auditpad Scanner is an accessibility testing tool for auditors. It runs
entirely inside your browser.

**What the Scanner does with page content**

When you start a scan, the
Scanner runs the axe-core accessibility engine against the page open in
your tab and reads that page's markup, computed styles and element
positions. This analysis happens in your browser. Page content goes
nowhere else unless you turn on AI assistance and use it, which is
described below.

**What the Scanner stores**

Audit session data – the pages you added to
your sample, the findings, your answers to manual checks, your notes, and
the screenshots the Scanner captures as evidence – is written to your
browser's extension storage on your own computer. It stays there until
you clear the session or remove the extension. Nothing is stored outside
your machine, and there is no account to create.

**Screenshots**

The Scanner captures cropped screenshots of the pages
you are testing as report evidence. They are held in the same local
extension storage and leave your machine only when you choose to export
or hand off an audit.

**Auditpad question packs**

An Auditpad question pack or Auditpad pack you open in Settings is held in the same local extension storage. It belongs to the browser profile rather than to one audit, so clearing a session leaves it in place; remove it in Settings when you no longer want it. If you choose your organisation's folder in Settings, the Scanner keeps a link to it in the extension's own storage in your browser. It looks in the folder, on your computer, each time the panel opens, until you select Remove this Auditpad pack. Looking in the folder sends nothing anywhere. An AI writing style you import in Settings is kept the same way.

**Feedback on AI results**

If you use AI assistance and rate a result as
Useful or Not right, the Scanner keeps that rating in the same local
extension storage, with what was sent to the AI service and the answer it
gave. It is kept apart from your audit: it is not part of the session, an
export or anything handed to the Workbench, and the Scanner sends it
nowhere. In Settings, on the AI page, you can export it to a file,
delete it, or turn it off. Clear all results deletes it with the session.
A rating of an image reading keeps the words that were sent and never
the image.

**What leaves your computer**

The Scanner has no server. It sends no
analytics, no telemetry, no crash reports and no audit data to the
developer. Four things involve the network, and each is an action you
take:

**Sample suggestions from a sitemap**

If you ask the Scanner to suggest pages for your sample, it requests `robots.txt` from the site you are auditing and the sitemap files that file points to – or the site's `sitemap.xml` where it names none – so it can read the list of page addresses. If you type a sitemap address instead, it requests that address and the sitemap files it lists. It sends nothing but the request itself.

**Signed Auditpad packs**

Use Open an Auditpad pack in Settings, on Team or My setup. When you do, the Scanner requests the publisher's key file from the web domain the pack names. The file is at `/.well-known/auditpad-keys.json`, and the Scanner checks the pack's signature against it. The request sends nothing from your audit, no cookies or sign-in, and no referrer. If that file cannot be fetched, you can choose a key file the publisher gave you instead, and nothing is requested.

**AI-assisted checks, if you turn them on**

AI assistance is off until it has a service address, a model and your own key in Settings – the address and the model may come from your organisation's AI settings, which never hold a key – and each feature is off until you turn it on. Your key is kept for that browser session, or in the local extension storage if you tick Remember my key on this device, and is never part of a session, an export or anything handed to the Workbench. Once you have entered an address and a key, the Scanner asks that service for its list of models, and Test connection and Check this model each send it a short fixed test message; none of these sends anything from your audit.

- **Page checks.** The features that check a page or give a second opinion are listed under Page checks in Settings. When you then run an AI-assisted check, the Scanner sends that feature's inputs – named on screen before you turn it on, and reducible there – to the service you set, under your own key. Depending on the feature, that can be excerpts of the page you are testing – the markup around the elements being checked, page titles and headings, passages of text and the language the page declares, link wording with the sentence around it, the navigation and help links of your sample pages, form labels and error messages, accessible names, a table's structure and the text of its first rows, image alt text and file names, and the order and position of keyboard tab stops – the automated rule's name and help text, and a check's question, its tip and the kinds of content found on the page. Sample coverage suggestions send the names and page types of your sample pages, with the link text and paths of other pages found on the site. A feature that sends where a link or page leads sends its path without the site's address.
- **Writing help.** A draft of a check's report wording sends the check's question, your answer and the report wording you typed, the names of your sample pages and the markup of the evidence you attached. That draft and a drafted recommendation also send example texts that come with the Scanner or with an AI writing style you import, and any wording preferences that style sets; these are invented examples, not your audit, and you can leave the example texts out. Where your organisation's AI settings, or your own edit in Settings, change a writing feature's instructions, those instructions are sent in place of the Scanner's, with any example texts your organisation's settings carry; your own edits are kept in the local extension storage and are never part of a session or an export. Noticing report wording that belongs to another check sends the check's question, the criteria it maps to and its report wording, with the identifier, question and criteria of each other check in your audit. It reads an AI draft once the draft is in the field, and reads wording you type only if you also tick Also check wording you type, when you leave the field in Settings (off until you tick it or select Turn on all AI features). It never moves the wording itself.
- **Image reading.** No feature sends your evidence screenshots. In the Scanner, only the image reading described next sends an image. One feature reads each image's alt text with the image itself. It also needs its own consent to send images, which is off until you tick it in Settings. It then sends a smaller copy of one image a request, with the words about that image on the page – its alt text, file name, caption, nearby text, the nearest heading above it and the text its description attributes point at – and the page's title and language, and never the image's or the page's web address. The copy is made from the image file, which the Scanner requests from the address the page loads it from, without your cookies or sign-in, or, where the file cannot be read, cut from a capture of your tab to the image's own edges; nothing else in that capture is sent. An audit sends at most 10 images unless you raise that in Settings, to at most 25, and the Scanner keeps the count in its local extension storage. It reads images only when you ask, or, if you also tick Read images automatically after each scan in Settings (off until you tick it), after each Scan this page, within the same allowance.
- **Testing coach.** While the Testing coach and its own switch are on, each guided check has a control that asks the coach about that check, and using it sends one request: the check's question, your answer, the criteria it maps to, your report wording, whether a screenshot is attached, the descriptions of automated findings logged against the check, and reference text that comes with the Scanner – passages of WCAG 2.2 and its Understanding documents, as W3C publishes them, while the coach is set to WCAG sources, or Auditpad's own list of WCAG exceptions for those criteria while it is set to curated exceptions. It sends no page text, page name, web address or image, and its notes never change an answer or become a finding.

Nothing goes to the developer, and no AI result ever becomes a finding on its own.

**Pages and links you open**

When you select Scan all sample pages, or ask the Scanner to suggest pages from a sitemap, it opens each page in a tab of your browser to scan it, as you would yourself. Individual findings can link to the axe-core rule documentation on the engine author's website, coach notes can link to the WCAG text on the W3C website, and Open the Workbench opens the Workbench at the address you saved or, if you saved none, the published one. Following one opens an ordinary browser tab, as any other link would.

**Handing an audit to the Workbench**

Auditpad Workbench is the companion
reporting app. When you send an audit to it, the Scanner passes the
export to the Workbench tab already open in your own browser, and the
Workbench asks you to confirm the import. You can also export the audit
as a JSON file saved to your computer. In both cases the data goes where
you send it and nowhere else.

**What the Workbench stores**

The Workbench saves your open audit and its screenshots in your browser. It
also keeps the audits listed under All audits until you delete them or select
Clear all data.

When Undo is available for a file you open, the Workbench temporarily keeps a
copy of the audit or settings the file changed. For an action that reloads the
page, the copy crosses that reload in this tab's session storage and then
moves into memory. It is gone when this tab closes or reloads again. The copy
leaves out private pack keys and AI keys.

Report setup keeps your unfinished draft in your browser. It includes your
answers and the source files you added, such as Word templates and filled-in
reports. From an audit recording it keeps still pictures and any transcript
you added. The video and sound are left out. Remove the files from the draft
or select Clear all data to clear the stored files. When you finish a setup
with all its questions answered, Auditpad removes the draft.

You can save an audit to a file by exporting it, downloading a copy, turning
on auto-save or choosing a folder for copies. Files you saved in that folder
stay there when you delete an audit or select Clear all data. Prepare audits
for training reads the audits you choose and saves two files where you choose.
It stores nothing and sends nothing unless you run its AI check, described
below.

The Workbench generates Word reports on your computer and requires no account.
The postcode you look up and the data you choose to send with AI assistance
are described below.

**Postcode lookup in Auditpad Workbench**

When you enter a postcode under
a statement contact's postal address and select Find address, the
Workbench sends that postcode, and nothing else from your audit, to
postcodes.io (api.postcodes.io), a free public postcode service, which
returns the area the postcode is in. It runs only when you select Find
address, and you can always type the address yourself instead.

**Auditpad packs in Auditpad Workbench**

To use a signed Auditpad pack, choose Tools › Open a file or Settings › Team › Open an Auditpad pack. When you do, the Workbench requests the publisher's key file from the web domain the pack names, at /.well-known/auditpad-keys.json. The request sends nothing from your audit, no cookies or sign-in, and not the address of the Workbench page. Signing a pack sends nothing anywhere.

If the site has no key file or is unreachable, the Workbench can read the file
you received with the pack. It can also use a matching public key it already
remembers. Compare the 24-character check code with the publisher's message
when asked. The browser keeps the confirmed public key, the publisher and the
date of confirmation. It never keeps a copy of your private pack key.

The browser keeps who you audit with, the Auditpad pack in use, and a link
to its shared folder if you choose one. Looking in that folder sends nothing
anywhere. Choose **Remove this Auditpad pack** to remove it and forget the folder. The browser
keeps your choice and the confirmed public key after you remove the pack.

The browser stores a pack's Word template, like any template you choose. An
audit export leaves out the template. It records the pack's publisher,
revision, file digest and signing key ID. It also records when Auditpad used a
supplied key file. The pack's question documents can travel with an audit
export.

**AI assistance in Auditpad Workbench**

The Workbench offers the same
optional AI assistance, set up separately on Settings › AI help. It is off
until it has a service address, a model and your own key. The address
and the model may come from your organisation's AI settings, which never
hold a key. Each feature is off until you turn it on. Your key is kept
for that browser session, or on your own device if you ask the Workbench
to remember it. It is left out of every export, saved audit, backup and
auto-save file. Once you have entered an address and a key, the
Workbench asks that service for its list of models. Testing the
connection or checking a model sends it a short fixed test message. A
passing test also asks the service for your spending so far, where it
reports it. None of these sends anything from your audit. Before you
turn a feature on, the settings name what it would send and let you
leave parts of it out. Drafts of the summary, of a finding, of a
follow-up action, of accessibility statement wording and of the retest
changelog also send example texts. So do rewrites and proofreads of a
check's wording, the report proofread and suggested groups of follow-up
actions. The example texts come with the Workbench or with your Auditpad
pack, and these features also send any wording preferences that pack
sets. The example texts are invented, not your audit, and you can leave
them out. Your organisation's AI settings, or your own edit on Settings
› AI help, can change a writing feature's instructions. Those instructions
are then sent in place of the Workbench's, with any example texts your
organisation's settings carry. Your own edits are kept in your browser
and left out of every export. A draft of statement wording sends one of
two things: the report wording and criteria of the finding it is for, or
the compliance status, the names of the failing criteria and your
follow-up actions. A draft of a planned-fix sentence also sends the date
and the controller you typed for that finding. A draft of the summary
sends the checks and findings left to cover in your summary. Each is
sent with its report wording, success criteria and how widely it was
found, and an automated finding with its severity. It also sends the
names of your sample pages and the summary written so far. For the
opening, it sends the audit's counts, the checks you recorded as not
tested and why, and what changed since your last audit. For the opening,
it also sends both audit dates, the compliance status recorded for the
statement, the standard and the test date. It sends your service's name
only if you switch that on. If you switch it on, summary drafting starts
on its own when you open the summary editor and there are findings not
yet drafted; it is off until you do. A draft of how the website was
tested sends the test date, the tools recorded in Project details and
how many pages your sample has. A draft of the note about content your
website's users add sends the kinds of content Project details says
people can add. None of them sends the names or addresses of your sample
pages, the statement's contact fields or its fixed sentences. The
Testing coach is a separate switch there, off until you turn it on.
While it is on, each check has a control that asks the coach about that
check. Using it sends one request to the same service. The request holds
the check's question, your answer, the criteria it maps to, your report
wording and the failure details you recorded. It also holds whether a
screenshot is attached, the descriptions of automated findings for the
same criteria, and reference text that comes with the Workbench. While
the coach is set to WCAG sources, that reference text is passages of
WCAG 2.2 and its Understanding documents, as W3C publishes them. While
it is set to curated exceptions, it is Auditpad's own list of WCAG
exceptions for those criteria. It sends no page name, web address or
image, and its notes never change an answer or reach the report.

The other features send only what their task needs. A rewrite or
proofread of a check's wording sends the check's question, your answer
and its report wording. A draft of a finding sends the component, what
you observed, its impact, what should happen instead and your additional
notes, with the check's question, the criteria it maps to, the names of
your sample pages, whether a screenshot is attached, the browser and
assistive-technology results you recorded on the check and the kinds of
content people can add to the platform themselves. A rewrite of a
follow-up action sends its wording, the labels of the checks it came from
and those kinds of content. Suggested groups of follow-up actions send the
wording of every follow-up action. The report proofread sends every piece of
report wording in the audit. A suggested outcome for a review item the
scan could not settle sends the item's description, the automated rule's
name, the page and screenshot state recorded with it, the related
check's question and, where one was stored, the element's markup.
Cross-checking answers against logged findings sends, for each answer,
the check's question, your answer, its report wording and the
descriptions of findings mapped to the same criterion. Listing the
failures with little recorded evidence, at final review, sends, for each
failing criterion, whether report wording, page scope, a screenshot and
a recommendation are recorded, and the first words of its report
wording. A summary of a reviewer comment sends the comment, the report
section it is about and that section's current wording, and never the
reviewer's name. Suggested choices for your organisation's Word template
send an outline of the template – each paragraph's style and heading
level, which fields it holds and, unless you leave them out, the first
words of each paragraph and content control placeholder – with the names
of its fields and the names of the cover values the report can fill in.
They never send the template itself or anything from your audit.
Suggested answers when you set up your reports send the headings of the
report Auditpad drafted from your files, and each open question with the
headings above it and the answers it offers. Unless you leave them out,
they also send the start of up to three passages for each question.
Names, addresses and contact details found in your files are replaced
first, and a heading or passage that still holds one is held back. That
check can miss a name, so What is sent shows the request before it goes.
The files themselves are never sent. Where any file is a filled-in report,
the request goes only to a model you have said may receive it. That is one
on your own computer, on your organisation's servers or in a cloud service
under contract to your organisation. Auditpad refuses to send it anywhere else. Suggested answers with a recording of an audit are a separate feature with its own switch. They also need the switch that lets features send images. They send the same, with up to 12 still pictures from the video and, unless you leave them out, sentences from its transcript. Names found in those sentences are replaced, and a sentence that still holds one is held back. The pictures are sent as they are, with any names, web addresses, page content or results they show. What is sent shows each picture, and you can remove any of them. A request with a recording goes only to a model you have said may receive filled-in reports. The check for missed names on Prepare audits for training
sends the text in the After column, with every name the page found
already replaced. It never sends the audit files, your names list
or the redaction map. What it sends and finds is not kept as
feedback. Every AI request from either product goes only to the
service address you set, under your own key. Nothing goes to the
developer.

**Feedback on AI suggestions in Auditpad Workbench**

The Workbench keeps
feedback on AI suggestions in your own browser, in a store of its own.
It keeps your Useful or Not right rating, and whether you accepted,
inserted or dismissed a suggestion. It also keeps which of its changes
you left out, and whether you edited the wording afterwards. Each is
kept with what was sent to the AI service and what it suggested. That
store is kept apart from your audit and is left out of every export,
saved audit, backup and auto-save file. Nothing sends it anywhere. On
Settings › AI help, in the Feedback section, you can export it to a file,
delete it, or turn it off. Clear all data removes it with the audit. The file
you export holds audit content, so treat it as you would the audit.

**Permissions**

The Scanner asks for access to the websites you visit
because an auditor's site could be any site – it cannot be known in
advance. That access is used for scanning, screenshots, the manual test
tools and the on-page walkthrough, only on tabs where you ask the
Scanner to act or while Record and scan pages as I browse is on, and for
the requests described under What leaves your computer. Visit as a
first-time visitor clears the data the page and its frames can reach for
the sites it names, after you confirm them. It never clears an address where
the Workbench keeps audits. Cookies set for a whole domain
are shared, so other sites under it can be signed out too.

**Hosting**

The Workbench and these pages are published with GitHub
Pages. GitHub receives each request for them, as any web host does, and
may log visitors' IP addresses for security purposes under GitHub's own
privacy statement. The developer adds no analytics, cookies or tracking
to these pages.

**Data sharing and sale**

None. There is nothing to share or sell,
because no data reaches the developer.

**Changes**

Material changes to this policy will be published on this
page with a new date.

**Contact.** `<contact address>`

---

## 2. Store listing copy

### Extension name

Auditpad Scanner

### Short description (the manifest `description` field, 132-character limit)

> Scan pages against WCAG 2.2 AA and collect criterion-grouped findings,
> screenshots and page elements ready for your report.

This must stay byte-identical to `description` in
`extension/manifest.json`. `tests/python/smoke_store_package.py` pins the
length limit.

### Detailed description

> Auditpad Scanner is a WCAG 2.2 AA testing tool for people who write
> accessibility audit reports.
>
> It runs the axe-core engine, then does the work that usually comes
> after it. Results arrive grouped by WCAG success criterion rather than
> by rule name, so they map onto the report you have to write. Each
> finding gets a cropped evidence screenshot with the failing element
> highlighted and an annotation card showing the criterion, the rule and
> the capture date. One rule failing on twenty elements is one finding
> with one screenshot, and the same rule failing across five sample
> pages merges into one multi-page finding before you export.
>
> The Scanner records the whole audit. Build a sample, work through it
> page by page, and see which sample pages you have scanned in each
> browser as you go. Results axe cannot decide are listed under "Manual
> checks suggested" with guidance – in the guided walkthrough, under
> "Manual checks the scan suggested" on the check each belongs to – and
> your decisions carry over to the next scan.
>
> A guided walkthrough sits beside the live page for the manual testing
> automation cannot do – keyboard order, focus visibility, reflow at
> 320 CSS pixels, target size, headings and landmarks – with keyboard
> shortcuts to answer a check, capture evidence or add an observation
> without leaving the page. Every scan also logs the page elements it
> finds, so the inventory of images, forms, tables, video and custom
> controls is built for you.
>
> When testing is done, export a single file into Auditpad Workbench, the
> companion reporting app, and finish the report there.
>
> A tutorial on a practice page that comes with the Scanner shows you a
> scan, sampling and the manual test tools. Replay it any time from Settings.
> To try answering checks from an experimental on-page card, turn it on
> under Walkthrough in Settings.
>
> Everything runs locally. Your audit, your screenshots and the pages you
> test stay on your machine unless you turn on AI assistance – there is
> no account, no server and no telemetry. AI assistance is off until you
> connect an AI service of your own, with your own key, and each AI
> feature you then turn on sends what it needs to that service and
> nowhere else.
>
> Auditpad Scanner is open source under the MIT License. It bundles
> axe-core, which is used under the Mozilla Public License 2.0, and franc, which is used
> under the MIT License. It also carries the Atkinson Hyperlegible Next
> and JetBrains Mono fonts, under the SIL Open Font License, and passages of WCAG 2.2 and
> its Understanding documents, under the W3C Document License and the
> W3C Software and Document License.

### Single-purpose statement

> Auditpad Scanner tests web pages for WCAG 2.2 AA accessibility problems
> and collects the resulting findings, screenshots and page details as
> evidence for an accessibility audit report.

### Category

Choose **Developer Tools**. The dashboard's current category list is the
authority; if an accessibility-specific category is offered, prefer it.

### Language

English (United Kingdom).

---

## 3. Permission justifications for the review form

The dashboard asks for a justification per permission. Keep each one to
what the permission is used for – reviewers reject vague answers such as
"needed for the extension to work".

| Field in the dashboard | Justification text |
| --- | --- |
| `host_permissions` (`<all_urls>`) | Auditors test whichever site they have been engaged to audit, so the sites cannot be listed in advance. The Scanner needs to read and analyse the page in the tab the auditor is testing, draw highlight overlays on it, and capture screenshots of it. It acts on a tab only when the auditor starts a scan, a capture, a manual-test tool or the guided walkthrough – from the side panel, the on-page walkthrough card or a keyboard shortcut – or while the auditor has turned on Record and scan pages as I browse. The same access lets it hand an audit to the Workbench tab the auditor has open, read the audited site's robots.txt and sitemap, or a sitemap address the auditor types, when the auditor asks for sample suggestions, fetch the publisher's key file when the auditor loads a signed Auditpad pack and, only when the auditor has set up optional AI assistance with their own service and key, send that service the inputs of the features the auditor has turned on and fetch an image file for the image reading the auditor has separately consented to. |
| `scripting` | The accessibility engine and the Scanner's page logic are injected into the tab under test on demand, rather than being declared as always-on content scripts, so that no code runs on a page until the auditor asks for a scan, a manual-test tool, a screenshot overlay, the on-page walkthrough card or a hand-off to the Workbench tab, or turns on Record and scan pages as I browse, which scans each page as the auditor reaches it. The first-time visitor tool uses it to clear cookies, storage and saved files in the page and its frames, only for the sites it names and the auditor confirms. |
| `tabs` | The Scanner reads the active tab's address to record which page each finding belongs to, to match pages against the audit's sample, and to tell the auditor when the current tab cannot be scanned. While the auditor has Record and scan pages as I browse turned on, it reads the address and title of each page they visit to offer it for the sample. It also opens, updates and restores tabs when running a scan across several sample pages or scoring pages suggested from a sitemap, and when testing reflow at a narrow window width, and opens the tutorial's practice page and the Workbench when the auditor asks. |
| `storage` | Holds the audit session on the auditor's own machine: the sample, findings, screenshots, manual-check answers, notes and panel settings, so an audit survives closing the browser. It also holds an imported question pack, signed Auditpad pack or AI writing style, the optional AI settings, the AI key for the browser session (or on the device, if the auditor asks for it to be remembered), the number of images read in the audit and, unless the auditor turns it off, feedback on AI results. |
| `unlimitedStorage` | Evidence screenshots are stored with the audit. A full audit's captures exceed the default extension storage quota, and losing evidence mid-audit would mean retesting pages. |
| `sidePanel` | The Scanner's interface is a side panel, so the page under test stays visible while the auditor works. The auditor can move it into a window of its own instead, for example to test reflow at full page width. |
| Remote code | No. All code, including the bundled axe-core engine and franc language identifier, ships inside the package. Nothing is fetched and executed at runtime: the Scanner's network requests fetch only data – a sitemap, a publisher's key file, an image file, an AI service's reply – and none of it is run as code. |

### Data-usage disclosures (Privacy practices tab)

Nothing reaches the developer, but optional AI assistance sends page
content off the machine to the AI service the auditor sets up, so the
answers are not all "no". The truthful answers are:

- website content – **tick it**. When the auditor turns AI assistance on
  and uses a feature, the Scanner sends excerpts of the page under test
  (markup, text, headings, link wording, form labels, table text, alt
  text) to the auditor's own AI service, and the image reading, with its
  own consent, sends a copy of one image a request. Without AI
  assistance, page content is analysed in the browser and the resulting
  evidence is stored locally;
- personally identifiable information – not collected. The Scanner does
  not seek it out; any that happens to sit in page text the auditor
  sends with an AI feature is covered by the website-content answer;
- authentication information – not collected. The auditor's AI key is
  their own credential for their own service: it is held locally and
  sent only to that service, as its credential. This is the one answer
  to revisit if a reviewer reads the key as collected authentication
  information; ticking it would also be truthful;
- health, financial, personal communications, location – not collected;
- web history – not collected. The Scanner records the addresses of
  pages the auditor adds to their own audit, or visits while Record and
  scan pages as I browse is on, and holds them locally. AI features send
  page titles and paths without the site's address, never a list of
  addresses the auditor visited;
- user activity – not collected. The tab-stop recorder notes where
  keyboard focus lands on the page under test, not what the auditor
  types, and keeps it locally unless the auditor sends flagged stops for
  an AI second opinion.

Why tick website content when the service is the auditor's own: the
Chrome Web Store asks what data the item handles and transmits, and its
policy offers no exception for a destination the user chooses. The
extension's own code sends page content off the machine, a reviewer
reading the code sees that, and an undeclared transfer is a policy
violation, while a declared one costs nothing here because the privacy
policy already describes it. The answer stays truthful either way:
nothing is sold, nothing reaches the developer, and nothing is sent
unless the auditor turns it on.

Then tick the three certifications: data is not sold, is not used for
purposes unrelated to the item's single purpose, and is not used to
determine creditworthiness or for lending.

---

## 4. Submission checklist

The store already holds an unlisted item for the Scanner, so each release
goes to the store as an update to that item: a new package on the Package tab, any
changed listing copy and screenshots, and a fresh review. The steps for a
first publication are kept at the end of this section for the case where
the item ever has to be created again.

### Before opening the dashboard – every release

- [ ] Confirm the version in `extension/manifest.json` is higher than
      the version of the last package the store accepted, which the
      dashboard's Package tab shows. The dashboard refuses a package
      whose version is not higher.
- [ ] Re-check sections 1 to 3 of this file against the code for every
      change since the last accepted version: a new permission, network
      request, stored key or AI feature means correcting the listing copy,
      the justifications, the data-usage answers and the privacy policy
      before submitting.
- [ ] If the privacy policy changed, deploy `privacy/index.html` with a
      new Last updated date before submitting, so the reviewer reads the
      policy that matches the package.
- [ ] Run `python tests/python/smoke_store_package.py` and
      `node tests/run_all.js --python`.
- [ ] Build the upload with `python tools/make_store_package.py`. It
      writes `dist/auditpad-scanner-store-<version>.zip` with
      `manifest.json` at the archive root and only the files the
      extension loads.
- [ ] Load the built package unpacked in a clean Chrome profile and run
      one real audit end to end – scan, capture, guided walkthrough,
      export – and start the tutorial as far as its practice page, to
      prove nothing needed was left out of the archive.
- [ ] Open the privacy policy at
      `https://auditpad.org/workbench/privacy/` in
      a private window to confirm it is reachable without a login.

### Assets – every release

| Asset | Requirement | Status |
| --- | --- | --- |
| Store icon, 128×128 PNG | Required | `extension/icons/icon-128.png` exists at 128×128 and ships in the package. The store icon is uploaded separately from the manifest icons – check it reads clearly at small sizes on both light and dark store backgrounds before uploading. |
| Screenshots, 1280×800 PNG or JPEG (640×400 also accepted) | At least one, up to five | Replace any screenshot that no longer shows the current interface. Suggested set: the side panel with criterion-grouped results beside a scanned page; a finding's evidence screenshot with its annotation card; the sample showing per-page coverage; Manual checks suggested; the guided walkthrough card on a page. |
| Small promotional tile, 440×280 PNG or JPEG | Optional, but needed if the item is ever featured | Not required unless the item is featured. |
| Marquee promotional tile, 1400×560 | Optional | Not required. |

Screenshots must show the extension itself. Before capturing any,
re-read the repository rule on evidence: no client sites, no real audit
data, no identifying URLs or contacts in anything that ships or is
published. Capture against a public demonstration site or a local test
page.

### Updating the published item

- [ ] Open the existing item in the developer dashboard. Do not create a
      new item: a second item would split installs and reviews.
- [ ] **Package** tab: upload the new zip. The dashboard reads the
      version from its manifest and refuses one that is not higher than
      the last accepted version.
- [ ] **Store listing** tab: replace the short and detailed descriptions
      with section 2 if either changed – the short description must match
      the manifest's `description` – and replace outdated screenshots with
      the new set. The icon only needs uploading again if it changed.
- [ ] **Privacy practices** tab: confirm the single-purpose statement,
      every permission justification, the remote-code answer, the
      data-usage disclosures and the certifications against section 3.
      A permission the last accepted version did not have needs its own
      justification, and Chrome disables the extension for existing users
      until each accepts the new warning – avoid one in a routine update.
- [ ] Confirm the privacy-policy URL, the Support URL and the Homepage URL
      are unchanged and still reachable without a login.
- [ ] Submit for review. The version already published stays live, and
      existing users keep it until the update is approved and published.
      To change a submission while it is in review, cancel the review,
      make the change and submit again.

### After the update goes live

- [ ] Install from the store link in a clean profile, confirm
      `chrome://extensions` shows the new version, and repeat the
      end-to-end audit check.
- [ ] In a profile that had the previous version, update the extension
      and confirm an existing audit session survives the update.

### First publication (reference)

Publishing as **Unlisted** means the item is reviewed as normal and is
reachable by direct link, but does not appear in search or browse. It
still needs the full listing, the privacy policy and the permission
justifications.

#### In the dashboard

- [ ] Create the item and upload the zip.
- [ ] Fill in the listing: name, short description, detailed
      description, category, language.
- [ ] Upload the icon and screenshots.
- [ ] Add the privacy-policy URL and the support contact. Point the
      listing at the hosted pages rather than the source repository: the
      Support URL is the hosted suite support page,
      `https://auditpad.org/workbench/support/` (`support/index.html` in
      the repository, deployed beside the privacy page), and the
      Homepage URL is the hosted Workbench,
      `https://auditpad.org/workbench/`. Direct contact goes through the
      dashboard's Item support tab, never into the page itself.
- [ ] Complete the Privacy practices tab: single-purpose statement,
      permission justifications, remote-code answer, data-usage
      disclosures, certifications.
- [ ] Set visibility to **Unlisted**.
- [ ] Submit for review, then wait. Review commonly takes a few days and
      can take longer for an extension requesting broad host access.

#### After it goes live

- [ ] Save the item's public link and its item ID.
- [ ] Install from the store link in a clean profile and repeat the
      end-to-end audit check.
- [ ] Keep the privacy policy URL live for as long as the item is
      published; removing it can pull the listing down.
