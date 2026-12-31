# Question packs

The shared question bank is single-authored and identical for every
adopter. A question pack lets an adopting organisation reshape the
question set for its own workflow – adding, removing or rewording
questions – without editing the bank, and without any pack being able to
hide the consequences: customisation is unrestricted, honesty is not.

## Layer documents

A pack is a JSON document declaring one layer. Packs compose in a fixed
order over the bank, most specific last, at most one document per layer:

1. the shared question bank (always present);
2. `organisation` – the adopting organisation's question set;
3. `audit` – changes for one audit.

Each document follows `schemas/fettle-question-pack-v1.schema.json`:

```json
{
	"schema": "fettle-question-pack",
	"schemaVersion": 1,
	"layer": "organisation",
	"id": "example-organisation",
	"version": 2,
	"description": "Who authored this pack and which published source its checks come from.",
	"operations": [
		{ "op": "remove", "questionId": "q-p3-android-zoom" },
		{ "op": "reword", "questionId": "q-p2-visible-labels",
		  "text": "Does every field carry a visible label, in the staff-facing forms as well?" },
		{ "op": "add", "section": "p5-compliance", "after": "q-p5-help-section",
		  "question": {
			"id": "qx-exampleorg-plain-language",
			"text": "Is the page free of unexplained jargon?",
			"shortName": "Unexplained jargon",
			"tip": "Check against the house style guide.",
			"failOn": "no",
			"criteria": ["3.1.2"],
			"passText": "The pages tested used plain language throughout."
		  } }
	]
}
```

- **add** supplies a complete question: text, optional tip, heading and
  short name (see "Short names" below), `failOn`, optional flags (`isNaAllowed`, `allowImage`,
  `screenshotRequired`, `allowBrowserImpact`,
  `needsBrowserConsistencyCheck`), an optional `reportPrompt`,
  `relevantElements`, `structuredDetails` and `conditionalInput`, an
  optional mapping to WCAG 2.2 AA catalogue criteria, and optional pass
  prose for the report (the generic report-prose fallback covers its
  absence). An added id is namespaced `qx-<organisation>-<name>`, or is
  the `q-p<n>-<name>` id of a check the shared bank once carried, so a
  moved check keeps the id an organisation's stored answers are keyed
  by. Composition refuses an addition whose id the bank, or a pack
  underneath, still holds.

  `description` is optional document metadata carrying the pack's
  provenance. No operation reads it; it is there so an adopter can cite
  where the pack's checks come from.
- **remove** hides a bank question (or sub-question) everywhere the
  composed set is read. The bank keeps its mapping; the effective
  mapping loses the question, so a criterion left without a question
  re-surfaces in the statement's not-assessed note.
- **reword** overrides display text (`text`, `tip`, `heading`,
  `shortName`) by id while keeping the id, mapping, authority and stored
  answers stable.

### Short names

