# Auditpad Scanner technical reference

Read [AGENTS.md](../AGENTS.md) first, then the
[product vision](../docs/VISION.md) and
[design decisions](../docs/DESIGN_DECISIONS.md).

## Scanner and Workbench

The Scanner uses bundled axe-core and guides manual checks on the live page.
It groups results by criterion and records screenshots, sample pages and
browser coverage. Its export carries findings and the page element
inventory to the Workbench for reporting.

## Engineering constraints that bind

- **Element-detection alignment.** The detection list in
  `shared/element-detect.js` must stay aligned with the Workbench's
  `ELEMENT_TYPES` table in `question-bank.js` (currently images, complex
  images, icons, video, audio, forms, search, tables, tooltips,
  carousels, animation, custom controls, drag, documents).
- **Severity is UI-only in the Scanner.** axe impact levels are shown
  for triage and stripped on export, so the Scanner still exports no
  severity. The Workbench's report model now carries its own severity
  field, set by the auditor after import — never derived from axe
  impact.
- **One rule across several elements on a page produces one finding**
  with a representative screenshot. Export also preserves the
  occurrences and their source identities.
- **Cross-page dedupe is the Scanner's job**: the same rule firing on
  several sample pages merges into one multi-page finding *before*
  export.
- **Clean scans record coverage facts only** — the Scanner never
  silently sets the Workbench's per-tool no-errors confirmation; the
  Workbench asks the auditor on import.
- **Merge import.** The Workbench accepts incoming findings together and
  summarises what it added. Ask before restoring a previously deleted finding.
- **Descriptions are hand-curated** British-English report-ready text
  keyed by axe rule id (`shared/descriptions.js`), with fallback to
  axe's own text for uncurated rules.
- **Needs-review results are first-class**: the "Manual checks
  suggested" queue with resolution carry-over across rescans, review
  guidance, and assisted evidence (for example the canvas contrast
  sampler) — advisory always; the auditor judges.
- **Multi-browser audits aggregate in the Workbench**: every scan,
  finding and coverage record is tagged with browser name/version and
  engine version; extensions in different browsers never talk directly.
- **AI assistance.** Keep finding data structured. AI-drafted content
  carries provenance in the audit data. The shared client is
  `shared/fettle-ai.js`, a byte-identical mirror of `app/fettle-ai.js`;
  its `AI_FEATURES` manifest is the ceiling on what any feature may send, and
  the panel's Settings group renders it. The Scanner takes its own
  configuration under the `aiConfig` storage key – the address, the model,
  any model chosen for one feature (`featureModels`, with `typedFeatureModels` naming the ones typed by hand),
  a labelled list of models an imported settings file named (`models`, with
  the address it belongs to in `modelsService`), the switches, the writing
  mode (`writingMode`, stored only when it is `proofread`), an imported
  AI writing style (`styleDocument`) and, once the auditor picks one in
  **Writing style to use**, which of it and the organisation's style applies
  (`styleChoice`: `organisation` or `own`). The mode, the style and the
  choice are saved the moment they change, not by Save AI settings; removing
  the style removes the choice with it. **Remove AI settings** removes
  the key, the service, the mode, the style and the choice, and keeps `promptChoices`
  (the auditor's own prompt edits), saying so on its status line. The AI
  settings page shows only a loading line until the first managed-policy
  read settles, so the auditor's own settings never draw before the
  organisation's. The two Scanner drafts –
  report wording and recommendations – are asked for through
  `ScannerAiScanner.styledRequest`, the same task, reply check and example
  texts the Workbench's writing features use (`shared/workbench-ai-style.js`,
  `shared/ai-exemplars.js`, loaded in the worker), and Proofread only offers
  neither. **Import AI
  settings** fills the form from a file through
  `ScannerAiScanner.importableAiConfig` and never takes a credential or a
  feature switch: every feature is off until the auditor turns it on, and
  **Turn on all AI features** (`FettleAi.turnOnAllFeatures`) is the group's
  primary action, never turning on Read images automatically after each
  scan. The panel has no master switch: AI assistance is on while any
  feature is. The same button reads **Turn off all AI features** once
  everything offered at a press is on, and turns everything off. Every
  coach-family feature but the coach pass renders under **Page checks**
  without the coach switch above it; the panel keeps the stored `coach`
  flag on while any of them is on. The list
  the service last gave is kept under the `aiModels` key, which the worker
  reads through `ScannerAiScanner.offeredModelsFor` so a dropped model falls
  back to the main one at send time. The auditor's ratings of AI results live
  under the `aiFeedback` key – audit content kept apart from the session,
  never exported, never sent to the Workbench and never written while the
  tutorial runs. The Scanner holds the key in `chrome.storage.session` for the
  browser session through `shared/ai-session.js`, the one owner of that
  storage key and of both accessors, writing it into `aiConfig` only while the auditor ticks
  **Remember my key on this device**; it never proxies calls for the
  Workbench. The Scanner's AI features (each `AI_FEATURES` entry whose
  product is `scanner`) ship through `shared/ai-scanner.js`, all on
  explicit actions only. Detector-shaped
  passes (link text, page titles, language of parts, page language,
  sensory instructions, table semantics, alt text read without the image,
  alt text read with the image) arrive as untagged advisory
  review items that cannot become findings; evaluator-shaped passes
  (tab-stop flags, needs-review triage, recommendation drafting, heading
  outlines, error messages, consistency flags, accessible names, sample
  coverage, code-view readings, check guidance) hold their answers in
  panel memory and change no flag, preset, disposition or stored value.
  The two sanctioned writes are the report-prose draft, accepted through
  `ScannerGuided.applyAnswer` with `'ai'` provenance, and the page/state
  name suggestion the auditor overtypes. Page-touching gathers refuse
  under AT-safe mode; evidence-only ones keep working. Language of parts
  carries a second judge: the vendored franc in `vendor/franc.js` reads
  every candidate passage in the worker before it travels, and a verdict
  renders only where franc and the model agree the passage is not
  English — naming a language only where they agree on the name. franc
  is loaded through `importScripts` and is deliberately not in
  `CONTENT_FILES`, because the narrowing it judges runs in the worker.
  The Testing coach pass (`scanner-testing-coach`) runs from its own
  trigger on a guided check and renders its notes in panel memory, inside
  the step's one AI slot under the trigger's status line, above Previous
  and Next. The worker reads the
  check (`aiCoachCheck`) and calls `ScannerAiScanner.coachCheck`, which
  uses the mirrored `shared/workbench-coach.js` for the request and the
  verification. In the WCAG sources mode the panel, never the worker,
  loads `vendor/wcag-sources.js` on demand (`WCAG_SOURCES_SCRIPT`, which
  `tools/make_store_package.py` reads to package it), chooses the passages
  and sends them with the check id; the worker re-shapes them with
  `WorkbenchCoach.passagesFrom` and, with none, runs on the curated list.
  The alt-text image reading (`alt-text-vision-check`) is the one feature
  that sends pixels, under `optIn: 'pixels'`. The worker's `aiVisionRun`
  asks the content script for every image's context
  (`scanner:ai-image-contexts`, the same `collectImageContexts` the
  text-only check uses), reads each image through
  `shared/image-capture.js` (worker-only, not in `CONTENT_FILES`): the file
  first, else `scanner:ai-locate-image`, `throttledCapture` and
  `cropCapture` at margin 0 with every overlay cleared but the staged one,
  which the content script hides while it locates the image and shows again
  on `scanner:staged-reveal` once the capture ends (see Staged overlays). One image a
  request; the per-audit count lives under `aiVisionUsage`. Where the
  auditor ticks Read images automatically after each scan
  (`aiConfig.visionAutoRead`), `scanActiveTab` starts the same run after a
  successful scan without waiting for it (`aiVisionAutoRead`, bound to the
  scanned tab and page), and the panel hears it on
  `scanner:ai-vision-auto`; a scan starting aborts a run in progress.
  Wrong-check detection (`wrong-check-detection`) reads a check's report
  wording after an AI draft lands and, with `aiConfig.wrongCheckOnSave`,
  on focusout of the wording field (`guidedWrongCheckRun`); the worker
  builds the subject with `aiWrongCheckSubject` and refuses a `save`
  trigger without that consent. `ScannerAiScanner.detectWrongCheck`
  settles explicit criterion citations without a request and accepts a
  model suggestion only with high confidence, a sent id and a grounded
  quote. "Record it there" opens Record for another check prefilled
  (`guidedWrongCheckRecord`).
  Every feature smoke drives a real client against a local mock service —
  `extension/tests/smoke_ai_*.js`; `extension/tests/smoke_panel_coach.js`
  drives the coach's panel surfaces, its settings and the tutorial offer.
