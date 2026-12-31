# Auditpad repository instructions

## Authority and required reading

`AGENTS.md` is the canonical contributor and agent instruction file. User instructions take precedence. For product behaviour, read `docs/VISION.md` for the product boundary, then `docs/DESIGN_DECISIONS.md` for the accepted product and design constraints. Where either conflicts with this file, this file wins.

For Scanner work, also read the technical reference in `extension/CLAUDE.md`. Follow this file and the product vision where their instructions differ from the technical reference.

## Product boundary

- Auditpad Scanner is the primary testing and structured-evidence surface. It may produce report-ready criterion prose from explicit evidence, curated templates, and tester input.
- Auditpad Workbench is the reporting, aggregation, and final editorial surface. A complete Scanner audit should normally need only report details, summary, and areas-to-follow-up work after import.
- Keep source evidence lossless. Deduplicate presentation, not occurrences. Inability to test or edit is never automatically a page failure.
- Guided Workbench mode remains a maintained emergency fallback; do not add testing capability there unless a later approved decision changes that role.
- Anything labelled Optional Future — proposals, features, or findings recorded under that label — requires explicit user approval before implementation.

## Compatibility and data safety

- Preserve the machine format ID `accessibility-audit-scanner-export`, Scanner export versions 1 and 2, accepted legacy tool identity, existing `a11y*` storage keys, legacy migration aliases, and Workbench numeric finding IDs. Use `compatibility/registry.json` for the maintained allow-list.
- Display text may use Auditpad without renaming compatibility identifiers.
- Never put identifying contacts, URLs, page content, screenshots, or local evidence into source, tests, documentation, commits, logs, fixtures, or distributions.
- Local exports, generated reports, examples, and old packages are governed by `docs/ARTIFACT_RETENTION.md`. Ignoring a path protects it from staging; it does not authorise inspection, movement, or deletion.
- Do not hand-edit `report-kit/report_template_tagged.docx`. Regenerate it through the template pipeline only after the relevant template tranche is authorised.

## Repository architecture

- Workbench is a no-build client-side application. `index.html`'s script order is the load-order contract: `question-bank.js` and the shared pure-contract modules (`workbench-*.js`, `report-*.js`, `statement-*.js`) load before `script.js`. Consult `index.html` for the current list rather than trusting any enumerated copy of it.
- Most Workbench state and functions remain inside the single `DOMContentLoaded` handler in `script.js`. Preserve that scope unless an approved modularisation tranche moves a contract deliberately.
- Scanner is a Manifest V3 extension under `extension/`. Shared browser/Node logic is UMD-style under `extension/shared/`; update worker and panel load order when adding a dependency.
- Root and Scanner copies of the modules listed in `SHARED_MODULES` in `tools/sync-mirrors.js` (mirrored under `extension/shared/`), and of `vendor/wcag-sources.js` (as `extension/vendor/wcag-sources.js`), must remain byte-identical until their ownership migration is implemented. Consult that list rather than trusting any enumerated copy of it. `node tools/sync-mirrors.js` copies root over mirror, and `node tools/sync-mirrors.js --check` names any mirror that differs. Run it, `extension/tests/smoke_question_bank_sync.js` and `tests/js/smoke_cross_product_contracts.js` after any copy changes.
- Workbench audit data uses `a11yAuditData`; Scanner session data uses existing extension storage keys. Use versioned, pure migrations for model changes.

## Editing and copy

- Agents may author user-facing text — end-user documentation, hosted pages, store copy, and interface strings in either product — under the owner's standing authorisation. Wording the owner supplies verbatim is applied verbatim and altered nowhere. Before changing any user-facing string, map every file the change touches — mirrors, copy catalogues, documentation that quotes it — and land the whole set in one tranche. Authored wording must be independent: grounded in the product and the WCAG source material, never transcribed or closely paraphrased from any organisation's internal material.
- Use British English in user-facing text. Use the full word “accessibility”, spaced en dashes, and action/error copy that states what happened and the remedy.
- A licence's official name is a proper noun and keeps its official spelling and capitals everywhere: always write “MIT License”, with a capital L and the US spelling, because that is the licence's name. Never use the name as an adjective; write “under the MIT License” or “released under the MIT License” instead. The same holds for every other licence's official name, such as SIL Open Font License, W3C Document License and Mozilla Public License 2.0. The generic noun stays British English (“a licence”, “the licence text”). Vendored upstream licence texts are copied verbatim and never edited. `tests/js/smoke_licence_names.js` pins this.
- Load and follow the `copy-guard` skill before changing interface, manifest, help, onboarding, error, report, or end-user README text. Hint, label, and aria-label text states what the user needs or what happens next, never the design rationale behind the behaviour — “because”, “so that”, and “never silently” explanations belong in documentation. `tests/js/smoke_user_copy_style.js` pins this.
- Keep organisation policy, workflow preference, usability advice, and WCAG requirements distinguishable. Do not hard-code an organisation into neutral product defaults.
- Preserve unrelated work in a dirty tree. Use scoped staging; never use broad staging commands when local evidence may exist.

## Verification

- Write a new test only when it guards a reported bug in logic code, non-trivial pure logic, money, data loss or security. Where an existing smoke has a table of cases, add the new case there. Prove every other change by running it and showing the evidence: the command and its output, a script's trace or a render. Existing tests are a contract: never weaken, skip or delete one, and change what one asserts only with the owner's approval. Every standalone JavaScript smoke must exit explicitly because Workbench auto-save timers can keep Node alive.
- Run affected smokes directly with Node or Python and record each exit code. Discover current JavaScript smokes under `tests/js/` and `extension/tests/`. Include any relevant smokes supplied by the configured overlay.
- `tests/run_all.js` is convenient in unrestricted environments, but its child processes may be blocked in a restricted sandbox. A runner failure is not a product failure until the same smoke fails directly.
- Smokes in the `browser` lane of `tests/run_all.js` need a local Chromium-family browser. Final Scanner acceptance needs an unpacked extension in a temporary Chromium profile.
- Report work requires direct Python structural smokes. Final DOCX acceptance also requires a successful visual render using LibreOffice or working Word-to-PDF automation.
- Use temporary directories for package, template, report, browser-profile, and rendering checks. Verify exact paths before cleanup.
- No test pins wording. A test never compares interface text, a hint, an error message or a sentence in a document with a literal string. Wording is settled by the standing rules, the copy catalogues and the termbase in `docs/DESIGN_DECISIONS.md`, and is checked by reading it. A test that must find a message to prove behaviour reads it from the copy catalogue by key, so rewording never breaks it. A check of one writing rule across all copy, such as `tests/js/smoke_user_copy_style.js`, is not a wording pin.
- Assert behaviour before source text. An assertion that reads product source — a regex over a script, a stylesheet or a page — must name in a comment the behaviour it cannot observe directly, and must be robust to reformatting and to renaming: read a rule or a function body through `tests/js/helpers/source-text.js` rather than pinning indentation, and never pin a value a design decision is free to change.

Commit coherent validated tranches unless the user says not to commit. Never stage ignored local exports.
