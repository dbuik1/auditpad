# Profiles

The Workbench ships with neutral defaults. An adopting organisation can
layer its own policy over them with profile documents – without editing
the source, and without any profile being able to weaken a WCAG
requirement, an audit-file compatibility identifier or the audit schema.

## Layer documents

A profile is one or more JSON documents, each declaring one layer. Layers
compose in a fixed order, most specific last:

1. built-in neutral defaults (always present);
2. `jurisdiction` – for example a national regulatory practice;
3. `organisation` – the adopting organisation's policy;
4. `audit` – overrides for one audit.

Each document follows `schemas/fettle-profile-v1.schema.json`:

```json
{
	"schema": "fettle-profile",
	"schemaVersion": 1,
	"layer": "organisation",
	"id": "example-org",
	"values": {
		"assistiveTechnologies": ["JAWS", "Dragon"],
		"accessibilityStatementReviewMonths": 6
	}
}
```

The settable values – assistive technologies, platforms, the
alternative-format contact policy, accessibility-statement policy,
reusable accessibility-statement wording, the statement sections an
organisation adds beyond the model, reusable report-summary sentences,
text and magnification floors, the accent colours, which report dates
appear and how precise they are (`reportDates`), and the Word report
format – are the typed set defined in `question-bank.js`
(`PROFILE_VALUE_DEFINITIONS`). A document naming any other value is
rejected whole.

## Report and statement dates

Set `reportDates` in Settings › Version and dates or in Report setup.
The choices travel with saved setups and Auditpad packs.

| Key | `show` options | Default |
| --- | --- | --- |
| `testing` | `range`, `day`, `month`, `none` | Month and year, required |
| `issued` | `day`, `month`, `none` | Month and year, optional |
| `fixes` | `day`, `month`, `quarter`, `words`, `none` | Own words, optional |

Each date has its own `required` setting. Choose `none` to leave a date
out and make it optional. For example, set
`"reportDates": {"fixes": {"show": "quarter", "required": true}}`
to ask for a quarter and year for each listed problem.

The accessibility statement stores planned fixes as `YYYY-MM-DD`,
`YYYY-MM`, `YYYY-Q1` through `YYYY-Q4`, or the words entered. A saved
date that falls outside the new format stays in the statement as recorded
until replaced. Choosing No date hides it and keeps the saved value.
Missing required dates appear in the statement's outstanding items.
The statement remains available to download.

## The report format

`reportKit` names which Word report an audit generates. One format
ships: `twelve-area`, the default, which groups its detailed findings
into the twelve test areas. An organisation's own report format is not
part of the public repository; it is supplied from the organisation's
overlay (see `docs/REPORT_GENERATOR.md`), and a page that supplies it
offers it beside the shipped one. The value sets the format each new
audit starts on – an auditor can still change it per audit in the report
details – and it is validated against the formats the Workbench actually
offers, so a profile naming a format the page does not supply is
refused with the rest of its document rather than falling back. A
deployment that supplies its own format, here `example-sections`, gives
every audit that shape with one organisation-layer document:

```json
{
	"schema": "fettle-profile",
	"schemaVersion": 1,
	"layer": "organisation",
	"id": "example-org",
	"values": { "reportKit": "example-sections" }
}
```

A profile document loads by any of the routes below, including the
hosted team edition's passphrase gate, which carries profile documents
beside the question pack.

## What the report shows

`reportPresentation` sets the choices on the Reports page in Settings. A
document lists the ones it fixes. The page shows those as set by the
organisation and the auditor can change the rest.

| Key | Values | What it sets |
| --- | --- | --- |
| `browserVersions` | `none`, `main`, `full` | How much of each browser's version prints |
| `screenReaderVersions` | `none`, `main`, `full` | The same for screen readers |
| `brailleVersions` | `none`, `main`, `full` | The same for braille displays |
| `requirePassDetail` | `true`, `false` | Whether a pass with no report detail is listed as unfinished |
| `requireFailDetail` | `true`, `false` | The same for a fail |
| `showCheckCriterion` | `true`, `false` | Whether each check prints its WCAG criterion |
| `showFindingCriterion` | `true`, `false` | Whether each finding prints the criteria it fails |