- **Licence:** MIT repository; vendored `axe-core` stays MPL-2.0 in its
  own file with its licence header intact, and vendored `franc`
  (`vendor/franc.js`, generated by `tools/build-franc.js`) stays MIT with
  `vendor/FRANC-LICENSE.txt` beside it. Both licence files are added to
  the store package by name. `vendor/wcag-sources.js` is W3C text, mirrored
  from the root snapshot, and carries its own copyright notice and every
  source's licence address in its header.

## Architecture

- **Manifest V3, vanilla JavaScript, no build step, no framework** —
  the house style of the Workbench.
- **Surfaces**: the side panel is the main UI (no popup — the toolbar
  action opens the panel, or a standalone window where the panel API is
  unavailable). The content script injects axe, runs scans, draws
  highlights and detects page elements. The experimental on-page card is
  injected separately when enabled. The
  service worker orchestrates scans, screenshots, and session state in
  `chrome.storage.local`.
- **The interactive tutorial** adds two more panel surfaces and one
  bundled page: a tutorial strip rendered by one renderer into two hosts
  (`#tutorial-strip` in `<main>`, `#settings-tutorial-strip` inside the
  settings dialog so chapter 1 joins that dialog's focus trap), and
  `tutorial/practice-page.html`, which self-hosts `CONTENT_FILES` and the
  remaining `HELPER_FILES` so it answers the worker's ping instead of being injected
  into. `shared/tutorial.js` holds the whole state machine. Two storage
  keys carry it: `tutorialState` (the position) in `chrome.storage.local` and
  `tutorialSession` (the practice audit session) in
  `chrome.storage.session`, held in memory by the browser, shared by the
  worker and the panel, and never written to disk. Worker memory alone is
  not enough: a Manifest V3 worker is discarded whenever it idles. **The
  session storage key is resolved in exactly four places** —
  `getSession`/`setSession` in the worker and `loadState`/`saveSession` in
  the panel, all through `ScannerTutorial.sessionKeyFor` — and each takes
  its storage area from the key through `ScannerTutorial.sessionAreaFor`,
  so no tutorial data ever reaches the `session` key or extension storage.
  Never read or write `session` directly from either surface. In the worker
  the key is resolved at READ time and carried to the write: `getSession`
  stamps the key it read onto the session it returns, and `setSession`
  writes back to that stamp, in that key's area. Worker operations are
  long — a scan awaits capture and contrast for seconds — so a read/write
  pair straddles a start or a leave, and resolving the key again at write
  time would put practice findings on the real audit (or a real page's scan
  into the practice session). Keep every worker session write going through
  `setSession`, and take a fresh `getSession` copy rather than
  reconstructing a session object, so the stamp survives.
  The worker is the session's only writer. Extension storage has no
  compare-and-set, so the panel's `saveSession` sends `scanner:session-write`
  (panel only) with the key, its revision and the snapshot it merged against,
  and the worker runs it under the same `withSessionWriteLock` as its own
  writes; both write through `ScannerSessionMerge.writeMerged`. The panel
  writes the store itself only when the worker does not answer with that
  revision. Another writer's change reaches the panel's copy through `ScannerSessionMerge.followStored`, which keeps edits not yet
  written. A Clear goes through the same lock (`scanner:session-clear`), and
  `writeMerged` writes nothing for an audit that has since been cleared. The
  lock is a named browser lock (`navigator.locks`), so the worker and every
  panel share it: a direct panel write takes it too. Work that reads the
  session again after an await passes the session it started from as `since`
  to `getSession`, which is how a scan or an AI answer finds out about a Clear.
  `extension/tests/smoke_session_write_race.js` overlaps the two writers,
  `smoke_session_crossings.js` two audits, two panels and a Clear, and
  `smoke_answer_orders.js` runs them in seeded random orders.
  The recorded-pages list (`recording`, `tutorialRecording`) follows the same
  rule: every change goes through `ScannerSamplePlan.updateStoredRecording`
  under the worker's `withRecordingWriteLock`, and the panel's start, stop and
  clear are `scanner:recording-write` (panel only) messages applying
  `ScannerSamplePlan.recordingAfter`. `extension/tests/smoke_recording_write_race.js`
  overlaps the writes. The worker answers a request from any sender but the
  panel's own document only when `PAGE_MESSAGES` lists its type, so a new
  request sent from a content script, the card or the practice page joins
  that list; `extension/tests/smoke_storage_access.js` fails on one missing.
  `extension/tests/smoke_tutorial_isolation.js` flips the position between
  a read and its write-back and pins where each write lands. A start also
  writes a `tutorialPractice` marker beside the practice session; a panel
  that opens on a running position with no matching marker (the browser
  closed or the extension reloaded) restarts at chapter 2, step 1, which
  opens the practice page again, and says so in the strip. `boot.js`'s
  prefetch list and `loadState`'s `STORAGE_KEYS` are a two-file contract;
  both carry `tutorialState` and neither carries `tutorialSession`, which is
  read from the in-memory area.
- **The tutorial's one widened gate.** The practice page is a
  `chrome-extension://` URL, and every page gate refuses that scheme. Exactly
  one allowance exists: `ScannerTutorial.allowsPracticePage`, true only when
  a tutorial is running *and* the URL is exactly the practice page. The
  worker resolves it in one helper, `tabUrlIsWorkable`, which every page gate
  asks instead of testing the scheme itself across scans, evidence and
  finding capture and legacy observation retakes. Route gates for those
  operations through `tabUrlIsWorkable`.
  The worker, panel and recording gate share `ScannerSamplePlan.tabWorkability`.
  It excludes the Chrome Web Store and Edge Add-ons from ordinary web pages.
  The practice action on a blocked tab starts at the results chapter, with
  the same in-memory marker and scratch session as the Settings route.
  `ScannerSamplePlan.isRecordablePageUrl` is deliberately NOT widened, so no
  route puts an extension URL into a real audit's sample plan, and neither is
  the bridge's `allowFile` gate. `extension/tests/smoke_tutorial_browser.js`
  is the acceptance gate: it drives an unpacked extension over the practice
  page and pins the allowance in both directions.
- **Experimental on-page card.** `ScannerGuided.shouldShowCard` requires an
  explicit `panelSettings.experimentalPageCard: true`, a closed panel, a guided
  walkthrough under way on an HTTP or HTTPS tab, and AT-safe mode off. The
  tutorial practice page uses its own scan and helper surfaces. Shrink card
  leaves the pill. Turn off card removes the local card immediately and asks
  the worker to save the option. Switching it off sends a sequenced hide to
  all tabs, including background tabs and other windows. Draft fields stay
  in the injecting document for the current check when its card is removed.
  One card stands at a time: showing it in another tab hides the stored
  tab's card and outline, and turning the card off takes every tab's outline.
  Reloading or updating the extension cuts off the scripts in open pages, so
  the worker's first start afterwards (`removeStrandedMarks`, noted under
  `strandedMarksRemoved` in session storage) takes away every
  `__a11y-scanner` node they left.
