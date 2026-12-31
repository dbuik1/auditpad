# Auditpad Scanner

The Auditpad Scanner is a WCAG 2.2 AA scanning browser extension built on
[axe-core](https://github.com/dequelabs/axe-core). It is one half of the
Auditpad suite: the Scanner is the testing surface, and the Auditpad Workbench
(the reporting web app at this repository's root) is the reporting home.
It runs the same engine everyone uses, and adds criterion-led results,
evidence-grade screenshots, page-element logging and a one-file hand-off
into the Workbench. The product vision lives in `docs/VISION.md`
at the repository root, with the agreed design rules in
`docs/DESIGN_DECISIONS.md`; `CLAUDE.md` in this folder is the Scanner's
technical reference.

## Install the Scanner

This is an early version. It isn't listed in the Chrome Web Store yet, so load it by
hand. It won't update by itself: follow the update steps below when a new version comes out.

### Install an unpacked copy

Download the Scanner zip from the
[latest release](https://github.com/dbuik1/auditpad/releases/latest). Extract it to
a permanent location. Find the folder that contains
`manifest.json` and this guide.

- **Scanner zip** – open the extracted `auditpad-scanner` folder with the
  version number in its name. This is the folder to load.
- **Suite zip** – open the extracted `auditpad-suite` folder and select
  its `extension` subfolder. In a source checkout, select `extension` too.

1. Open `chrome://extensions` or `edge://extensions` and enable
   **Developer mode**. Leave it on afterwards: Chrome switches an unpacked
   Scanner off without it.
2. Choose **Load unpacked** and select the folder containing `manifest.json`.
3. Pin the Scanner to the toolbar.

### Update an unpacked copy

Loading a different folder creates a separate extension with empty storage.
Keep the original folder and browser profile.

1. In the existing Scanner, choose **Export as JSON**. Save the findings
   outside the installation folder.
2. Extract the new zip separately. Find the folder containing `manifest.json`
   as described above.
3. Copy its contents into the original Scanner folder, replacing the old
   files. Keep the folder name and location unchanged.
4. In the same browser profile, open `chrome://extensions` or
   `edge://extensions`. Choose **Reload** on the existing Scanner.
5. Open the Scanner and check that your previous audit and findings are
   there before removing anything.

## Set up the panel

1. Choose the toolbar icon to open the side panel beside the page.
2. Choose **More** › **Open in a window** to test reflow or zoom with the full page
   width. The side panel closes. To keep the Scanner visible, snap its
   window beside the browser or move it to a second display.
3. To open a separate window each time, go to **Settings** › **Display**
   and select **Always open in a window**. Choose **Move to the
   side panel** to dock the Scanner again without changing that setting.
4. **Find**, **Settings** and **More** are icons at the top of the panel.
   Point at one, or move focus to it, to see its name. The theme button
   under **More** names the theme in use ("Theme: Dark") and switches
   between Light and Dark. Use **Settings › Display** to follow the system
   theme. The **Reading** group sets the panel's font (Atkinson Hyperlegible Next, your device's font or
   the browser's font), text size from 100% to 400%, spacing and **Reduce
   motion**. Reading settings apply to the panel.
5. The **Page view** menu under **More** shows the
   page you are testing in greyscale, as red-blind (protanopia),
   green-blind (deuteranopia) or blue-blind (tritanopia), or blurred; a
   bar under the header names the view and **Show unchanged** ends it. The
   colour views are approximations for checking whether anything relies on
   colour alone, and blur shows what survives lost detail. They do not
   replace testing with people who have these conditions. Clear page
   overlay, a reload or a new page also end the view. A screenshot you
   keep while a view is on shows the page as you see it and carries a
   caption naming the view, in the panel and in the export; contrast
   measurements and image readings take the view off for the capture and
   put it back, unless you changed the view meanwhile.
6. **Find tools and settings**, at the top of the panel, or Ctrl+K (Cmd+K
   on a Mac) while focus is in the panel, finds any tool, scan, export,
   setting or command by name or by WCAG criterion number, such as 1.4.10.
   Settings → Keyboard changes or turns off the key.

Search inside Settings to open a control in its card. In the AI card,
turn on **Advanced** to see what each feature sends and choose its model.
**My setup** holds the settings file and the full Auditpad pack controls. Use **Open an Auditpad pack** to open a file there or on **Team**.
Turn on **I work in a team** to show the **Team** card.

## Using it

1. Open the page you want to test and open the Scanner side panel.
2. Choose **Scan this page**. The Scanner runs axe-core, then automatically
   captures a cropped evidence screenshot for each finding: the offending
   element highlighted in frame, with an annotation card showing the error
   description and a compact tag strip (WCAG criteria, rule name, capture
   date). Untick the tag-strip toggle before capturing if you want clean
   highlighted-element shots instead. **Highlight and card**, in Settings
   › Findings and screenshots, sets the look: the highlight colour
   (magenta by default, four colours that stay distinct with colour
   blindness, or your own hex code), line thickness and solid or dashed
   line, and under **Card options** the card's position, detailed or
   compact text, light or dark colours, a coloured edge and which tags
   it shows (WCAG criterion, best practice, rule name, element, page,
   tool name and date). A preview shows the result as you choose, and a
   dark outer band keeps the box visible on light and dark pages alike.
   Turn off **Take screenshots while scanning** to scan without pictures.
   With **Take screenshots myself** on, a capture button leaves the
   highlight and the same card on the page, following its element as the
   page scrolls or resizes, for your own screenshot tool. **Clear page
   overlay**, under **More**, takes it off, and so does the next scan;
   the browser's shortcut page can give clearing the page a key of its
   own. Every scan also measures interactive
   targets against the WCAG 2.5.8 minimum – suspect controls join **Manual
   checks suggested** as advisory items, since the exceptions (an
   equivalent larger control, browser-default sizing, an essential size)
   need your judgement. Scans cover iframes too, including cross-origin
   ones (payment frames, embedded forms): the engine is injected into
   every reachable frame, a frame finding's highlight and screenshot
   point at the containing iframe, and any frame the browser refuses to
   inject into is named by axe's frame-tested item in Manual checks
   suggested. Beyond axe's defaults, the Scanner enables a curated set of
   experimental rules with WCAG A/AA mappings (styled
   paragraphs as headings, table header and caption structure, CSS
   orientation lock – the documented list with reasons is
   `shared/axe-rules.js`); because experimental rules can false-positive,
   everything they find arrives in Manual checks suggested for your
   judgement, never as a confirmed finding. Label in name, which axe
   runs by default, arrives there too.
3. Review the results, grouped by WCAG 2.2 criterion in `code – name` form
   with a totals strip up top. Best-practice rules with no WCAG mapping
   appear in their own **Best-practice suggestions** section (toggleable in
   Settings) and are never exported as WCAG findings. Severity is
   shown for triage only and is stripped on export. Page-level issues
   (language of page, page title, viewport meta) have nothing to point at on
   the page, so their evidence is the screenshot's annotation card, which
   shows the offending markup alongside the error.
   **Delete finding** (with confirmation) deletes a single finding;
   **Remove from the sample** on a page in the Sample pages list takes the
   page out of the plan and deletes its scan results and screenshots with
   it; rescanning a page replaces that page's
   automated scan results – hand-logged tool and observation findings on
   the page are kept. When a results or manual-checks list grows past ten
   cards, a keyboard-focusable link before it skips past the list to the
   next section.
4. Work **Manual checks suggested**: each "incomplete" axe result shows how
   to verify it by hand. Confirm it as a finding, mark it no issue, or leave
   it as a manual check – manual checks export as reminders that appear on
   the Workbench's matching checklist questions. Confirming an item as a
   finding captures its evidence screenshot automatically when its page is
   the current tab (page-level issues get the annotation card with the
   problem code); from elsewhere, **Capture screenshot** opens the page and
   captures, and manual screenshot mode stages the overlay for your own
   tool instead. Once the guided audit is
   underway, each item also appears on its matching guided check and on the
   stage review steps. The experimental on-page card also offers these checks
   when you turn it on. The Scanning section folds to a compact summary once
   the walkthrough is underway. Each finding's recommendation, under
   **Recommendation and code examples**, feeds the Workbench's Areas to
   follow up suggestions. Highlight and capture take
   you to the finding's page automatically if the active tab is somewhere
   else.
5. Choose **Export as JSON**. In the Workbench, open **Tools** ›
   **Import Scanner findings** and select the file. Alternatively, choose
   **Send to Workbench tab** and confirm the import there. The Workbench
   merges findings, sample pages and the page element inventory into the
   audit. Import several files from one audit oldest first. For clean scans, it asks whether to record that the tool found
   no errors.

## Building the sample

**Record and scan pages as I browse** sits beside **Scan this page**. The
**Sample pages** section keeps the other everyday actions in view – Add
this page, Add several pages and Scan all sample pages – with the occasional routes (adopt from Workbench, import from
audit JSON, sitemap suggestion) behind **More ways to build the
sample**. A page scanned outside the sample shows **Add to the sample**
on its row, so an ad-hoc scan can join the testing sample without
re-finding the page; to drop its results instead, use **Clear all
results**, or add the page and then remove it from the plan.

To assemble sample pages in the Scanner:

- **Add this page** – puts the current tab in the sample, named
  from the page title, and immediately opens that entry's inline
  Rename editor (pre-selected and focused) so fixing an unhelpful
  auto-name is the very next action; every plan entry has a Rename
  page action, always visible, not hover-only.
- **Add several pages** – paste the list and review the addresses found.
  Lists, spreadsheet rows, CSV, JSON and sitemaps are accepted. Select
  **Add pages** to add the new addresses to the sample.
- **Record and scan pages as I browse** – toggle it on, click through
  the site, toggle it off: each visited page is scanned in the
  background, screenshots included, and becomes a candidate in a review
  list. While recording runs, a card under the buttons lists every
  recorded page with its own status – waiting to be scanned, capturing
  screenshots (stay on the page until that one finishes), its finding
  and manual check counts, or not scanned. Every page's scan ends: a page
  you had already scanned shows that scan's counts, and a scan that runs
  out of time, is interrupted, or finds the tab has moved to another page
  reads as not scanned with the reason – keep the page, open it and select
  Scan this page to try again. Pages you do not keep lose their
  scan results and screenshots when you discard the recording or leave
  them unticked; a page scanned before the recording keeps its results.
  The review
  leads with a callout counting the page types on your list that the
  sample does not cover yet, with a button that opens the Page types
  list – a recommendation, not a requirement, since not every site has a
  help page, search or legal pages; Settings → Sample chooses which page
  types you want to be reminded about. Only the pages you tick are added.
- **Page types** – a closed disclosure under the sample actions, titled
  with how many page types on your list are in the sample. Open, it lists
  each type with the sample page that has it, or Not yet. Types tick
  themselves from scanned pages; the one mark you make by hand is Not on
  this site, which drops a type from the count and from the review
  callout until you select Undo. That mark is kept with the session and
  is not exported. Adding a page names any type it brought into the
  sample.
- **Suggest a sample from the sitemap** – finds the site's sitemap
  (robots.txt or /sitemap.xml), or reads one whose address you type,
  offers up to 100 pages spread across the site and scans the
  candidates in a scoring pass (no screenshots, but the scan results
  are kept exactly like a normal scan – nothing is thrown away). Each
  candidate shows its reasons, so you can see why it was sorted where
  it was: **worth sampling** (pre-ticked – at least one finding not
  already seen on another candidate, or the first page to cover a
  sample page type you asked to be reminded about, such as forms or a
  contact page), **only repeat findings** (every finding repeats
  an earlier candidate – unticked by default, since the repeats
  already have coverage elsewhere; the Settings toggle "Keep pages
  whose only findings repeat ones already seen" pre-ticks these
  instead) and **probably template-only** (no findings and no
  notable elements – unticked). Pages that could not be loaded are
  listed behind their count, and a stopped scoring pass keeps the pages
  it scored. You confirm what enters the plan.

## Audit sessions

- **Adopt the sample.** With a Workbench tab active, choose
  **Adopt pages from Workbench tab** – or use **Import pages from audit
  JSON** with a Workbench export file. The Sample pages section then tracks
  which sample pages this browser has scanned, across restarts, and flags
  the plan page in the current tab.
- **Walk the pages.** Browse each sample page and scan it – the intended
  mode for sites behind logins. **Scan all sample pages**, shown once the
  sample has a page, auto-drives the
  remaining pages in a foreground tab for public sites (leave the window
  alone while it runs; the screenshot capture needs the tab visible). It can
  be stopped between pages, and per-page failures are reported rather than
  aborting the run.
- **One finding per issue.** The same rule with the same criteria on several
  pages exports as one multi-page finding with one representative
  screenshot.
- **Send without a file.** With a Workbench tab active, **Send to Workbench
  tab** pushes the findings over a live bridge; the Workbench asks the
  auditor to accept before importing and reports the merge summary back. For
  a Workbench opened from `file://`, enable "Allow access to file URLs" for
  the extension in `chrome://extensions` first.
- **Several browsers, one audit.** Scan in each browser separately and
  import each browser's export into the same Workbench audit: repeats of the
  same finding extend its page scope rather than duplicating it, and every
  finding in Scanner data is tagged with the browser and engine that
  produced it.

## Manual test tools

The manual test tools help with the manual checks. A tool launched from a
guided check, the keyboard brief or a stage review opens inside that step,
under the launch you pressed, with a Hide control. **Find tools and
settings** opens a tool inside the current step when that step offers it.
Otherwise the tool opens on its own, with a Back control above it. Every tool follows the same contract: it shows what it
found on the current page, and *you* decide what gets logged. A logged
failure becomes an ordinary finding – it appears under Results by
criterion, gets a follow-up action, and exports like any scan finding.
Detection is deliberately advisory: flags are prompts for your eyes,
never automatic failures, and the tools take no notes. Checks are answered
in the Guided audit, and the tools only log findings.

- **Tab-stop and focus-order visualiser
  (2.4.3 / 2.4.7 / 2.1.1 / 2.4.11 / 3.2.1 / 4.1.2)** –
  records keyboard focus as you Tab through the page, numbering each
  stop on the page with a connecting path. Starting the recording from
  the panel closes the panel, so the page has the keyboard. **Start at
  the top** begins at the top of the page. **Pick a starting element**
  begins at an element you choose. While it records, a bar at the bottom
  of the page shows the number of stops, **Stop recording** and the
  current shortcut. Afterwards you can remove a range of stops or start
  the list at a later one, with **Undo**. Removed stops keep their number
  and stay in the export.
  The default is Ctrl+Shift+. Change it in Settings › Keyboard › Tab-stop
  recording. Stopping focuses the open Scanner window or opens the
  docked panel. The bar then shows how many stops were recorded. The
  bar stays visible during focus comparisons and is hidden for evidence
  screenshots. The numbered badges stay on their elements when the
  window is resized, the panel opens or closes, or the page scrolls; a
  badge whose element has left the page is hidden. Heading, landmark,
  target-size and reading-order labels follow their elements the same
  way. Stops are listed live with advisory flags
  (nothing on screen changed when the stop took focus, no accessible
  name, order jumps,
  focus fully hidden or partly covered by sticky content, a change on
  focus – the page address changed, the page changed noticeably or
  focus moved there without a key press), and
  selecting a stop scrolls the page there and moves real keyboard focus
  onto the element, so you can judge its indicator immediately.
  Whether focus showed is read from a picture of the page taken while
  the stop had focus and one taken after it; in frames, in text fields
  and when you tab faster than about one stop a second, the flag falls
  back to the stop's focus style. The badges and path blink briefly
  while each picture is taken. The
  overlay stays on the page after you stop recording, so capture
  evidence before clearing it.
- **Dialog focus check (2.4.3 / 2.1.2)** – opens beside a dialog on the
  page and walks its focus behaviour: where focus lands, whether it is
  trapped, and where it returns on close, with findings presets for
  the common failures.
- **Headings, landmarks and reading order (1.3.1 / 1.3.2 / 2.4.6)** –
  collects the heading outline and landmark regions, flags level skips,
  empty or generic headings, missing or duplicate landmarks and content
  outside landmarks, and can label them all on the page. Selecting a
  heading or landmark in the outline scrolls the page to it. The tool
  also lists the blocks read out of visual order – content read after
  content that sits below it on the screen or further along the same
  line, and content moved on screen by CSS ordering or a reversed flex
  direction – and adds them to Manual checks suggested.
- **Target size overlay (2.5.8)** – measures interactive controls
  against the 24×24 CSS px minimum with the spacing and inline
  exceptions applied, and outlines failures on the page.
  Equivalent-control and essential exceptions still need your judgement.
  **Show ruler** measures the distance between two points you pick with the
  mouse or the arrow keys and Enter.
- **Text-spacing test (1.4.12)** – widens the page's line, letter and
  word spacing to the levels readers are entitled to apply themselves.
  Look for text that gets cut off, controls or labels that overlap, and
  content that disappears – newly clipped elements are reported
  automatically, overlap is judged by eye. Removes cleanly.
- **320 px reflow walkthrough (1.4.10)** – moves the page into a
  temporary 320 px window and takes you through four checks by eye:
  content cut off or missing, sideways scrolling, overlap, and menus
  and accordions that stop working. It starts only when you choose
  Open 320 px view, and Restore normal view puts the page back.
  **Scan at 320 px wide** measures the page at the same width and puts
  it straight back; the walkthrough keeps it at 320 px while you look.
- **Visit as a first-time visitor** – clears the site's data so you can
  test a cookie banner or a first visit again. It names the site, and
  any other site shown inside the page, and asks first. You may be signed
  out and lose a basket and anything you have not saved, here, in your
  other tabs and on other sites under the same domain. It clears the
  cookies the page can read, storage, databases and saved files for the
  sites it named, then reloads. A frame
  from any other site is left alone and counted. Cookies only the server can read stay, so
  use a private window if the banner is still missing. Your audit is
  unchanged. It never runs on an address where the Workbench is open or
  keeps audits, and it says so. Use a private window for those pages.
- **Colour contrast (1.4.3 / 1.4.11)** – measures the contrast
  ratio between two colours you pick on screen or type in, shows them
  together and says whether they pass for normal text, large text and
  controls. To see the page in greyscale, choose More, Page view,
  Greyscale.
- **Content on hover or focus (1.4.13 / 2.1.1)** – lists the likely
  triggers of tooltips and pop-ups. Its probe hovers over, focuses and
  presses Escape on each, and flags content that appears on hover only,
  ignores Escape or disappears when the pointer moves onto it.
- **Character-key shortcuts and access keys (2.1.4)** – lists the
  page's access keys. Its probe presses each letter, number and
  punctuation key, and flags any single key the page acts on.
- **Data and layout tables (1.3.1)** – lists each table with a sample of cells
  read with their headers, and flags missing or empty header cells,
  data cells not tied to a header, and layout tables that carry header
  cells or a caption.
- **Audio and video (1.2.1 / 1.2.2 / 1.2.5 / 1.4.2)** – lists each
  audio and video item and embedded player, and flags missing caption
  or description tracks, no transcript nearby and sound that plays by
  itself. Play each item to confirm.
- **Status messages and live regions (4.1.3)** – lists the page's live
  regions. While it watches for messages, it lists text as it arrives
  and flags any that looks like a status message outside a live region.
- **Multiple ways across the sample (2.4.5)** – lists the ways to find
  each sample page (navigation, search, site map, index) from its scan
  or from Add this page, and flags pages with fewer than two.
- **Element inspector (4.1.2 / 2.5.3)** – pick one element on the
  page, or use the one that has focus, and read what assistive
  technology is told about it: its role, its accessible name and where
  that name comes from, its description and states, where it sits
  (up to five enclosing landmarks, forms, dialogs, lists, tables, groups
  and headings) and what is inside it. A line in the card says roughly
  what a screen reader would announce. While it is held, the card counts
  what changes on the element as you use the page. It serves the
  label-in-name check and the check that compares what is announced
  with what the screen shows. Picking and watching stop when the page
  is hidden, for example when you switch tabs. **List the whole page**
  shows the same reading for every element as a tree of roles and names,
  which you can search by role or name; selecting a row opens the same
  card as a pick, and picking on the page selects its row. Picking
  reads the page's own document, so reach what is inside a frame
  through its rows. A row with no name where its role needs one (a
  link, button, field, image, heading, frame and the like) carries a
  **No name** flag; an unnamed navigation or data table does not. A
  table, row, list or list item is named only by a label or caption,
  never by the text it holds. A frame is a row named by its title. The
  list is the page as it was when listed, and turning it off and on
  again reads the page again. It leaves out what is inside frames from
  another origin (the frame itself is a row), closed shadow roots,
  hidden elements, content the browser does not expose (the inside of a
  closed details element, or what `content-visibility` holds back) and
  elements with no role, and stops at the first 1,500 elements, saying
  how many there are. The list stays in the panel for that page and is
  not saved or exported. The tool is an approximation: confirm it with
  a screen reader.
- **Display changes (1.4.5)** – see the page as someone who
  sets their own colours and text would. Choose white on black, black
  on cream, yellow on black, inverted colours or three colours of your
  own (background, text and links, each as # and three or six hex
  digits), Arial (sans-serif) or Times New Roman (serif), and bold text.
  Each choice applies when you make it. A custom colour applies once its
  value is valid. The changes are user-origin style rules, so they win over
  the page's own `!important` rules as a browser's colour and font
  overrides do. They reach the page and its frames but leave images,
  video, canvas and svg paint, and the Scanner's own overlays, as they
  were. Inverted colours is a filter and shares the page's filter with
  the page views. A sample in the card shows the current choice. The bar
  above the panel names what is on the page and
  labels screenshots taken meanwhile. **Show unchanged** puts back the
  page's own colours, font and weight, and any page view with them. The
  contrast sampler and the AI image reading take the changes off for
  the moment they measure and put them back after, provided you have
  not changed them in between. The changes last until the page loads
  again or the panel closes. A frame that loads or navigates after a
  change uses its own settings until you change a display choice again.
  The tool keeps the custom colours you entered. The card carries three starting points
  for a finding: text that is part of an image (1.4.5), information
  lost (1.4.1) and controls whose edges or states are lost (1.4.11).
  No check opens it.

Beyond the tools, two scan variants sit under **More scans**, beside
Scan this page, once the current page has been scanned:
**Scan at 320 px wide** runs the automated 1.4.10 reflow measure in a
narrow window and reports horizontal overflow (the reflow check in the
guided audit offers it too), and **Scan with my own label** scans
whatever is open on the page under a label you give, without losing the
page's own results.

**Page states.** Once a page has been scanned, the Scanner watches it
for content that opens: dialogs, menus, pop-ups, options lists, expanded
sections, selected tabs, form errors and inline messages. An opened
dialog, menu or other overlay is offered with a label you can change:
select **Scan this page state** to scan it. **Page states** under the scan
actions shows how many have been scanned, which are open now, which were
open earlier and are still to scan, and which controls may open more
content. There you can scan a state again, rename it or remove it. Only
what the page or another open state did not already show becomes a new
finding, and the scan says how many instances it did not repeat.

Where a state closes as soon as you leave the page, use **Scan in 5
seconds**, or give "Scan the page state that is open now" a shortcut on
your browser's extension shortcuts page. Nothing is scanned until you
choose it, and AT-safe mode turns detection off. States inside frames,
closed shadow roots and canvases are not detected: label and scan those
yourself.

The Text at 200% check (1.4.4) offers **Scan with text at 200%** once
the page has been scanned. It sets every font size on the page to
twice its size with one stylesheet, as a browser's text-size setting
does, without zooming the page, and compares the layout with the 100%
read. Text newly cut off by a box that hides overflow, newly
overlapping other text, newly pushed off the page where scrolling
cannot reach it, or shown at 100% and hidden at 200% becomes a review
item on the check, with a screenshot taken at 200%. A clean read is
still a review item you confirm, never a pass. Frames, canvases and
text whose size did not grow are named as not measured. The page's
text size and scroll position are put back when the scan ends. A canvas **contrast sampler** turns
captured pixels into a worst-case contrast ratio shown as assisted
evidence on colour-contrast review cards – advisory, never a verdict.

Evidence capture fits the tool: tab-stop and structure findings
capture the visible page with a pinned annotation card (downscaled and
JPEG-compressed so Workbench imports stay well inside browser storage
limits); target-size and text-spacing findings use the normal
highlighted-element capture.

Each tool offers its findings from what it actually saw: presets
whose problem the current evidence shows appear first as **Recommended
findings** (detected automatically – check before logging), with the
rest behind **Log another finding**. Logging opens a prefilled,
editable description with an optional screenshot capture, and ends
with a confirmation and a focused **Go to the results** route.

## Guided audit

The panel has two views, switched from the header: **Scanning** (scan
controls, then its sections – sample pages, results by criterion,
best-practice suggestions, manual checks suggested, page elements
detected and export – each with its counts beside its heading;
best-practice suggestions and page elements detected fold, and the
other sections always show) and **Guided audit**, which walks a full audit one step
at a time in the side panel, beside the page being tested, with the whole
panel width to itself. The panel opens on **Guided audit** once the
session has a sample, and on **Scanning** before that. Until a page is
scanned or added to the sample, Scanning shows its controls and the sample
pages, with one line under **Scan this page** saying how
to start. The result sections arrive with the first scan, and export
once the session holds anything to export. The questions are the
Workbench's own: both surfaces share one question bank
(`shared/question-bank.js`, a byte-identical mirror of the repo root's
`question-bank.js`, like the pack-composition module beside it),
sequenced in the real testing order – page scan, keyboard, forms,
reflow & zoom, mobile, assistive technology, docs & site content. When
the organisation's Workbench audit carries a question pack, importing
its audit JSON composes the same question set here – the guided audit
runs the organisation's checks, and a note names the applied pack (see
`docs/QUESTION_PACKS.md`). A signed Auditpad pack loaded under
**Settings › My setup** is a second route. The Scanner applies the
pack's question packs and its organisation AI settings, and keeps the
pack in extension storage as `organisationPack` until you remove it.

- Lead steps come first: **setup** (including a "content-authoring
  platform" question – see below), then **sample** and **scan the
  sample** – but only while they are needed. Once a sample exists
  the sample step is skipped, and once every sample page is scanned in
  this browser the scan-the-sample step is skipped too; either returns
  if its state regresses. The sample and scan-the-sample steps each
  carry an **Open the Scanning view** action that switches to the
  Scanning view and takes you to the Sample pages section, where
  **Back to the guided audit** returns you to the step you left – or,
  once that step is done, to the step that follows it. A stage brief
  offers the same action while there is no sample. Then the
  walkthrough shows **one check at a time**: the filled **Next** and
  **Previous** buttons move you through, or jump to a stage; progress is
  shown as answers are recorded.
- Page-led stages – the visual page scan, keyboard and forms – can be
  **swept page by page instead**: the sweep lists every visible check
  for the current page at once (the Workbench's visual-scan shape),
  ticks accumulate per check and page, and the answers are proposed
  for your explicit confirmation at the end. The review is editable –
  each proposal has an accept tick and a **Note** kept on the answer it
  applies to – so you confirm evidence, not a wall of text. One known
  page is enough to start a sweep.
- Three checks list what is on the page under their question, where the
  auditor reads each item: **Link purpose** (2.4.4) lists the page's
  links, **Text alternatives** (1.1.1) its images and **Field labels**
  (3.3.2) its form fields. Nothing is collected until you select **List
  this page's links**, **List this page's images** or **List this page's
  form fields**; the button then reads **List again**. The list opens
  with the items that need a look first, each flag as its own heading:
  links with no name, links that share a name but go to different
  places, and links that open a new window; images with no text
  alternative and images marked decorative; form fields with no label
  and fields named only by their placeholder. Everything else is under
  **The rest**. Selecting a row scrolls the page to the element and moves
  focus to it. At most 300 items of a kind are listed, with the true total
  beside them. A list belongs to the page it came from and goes when that
  page changes or reloads. The lists are aids: they answer no check,
  change no finding and are not saved or exported.
- **Skipping repeated content** (2.4.1) reads the page's first Tab
  stop and whether its in-page link target exists, the main landmark and
  the first heading of the main content. It reads them when you select
  **Find ways to skip**, or when a recording reaches its first stop, and
  proposes an answer, detected automatically, that you confirm with
  **Answer Yes** or **Answer No**. Nothing on the page is clicked.
- Checks tied to element types (images, forms, video, tables and so
  on) know where to look: a closed disclosure summarising where the
  element was detected ("… detected on 3 pages") holds the scanned
  pages, each with an **Open page** button that navigates the tab
  straight there – folded away so the check's own answer controls stay
  next to its question. Where a manual test tool covers the check,
  the card offers to open it: **Tab-stop and focus-order visualiser**,
  **Dialog focus check**, **Headings, landmarks and reading order**,
  **Target size overlay**, **Text-spacing test**, **320 px reflow
  walkthrough**, **Colour contrast**, **Content on hover or
  focus**, **Character-key shortcuts and access keys**, **Data and
  layout tables**, **Audio and video**, **Status messages and live
  regions**, **Multiple ways across the sample**, **Element
  inspector** and **Display changes**. Once the page has been scanned,
  the reflow check also offers **Scan at 320 px wide** and the Text at
  200% check **Scan with text at 200%**, each with its result on the
  check. **Site-wide
  consistency** has no tool card: once two pages are scanned, its
  page-title flags show on the page-title check and its other flags on
  the docs & site stage review, each with its own **Log a finding**. A
  tool opened from the walkthrough – colour contrast on a
  suggested manual check included – opens on its own, with focus on the
  tool card's toggle and a **Back to** control above it named for the
  check. Back returns to the check with focus on its question (**Back to
  the guided audit** where the step asks no question, as on a stage
  review). Opening the guided audit from its tab, or clearing the session,
  closes the tool.
- If an element-tied check found nothing anywhere, the card says so
  and offers a one-click **Mark N/A** with a prefilled, editable
  reason – it never dismisses the check for you.
- **Log something › Something people can add** records where people can
  add content, who can add it, what they can add and whether they can give
  pictures a text description. The Scanner may suggest what to check from
  its scan. Saved entries guide related checks and travel to the Workbench.
  Answer each check from your evidence.
- Each check offers Yes / No / N/A / Could not test (N/A only where
  the checklist allows it; Could not test asks for the reason), a
  guidance disclosure, and one text field: the check's report wording,
  which the Workbench imports ready to refine.
- **Log something › A problem** captures a screenshot and opens a finding
  form. Describe the problem, choose its WCAG criterion and select **Save
  finding**. The form keeps the draft if you close the panel. To replace the
  screenshot, retake the full page or select an area with the mouse or
  keyboard. **Settings › Keyboard** lists the panel shortcut and the
  browser command, both named **Log a problem**. Older observations remain
  under **Observations to write up** until you choose **Log a finding** or
  **Delete observation**.
- **Log something › An element** opens the page inspector in picking mode.
- Answering a check at its failing value opens an **Affected pages**
  list built from your scanned pages and adopted sample. If you try
  to move on from a failing answer with no wording of your own and no
  evidence, the walkthrough asks you to add report wording or evidence,
  or move on again to continue – a gentle nudge, not a block. The page,
  the check and the WCAG criterion are already recorded automatically.
- Evidence screenshots attach to the current check two ways: **Capture
  evidence screenshot** takes the visible page, and **Capture an area
  of the page** lets you choose just the part that matters – drag a
  rectangle, or use the arrow keys to place the box, Shift with arrows
  to resize it and Enter to capture (Escape cancels either way).
- To try the on-page card, go to **Settings › Walkthrough** and turn on
  **Show a card on the page when Auditpad is closed**. The first check offers
  **Close this panel and test from the page** with the card enabled.
  Browser shortcuts for answering checks work with Auditpad closed. Open
  Auditpad for stage reviews.
- On the card, **Shrink card** leaves a pill with **Show checks** and
  **Turn off card**. **Turn off card** removes cards from all tabs. The
  card opens in **Minimal** detail, with the question, answer buttons and one
  **Next element** control (**E**) that rolls through every detected
  instance of every element type, announcing the position – and, once
  you have seen them all, the cue to check the rest of the page by eye
  before answering. Each answer is confirmed with one calm line
  ("Answered No."); the card simply moves to the next check rather than
  narrating step numbers. A Settings toggle can make each move also give
  the landed element real keyboard focus where it naturally takes it
  (links, form fields – everything else is outlined), and focus a new
  check's first detected element as the walkthrough reaches it. Switch
  the card to **Full** in Settings for the richer surface: progress, a
  one-sentence guidance line with **More guidance**, detected counts
  (what the Scanner found – there may be more), **Shift+E** previous
  detected element, **T** element type and **F** focus element. Enter the card
  with the focus-card command (bindable from Settings › Keyboard); every
  active key has a matching button on the card.
- **Settings › Keyboard** lists the Scanner's browser commands with the
  key each one has in this browser, or "not set", and opens the
  browser's shortcut page (chrome://extensions/shortcuts, or
  edge://extensions/shortcuts in Edge) to set them. Its **Single-key
  shortcuts** switch, on by default, turns off every key that acts
  without Ctrl, Alt or Command – 1 to 4, Enter and P in the walkthrough,
  and the card's number and letter keys. No single key acts while you
  are typing in a field. Under the switch, two closed disclosures list
  the walkthrough's keys in the panel and the card's keys. Each key can
  be changed – choose Ctrl, Alt or Shift and type one letter, digit or
  Enter – restored to its default or turned off. A key already in use
  on the same surface, one the browser keeps, one of the Scanner's
  browser commands, or one used for editing text is refused with the
  reason. With the switch off, a key you gave Ctrl or Alt keeps
  working. Visible and accessible shortcut hints name the keys you set.
  Under **Settings › My setup**,
  **Save my setup** saves your panel preferences to a JSON file: the
  keys you changed, the panel's on/off switches, the on-page card
  detail, the Auditpad preset, the sample reminders, the highlight and
  card settings, the reading settings and the Settings
  card to open on. **Restore settings from file** applies such a file,
  replacing those preferences; a key the file does not name keeps the
  one you set. The file never holds your AI key, your AI settings, a
  question pack, the theme, the Workbench address or anything from the
  audit. A file of another kind, or from a newer Scanner, changes
  nothing; a key the chord builder would refuse is skipped, stays as it
  was and is named in the status line with anything else skipped.
- An answered check rests: its answer row folds behind an **Answered:**
  line and a **Change answer** button, and the 1/2/3/4 keys sit inert
  until you reopen the row.
- A failing answer opens the card's detail strip: the check's report
  wording (the same wording the panel edits, with a dismissible hint
  suggesting what to record for the element type under the cursor;
  **Save wording** saves it and moves on), one
  **Capture evidence** control that reveals **Capture the visible page**
  (**C**) and **Capture a chosen area** (**Shift+C**) in place, **N** to go to the
  report wording, and a one-tap **Tag this page as affected** (shown only
  when the sample has more than one page). A check whose element type
  was detected nowhere offers **I checked – mark N/A**, exactly as the
  panel does: it answers N/A and, unless you have written your own,
  writes report wording saying the sample has none. Undo takes both
  back.
- **Could not test** (**4**) opens a reason strip: the check counts as
  answered once you save a reason. On checks that can differ between
  browsers, and on screen-reader checks, **Add a combination not
  tested** records a browser and assistive-technology pair with its
  reason; **Undo combination** sits beside the outcome line. Tick the
  remember option to have a reason offered again in this browser.
- **Record for another check** is on every check on the card, in both
  styles, as it is in the panel; on the card, **O** opens it too, and
  Escape closes it and returns you to the button. It recommends the related checks
  first, and its search reaches any check in the audit by words or
  criterion number. Choose a check, give its answer (Yes, No or N/A), its
  report wording, this page's tag and a screenshot, and select **Save to**
  the check: the card stays on the check you are on, and **Undo save to
  another check** sits beside the outcome line.
- Stage briefs can be passed from the card with **Continue to the next
  step** – their full content stays in the panel for when you want it.
  A stage review offers Continue only when nothing was recorded for
  that stage; any recorded evidence keeps the review in the panel. The
  keyboard stage's start/stop recording control also joins the card,
  stating before activation that starting numbers each stop on the
  page as you Tab.
- On scan-style stages, which checks appear is decided by what the
  scans actually detected; a closed "Change which checks are shown"
  disclosure holds the checkboxes for corrections, and your explicit
  choice always wins. Before anything is scanned, the checkboxes show
  openly instead.
- Answers live in the audit session (Clear all results removes them) and travel
  in the export: an export carrying answers is envelope version 2, and
  the content-authoring flag rides along. On import, the Workbench
  fills blanks only – a question you already answered there is never
  overwritten – and project details plus the final report stage remain
  in the Workbench.

## AI assistance and the network

The Scanner has no server and sends no analytics or telemetry. The audit
session, screenshots and settings stay in the browser's extension storage.
It makes requests of its own only when you use these features:

- **Suggest a sample from the sitemap** requests the site's `robots.txt`
  and the sitemaps it names, or `/sitemap.xml`, or the sitemap address
  you type.
- **Signed Auditpad packs** (Settings › Team or My setup) request the
  publisher's key file, `/.well-known/auditpad-keys.json` on the domain the
  pack names, once when you load the pack. The request carries no cookies
  and no referrer. If it fails, you can choose a key file instead.
- **AI assistance** (Settings, on the AI page) is off until it has a
  service address, a model and your own key, and each feature is off
  until you turn it on. Settings names what each feature sends before you
  turn it on. Requests go only to the address set, under your key. An
  organisation can set the address, the models and the features on
  offer, and override writing prompts, through managed browser policy
  (`aiOrganisation`, see `managed_schema.json`) or a signed Auditpad
  pack; neither holds a key, and Settings names the source.
  The image reading of alt text also needs its own consent to send
  images; it requests the image file without cookies, or cuts the image
  from a capture of the tab, and sends a smaller copy.

The [privacy policy](../privacy/index.html) lists exactly what each
feature sends.

## Testing

File-based Node smoke tests cover the pure logic, mirroring the root
project's pattern (each ends with an explicit `process.exit`). Discover
the current set from the directory rather than any list – every
`smoke_*.js` file is runnable on its own:

```
ls extension/tests/smoke_*.js       # the Scanner's own smokes
node extension/tests/smoke_<name>.js
node tests/js/smoke_scanner_merge_import.js   # Workbench side of the export contract
node tests/js/smoke_workbench_bridge.js       # Workbench side of the live bridge
node tests/run_all.js --python      # everything, both products
```

Some smokes (the jsdom-driven panel and DOM checks) need the pinned
test toolchain: run `npm ci` once at the repository root.

## Structure

- `manifest.json` – Manifest V3; vanilla JavaScript, no build step.
- `background/service-worker.js` – scan orchestration, screenshot capture
  and cropping, session state in `chrome.storage.local`.
- `content/content-script.js` – injected on demand; runs axe, detects page
  elements, advisory content-authoring signals and manual-check signals,
  draws the highlight box and annotation card, and walks the guided
  element walker between detected instances.
- `content/helpers.js` – injected on demand for the manual test tools:
  the tab-stop recorder and path overlay, structure collection, target-size
  scanning, the text-spacing override and the announcement census.
- `content/bridge.js` – injected on demand into a Workbench tab for the
  live push-with-consent hand-off.
- `content/card.js` – the on-page walkthrough card, shown while a guided
  audit is under way and the side panel is closed.
- `sidepanel/` – the main UI (opened by the toolbar icon, or popped out
  into its own window).
- `whats-new/` – the What's-new page, generated from
  `distribution/releases.json` by `tools/make_whats_new.py`. Edit the data
  and run the tool, not the page. `whats-new.css` beside it is hand-kept
  and holds the page's reading measure.
  The panel opens the page in a tab from the notice it shows once after
  an update, and from the version line at the foot of Settings.
- `shared/` – pure UMD logic, loadable in the browser and directly in
  Node smokes. Highlights: the WCAG catalogue and axe-tag mapping
  (`wcag.js`), the normalisation layer (`normalise.js`), the curated
  description library (`descriptions.js`), the shared question-bank and
  pack-composition mirrors (`question-bank.js`,
  `workbench-question-pack.js` – byte-identical to the repo root's),
  guided-audit and walkthrough logic (`guided.js`), the versioned
  Workbench export contract (`export.js`), and the validated user-facing
  copy catalogue (`copy.js`). The full, current list is the directory
  itself; the load-order contracts are `sidepanel/sidepanel.html`'s
  script list and the worker's `importScripts`.
- `vendor/axe.min.js` – vendored axe-core, under the Mozilla Public License 2.0, licence header intact
  (`AXE-CORE-LICENSE.txt` alongside). `vendor/axe-core.txt` pins the npm
  release it came from; `node tools/fetch-axe.js` verifies both files
  against it.
- `vendor/franc.js` – vendored franc, under the MIT License (`FRANC-LICENSE.txt` alongside).
  It reads which language a passage is written in, on your machine, so
  the language-of-parts check narrows before anything is sent anywhere.
  Generated by `tools/build-franc.js` from hash-pinned packages; edit that
  tool and rebuild rather than the file.

The extension holds itself to the standard it tests for: token-based
colours with light and dark support, one focus ring used for focus only
(teal in the panel, yellow on the surfaces drawn over the page under
test), AA contrast, 16px minimum text and full keyboard operability.
Accessibility defects in this UI are treated as release blockers.
