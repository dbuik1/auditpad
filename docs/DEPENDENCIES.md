# Dependencies, pins and licences

This inventory names every dependency the repository installs
or redistributes, with its licence; the pinned versions and
artefact hashes live in the two manifests, so an install cannot silently
drift from what this page describes. `tests/js/smoke_dependency_manifest.js`
holds the manifests and this inventory to each other.

## Runtimes

| Runtime | Required | Why the floor |
|---|---|---|
| Node.js | 22.22.2, 24.15+ or 26+ (the locked jsdom's own support range) | The real-browser smokes speak CDP over the global WebSocket, which Node 20 does not provide; the pinned jsdom narrows the floor further. `tests/run_all.js` refuses to start on majors below 22. |
| Python | 3.11 or later | Floor of the pinned pillow build; the generator and smokes run on anything at or above it. |
| Chrome for Testing | 153.0.8010.36 (tests only) | The real-browser smokes need a build that still honours `--load-extension`, which branded Chrome dropped in 137. Install this exact build with `npx @puppeteer/browsers install chrome@153.0.8010.36`; a channel name would install whatever was published that morning. |
| Playwright Chromium | playwright 1.64.1 (machines with no browser) | A Playwright release pins one Chromium build, which loads an unpacked extension like Chrome for Testing does. The smoke runner installs it through npm where no test Chromium or Chrome for Testing is found. Move it by changing the release in `tests/js/helpers/chromium.js` and this row together. |

The products themselves need neither: the Workbench and Scanner run
entirely in the browser with no build step. Node and Python are for the
test suite and the report pipeline.

## Vendored and redistributed (ship with the products)

| Dependency | Pin | Licence | Where |
|---|---|---|---|
| axe-core | 4.14.1 | MPL-2.0 | `extension/vendor/axe.min.js`, licence header intact plus `AXE-CORE-LICENSE.txt`; pinned by tarball integrity and file digest in `extension/vendor/axe-core.txt`, fetched and verified by `tools/fetch-axe.js` |
| franc-all | 7.2.0 | MIT | `extension/vendor/franc.js`, with `FRANC-LICENSE.txt`; pinned by file digest in `extension/vendor/franc.txt`, built and verified by `tools/build-franc.js` |
| trigram-utils | 2.0.1 | MIT | inside `extension/vendor/franc.js` (franc's own dependency) |
| n-gram | 2.0.2 | MIT | inside `extension/vendor/franc.js` (franc's own dependency) |
| collapse-white-space | 2.1.0 | MIT | inside `extension/vendor/franc.js` (franc's own dependency) |
| Atkinson Hyperlegible Next | – | SIL Open Font License 1.1 (OFL-1.1) | `fonts/`, licence file alongside; every file hash-pinned in `fonts/fonts.sha256` |
| DM Sans | – | SIL Open Font License 1.1 (OFL-1.1) | `fonts/`, licence file alongside; every file hash-pinned in `fonts/fonts.sha256` |
| JetBrains Mono | – | SIL Open Font License 1.1 (OFL-1.1) | `fonts/`, licence file alongside; every file hash-pinned in `fonts/fonts.sha256` |
| Lucide icons | lucide-static 1.85.0 | ISC License (some glyphs derive from Feather, MIT License) | one glyph table in `workbench-utils.js`, which draws the icons of `index.html`, `script.js` and `workbench-find.js`, plus three mask images in `style.css`, with `vendor/lucide/LUCIDE-LICENSE.txt`; in the Scanner, one glyph table in `extension/sidepanel/sidepanel.js` and the chevron mask in `extension/sidepanel/sidepanel.css`, with `extension/vendor/LUCIDE-LICENSE.txt` |
| WCAG 2.2 and Understanding WCAG 2.2 text | Recommendation of 2024-12-12; retrieved 2026-10-06 | W3C Document License (Recommendation); W3C Software and Document License (Understanding documents) | `vendor/wcag-sources.js`, which carries the notice and every source's address, status and copyright line; pinned by file digest in `vendor/wcag-sources.txt`, built and verified by `tools/build-wcag-sources.js`; the Scanner carries a byte-identical copy in `extension/vendor/wcag-sources.js`, kept by `tools/sync-mirrors.js` |
| gitleaks default rules | 8.28.0 | MIT | `workbench-key-formats.js`, rewritten for JavaScript, with the licence text in its header; `docs/KEY_CHECK.md` lists the formats |
| PizZip | 3.3.0 | MIT (dual MIT or GPL-3.0; taken under MIT) | `vendor/docx/pizzip.min.js`, the release's browser build, with `PIZZIP-LICENSE.txt`; pinned by tarball integrity and file digest in `vendor/docx-libraries.txt`, fetched and verified by `tools/fetch-docx-libraries.js` |
| pako | 2.1.0 | MIT AND Zlib | inside `vendor/docx/pizzip.min.js` (PizZip's own dependency), named in `pizzip.min.js.LICENSE.txt`; licence text `vendor/docx/PAKO-LICENSE.txt` from the pako release, pinned in the same manifest |
| docxtemplater | 3.71.1 | MIT (dual MIT or GPL-3.0; taken under MIT) | `vendor/docx/docxtemplater.min.js`, the release's browser build, with `DOCXTEMPLATER-LICENSE.txt`; pinned in `vendor/docx-libraries.txt` |
| @xmldom/xmldom | 0.9.12 | MIT | `vendor/docx/xmldom/`, the release's `lib/` files unmodified, with `XMLDOM-LICENSE.txt`; pinned in `vendor/docx-libraries.txt`. Node only: it gives the report writer the XML parser browsers already have |

No update service watches these files. Advisories reach them through a separate check:

| Check | What it reads | When it runs |
|---|---|---|
| `python tools/audit_dependencies.py --vendored` | The `package` lines of `vendor/docx-libraries.txt` and the `axe-version` line of `extension/vendor/axe-core.txt`. Any npm advisory for a pinned version fails it | In the Python smoke lane, through `tests/python/smoke_vendored_advisories.py`. An unreachable registry is reported as a skip |

### The bundled WCAG sources (`vendor/wcag-sources.js`)

The Workbench's Testing coach can ground its notes in the WCAG 2.2
Recommendation and the W3C Understanding documents, quoting the text it
relies on. The text is bundled rather
than fetched while an audit is open: a bundled copy works offline and from
`file://`, gives the same passages for the same check every time, and does
not depend on the W3C site allowing cross-origin reads.

`tools/build-wcag-sources.js --refresh` fetches the dated Recommendation
(`https://www.w3.org/TR/2024/REC-WCAG22-20241212/`) and the Understanding
document of each Level A and AA criterion that `wcag-exceptions.js`
classifies, and takes the text out by section: from the Recommendation, each
criterion's own text, its notes, and the glossary definitions it links; from
each Understanding document, the summary, the intent, the benefits, the
examples, and the titles of the sufficient techniques and the failures. The
text is quoted evidence, so it is kept word for word; white space alone is
normalised. Each passage records its id, its criterion, its section, whether
it is normative or informative, and the W3C address it came from. The
Recommendation's criteria and definitions are normative; its notes and
everything in the Understanding documents are informative.

The data file is a classic script, not JSON, because a page opened from
`file://` cannot fetch a local JSON file. It is not in `index.html`'s script
order: `workbench-wcag-retrieval.js` injects it the first time a coach pass
needs it. The packaging tools read its path from that module, so the
Workbench package, the suite and the hosted site all carry it.

The Scanner's Testing coach grounds its notes the same way, so the Scanner
carries a byte-identical copy at `extension/vendor/wcag-sources.js`, kept by
`tools/sync-mirrors.js` and checked by
`extension/tests/smoke_question_bank_sync.js`. Its service worker never loads
it: the side panel injects it the first time a coach pass in this mode needs
it, and `tools/make_store_package.py` reads its path from the panel's
`WCAG_SOURCES_SCRIPT` constant, so the store package and the Scanner's share
package carry it. The share package lists the W3C licence alongside it.

What the file records: the WCAG version and date, the retrieval date, and for
every source its address, its status, the copyright line and the licence its
own page states, the notice the licence asks for, and the sha256 of the page
as fetched. The Recommendation is fetched at its dated address, so its text
cannot move. The Understanding documents are published undated, so each
one's own "Updated" date is recorded with its hash. The file also records
the sha256 of its own passages, and `vendor/wcag-sources.txt` pins that hash
and the digest of the whole file. `.gitattributes` holds the file to LF line
endings so the digest is the same on every checkout.

The Recommendation states the W3C Document License; each Understanding
document's footer states W3C's permissive licence and links the W3C Software
and Document License. Both allow portions to be copied with a link to the
original, the copyright notice and the document's status.

To refresh: run `node tools/build-wcag-sources.js --refresh`, update the row
above, raise the `testing-coach` and `scanner-testing-coach` prompt versions
in `fettle-ai.js`, run `node tools/sync-mirrors.js` so the Scanner's copies
follow, then run `node tests/js/smoke_wcag_retrieval.js`,
`node tests/js/smoke_ai_testing_coach.js`,
`node extension/tests/smoke_ai_scanner_coach.js`,
`node extension/tests/smoke_question_bank_sync.js` and
`node tests/js/smoke_dependency_manifest.js`. Without `--refresh` the tool
only verifies the committed file against its pin and contacts nothing. A
change of WCAG version or date is also a rerun of the coach's gold set.

### The Word document libraries (`vendor/docx/`)

The Workbench writes the Word report and the Word statement in the page,
onto Auditpad's own template or an organisation's, and the Node command line
(`tools/generate-report.js`, `tools/generate-statement.js`) writes the same
documents. The writer, `report-docx-writer.js`, opens and writes the package
with PizZip and fills template fields with docxtemplater; both are vendored
as the browser builds their releases publish, so `index.html` loads them as
classic scripts with no build step, served or from `file://`. Under Node,
which has no `DOMParser`, `tools/docx-runtime.js` runs the same two files
with the parser and serialiser from @xmldom/xmldom; the page never loads
that parser, so the packages and the site leave it out. Nothing is
installed with npm.

The Workbench package, the suite and the hosted site carry the licence
texts of the libraries the page loads beside them
(`make_share_package.WORD_LIBRARY_LICENCE_TEXTS`).

`vendor/docx-libraries.txt` pins each release by its npm tarball integrity
and each vendored file by its sha256. `node tools/fetch-docx-libraries.js`
fetches the tarballs, refuses any whose integrity differs, and checks the
committed files against them; `--refresh` takes the releases instead.

To move a pin: change the version and integrity in the manifest, run
`node tools/fetch-docx-libraries.js --refresh`, update the rows above, and
run `node tests/js/smoke_docx_writer.js`,
`python tests/python/smoke_js_report_parity.py`,
`node tests/js/smoke_browser_generation_e2e.js` and
`node tests/js/smoke_dependency_manifest.js`.

### The vendored language identifier (`extension/vendor/franc.js`)

The Scanner's language-of-parts second opinion (3.1.2) sends a passage to
a model only after a real identifier has read it, and renders a verdict
only where the two agree. That identifier is franc, by Titus Wormer, released under the MIT License.
Its trigram tables derive from the Universal Declaration of Human Rights.

franc publishes ES modules only, and the Scanner has no build step: the
service worker loads its modules with `importScripts` and the page bundle
through `chrome.scripting`, both of which take classic scripts. So the
classic-script wrapper is committed, and `tools/build-franc.js` is how it
is regenerated. That tool fetches the four pinned tarballs above, refuses
any whose sha512 is not the pinned integrity, rewrites each module's
`import` and `export` lines into a closure, and leaves every other byte of
the published sources alone — a source line it does not recognise stops
the build rather than being carried through.

`franc-all` is the complete build, and it is the one vendored because the
smaller `franc` and `franc-min` builds carry no Welsh, Irish or Scottish
Gaelic — the languages a British public-sector page is most likely to
carry a passage of. Its breadth is narrowed at the call site instead:
`extension/shared/ai-page-context.js` passes franc's own `only` option, so
the identifier answers only in the languages that module can compare, and
plain English is never offered back as Scots.

To move the pin: change the versions and integrity strings in
`tools/build-franc.js`, run `node tools/build-franc.js`, update the rows
above, and run `node extension/tests/smoke_ai_language_of_parts.js` and
`node tests/js/smoke_dependency_manifest.js`.

Earlier versions generated the Word documents in the browser by running the
Python generators in a vendored Pyodide runtime. The JavaScript writer
replaced it, so the runtime, its wheels, its manifest, its advisory
allow-list and its fetch tool are gone; the browser carries no Python
closure.

## JavaScript test toolchain (`package.json` / `package-lock.json`)

Installed with `npm ci`; the lockfile pins the full transitive tree with
`sha512` integrity hashes.

| Dependency | Pin | Licence | Purpose |
|---|---|---|---|
| jsdom | 30.0.0 | MIT | Drives the Workbench smokes without a browser |
| @puppeteer/browsers | 3.1.0 | Apache-2.0 | Installs the pinned Chrome for Testing build, because branded Chrome cannot load the unpacked extension |

No update service watches this family: the lockfile already pins the
whole transitive tree by integrity hash and the packages are dev-only, so
the advisory path is `node tools/npm-audit-gate.js`, run after `npm ci`. It
fails on any advisory at high or above, with named, dated exceptions. It
holds one: GHSA-wp8c-jm64-5g84 in parse5, which only jsdom brings in, until
31 March 2027, after which the advisory fails the run again.

## Dependency auditor (`tools/requirements-audit.txt`)

Installed with `pip install --require-hashes -r tools/requirements-audit.txt`,
into the same interpreter as the report pipeline below. pip-audit and its
whole transitive closure are pinned by version and sha256 so no unreviewed
release can reach the environment that then generates the reports. The
digests are of the CPython 3.11 x86_64 Linux distributions; three of the wheels are platform specific, so the list is pinned
for that host rather than for every platform. Refresh it by re-resolving
with `pip download pip-audit==<version>` on that host and rewriting the
list from the digests of what lands there.

| Dependency | Pin | Licence | Purpose |
|---|---|---|---|
| pip-audit | 2.10.1 | Apache-2.0 | Runs the advisory audit over the report pipeline's Python closure (`tools/audit_dependencies.py`) |

## Python report pipeline (`report-kit/requirements.txt`)

Installed with `pip install --require-hashes -r report-kit/requirements.txt`; each pin
carries the sha256 digest of every distribution PyPI publishes for that
version, so the hash check holds on any supported platform.

| Dependency | Pin | Licence | Role |
|---|---|---|---|
| docxtpl | 0.20.2 | LGPL-2.1-only | Direct: template rendering |
| python-docx | 1.2.0 | MIT | Direct: DOCX reading and assembly |
| pillow | 13.0.0 | MIT-CMU | Direct: evidence image handling |
| jinja2 | 3.1.6 | BSD-3-Clause | Transitive via docxtpl |
| lxml | 6.1.1 | BSD-3-Clause | Transitive via docxtpl and python-docx |
| markupsafe | 3.0.3 | BSD-3-Clause | Transitive via jinja2 |
| typing_extensions | 4.16.0 | PSF-2.0 | Transitive via python-docx |

docxtpl's GNU Lesser General Public License v2.1 is compatible with this use: it is consumed unmodified
as a library by a tool that is itself open source; nothing links it into a
distributed binary.

## Update policy

- Move a pin deliberately: change the manifest, refresh the digest list
  for the exact new version, update the table here, and run the full
  smoke suite. The manifest smoke fails if the three drift apart.
- The digest lists record what PyPI publishes for the pinned version, so
  they defend against later substitution, mirrors and index confusion,
  not against a compromised upload at pin time. When refreshing, prefer
  hashing downloaded artefacts (`pip download` then `pip hash`) over
  trusting the index's stated digests.
- Never widen a pin to a range. Reproducibility is the point.
- A new dependency needs a row here (with licence), a pinned manifest
  entry with hashes, and a reason it cannot be avoided.
- Move the axe-core pin by editing `axe-version` and `integrity` in
  `extension/vendor/axe-core.txt` to the registry's own values, running
  `node tools/fetch-axe.js --refresh`, and updating the row above; without
  `--refresh` the tool only verifies. Move a font by running
  `python tools/fetch_fonts.py --refresh`, which re-pins `fonts/fonts.sha256`.
- Move a Word library pin as the Word document libraries section above
  describes.
