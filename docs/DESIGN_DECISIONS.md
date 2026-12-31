# Design decisions

Read [the product vision](VISION.md) for the division of work between
Auditpad Scanner and Auditpad Workbench. These rules cover the shared data
contracts and the decisions that affect contributor work.

## Scanner evidence and export

- Group automated findings across sample pages by rule, criterion set and
  page state. Keep the description in the grouping key for helper findings
  and for findings without declared source identity. Preserve each source
  finding and occurrence, including its page and state identity.
- Record clean scans as coverage. A clean scan records what the tool
  covered. The auditor still decides whether a criterion passes.
- Keep incomplete automated results advisory. Resolving a suggestion or
  failing to capture evidence does not by itself establish a failure.
- Keep axe impact in the Scanner for triage. The Workbench's report
  severity is a separate choice for the auditor.
- Keep criterion wording editable. Carry its provenance and retain the
  original observations and evidence through export and import.
- Preserve the `accessibility-audit-scanner-export` format, export versions
  1 and 2, legacy tool identity and accepted storage and identifier aliases.
  [The compatibility registry](../compatibility/registry.json) lists the
  supported identifiers.

The [Scanner export module](../extension/shared/export.js) defines the
handoff and retains the underlying evidence. The
[guided model](../extension/shared/guided.js) defines walkthrough answers
and the records that support them.

## Workbench audits and reports

- Keep Linear as the reporting workspace and Guided as a maintained
  fallback. Both use the same active checklist and audit records.
- Keep the selected audit, its backup and separately stored screenshots
  recoverable. The active audit uses `a11yAuditData`. Audit identity
  survives save and import. A retest has its
  own identity and links back to the source audit.
- Merge Scanner findings in one import and report the result. Ask before
  restoring a finding the auditor previously deleted. Keep an existing
  check answer when an incoming answer conflicts with it.
- Bring files through Open a file. Identify the format and describe the
  action before applying it. Keep setup preferences separate from audit
  evidence and credentials.
- Keep Settings searchable in both modes. Compose report versions from the
  chosen Status, Date and Number parts. Reuse the previous version when
  the report content and status are unchanged.
- Show which pages, states and processes the audit covered. Distinguish
  failures, passes, inapplicability, partial coverage and unevaluated
  criteria. Report only conclusions supported by the audit.
- Auditpad's neutral report uses thematic testing areas and the recorded
  scope and methodology. Compose Word and web output from the report
  model. Generate the accessibility statement separately from its own data.
- Use the Summary to explain the results. Use Areas to follow up for work
  that remains. Recommendations from imported findings can inform those
  actions.
- Workbench remains usable from a local copy. Generate Word documents with
  the bundled JavaScript writer. Use the template pipeline to regenerate
  the tagged template.

The [audit schema](../app/workbench-audit-schema.js) defines saved audit data.
The [method record](../app/workbench-method.js) and
[report model](../app/report-document.js) define how that data supports report
claims. See [the report generator guide](REPORT_GENERATOR.md) and
[WCAG-EM alignment](WCAG_EM_ALIGNMENT.md) for the output and methodology.

## Checklists, profiles and packs

- Compose question packs over the shared bank. Keep existing question
  identifiers and the meaning of saved answers. Put organisation policy in
  a profile or pack.
- Use neutral defaults. An organisation can supply its own profile,
  questions, writing style and report format. Keep identifying details and
  organisation material out of the public repository.
- Keep general assistive technology checks tool-neutral. Name specific
  products in the tool selector and in checks that require those products.
- Verify signed packs before applying them. Use the publisher's website
  when it can establish the key's status. An unavailable key file requires
  a trust review. A withdrawn key blocks the pack until the publisher
  lists that key again.
- Keep previews and checks separate from applying a pack. A change of
  publisher or key needs review before replacing a pack in use.
- Keep an installed pack until the auditor removes it. A host's AI
  settings may take precedence over the pack's AI settings while its
  other supported layers remain available.

See [question packs](QUESTION_PACKS.md) and [profiles](PROFILES.md).
The [shared trust module](../app/workbench-pack-trust.js) implements key
review and withdrawal handling.

## AI assistance and data

- Treat AI output as advice or draft text. The auditor decides which
  result to use. Keep provenance when an accepted draft changes the audit.
- Use the feature manifest as the limit on fields and volumes a feature
  may send. Sending image pixels needs its own consent. Disclose outgoing
  data in the interface and update the public disclosures when it changes.
- Keep keys and AI feedback out of audit files. Keep credentials scoped
  to their service. The Workbench holds its session key in session storage.
  Remembering it on the device is opt-in and uses `a11yAiKey`. The Scanner
  uses browser session storage and remembers a key only on request.
- Keep evidence-only Scanner assistance available where possible in
  AT-safe mode. Apply the same page-access guard to AI and manual tools.

The [shared AI client](../app/fettle-ai.js) holds the `AI_FEATURES` manifest.
The [privacy policy](../privacy/index.html) and
[offline capability guide](OFFLINE_CAPABILITY.md) describe what the
products send and store.

## Interface and copy

- Give each view a primary task. Keep keyboard controls reachable.
  Return focus to a useful control after dismissal and put status changes
  in a live region. Use urgent announcements only when interruption is
  warranted.
- Keep functional text at least 16 px at the default text size. For new
  buttons, provide a 44 px target. Check both themes and the colour choices
  defined in [palettes.css](../app/palettes.css).
- Keep copy in the product catalogues. Use one term per concept and
  carry a rename through the interface, documentation and related
  accessible names.
- Give failures a way forward. If saving becomes unreliable, make
  **Back up now** available beside the Workbench save status.
- Keep tutorials isolated from audit data. Workbench suspends audit
  persistence during practice. Scanner holds its practice session in
  browser session storage and disables audit export during practice.

### Interface termbase

| Concept | Form |
| --- | --- |
| Recorded accessibility problem | Finding |
| Problem logged from an automated tool | Automated finding |
| Chosen page for testing | Sample page |
| Workbench fields for the audit and its scope | Project details |
| Capture a problem in the Workbench | Log a finding |
| Jump from evidence to its check | Navigate to related check |
| Choose the level of guidance | Auditpad preset |
| Open the Workbench file import window | Open a file |
| Workbench AI settings page | AI help |
| Export selected Workbench preferences | Setup file |
| Pack verification code | Check code |
| Remove all saved audit records | Clear all data |
| Review recommendations and remaining work | Areas to follow up |
| Statement improvements heading in the Workbench | What we are doing to improve accessibility |

Use **Delete** for a stored record, **Remove** for detaching something,
and **Clear** for emptying a field or group. State the scope of destructive
actions in the confirmation.

## Shared code and deployment

- Keep the Workbench load order in [index.html](../index.html). Load shared
  contracts before `script.js`. Keep the Scanner worker and panel dependency
  order in step with the modules they use.
- Edit the `app/` copy of a mirrored module and run
  `node tools/sync-mirrors.js`. Keep the Scanner copy byte-identical.
- Keep local audits, generated documents and audit evidence out of staging.
  Follow the [artefact retention rules](ARTIFACT_RETENTION.md).
- Keep the default deployment static. See the
  [guide for IT teams](IT_ALLOW_LISTING.md) for browser policy, hosting and
  Content Security Policy.