- **Shared modules are UMD under `extension/shared/`**, loadable in the
  browser and directly in Node smokes. The load-order contracts are
  `sidepanel/sidepanel.html`'s script list and the worker's
  `importScripts` — update both when adding a dependency, and keep the
  worker-only set (reflow orchestration) out of `CONTENT_FILES`.
  `shared/finding.js` has no dependencies and defines the finding shape's
  primitives (the tool name, the occurrence list accessor, occurrence ids
  and the representative occurrence), so it loads before its first dependant in
  the worker, the panel and the injected page bundles; `extension/tests/smoke_finding_shape.js`
  pins those load lists and fails on a second copy of any primitive.
  `shared/palette.js` loads in the worker and the panel as well as in the
  injected bundles (`CONTENT_FILES`, `HELPER_FILES`, `CARD_FILES`), always
  after `shared/helpers.js`, whose hex checks it reads for the annotation
  settings. `shared/settings-file.js` depends on `shared/palette.js` and
  `shared/reading-settings.js`, so both load before it.
- **Page views** (the header's Page view menu: greyscale, red-blind, green-blind,
  blue-blind, blurred). The mode list, the three feColorMatrix matrices
  (Machado, Oliveira and Fernandes 2009, severity 1.0, run in linearRGB) and
  each mode's CSS `filter` are pure data in `shared/helpers.js`
  (`PAGE_VIEW_MODES`, `pageViewMatrix`, `pageViewFilter`). The page half is
  `applyPageView` and `removePageView` in `content/helpers.js`: one
  `<style>` that sets the filter on `html`, plus, for the colour views, one
  hidden `aria-hidden` SVG the Scanner owns, both removed together. Messages:
  `helper:pageview-apply` with a `mode`, `helper:greyscale-apply` (the
  Greyscale mode, which the menu sends for Greyscale) and
  `helper:greyscale-remove`, which turns off whichever view is on.
  `helper:overlay-status` reports `view`, and the worker's `scanner:overlay-status`
  passes it on, so the panel's `helperState.pageView` follows the page after a
  reload or navigation. `helper:clear` and Clear page overlay take the view
  off the audited tab, and the panel's `pagehide` sends `scanner:panel-closed`,
  which takes the text-spacing override, the view and the display changes off
  every tab of the panel's window (`clearPageChangesOnClose`), because each
  stays on the tab it was applied to. The menu and the bar in the header are two
  readings of that one state, and Greyscale has no control outside the menu; `extension/tests/smoke_page_view.js` pins that they stay in step.
  A filter changes every pixel, so captures split in two. A capture that
  reads colours (the whole of `sampleContrastForFinding`, whose page-side
  paint check refuses text under a filter, and `aiVisionPixels`) runs inside
  `withPageViewOff` in the worker, and what reads a rectangle (the contrast
  batch, `scanner:ai-locate-image`) runs inside it too, because taking a font or
  weight change off reflows the page. That sets the view aside rather than
  removing it: `helper:pageview-suspend` disables the view's `<style>`
  element (`media="not all"`) and returns a token naming that element, and
  `helper:pageview-resume` with the token enables it again only if the same
  element is still in the document. A view the person chooses or removes
  meanwhile is a different element or none, so that choice stands.
  Suspensions count per element, so overlapping measures bring the view
  back when the last one ends. `helper:overlay-status` keeps reporting the
  chosen view as `view` and adds `suspended`, so the panel's
  `helperState.pageView` and its bar never change during a measure. The
  Colour contrast tool's picker reads the screen from the panel, so the panel
  suspends the view for the pick through `scanner:page-view-suspend`, which
  returns the tab id and token, and ends it through
  `scanner:page-view-restore` on that tab. A capture that is kept and
  shown (finding screenshots, tool evidence, guided evidence, parked
  observations) keeps the view and records it: `pageViewRecordOn` asks the
  top frame right after the capture, `pageViewRecordFor` turns the mode and the display changes into
  the sentence the bar shows (`pageView.bar.<mode>`, then `displayBarSentence`), and the sentence is
  stored beside the image as `screenshotView` (findings, observations'
  built finding) or `imageView` (guided answers, parked observations,
  exports of both). A view or display change that is suspended at that moment counts as none. The field is absent, never empty, when no view was on, and any new
  image rewrites or removes it (`ScannerEvidence.markScreenshotCaptured`,
  `ScannerGuided.applyAnswer`). A page that cannot answer counts as no view.