Every version is `full` and every switch is `true` until something sets
it. Audit exports carry the choices in use, so a report generated later
prints the same way.

## Statement wording

Thirteen values carry statement wording an organisation reuses across
audits: `statementOrganisationName`, `statementFeedbackContact`,
`statementEmail`, `statementPhone`, `statementTestedBy`,
`statementDisproportionateBurden`, `statementOutOfScope`,
`statementImprovements`, `statementMethodology`,
`statementOtherContact`, `statementResponseDays`,
`statementUserContent` and `statementAssurance`. Each is offered as an
explicit insert beside the matching field in the Workbench's statement
form, and reaches an audit only when the auditor clicks the insert.

The five that have no counterpart among the model statement's own
headings print inside the model's sections, never as a section of their
own:

- `statementMethodology` – how the website was tested. It prints inside
  "Preparation of this accessibility statement", after the fixed
  sentences that say when the statement was prepared and who carried
  out the test;
- `statementOtherContact` – one more way to get in touch, written as a
  single line. It prints as the last bullet of the contact list;
- `statementResponseDays` – the number of days in "We'll consider your
  request and get back to you in … days". Left empty, the statement
  keeps the model's bracketed placeholder;
- `statementUserContent` – wording about content the website's own
  users add. It prints inside "Content that's not within the scope of
  the accessibility regulations". Whether the regulations cover that
  content is the auditor's decision for each site, so the form keeps
  the field behind an optional disclosure;
- `statementAssurance` – how the website is kept accessible between
  audits. It prints after the improvements wording, and is optional in
  the same way.

### Statement layout

`statementTemplate` holds three layout choices among others, set in Report setup's
Settings. Each one left out keeps Auditpad's default:

- `criterionForm` – how each criterion is named: `named` prints
  "WCAG 2.2 1.4.3 Contrast (Minimum)" and `short` prints
  "1.4.3 – Contrast (Minimum)". The default is `named`;
- `contentPeopleAdd` – the part about content people add. `show: false`
  leaves it out. `after` names the section it follows: `nonAccessible`,
  `nonCompliance` (the default), `disproportionateBurden`, `outOfScope`,
  `improvements` or `preparation`. `wording` replaces the line for any of
  `plain`, `formatted`, `code`, `pictures`, `links`, `documents` and
  `media`, and an empty line prints nothing for that kind;
- `whenNone` – what `disproportionateBurden` and `outOfScope` print when
  the auditor answers No: `say` (the default) keeps the heading and says
  there is none, and `omit` leaves both out.

```json
"statementTemplate": {
	"criterionForm": "short",
	"contentPeopleAdd": { "after": "outOfScope" },
	"whenNone": { "disproportionateBurden": "omit" }
}
```

### Sections beyond the model statement

The model statement's own headings keep their order, and the choices in
"Statement layout" below sit inside it. Anything else a team adds sits
outside the model's own sections, and two values carry it:

- `statementCustomSections` – a list of `{"heading": …, "body": …}`
  entries. Both are plain text; a blank line in the body starts a new
  paragraph, and markup is refused;
- `statementStandardLinks` – a list of `{"label": …, "url": …}` entries
  rendering as a "Further accessibility information" list. The url must
  be `http` or `https`.

```json
"statementCustomSections": [
	{
		"heading": "Contacting us by phone or visiting us in person",
		"body": "Replace with what your organisation offers.\n\nA blank line starts a new paragraph."
	}
]
```

All three render in both HTML outputs after the model's sections and
before "Changes to this statement", inside HTML comments marking where
the model statement ends and the organisation's additions begin. Nothing
visible marks them.

Where a profile carries any of them, the Workbench's statement section
shows a notice naming the added headings, dismissible for the audit it
is shown in. Filling the model's bracketed values raises no notice.

The Word statement (**Download Word statement** in the Workbench, or
`node tools/generate-statement.js`) publishes the
model's sections only. It reads the audit export, and the export records
which profile layer set each value rather than the values themselves, so
adapted sections do not reach it. Use the HTML page or the CMS fragment
to publish an adapted statement.

## Report-summary sentences

`summaryInserts` is a list of sentences an organisation reuses in the
report summary. Each is offered beside the summary editor as an explicit
insert, and an entry the summary already holds offers nothing. Nothing
is written into a summary without a click.