`shortName` is a few words naming a check where the full question is
too long to read – the Scanner's "Save to …" button and the status line
when an answer is recorded at another check. An added question may carry
one, and a reword may set one on any question, including a bank check
(replacing the bank's own) or a sub-question. A reword that changes a
check's `text` without giving a `shortName` drops the check's existing
short name, so the name is derived from the new question. A short name
must be at most eight words, on one line, separated by single spaces
with none at either end, at most 60 characters, and plain wording with
no `<` or `>`; anything else refuses the document. A check without one keeps the name the Scanner
derives from its question (`ScannerGuided.shortCheckName`): the question
up to its first clause, shortened at a word past eight words. Every check
in the shared bank carries an authored short name, and each would pass
the same rules.

Operations cannot touch the workflow surfaces (the automated finding
logger, the summary and follow-up steps), additions are refused in
sections that carry only workflow surfaces (a question there would never
appear in a guided audit), and an added question may claim
`organisation-policy` (the default), `usability-guidance` or
`workflow-preference` authority – never normative WCAG or jurisdictional
practice.

## Guided mode

The composed checklist order drives guided placement: an added question
appears beside its checklist neighbours in whichever guided container
hosts them – a scan cluster (visual, keyboard, forms, assistive
technology) or a stage question entry. An addition without a position
follows its section's last question; one whose anchor a later layer
removed lands where the anchor used to be; and a section whose bank
questions were all removed still reaches the guided flow through the
stage that hosted it. Removals leave every guided structure, and a
stored guided position past the end of a shrunken flow clamps to the
last step.

## Loading packs

The host page supplies documents before `script.js` loads, exactly as it
supplies profile documents (see `PROFILES.md`):

```html
<script>
	window.FettleQuestionPackDocuments = [organisationPack, auditPack];
</script>
```

`index.html` keeps an optional slot for that include: a commented-out
`<script src="organisation-config.js"></script>` line after the shared
modules and before `script.js`. A deployment puts its own
`organisation-config.js` beside `index.html`, sets the pack and profile
globals there, and removes the comment markers. The repository ships no
such file, so the standard bank runs until one is supplied.

An organisation can also hand its packs to staff inside a signed
Auditpad pack, which they open with **Tools › Open a file**, by hand
or, in Chrome and Edge, from a folder they choose once (see "Applying
from a chosen folder" in `PROFILES.md`).
The pack stays in use in every tab of that browser until they choose
**Remove this Auditpad pack** (see "Signed Auditpad packs" in `PROFILES.md`). Its
question packs are checked by the same composition before it is
applied, and a pack that does not compose is refused with the problem
named. The same page also takes a plain question pack, which it applies
to the tab as the pack editor's **Apply to this session** does.

Every document is validated whole. If any document is invalid – wrong
shape, unknown target question, id collision, forbidden authority – the
Workbench refuses to start and says why on the page: an invalid pack
must never silently fall back to a question set that claims to be the
organisation's.

A pack changes wording, never markup. Every field an auditor reads –
a question's `text`, `tip`, `heading` and `shortName`, a `structuredDetails` entry's
`text`, a `conditionalInput` label – must be plain wording with no `<`
or `>`, and a document carrying either is refused. The renderers escape
what they insert as well, so a pack file altered in transit cannot run
anything in the Workbench.

## Honesty guarantees

- **Coverage gaps are loud.** Removing the last question mapped to a
  criterion re-populates the statement derivation's
  `notAssessedCriteria`, and the statement's coverage note returns by
  itself.
- **Answers survive.** Stored answers are keyed by question id; removing
  a question keeps its recorded answer invisibly, and it returns if the
  pack changes. Imports carrying answers to unknown ids keep them whole
  and say so in the import message.
- **Provenance names the pack.** Exports record each composed pack's
  layer, id, version and operation count beside the content profile,
  plus the removed, added and reworded question ids and the full pack
  documents – exactly what the Scanner's import consumes. The record is
  regenerated at each export and removed on import.
- **The shared-bank contract holds.** Packs compose at load in
  `workbench-question-pack.js`; the bank files are never edited and the
  Workbench and Scanner copies stay byte-identical.

## Criterion coverage view

The Criterion coverage panel shows one row per WCAG criterion under
the active question set. It also lists practice checks. A pack’s added
links count towards both passing and failing. Removing a check removes
its links. If a pack removes the last check, the row shows “Not assessed”
unless a finding identifies a failure.

`FettleStatementData.deriveCoverage` uses the shared question bank.
Some checks can establish only a failure or only a pass. Others flag
an answer for review or give context. For example, poor contrast in
error messages can fail 1.4.3. Good contrast there cannot establish that
all text meets 1.4.3.

“Needs your decision” names the checks to review. It also marks criteria
that still need judgement after all linked checks are complete. The
standard bank has no check for 1.4.13, so it needs a decision from the
start. The final review lists these criteria before export.

## Scanner composition

The Scanner composes the same packs the Workbench composes, from two
sources: a pack imported in the panel's settings (see "Loading a pack in
the Scanner" below), and the pack layer documents an audit carries inside
the Workbench export (`questionPacks.documents`), which reach Scanner
session storage through "Import pages from audit JSON". Both meet at one
seam, `ScannerGuided.applyPackSources` – an audit's own documents own
their layer, and the imported pack supplies the layers that audit does
not. The composition module itself is shared: `workbench-question-pack.js` is
mirrored byte-identically at
`extension/shared/workbench-question-pack.js` (like the question bank;
the sync smoke fails on drift), with the criterion catalogue resolved
from `wcag.js` on the Scanner side. `ScannerGuided.applyQuestionPacks`
swaps the guided logic's active bank and rebuilds its question index –
removed checks leave the guided plan, added checks join it beside their
checklist neighbours, rewording shows the organisation's voice, and
answers to added checks export in `checklistAnswers`. Documents are
validated before they are stored; an invalid set refuses loudly, is
never stored, and the guided view says the standard set is running.

When packs are composed, the guided view shows a calm applied note
naming the pack. The interim warning remains for older exports that
carry the pack summary without documents: the guided audit warns which
checks the organisation's pack removed, each removed check's card says
leave it unanswered, and the import message counts organisation-added
checks the Scanner cannot show. A Workbench export without packs is
authoritative the other way: it clears a stale summary and restores the
standard flow.

## Loading a question pack in the Scanner

The Scanner cannot read a remote configuration, so a team's own wording
reaches the extension as a file. In the panel, open Settings ›
My setup and choose the question pack JSON file –
the same document format described above, for example
`docs/question-packs/example-organisation.json`. The panel composes the
document before storing anything: an invalid document is refused with
every validation error shown, and nothing is stored. Once stored, the
block names the pack and version, counts its operations and names any
tools the pack sets aside, with "See in Find" opening Find at them. The
guided audit and checklist run the composed question set. With a pack
loaded, the import button reads "Replace pack".

The document is kept in the browser profile's extension storage under
the `questionPack` key. It is local to that browser profile: it does not
travel with an audit session, it is not synced between machines, and
every auditor who needs the pack imports the same file. "Remove
pack" clears the key, and the Scanner returns to the shipped
question set; it also forgets a chosen pack folder (see below).

The same import takes the organisation's signed pack (a
`fettle-signed-bundle` file). The panel checks it with the Workbench's own
verifier, mirrored as `extension/shared/workbench-team-bundle.js`: the
signature, the key the publisher's `/.well-known/auditpad-keys.json` lists
(or a key file the auditor chooses when that file cannot be fetched), the
revoked keys and the publisher. Its question packs must compose against
the Scanner's question set and its organisation AI settings must pass the
validator managed policy uses, or nothing is stored. The pack is kept
under the `organisationPack` key in place of `questionPack`; the card
names the pack, its revision and who signed it. A revision that is not
higher than the one in use from the same publisher loads only once the
person agrees on the page, with Cancel focused, and the confirmation then
opens with both revisions. A pack checked against a key file the person
chose asks the same way before it sets an AI service, and its confirmation
names the key id to check with the publisher. The pack's AI settings apply only
where no managed policy sets one. From its profile layers the Scanner
takes only the assistive technologies, which set where the Guided matrix
starts; a name outside the question bank's list is dropped. Its writing
styles, report formats and Word template stay with the Workbench. `extension/shared/organisation-pack.js` holds the checks;
`extension/tests/smoke_organisation_pack.js` and
`extension/tests/smoke_panel_organisation_pack.js` cover them.

A signed Auditpad pack can instead come from a folder the auditor
chooses once under Settings › My setup. At each start, and when that
page opens, the panel looks in the folder and offers a revision higher
than the one in use from the same publisher (for example, revision 5); a mark on the Settings button and on
the My setup card tells the auditor an offer waits. Applying runs the
pack through the same checks as the import above, and the confirmation
names who signed it. The panel keeps the folder's handle in a small
IndexedDB database of its own, `fettleScannerPackFolder`, because
extension storage cannot hold a folder handle; other open panels follow
when the pack in use changes. "Remove this Auditpad pack" also forgets the folder. Where
the key file cannot be fetched, because the organisation hands it out
instead of publishing it, choose it when the Scanner asks for the key file.
`extension/shared/workbench-pack-folder.js` holds the folder logic, shared
byte for byte with the Workbench (see "Applying from a chosen folder" in
`PROFILES.md`).

The pack is validated again at every load. If a stored pack stops
composing – a Scanner update changed a question id the pack targets, for
example – the panel names the pack and the failing operation in the
guided view and in Settings, and asks for the pack to be removed or
re-imported; the standard question set runs meanwhile.

For handoffs, the Scanner export records the composed packs' layer, id,
version and operation count in an additive `questionPacks` field. On
merge-import the Workbench keeps an answer to a question it does not
hold – a check the pack added, or one a pack here removed – whole under
its question id, with its report wording and pages, and counts it apart
from invalid answers. The import message names each pack in
`questionPacks` that this Workbench has not composed at the same
version, and points to Settings › Team. Open a pack that includes the
missing checks and the kept
answers then appear on their checks. They travel with the audit through
save, export and re-import meanwhile. Only an answer whose id no
question set can hold (neither a `q-p<n>-…` nor a `qx-…` id) or whose
value is not an answer is dropped. Reworded checks keep their ids, so
their answers import as usual, under this Workbench's wording.

## Onboarding kit and the in-app editor

Question packs are made with **Edit a question pack** under **Settings ›
Team › More Auditpad pack tools**, or from a checklist file dropped on **Report setup** in the
Tools menu, or by hand from the kit in `docs/question-packs/`:

- `organisation-pack-template.json` – the minimal valid document an
  organisation copies and edits;
- `example-organisation.json` – a worked example using all three
  operations: policy removals, a reword in the organisation's voice, an
  unmapped practice check and a criterion-mapped addition.

The organisation-policy checks that left the neutral default – browser
spellcheck, browser font and colour customisation, Windows Magnifier at
500%, the ZoomText pair, the four Read&Write checks and the granular iOS
and Android setting checks – belong in an organisation's own
`organisation`-layer pack. A pack that restores one under its original
id, with the evidence surfaces it was authored with, keeps answers
already recorded against it bound, and every report format anchors those
ids.

One pack ships ready to use:

- `readability-bda.json` (`audit` layer) – the five typography checks
  (minimum body size, no serif body text, no italicised body text, no
  continuous capitals, no underlined non-link text), cited to the
  British Dyslexia Association Dyslexia Style Guide and recorded as
  advisory guidance rather than WCAG conformance.

At most one document composes per layer. An organisation that runs its
own `organisation` pack and wants the readability checks on every audit
copies the readability pack's operations into its own document rather
than loading both at that layer; loaded as shipped, the two occupy one
layer each and compose side by side.

Two consequences of pack placement are worth knowing before you adopt
one. An added question joins the guided cluster that hosts its checklist
neighbour, so a pack cannot yet declare a cluster of its own – the
restored Read&Write checks ride the voice-control cluster's toggle. And
the Word report renders a pack-added check only where the shared report
contract anchors its id: the checks the readability pack restores, and
those an Auditpad pack restores under their original ids, are
anchored, so they still report; a pack's own `qx-` checks stay
checklist-only, as the criterion coverage view and the accessibility
statement already do for them. Each Word report format anchors its own
set: both shipped formats anchor the ids the readability pack and an
Auditpad pack restore,
so a pack-composed audit reports them whichever format it generates
(see `docs/REPORT_GENERATOR.md`).

Validate a pack (or an organisation + audit pair) before shipping it:

```
node tools/validate-question-pack.js docs/question-packs/example-organisation.json
```

The command runs the same whole-document validation and composition the
Workbench runs at boot, describes the pack's effect on the question set,
and previews the coverage consequences – naming any WCAG criterion the
composed set leaves not assessed. An invalid pack prints every error and
exits non-zero.

The Workbench also carries an in-app editor over the same format
(**Settings › Team › More Auditpad pack tools › Edit a question pack**, built on `workbench-pack-editor.js`):
it loads an existing pack file or starts fresh, builds operations
against the live question bank with pickers rather than hand-typed ids
(an added or reworded question can take a short name there too),
validates continuously through the same composition module the products
run, previews the effect and the coverage consequences, and downloads
the pack JSON.

"Apply to this session" runs the draft in the tab you are in: the same
validation has to pass, the composed document is written to
`sessionStorage['fettleQuestionPackDocuments']` – the seam a team
deployment seeds – and the page reloads with the pack in force. It
lasts that tab and nothing more; a draft the composition would refuse
is not applied and the validator's errors are shown instead. Applying
replaces a signed Auditpad pack's question packs in that tab, and the
export then names no signed pack. For a pack
that must load for every audit, the downloaded JSON file is still the
source of truth, supplied by the host page at load as described above.

## Verification

`tests/js/smoke_question_packs.js` covers document validation, the three
operations, layering, the honesty rules and schema consistency, including
the restored-bank-id form, the evidence-shape fields an addition may
carry, the optional provenance description and the short name rules;
`tests/js/smoke_question_pack_kit.js` covers the shipped template, the
worked example and the readability pack – that each still composes over
the live bank, that the restored checks keep their evidence surfaces,
and that the worked example and the readability pack occupy one layer
each;
`tests/js/smoke_question_pack_boot.js` proves packs reach the running
interface, the export provenance and the statement's honesty machinery,
and that an invalid pack blocks start-up.
`extension/tests/smoke_question_pack_summary.js` covers the Scanner's
summary extraction and resolution;
`extension/tests/smoke_scanner_pack_composition.js` covers full Scanner
composition (plan, placement, rewording, short names, export, refusal,
restoration);
`extension/tests/smoke_scanner_pack_import.js` covers the pack imported
in the panel – its storage key, the two composition sources and their
precedence, the loud refusal, and the export's pack identity;
`extension/tests/smoke_question_bank_sync.js` pins the byte-identical
module mirror and catalogue agreement; and `extension/tests/
smoke_panel_views.js` proves the composed note, the interim warning, the
per-card flag and the settings import/remove round trip in the running
panel. `tests/js/smoke_coverage_view.js` covers the coverage
derivation and panel; `tests/js/smoke_question_pack_kit.js` keeps
the template, the worked example and the validation command honest
against the live bank; and `tests/js/smoke_pack_editor.js` proves the
editor's draft round-trip and the modal building, validating and
downloading a pack the products accept, and applying a valid draft to
the current session while an invalid one is refused and written
nowhere.