- **Display changes** (`display`, the last tool in `HELPER_ORDER`) set the
  colours, font family and weight a person's own browser settings would. The
  settings object (`{ colours, own, font, bold }`), the colour table
  (`DISPLAY_SCHEMES`), hex validation (`isHexColour`, `canonicalHex`) and the
  one builder of the CSS (`displayCss`) are pure data and logic in
  `shared/helpers.js`. The panel sends each valid choice. The worker
  (`applyDisplay`, `scanner:display-apply`) inserts user-origin CSS into the
  documents currently in the tab. The top document records the exact CSS and
  document IDs with the settings (`helper:display-record`). If the record fails,
  the worker removes the CSS from those documents. Older records carry only
  settings, so their removal uses the legacy stylesheet string. User-origin `!important` beats the
  page's author `!important`. Apply, suspend, restore and clear for one tab run
  through one promise chain (`inDisplayOrder`), because `insertCSS` stacks
  identical strings and `removeCSS` takes off one copy. Every selector excludes
  the Scanner's own nodes (`OWN_NODE_IDS`, which must list every
  `__a11y-scanner-*` id the content scripts create, and the
  `OWN_NODE_ATTRIBUTE` marker that `content/card.js` and `content/helpers.js`
  set on the top-level nodes of their shadow trees, where user-origin rules
  apply and a host's id excludes nothing; `extension/tests/smoke_display_settings.js`
  reads the content scripts to check both) and leaves svg paint, images, video
  and canvas alone. The page keeps the applied settings in memory only
  (`displayState` in `content/helpers.js`) and reports them as `display` in
  `helper:overlay-status`, so nothing needs storing to take them off. Inverted
  colours is a filter: `applyPageView` writes one `filter` on `html` built by
  `composedPageFilter` (the inversion, then the view's own filter), and
  `syncDisplayFilter` keeps that value in step when either changes, so a
  view and an inversion never replace each other. Measuring captures use
  `suspendPageChanges` and `restorePageChanges` around the view's own
  suspension: `helper:display-suspend` returns a serial,
  `helper:display-resume` restores only if the serial still names the settings
  that were on. Restoration addresses the original document. Suspensions count, so overlapping measures restore on
  the last. `scanner:page-view-suspend` and `scanner:page-view-restore` carry
  the serial for the eyedropper's pick. Show unchanged, Clear page overlay
  and the panel's close take both off (`clearDisplay`). The last applied
  settings are kept in the panel's existing settings record as
  `displaySettings`, so no new storage key exists. The tool claims
  `q-p1-images-of-text`, which the bank labels 'assisted' for it.
- **The listing tools** (the manual-check inspectors in code) live in three places: the pure analysers
  and ledger rule builder in `shared/helpers.js`
  (`analyseHelperEvidence`, `helperAdvisoryRule`), the page side in
  `content/helpers.js` (`helper:*-collect`, `helper:hover-probe`,
  `helper:keys-probe`, `helper:live-watch-*`, `helper:ways-collect`), and
  the worker routes `scanner:helper-inspect` and `scanner:multiple-ways`,
  which write each listing tool's untagged rule into the review ledger
  through `applyHelperAdvisoryRule`. The worker's `HELPER_FILES` injects
  `shared/consistency.js` for `collectWays`; keep it before
  `content/helpers.js`. `injectHelperFiles` puts `vendor/axe.min.js` in
  each helper frame first, where it is missing, because `accessibleName`
  in `content/helpers.js` is the engine's accessible name computation and
  falls back to the label heuristic without it. `extension/tests/smoke_manual_probes_browser.js`
  loads that list in a real Chromium against
  `tests/fixtures/manual-probes.html`.
- **Page inventories in the guided checks.** `q-p1-links-meaningful`,
  `q-p1-alttext-exists` and `q-p2-visible-labels` each carry one request
  button (`data-guided-inventory`) that sends `scanner:helper-run` with
  `helper:inventory-collect` and a `kind` (`links`, `images`, `fields`).
  `collectInventory` in `content/helpers.js` answers from the top frame:
  visible elements in document order, `ScannerHelpers.INVENTORY_ROW_CAP`
  rows a kind with the true total beside them. `ScannerHelpers.groupInventory`
  (`shared/helpers.js`, pure) sorts rows into flag groups: a row sits under
  the first flag that applies, in the order `INVENTORY_FLAGS` lists them, and
  the rest follow. The panel keeps each kind in `inventoryState`, stamped with
  the page address and tab, and drops it in `renderCurrentPage` when either
  changes and on a `loading` tab update of the audited tab (a reload keeps the
  address). A row is a `data-helper-act="show-element"` button with
  `data-guided-inventory-show`; the guided card's own click handler runs
  `helper:focus-element` for it, because `handleHelperAction` only serves
  buttons inside a `.helper-card`. Names are the accessible name computation
  `accessibleName` returns. The lists are panel memory only: no session
  write, no export, no finding. `extension/tests/smoke_inventory_groups.js`
  pins the grouping.
- **Edited tab-stop recordings.** `session.tabStopRecordings` is keyed by
  the recorder's `recordingId` and holds every stop, the removed orders,
  the start stop and one undo step. `session-merge.js` merges it by
  recording. The panel reads `keptTabStops()` for analysis, while the export
  writes `tabStopRecordings` with all stops, a `removed` flag on each and no
  undo step. `helper:tab-keep` tells every frame which stops to leave out of
  its badges and path. A page that loads again during a recording has lost
  its recorder: `checkRecorderAfterLoad` ends the recording and stores the
  stops the panel held. `helper:tab-pick` lets the auditor choose a starting
  element in the top document only.
- **A rescan and saved pictures.** `scan-reconcile.js` carries a finding's
  screenshot across a rescan while the element it shows is still found. The
  scan's own captures replace it, unless the auditor took it again
  (`screenshotRetaken`, Scanner-internal, never exported). A picture or
  note of the auditor's that no finding holds any more is counted against the
  findings the write replaced (`droppedWork`, `replacedFindings`) and named in
  the completion status. A confirmation, its note and the picture follow an
  element between `needsReview` and `violation`, and `resolution.occurrenceKeys` keeps
  the elements a decision was made on, so it goes with the last of them.
  `resolution.noteKeys` does the same for the note, on its own, because a
  decision can change while the note stays. Write a note through
  `ScannerFinding.setNote` and carry one with `keptNote`.
  `smoke_scan_reconcile.js` checks this over 6,000 random rescans against its
  own record of what the auditor did, and `smoke_session_crossings.js` does the
  same for page and state scans, retakes and state removals together. A state's
  `alsoOnPage` references follow their element when a rescan gives its finding
  new ids (`pruneStateReferences`), and carry in `shown` the occurrence their
  own state was scanned with once the holder's markup differs. A state rescan
  keeps any result the auditor worked on there, even one another view now
  holds. Everything that draws on, scrolls or shoots the page for a picture
  takes turns with it (`takePageTurn`), and an element's picture is kept only
  where `scanner:capture-still` says the page, and every pane or frame
  around the element, stood still from the moment its outline was drawn. `session-merge.js` moves a
  picture and its details together, keeps a removed finding removed when only
  its picture or measurement changed, and lets a no-issue decision cover only
  the elements its writer held.
- **Automatic screenshots.** `panelSettings.scanScreenshots` set to `false`
  skips the capture and the contrast pixel sample during a scan, and gives
  findings without a picture the `NOT_REQUIRED` state.
- **First-time visitor.** `scanner:first-visitor-sites` lists the other
  sites shown in frames, the confirmation names them, and the panel sends the
  same list back with the request. A frame from any site not on it is left
  alone and counted in `leftAlone`. `scanner:first-visitor` checks the tab, address
  and document id again in the worker before `clearVisitorDocument` runs in
  each reachable frame. Every clearer reads back what it cleared, and a
  frame that fails or times out is counted in `failed`. It needs no
  `browsingData` or `cookies` permission, so cookies set as HttpOnly stay.
  `visitorRefusal` runs before the review and again before the clear. It
  refuses a published Workbench address, the saved one, a page that is the
  Workbench or holds its storage (`WORKBENCH_STORES`), and an address another
  open tab has the Workbench on. No answer is a refusal. A new database or
  storage key in the Workbench must match `WORKBENCH_STORES`.
- **Ruler.** `helper:ruler-start` draws in the page overlay, so Clear page
  overlay and the next scan remove it.
- **Moving markers.** `shared/segment-motion.js` and `.css` are mirrored
  from the root. They move a marker only after a direct choice and read both
  the device and the Reading motion settings. `FettleMotion.play` runs the
  other short movements the same way: opened panels, the answer bar and the
  tick beside a copied selector.
- **Focus pictures in the tab-stop recorder.** The top frame asks the
  worker for a picture (`scanner:focus-picture`, refused from any other
  frame) 250 ms after a stop takes focus. Around the worker's
  `throttledCapture`, `helper:focus-picture-hold` reports the focused stop
  and the stops waiting for an unfocused picture, with their viewport
  rectangles and the visible Scanner marks. `helper:focus-picture-release`
  checks whether focus and the mark bounds held still. The worker excludes
  the marks in both pictures. The recording bar, badges and path remain
  visible throughout. The worker keeps each focused stop's box, grown by
  8 CSS pixels, in `focusPictureStore` (six a tab, none over 500,000
  device pixels) and compares it with the next picture through
  `shared/focus-pixels.js`, worker-only and not in `CONTENT_FILES`. A box
  that moved by more than 0.5 px, a text field left unchanged, a box where
  the Scanner could cover the only change, or a stop in a frame or a doorway
  gives no result, and the stop keeps its style
  reading. The result is `focusPixelChange` on the stop, which
  `ScannerHelpers.focusReading` weighs with `focusStyleChanged`: a changed
  picture beside an unchanged style is flagged as unclear. Nothing is
  blurred or refocused. A stopped recording sends
  `scanner:focus-picture-drop` and a closed tab frees the store too.
  `extension/tests/smoke_focus_pixels.js` pins the comparison.
- **Skipping repeated content.** `q-p2-skip-link` is assisted:
  `helper:bypass-collect` (`collectBypass` in `content/helpers.js`, top
  frame, read only) returns the first stop in tab order with its in-page
  target and whether that exists, the count of main landmarks and the
  first heading of the main content. `ScannerHelpers.bypassReading` turns
  it into three facts and a proposed answer. The panel holds the reading
  in `inventoryState.bypass`, dropped with the page lists, takes it on
  **Find ways to skip** or quietly when a recording reaches its first
  stop, and records an answer only from **Answer Yes/No**.
- **The element inspector** (`inspect`, the tool before `display` in `HELPER_ORDER`) reads
  one element at a time. The page half is the "Element inspector" section of
  `content/helpers.js`: `inspectReport` builds the report in one synchronous
  burst through `namingEngine()`, the same virtual tree `specAccessibleName`
  uses, and the picker holds the element in the page, so a breadcrumb step
  (`helper:inspect-ancestor` with an index) and Show on page never depend on
  a selector that `cssPath`'s depth cap could make ambiguous. The picker is a
  capture-phase listener set on the window that keeps the pick's pointer
  events and click from the page (a page listener on the window added before
  the pick still runs first) and ends on one pick, on Escape or when the page
  is hidden; its outline is an own node
  (`INSPECT_ID`), listed in `ownNode` and in `helper:overlay-status`. One
  `MutationObserver` over the document, and over the element's shadow root
  where it sits in one, counts changes inside the element (latest fifty kept,
  panel told at most twice a second, every node the Scanner puts on the page
  ignored, as `ownNode` lists them) and reports when the element leaves the
  page; it stops when the page is hidden. The pure half
  is in `shared/helpers.js`: `chooseNameSource` picks the first source, in
  `NAME_SOURCES` order, whose text equals the computed name ('untraced' where
  no source gave any text, as when the engine is absent), `announcedLine`
  joins role, name and states, and `inspectRoleLabel` words the role.
  `extension/tests/smoke_inspect_element.js` pins the two choosers. The held
  element is panel memory in `helperState.inspected`, stamped with the page
  address and tab, and messages from the page count only from that tab; a
  watched change updates the announced line and facts in place, so focus stays
  on its node, and rebuilds the markup only for another ancestor chain. It
  serves `q-p4-label-in-name` and `q-p4-jaws-recognise-elements`.
  `renderCurrentPage` and a `loading` update of the audited tab drop the held
  element; Clear page overlay ends the pick and the watch, keeps what
  was read and drops the page list. It reaches a finding only through the
  preset form, as the element and its announced line. **The page list**
  (`helper:inspect-list`, `listPage` in `content/helpers.js`) walks the top
  document, same-origin frames and open shadow roots with the engine's
  `commons.aria.getRole` and `commons.text.accessibleText`, one virtual tree
  per document, set up and torn down around that document's walk, because the
  engine holds one tree at a time and never shares it across frames; a setup
  that throws means a scan holds the engine, and the reply says the page could
  not be listed. A row exists only where the engine's
  `commons.dom.isVisibleToScreenReaders` says the element is exposed; the walk
  keeps its own checks for `display`, `hidden`, `aria-hidden` and `inert`, which
  prune a whole subtree early, and for content-visibility, which the engine
  does not report. A frame is a row of role `iframe`, which the engine does not
  give it. A table, grid, row group, row, list or list item takes its name only
  from `ScannerHelpers.structuralName` (its labels, caption and title), read by
  `inspectNameFrom` for the tree and the detail card alike. The picker listens
  on the top window only, so a click inside a frame never reaches it. Rows are
  flat with a `depth`; the page holds the listed
  elements (`inspect.listed`, with a serial) so a row selects through
  `helper:inspect-listed` with an index, as the breadcrumb does, and picked,
  focused and ancestor replies carry `listIndex` so the panel can follow a
  pick to its row. The pure half is in `shared/helpers.js`
  (`roleNeedsName`, `roleNamedFromContents`, `structuralName`,
  `inspectTreeListsRow`, `inspectTreeBuild`, `inspectTreeStartOpen`,
  `inspectTreeFilter`, `inspectTreeView`, `inspectTreeKey`,
  `inspectTreeRowParts`, `inspectTreeStatus`) and
  `extension/tests/smoke_inspect_tree.js` pins it. The panel keeps the list in
  `helperState.inspectTree`, panel memory only, dropped wherever the held
  element is. The card is an approximation of what assistive technology is
  told, never a verdict.
- **The update notice.** The worker's top-level `chrome.runtime.onInstalled`
  listener writes `updateNotice` (`{from, to}`) to `chrome.storage.local` on
  an update to a different version, and nothing on a fresh install. The
  panel's `renderUpdateNotice` shows `#update-notice` when `to` is the
  running version and removes a record for any other; Dismiss notice and
  the Release notes link both remove the record. The key sits outside
  `panelSettings`, so Restore dismissed hints leaves it alone, and the
  panel's storage listener ignores a change to that key alone.
  `WHATS_NEW_PAGE` in `sidepanel/sidepanel.js` names the bundled page, which
  opens in a tab through `chrome.runtime.getURL`;
  `tools/make_store_package.py` reads that constant
  (`PANEL_PAGE_CONSTANTS`) to package the page and its stylesheet. Settings
  shows the running version and the same link above Close.
- **Page states.** `shared/state-scan.js` (`ScannerStateScan`, pure) holds
  the kinds, the overlay candidates (`findStateCandidates`, which the dialog
  focus check also uses), the in-place states (`findInPlaceStates`), the
  closed controls that may open more (`findStateHints`), the id recipe
  (`stateIdFor`), the dedupe (`dedupeAgainstHolders`) and the per-tab
  reducer (`applyStateEvent`, `stateOverview`). The content script owns
  layout gating and the observers, and sends the whole open set with
  `scanner:states-changed` whenever it changes; the worker classifies it.
  `stateOfferStore` in `chrome.storage.session` holds each tab's open, seen
  and dismissed states and its hints, written through one promise chain a
  tab. The page record's `openAtScan` holds the ids open at the page scan (at
  most 100, never exported), so those states are never offered or counted
  as still to scan, and it outlives the worker. The
  panel reads `scanner:state-offer-get` and the `scanner:state-offer`
  broadcast; both carry `offer` and `states`. It acts through
  `scanner:scan-state`, `scanner:dismiss-state-offer`,
  `scanner:state-restore-dismissed`, `scanner:state-rename` and
  `scanner:state-remove`. A refusal carries a `reason`
  (`no-base-scan`, `at-safe`, `reserved-label`, `state-gone`, `no-label`,
  `page-changed`, `page-unchanged`) and its sentence from `shared/copy.js`; `force` passes
  `page-unchanged` only. `upsertStateEntry` matches by id, and by label only
  where one side has a manual id or none; two manual ids match only under the
  same label. Removing a state goes through `removeStateFromPage`, which
  hands over each occurrence to the holder that also shows it. Where
  occurrences of one finding go to different holders, the finding splits:
  the parts take new finding ids and every occurrence keeps its own id. An
  occurrence only the removed state showed goes with it. Drop a state any
  other way and all its evidence goes too.
  `smoke_content_catalogue.js` refuses the offer button's text anywhere
  outside `shared/copy.js`, comments included, so comments say "page-state
  scan".
  `extension/tests/smoke_state_scan.js` pins the pure half and
  `extension/tests/smoke_state_scan_browser.js` drives an unpacked extension
  over `extension/tests/fixtures/page-states.html`.