```json
"summaryInserts": [
	"Replace with a sentence your reports reuse."
]
```

## Loading profiles

The host page supplies documents before `script.js` loads:

```html
<script>
	window.FettleProfileLayerDocuments = [organisationDocument, auditDocument];
</script>
```

At most one document per layer. If any document is invalid, the Workbench
refuses to start and says why on the page – an invalid policy never
silently falls back to defaults. The single-object
`window.FettleContentProfileOverrides` form remains supported as an
audit-level shortcut.

`index.html` keeps an optional slot for exactly this include: a
commented-out `<script src="organisation-config.js"></script>` line
after the shared modules and before `script.js`. A deployment puts its
own `organisation-config.js` beside `index.html`, sets the globals
there, and removes the comment markers. The slot is absent by default –
the repository ships no such file, and the neutral defaults run until
one is supplied.

## Hosted team edition

A deployment that cannot put its documents in the markup – a public
GitHub Pages site, say, where the question wording is not for general
readers – can gate them behind a passphrase instead. The hosted site
serves `team/`:

- The passphrase page fetches the encrypted bundle beside it and decrypts
  it in the browser. It checks the bundle's parameters before deriving
  the key with WebCrypto.
- The encrypted bundle holds the team's question packs, profiles,
  writing styles and report formats. Generate it with
  [the Auditpad pack tool](../tools/encrypt-team-pack.js).

The plaintext inside is one bundle envelope, so a single passphrase
opens the whole edition – the organisation's wording and its
configuration together:

```json
{
	"format": "fettle-team-bundle",
	"version": 1,
	"questionPacks": [ … ],
	"profileLayers": [ … ],
	"aiStyles": [ … ],
	"reportKits": [ … ]
}
```

`aiStyles` holds the team's documents with the `fettle-ai-style` schema.
The bundle includes this field if it contains a writing style.
The page writes the documents to `sessionStorage`
under `fettleAiStyleDocuments`, which `script.js` reads at the same seam as
`window.FettleAiStyleDocuments`, with the same precedence and the same loud
refusal.

Where neither is set, an auditor can bring the team's style document into
one browser with **Open a writing style** in Settings › AI help. The file
is checked with the same validation, refused whole if it
fails, and kept in the browser's AI settings (`a11yAiSettings`), never in
audit data or an export; **Remove** beside the style forgets it, and so does
**Remove AI settings**. A style supplied by the page or the Auditpad pack always
comes first, then the imported one, then the neutral style. The Writing help
status line names the style in force, for example "Writing style:
Institutional house style (imported in this browser)".

`reportKits` holds the team's own report formats, each a version 2
report kit document (schema `fettle-report-kit-document`) carrying the
format's content contract, its layout and its tagged Word template, and
is present only when the bundle was built with one. Give
`tools/encrypt-team-pack.js` the format's `kit.json` from the overlay
and it builds the document from the files the record names. The page
writes them to `sessionStorage` under `fettleReportKitDocuments`, which
`workbench-report-kits.js` hands to the Workbench as
`window.FettleReportKitDocuments` before the scripts that read it load,
so the team's format is offered in the report details and written by
**Generate Word report** with nothing else installed. A page that sets
`window.FettleReportKitDocuments` itself keeps its own; a stored value
that cannot be read stops the Workbench with the reason rather than
starting without the team's formats.

The Scanner has its own **Import AI writing style** and **Remove AI writing
style** in Settings › AI › Writing help, with the same check and
the same status line. Its style is kept in the Scanner's AI settings
(`aiConfig`) in that browser, apart from the Workbench's, and its check
wording and recommendation drafts follow it.

On success the page writes the pack documents to `sessionStorage` under
`fettleQuestionPackDocuments`, the profile layer documents under
`fettleProfileLayerDocuments`, and hands over to the Workbench at `../`.
Either key is cleared when the bundle carries nothing of that kind.
`script.js` reads both keys at the same seam it reads
`window.FettleQuestionPackDocuments` and
`window.FettleProfileLayerDocuments`, and the window globals win where
both are set. A stored value that is not a JSON array of documents takes
the same loud refusal an invalid pack takes.

A blob whose plaintext is a bare JSON array of pack documents – the
shape published before bundles – still opens, and its documents load as
question packs. Re-encrypting turns it into a bundle.

The passphrase is not stored anywhere. The seeded documents stay in that
tab's `sessionStorage` until the browser session ends: a browser set to
reopen its last tabs restores them with the tab, and otherwise the
passphrase is needed again.

### Profile documents on a gated deployment

A gated deployment adds its organisation-layer profile document to the
bundle, and everyone who enters the passphrase starts each audit with
its values. A profile that names a report format must name one the
Workbench offers. The hosted Workbench ships only `twelve-area`; an
organisation's own format is offered once the bundle's `reportKits`
carries it or the page sets `window.FettleReportKitDocuments`. The page
sets it in a file of its own, loaded by its own script tag before
`workbench-report-kits.js`: the modules that offer formats read it as
they load, so a value set in `organisation-config.js`, which loads after
them, is never offered. Until then, a profile naming that format stops
the Workbench at start-up, and
the message lists the formats on offer. The command below encrypts a
profile beside the team's question pack. `<team-pack>.json`, `<team-profile>.json` and
`local/<statement>.overlay.json` stand for the team's own files; a
deployment that has built a blob before finds their paths in its input manifest:

```
node tools/encrypt-team-pack.js <team-pack>.json \
	<team-profile>.json \
	--overlay local/<statement>.overlay.json
```

The same document also loads by the two ungated routes: seeded into
`sessionStorage` under `fettleProfileLayerDocuments`, or set on the page
as `window.FettleProfileLayerDocuments`.

### Statement wording that cannot be committed

A team's statement contacts are real contacts, so they cannot live in a
tracked profile document. They reach the bundle through an **overlay**:
a partial profile document, kept outside the repository, merged over the
tracked profile document it names before anything is validated.

```json
{
	"schema": "fettle-profile-overlay",
	"schemaVersion": 1,
	"layer": "organisation",
	"id": "example-organisation",
	"values": {
		"statementFeedbackContact": "…",
		"statementEmail": "…",
		"statementPhone": "…"
	}
}
```