- **The 200% text scan** (1.4.4, `q-p3-resize-200`). `shared/text-resize-scan.js`
  (`ScannerTextResize`, after `reflow-scan.js` in `CONTENT_FILES`, the
  worker's `importScripts` and the practice page) holds the page half and
  the diff. The worker's `scanner:scan-text-resize` route
  (`scanTextResizeView`, `textResizeScanHoldingLock`) follows the reflow
  scan: refusals before the page is touched, one hold of the scan lock,
  `scanner:text-resize-apply`, `ScannerReflowOrchestration.SETTLE_MS`,
  `scanner:text-resize-measure`, `runScanPipeline` under the fixed
  `TEXT_RESIZE_LABEL`, then `scanner:text-resize-restore` with the scroll
  apply returned, in a finally block. Apply marks each HTML element with
  `data-a11y-scanner-text-size` (its computed px) and adds one
  `__a11y-scanner-text-resize-style` sheet to the document and each open
  shadow root; the content script holds the 100% read between apply and
  measure. The `scanner-text-resize` pseudo-rule is raised on a clean read
  too, as one `html` node, and takes every sentence from the worker's
  `textResizeWords` (`scan.textResize.*`). Its screenshot is captured
  during the run like the reflow check's, and the panel's
  `isReflowStateFinding` and the worker's `isViewStateFinding` treat both
  labels as views with no capture control afterwards. Blind spots:
  closed shadow roots, frames and canvases (counted), text whose size an
  inline `!important` pins (counted as not compared), images of text and
  form field values. The panel's guided block is the `GUIDED_VIEW_SCANS`
  table beside the reflow scan's. `extension/tests/smoke_text_resize_browser.js`
  drives apply, measure and restore on `tests/fixtures/text-resize.html`.
- **Byte-identical mirrors**: the modules listed in `SHARED_MODULES` in
  `tools/sync-mirrors.js` mirror the files in `app/` exactly under `shared/`, as
  `vendor/wcag-sources.js` mirrors the root snapshot. Read that list
  rather than any enumerated copy of it; among them are the question bank,
  the question pack composition, the tutorial's chapter walk, the report
  prose, the AI client, its model catalogue and writing style with the
  built-in example texts, the shared picker markup, the Testing coach pass
  with its exceptions list and WCAG sources retrieval, and the signed-pack
  verifier. `node tools/sync-mirrors.js` copies each `app/` file over its
  mirror, and `node tools/sync-mirrors.js --check` names any mirror that
  differs; `extension/tests/smoke_question_bank_sync.js` and the
  cross-product contract smoke read the same list and fail on drift.
- **Signed organisation packs**: Settings › My setup's import takes a
  `fettle-signed-bundle` too. `shared/organisation-pack.js` opens it
  through the mirrored verifier and checks the layers the Scanner uses;
  the record lives under the `organisationPack` storage key, whose
  question packs the panel and the worker pass to `applyPackSources` in
  place of `questionPack`, whose AI settings
  `ScannerAiScanner.organisationInForce` uses only where managed policy
  sets none, and whose profile's assistive technologies, kept only where
  the question bank's `ASSISTIVE_TECHNOLOGIES` names them, set where the
  Guided matrix starts (`ScannerGuided.applyPackAssistiveTechnologies`,
  run by the panel and by the worker's session read, each storing the
  matrix at once).
  The Workbench makes signed packs in **Report setup** and **Settings › Team**.
  The Scanner and Workbench open packs through the same `workbench-pack-trust.js`.
  The publisher's website is authoritative when it answers. When it cannot
  be reached, or has no key file and never had one, the Scanner can use
  the key file beside the pack or one the auditor chooses. A key file missing
  from a website that once had it is refused. On first use
  of a supplied key, the pack card asks the auditor to compare the full
  24-character check code with the publisher's message.
  The Scanner keeps the full key per publisher in its own extension storage
  under `a11yPackKeys`, in the same write as the accepted pack. A later pack
  using that key skips the check code, and asks first when the website could
  not be read. A different key for that publisher
  is refused, including one listed on the website. What the website says about
  its keys is saved before anything is asked (`savePackKeys`), so a withdrawn
  key stays refused on every route until the website lists it again. Removing
  the pack in use (`forgetPack`), or importing a plain question pack in its
  place, forgets the confirmed keys and keeps that history, so a publisher's
  new key can then be accepted. A different publisher
  needs approval before its pack replaces the one in use. Settings files
  and audit exports leave out the remembered keys.
- **Packs from a chosen folder**: Settings › My setup also takes the
  organisation's folder, chosen once with `showDirectoryPicker` (read
  mode). `shared/workbench-pack-folder.js` (byte-identical mirror of the
  root module) reads it: top level only, `*.json` only, at most 200 files,
  none over 20 MB, no network request, and it never verifies a signature.
  `check(handle, installed)` resolves to `offer`, `current`, `empty`,
  `other-signer`, `mixed-signers`, `needs-permission` or `unreadable`; an
  offer is a higher revision from the publisher in use, unverified. The
  handle lives in the IndexedDB database `fettleScannerPackFolder`,
  because extension storage cannot hold one. After a browser restart the
  read permission is `prompt` and `requestPermission` works only inside a
  click, so nothing asks by itself: the card shows "Action needed" with
  "Allow folder access". The check runs at panel start and when the page
  opens, and the Settings button and My setup row carry a mark for
  `offer` and `needs-permission` only. "Apply revision N" runs the file's
  text and any adjacent `auditpad-keys.json` through the same
  `organisation-pack.js` path as the hand import,
  passing source `folder` (`TeamBundle.SOURCES`; the hand import is
  `file`); only then is the signer named. Remove pack also forgets the
  handle. Where the folder picker exists (Chrome and Edge), the hand
  import sits under the closed "Import a pack file instead" disclosure.
  Other open panels follow when the pack in use changes. Not exercised by
  automation: the picker and the browser's permission prompt.
- **Question packs compose here too**: `ScannerGuided.applyPackSources`
  (`shared/guided.js`) is the single seam — it resolves the two sources
  (the pack imported in panel settings, held in the `questionPack`
  storage key, and any documents the session carried in from a Workbench
  audit JSON, which own their layer) and swaps the guided logic's active
  bank through `applyQuestionPacks`. The worker and panel both apply on
  session access. See `docs/QUESTION_PACKS.md`, "Scanner composition"
  and "Loading a pack in the Scanner".
- **Normalisation layer is the heart of the wrapper**
  (`shared/normalise.js`): every axe result converts immediately into
  the Scanner's own finding shape — WCAG criteria from tags filtered to
  the shared catalogue (`shared/wcag.js`), page, element list,
  representative screenshot, UI-only severity, curated description,
  browser and engine tags. Everything downstream hangs off this shape.
  Each occurrence may carry `announced` (`role`, `name`), the role and
  accessible name the content script reads with the engine after `axe.run`
  (`annotateAnnouncedNodes` in `content/content-script.js`) for the first 25
  nodes of each rule, in the top document, same-origin frames and open shadow
  roots. A table, grid, row group, row, list or list item takes its name from
  `ScannerHelpers.structuralName`, the rule the element inspector uses
  (`announcedName`). The panel's affected-elements rows lead with it through
  `ScannerHelpers.announcedLine` and keep the selector and markup in a closed
  disclosure; an occurrence without it renders the selector and markup alone.
  It stays out of the fingerprint and the id, and the export clones it.
  Findings from the Scanner's own detectors, which run outside the engine,
  carry none.