`docs/profiles/statement-overlay-template.json` is a copyable starting
point using reserved example values only. Copy it to `local/`, which
`.gitignore` covers whole (`docs/ARTIFACT_RETENTION.md`, "Staging
protection scope"), and fill it in there.

The overlay wears its own `schema` string. It is half a document, so
every route that loads whole profiles – `window.FettleProfileLayerDocuments`,
the seeded `sessionStorage` value, and this command's own positional
arguments – refuses it. The command refuses an overlay that names no
profile document on the same command line, and prints merged value
counts only, never a value.

After the merge the bundle still carries exactly one document per layer:
the gate page, the boot seam and the Workbench are untouched by any of
this.

**The overlay is the owner's only plaintext copy of that wording.** It
is not in the repository, not in any backup the repository provides, and
not recoverable from the blob without the current passphrase. Back it up
outside the repository, beside the passphrase, and treat losing it as
equivalent to losing the passphrase.

**Every republication needs it on the command line.** Any rebuild – a
reworded question pack, a changed report kit, a passphrase rotation –
re-runs the whole command. Run it without `--overlay` and the new blob
is valid but has lost the team's statement wording, and every team
member's Workbench falls back to offering no organisation insert.

The command writes an input manifest on every successful build, recording
the input paths – paths only, no
values, each relative to the list's own folder – and refuses a later build that leaves out a recorded input
until `--drop <path>` names it. The blob itself carries an unencrypted
`inputs` list beside the ciphertext: the kind and SHA-256 digest of each
input in the same order, with no path or document id, so the committed
blob can be compared with the inputs as they stand. The gate ignores it:

```
node tools/encrypt-team-pack.js <team-pack>.json \
	<team-profile>.json --drop local/<statement>.overlay.json
```

A list kept elsewhere, such as in the private overlay checkout, is
named with `--manifest`. With no documents on the command line the build
reads its documents from that list, and the blob is written beside it:

```
node tools/encrypt-team-pack.js --manifest <path-to-input-manifest>
```

If the overlay is lost but the passphrase survives, decrypt the
published blob, lift the values back out and re-author the overlay. If
both are lost, the wording has to be written again by hand.

### Republishing the blob after a pack or profile change

The encrypted bundle holds one snapshot, so a change to the
team's question pack or profile does not reach the gate until the blob
is re-encrypted. Re-encrypt both with the command above, then commit and
deploy the new blob. The overlay has to be on that
command line too, or the rebuilt blob loses the team's statement
wording. The tool refuses a rebuild that omits the overlay when the
manifest lists it.

### Rotating the passphrase

Rotation is the same rebuild, so it needs the overlay as well as the new
passphrase. The command refuses a passphrase shorter than 20 characters.
To have it make one, run it with `--new-passphrase` alone: it prints five
groups of five random characters and exits, writing nothing. Keep the
printed passphrase somewhere safe before you go on.

```
node tools/encrypt-team-pack.js --new-passphrase
```

Then run the rebuild with `FETTLE_TEAM_PASSPHRASE` unset and type the
passphrase at the no-echo prompt, so it never reaches shell history.
Bash or zsh:

```
unset FETTLE_TEAM_PASSPHRASE
node tools/encrypt-team-pack.js <team-pack>.json \
	<team-profile>.json \
	--overlay local/<statement>.overlay.json
```

PowerShell:

```
Remove-Item Env:FETTLE_TEAM_PASSPHRASE -ErrorAction SilentlyContinue
node tools/encrypt-team-pack.js <team-pack>.json <team-profile>.json --overlay local/<statement>.overlay.json
```

`FETTLE_TEAM_PASSPHRASE` is for automation only: a script sets it from a
secret store. Never type the passphrase into a command line, even as an
environment variable, because the shell keeps it in its history.

Deploy the rebuilt bundle with the passphrase page. Every document
named on the command line goes into the same bundle. The command never
accepts the passphrase as an
argument, where it would land in shell history and in the process list.
It validates each pack and each profile layer exactly as the Workbench
does at boot and refuses to encrypt if any one of them is invalid.

### What the gate does and does not protect

The blob is public ciphertext the moment it is published. Anyone can
download it and attack it offline for as long as they like, so its
protection is exactly the strength of the passphrase and nothing else.
The command refuses a passphrase shorter than 20 characters; the one
`--new-passphrase` prints is 25 random characters, about 125 bits of
randomness. Never use a word or name a person could guess from the
organisation. Rotate it when someone leaves. Treat the
wording inside as confidential-ish, not secret: the gate keeps it out of
casual view and out of search indexes, and that is the whole of its
claim.

The gate page refuses a blob that states a weaker key derivation than
the command writes – anything but PBKDF2 with SHA-256, or fewer than
600,000 iterations – with the same message as a blob it cannot read.

The page that decrypts is served by the same site as the blob. Whoever
can change the site can change that page to capture the passphrase, or
the wording once it is unlocked, as people type and open it. The gate
protects the wording from people who can only read the site, not from
anyone who can publish to it.

`tests/js/smoke_team_gate.js` covers the round trip for both plaintext
shapes, the overlay merge and its refusals, the input manifest, the
other refusals, the published blob's parameters and the boot seam;
`tests/python/smoke_pages_site.py` proves the plaintext wording reaches
no served file.

## Signed Auditpad packs

An organisation can sign its pack and share it as a file or through a
synced folder. Colleagues can open it from **Tools › Open a file** or through
**Settings › Team**, in the published Workbench or a `file://` copy.

### The pack file

A pack is a `fettle-team-bundle` document at version 2: the documents
the team edition carries, with the publisher's web domain, a revision
number, the oldest Auditpad that can read it and a name. It may also carry
the organisation's Word template, base64-encoded, and its mapping.
Unknown fields are refused.

```json
{
	"format": "fettle-team-bundle",
	"version": 2,
	"name": "Example Organisation Auditpad pack",
	"publisher": "example.org",
	"revision": 5,
	"minFettleVersion": "0.9.0",
	"questionPacks": [],
	"profileLayers": [],
	"aiStyles": [],
	"reportKits": [],
	"wordTemplate": { "name": "house.dotx", "data": "<base64>" }
}
```

`licence`, an SPDX identifier (`CC-BY-4.0`, `OGL-UK-3.0` or `CC0-1.0`),
is for a pack offered beyond the organisation. Raise `revision` for each
new copy you hand out.

### Making and signing an Auditpad pack

Use **Share with my team** at the end of **Tools › Report setup**, or
select **Make an Auditpad pack** in **Settings › Team** with **With a team** selected.
Both open the same maker. To sign an unsigned bundle, open it with **Tools ›
Open a file** and select **Sign the Auditpad pack**. Select **Make the next Auditpad pack revision** on
the Team page to start from the pack in use.

1. For a new pack, enter its name and the organisation's website.
2. Select **Save my Auditpad pack key** or choose the private key you already hold.
   Keep it private and outside the shared folder. The Workbench keeps no copy.
3. Select **Choose a folder** or **Save it to this device**. The
   Workbench saves the signed pack and its public `auditpad-keys.json` file.
4. Copy the message for your team. Send it through a channel your colleagues
   recognise. It tells them to select **With a team** in **Settings › Team**,
   then use **Tools › Open a file › Open Auditpad pack folder**. It
   also gives the check code.

To let colleagues check the pack against your website, publish the public
key file at `/.well-known/auditpad-keys.json` on the domain the pack names.
Serve it with `Access-Control-Allow-Origin: *` so a `file://` copy can read
it. **More Auditpad pack tools › Copy web team note** gives those instructions.

The `fettle-signed-bundle` envelope holds the bundle bytes, the key ID and
an Ed25519 signature over those bytes. The Workbench validates the pack
documents and any Word template before signing.

**Rotating or revoking a key.** The key file lists every key with its
status. To rotate, create a new key, add its entry from the new
`auditpad-keys.json` to the published file as `current`, and change the old
key's `status` to `revoked` once every pack in use has been signed again.
Revoking a key stops a pack it signed from being loaded from then on. A
pack already kept in a browser is not checked again, so it carries on
working until it is replaced or removed. A lost signing key is revoked the
same way.

### Loading

Choose the signed pack with **Open a file** and select **Use this Auditpad pack**.
The Workbench checks the key file on the publisher's website first. The
request sends no cookies, sign-in, referrer or audit data. If the website
has no key file or is unreachable, the Workbench can use the paired
`auditpad-keys.json` or a key it already remembers. A key file served by the
publisher that omits or revokes the pack's key prevents the fallback.

When the Workbench first uses a supplied key, compare all 24 characters
with the check code in the publisher's message before selecting **Yes, use
this Auditpad pack**. A different key also needs review. The Workbench remembers
the confirmed public key for that publisher. It always asks before a pack
from another publisher replaces the pack in use. It also asks before
reapplying a revision or applying an older one. A pack checked against a
supplied key needs separate approval to set an AI service. Packs that need
a newer Auditpad are refused with the required version.

A pack that passes is kept in this browser until it is removed: its
documents go to the same session keys the team edition uses and to the
browser's localStorage, so every Workbench tab in that browser runs it,
and the Workbench reloads. Its Word template passes the same template
check as one chosen in the generate dialog and is kept in the same
browser store, replacing any template kept there. **Remove this Auditpad pack**, beside
the line that names the pack in use, removes its documents from every
tab, removes its template while that is still the pack's, and reloads.
The team edition's pack and a pack the pack editor applies last for
their tab and win over the kept pack there.

Exit the tutorial first. A page that supplies its own question, profile,
writing style or report kit documents through the window globals refuses
packs. A page that supplies only organisation AI settings loads the rest
of the pack and keeps its own AI settings, and the confirmation says the
pack's AI settings were not used.

You can also open a plain question pack as a setup file. The Workbench
validates it before keeping the checks in your local setup. To try changes
in one tab, use **Apply to this session** in the pack editor.

### Applying from a chosen folder

A person chooses the organisation's folder on **Settings › Team** or in
**Open a file**, with the browser's folder picker. The Workbench keeps the
choice in its IndexedDB database `a11yAudit`, under
`packFolderHandle`, beside the auto-save file's handle. At each
start, and when that page opens, the Workbench looks in the folder and, if
a revision higher than the one in use is there from the same publisher,
offers it at the top of the card with a button such as
**Use Auditpad pack revision 5**. The Settings button and the Team row carry a
mark while an offer waits. Nothing is applied by itself, and there is no
list of pending packs.

The offer says nothing of a signer, because looking in the folder makes no
network request and a signature can only be checked against the
publisher's key file. **Use Auditpad pack revision 5** opens the pack in the shared
file window and runs the same checks, using a key file saved beside the
pack where the website route permits it. A pack naming a
publisher other than the one in use is never offered, and the page names
the publishers the folder's packs name. With no pack in use, a folder whose
packs name one publisher offers its highest revision; a folder naming more
than one offers nothing and names them. A revision that does not rise is
never offered from the folder. Opening that revision by hand still asks
whether to use it.

Only the folder's top level is read, only files named `*.json`, at most
200, none over 20 MB. Checking uses read access and saving a pack needs
write access. When the browser needs you to grant permission again, the
card shows "Action needed" with **Allow folder access**. If another key
file is needed, choose it in the file window. **Remove this Auditpad pack** also forgets
the chosen folder. Other open Workbench tabs follow at
their next start, as they do for the pack itself.

## Accent colours

A profile may re-brand the accent pair – link text (`accent`) and the
filled-control colour (`accentFill`, which carries white text in the light theme and near-black text in the dark one) – per theme.
`accentFill` also takes the place of the Workbench's signature teal, so the
brand colour fills the main action and draws the marks of place and
progress (the current row's rule, the selected mode tab, the progress
fill):

```json
"accentColours": {
	"light": { "accent": "#1d4ed8", "accentFill": "#1d4ed8" },
	"dark": { "accent": "#8ab4f8", "accentFill": "#8ab4f8" }
}
```

The pair is applied only after both themes pass WCAG AA contrast (4.5:1)
against the Workbench's real background and text colours. A failing pair
blocks start-up with the measured ratios, so a brand colour can never
make the interface unreadable. All other colours keep their defaults.

## Provenance in exports

Every audit JSON export records the effective profile under
`contentProfile`: the profile id, the layers that composed it, and which
layer set each value. The record is regenerated at each export and
removed on import, so it always describes the exporting Workbench's
configuration.

When a signed Auditpad pack is in use, the export also carries a
`teamBundle` record: the publisher, the revision, the SHA-256 digest of
the pack file's bytes, the signing key's id, the source (`file` for a hand import, `folder` for a pack applied from the
chosen folder) and the time the pack was loaded. When the key came from a key file the person
chose rather than the publisher's domain, it also carries
`keyRoute: "chosen"`. It carries none of the pack's profile values,
writing style, report formats or Word template, and is removed on import
like the other records. The question pack documents travel in the
`questionPacks` record as for any pack.

## Onboarding kit

**Report setup** in the Tools menu is the main authoring route: it reads an
organisation's own files, asks for what they leave open, and signs the result
as a pack. The kit in `docs/profiles/` is for those who edit JSON:

- `docs/profiles/profile-layer-template.json` – the minimal valid
  organisation document an adopter copies, renames and edits;
- `docs/profiles/example-uk-public-sector.json` – a worked
  `jurisdiction` layer: the assistive technologies and platforms a UK
  public-sector audit is commonly expected to cover, the
  accessibility-statement requirement, and a 12-month review cadence;
- `docs/profiles/example-organisation.json` – a worked `organisation`
  layer composing over it for a fictional organisation: its own
  assistive-technology matrix, a six-month review cadence, a
  two-method alternative-format contact policy and a brand accent pair;
- `docs/profiles/statement-overlay-template.json` – the overlay an
  adopter copies to `local/` and fills in with the statement wording the
  repository must not carry. Its example values are reserved for
  documentation, so the template itself stays neutral.

Supply the jurisdiction and organisation documents together, most
specific last, and the composed profile takes the organisation's values
where both set one. The example pair matches the question-pack kit's
`example-organisation`, so the two kits describe one organisation.

## Verification

`tests/js/smoke_profile_layers.js` covers document validation, layer
precedence, provenance, contrast validation and schema consistency;
`tests/js/smoke_contact_policy_profile.js` proves a layered document
reaches the running interface and its export;
`tests/python/smoke_pages_site.py` checks that the optional configuration
slot in `index.html` ships commented out;
`tests/js/smoke_statement_adaptation.js` covers the added sections, their
placement, the comment markers and the Workbench notice;
`tests/js/smoke_summary_inserts.js` covers the report-summary sentences.