- **Screenshots**: `captureVisibleTab` + scroll-into-view + crop, with
  the content script drawing the highlight box and a Scanner-rendered
  annotation card (description + compact tag strip; the strip is a
  per-capture toggle, default on). The box and the card follow the
  auditor's annotation settings (see Annotation settings); the rest of an
  injected surface takes its colours from `shared/palette.js`. A kept screenshot taken under a page view
  records the view beside the image (see Page views); the panel shows it as
  a caption under the image and on the end of its alt text.
- **Annotation settings.** `panelSettings.annotationStyle` (colour, custom
  hex, thickness, line) and `panelSettings.annotationCard` (position,
  detail, scheme, accent, chips) set how every drawn mark and card looks.
  `ScannerPalette.annotationStyle(settings)` is the one resolver: it runs
  both through their normalisers, gives the box colour (`hex`), the text
  colour that sits on it (`onColour`, the dark band or white, whichever
  contrasts more) and the card's colours, and with nothing stored
  reproduces the palette's default look exactly. Every box, the default
  included, carries a dark outer band (`HIGHLIGHT_BAND`) as a 2 px outline,
  so one side of it holds 3:1 on any solid background; `annotationBoxStyles`
  in `shared/helpers.js` builds the box, and the highlight colour reaches
  every mark the Scanner draws. A card's chips come from
  `ScannerPalette.annotationChipTexts`, which keeps each tag by its source
  (criterion, best practice, rule, element, page, tool, date), never by its
  text. One builder, `ScannerHelpers.annotationCardNode`, makes the card for
  the capture overlay, for `drawAnnotationCard`'s pinned card and for the
  panel's preview. Marks that follow page elements share
  `ScannerHelpers.createOverlayAnchors`, whose `MutationObserver` ignores
  changes to the Scanner's own marks. The worker sends
  `scanner:annotation-style` to every frame of every tab when either key
  changes in `storage.onChanged`, and a content script that starts fresh
  asks for the current look with `scanner:annotation-style-get`.
- **Staged overlays.** Manual capture (`stageFindingOverlay`) draws the box
  and card with `staged: true` and leaves them on the page for the auditor's
  own screenshot tool, following the element through scrolling and resizing.
  A capture that reads pixels hides the staged overlay with `opacity: 0`
  and shows it again afterwards, with a watchdog that shows it if the
  reveal never comes; `clearScannerOverlays(tabId, keepStaged)` leaves it
  on the page only when `keepStaged` is true, so a scan clears it. Clear
  page overlay (`scanner:clear-page-overlay`) and the `clear-page-overlay`
  command, which has no suggested key, both go through the worker's
  `clearPageOverlay`; after the command the worker sends
  `scanner:page-overlay-cleared` so an open panel updates. A changed
  annotation style redraws the staged overlay in place. Known limits: a
  staged overlay inside a frame does not follow scrolling within that frame;
  helper marks other than the tab-stop badges and path take a changed style
  on their next draw.
- **Settings and walkthrough forms.** `shared/settings-cards.js` opens one
  Settings card at a time and indexes controls for search. The AI card's
  text model sits with the service and key. Advanced reveals each
  feature’s details and model choice.
  `shared/panel-status.js` draws the same dismissible failure banner in
  Settings and the rest of the panel. The Log something menu uses
  `ScannerPalette.keyCap` to show the live problem binding.
- **Finding draft and sample page lists.** The worker saves
  `session.problemDraft` before acknowledging capture, and an area retake
  updates only the draft's picture and view. Session merge keeps concurrent
  description and criterion edits. Saving the finding clears its draft in
  the same session write. `session.parked` holds older observations until
  written up or deleted. `guided.peopleContent` travels as the optional
  `peopleContent` field with page scope mapped to export sample IDs. Add
  several pages uses the mirrored Workbench page list reader on demand.
- **Reading settings in the panel.** `panelSettings.readingSettings` holds
  the font, text size (100% to 400%), spacing and Reduce motion, normalised
  by `shared/reading-settings.js`, a byte-identical mirror of the `app/`
  module. `sidepanel/boot.js` applies them before first paint as
  `data-reading-*` attributes on the root element, with the module loaded as
  the script after it. Media queries measure rem at the browser's own text
  size, so `boot.js` also sets `data-reading-max` and
  `data-reading-max-height` from the `--reading-width-breakpoints` and
  `--reading-height-breakpoints` tokens, and the stylesheet's narrow and
  short rules repeat under those attributes. While the panel's root font
  size is 28px or more (175% of 16px, from the panel's Text size, the
  browser's own font size or both), `boot.js` sets `data-reading-large` on
  the root. At every size Find, Settings and More are icon buttons whose
  `.icon-tip` holds the name, and Page view, Theme, Open in a window and
  Clear page overlay sit behind More. The settings change the panel
  only, never the page under test or any surface injected into it.
  `shared/settings-file.js` lists `annotationStyle`, `annotationCard` and
  `readingSettings` in `EXPORTABLE`, so they travel in the settings file.
- **The Scanner itself must be as accessible as it can possibly be** —
  a founding principle and a release blocker in every phase: token-based
  colours, light/dark, one focus ring for focus only (the panel uses the
  Workbench's yellow and black ring; surfaces injected into a page
  under test keep the yellow ring from `shared/palette.js`, which stays
  visible on any site's brand colour), AA
  contrast (higher where cheap), 16px minimum text, full keyboard
  operability, screen-reader-tested flows, quiet/AT-safe modes
  respected, British English throughout.
- **Testing**: focused, file-based Node smokes for all pure logic,
  mirroring root `tests/js/smoke_*.js`; jsdom drives the real panel in
  `extension/tests/smoke_panel_views.js`. Discover the current smoke
  list from `extension/tests/smoke_*.js` — never hard-code a count.

## Export shape (contract with the Workbench)

`shared/export.js` is the single definition (envelope versions 1 and 2 —
version 2 adds `checklistAnswers`), carrying findings in the shape the
Workbench accepts (`section: 'p1-automated'`, mapped criteria, pages,
image), the sample-page and element-inventory payloads, the review-item
ledger, occurrence and identity ledgers, manual-check pointers, per-page
coverage, run provenance, the assistive-technology matrix,
content-authoring declarations and the composed question packs'
identity (`questionPacks`, additive). Beside each image the export already
carries it adds the optional sentence naming the page view the image was
taken under, only when there was one: `screenshotView` beside a source
finding's `screenshot`, `imageView` beside a grouped finding's, a review
item context's or a checklist answer's `image`. A picture whose finding moved
to another state on a state's removal also names the state it shows:
`screenshotStateLabel` beside the finding's picture, `imageStateLabel` in a
review item context. The version does not change.
Each manual-check pointer in `manualChecks` also carries
`sourceReviewItemIds`, the ids of the review-ledger items it groups. The
field is informational: the Workbench's import reads a pointer's rule,
description, check, questions and pages, and does not read or keep the ids.
Page states are additive in the same way. `samplePages[].states` lists
their labels and `samplePages[].stateScans` their records (`id`, `label`,
`kind`, `origin`, `trigger`, `openWith`, `scannedAt`, `violationCount`,
`needsReviewCount`, `sharedInstanceCount`, and `alsoOnPage`, one reference
for each instance the state shows that another holder already carries).
Findings, source findings, occurrences and review contexts carry `stateId`
beside `stateLabel`, and a manual-check pointer carries `pageStates`
(`pageId`, `stateId`, `stateLabel`). The Workbench merges on the label and
uses the id only to recognise a rename. An occurrence that arrives under
another named state of the same page, with the same rule and element, has
moved: it keeps its stored evidence, stays with the finding that holds it
where all of that finding's evidence moves, and otherwise joins or starts a
finding under the new label. Any other change of identity is refused as a
conflict. Hints and unscanned states are never exported.
`validateScannerExport` checks the
envelope on both routes: the bridge refuses to send an envelope that fails
it and the panel's export status line says so, while the file download
proceeds and the status line reports the export as incomplete. Both
routes are smoke-covered on both sides. The format id
`accessibility-audit-scanner-export` is a compatibility identifier and
never changes. Keep field semantics identical to what the Workbench's
finding modal enforces (screenshot mandatory unless the screenshot status
is no screenshot needed, at least one criterion,
page mandatory for website audits).
