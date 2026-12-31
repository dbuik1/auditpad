#!/usr/bin/env python3
"""Focused smoke for the GitHub Pages site.

The live site is judged by a browser against the deployed tree, so this
checks that tree: the assembled site carries the whole Workbench app as
index.html loads it, the Word libraries' licence texts, the published
schemas, the fonts with their licences, and the
privacy policy and accessibility statement pages — and nothing a
deployment would have to account
for: no tests, no docs, no markdown, no extension code, no untracked
local artefacts. The privacy page must stay in step with the policy
text in docs/STORE_LISTING.md, because the Chrome Web Store listing
links to the page as the published copy of that text. The accessibility
statement is pinned to the position it can evidence: no compliance
claim, its preparation date, the house dash and the full word
accessibility.

The team edition and the AI gate are checked here too: where the tree
commits an encrypted blob, its gate page and the ciphertext are served;
where it does not, the site is built without that gate and says so.

Run: python tests/python/smoke_pages_site.py
"""
import contextlib
import hashlib
import io
import json
import posixpath
import re
import sys
import tempfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

import make_pages_site  # noqa: E402

failures = []


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


def tree(directory):
    return {
        str(p.relative_to(directory).as_posix()): p.read_bytes()
        for p in directory.rglob("*")
        if p.is_file()
    }


def single_h1(html):
    """Whether the page has exactly one first-level heading, and it is not empty."""
    headings = re.findall(r"<h1[^>]*>(.*?)</h1>", html, re.DOTALL)
    return len(headings) == 1 and bool(normalise(headings[0]))


def normalise(text):
    """Markdown and markup down to comparable prose."""
    text = re.sub(r"<[^>]+>", " ", text)
    text = text.replace("**", "").replace("`", "")
    return re.sub(r"\s+", " ", text).strip()


# ---- the assembled site ----

with tempfile.TemporaryDirectory() as tmp:
    first = tree(make_pages_site.build(Path(tmp) / "a"))
    second = tree(make_pages_site.build(Path(tmp) / "b"))

check("assembling the same tree twice produces the same bytes", first == second)
names = set(first)

# A gate ships only beside the blob it decrypts, so which gates this tree
# serves follows from which blobs it commits.
omitted = {blob for _page, blob, _label in make_pages_site.omitted_gates()}
TEAM_GATE = "team/pack.enc.json" not in omitted
AI_GATE = "ai/config.enc.json" not in omitted

check("the site serves the Workbench page", "index.html" in names)
check("the site serves the privacy policy page", "privacy/index.html" in names)
check("the site serves the suite support page", "support/index.html" in names)
check("the site serves the accessibility statement", "accessibility/index.html" in names)
check("the text of the MIT License travels with the site", "LICENSE" in names)
check(
    "the site serves the bundled WCAG sources the Testing coach loads on demand, with their W3C notice",
    "vendor/wcag-sources.js" in names
    and "app/workbench-wcag-retrieval.js" in names
    and b"includes material" in first.get("vendor/wcag-sources.js", b"")
    and "vendor/wcag-sources.txt" not in names,
)
check(
    "the Word libraries' licence texts travel with the scripts the page loads",
    all(name in names for name in make_pages_site.shared.WORD_LIBRARY_LICENCE_TEXTS)
    and "vendor/docx/pizzip.min.js" in names
    and "vendor/docx/docxtemplater.min.js" in names,
)
check(
    "the icon library's licence text travels with the site",
    make_pages_site.shared.ICON_LICENCE_TEXT in names,
)
check(
    "the Node-only XML parser stays off the site",
    not any(name.startswith("vendor/docx/xmldom/") for name in names),
)
check(
    "the bundled fonts travel with their licence texts, under the SIL Open Font License",
    "fonts/fonts.css" in names
    and "fonts/OFL-dmsans.txt" in names
    and "fonts/OFL-jetbrainsmono.txt" in names
    and any(name.startswith("fonts/") and name.endswith(".woff2") for name in names),
)
check(
    "the published schemas are served",
    {name for name in names if name.startswith("schemas/")}
    == {
        str(p.relative_to(ROOT).as_posix())
        for p in (ROOT / "schemas").glob("*.json")
    }
    and any(name.startswith("schemas/") for name in names),
)

# Every file is the repository file, byte for byte.
mismatched = sorted(
    name for name, content in first.items() if content != (ROOT / name).read_bytes()
)
check("every served file is the repository file, byte for byte", not mismatched, ", ".join(mismatched))

# The served page is self-contained: everything it loads is in the tree.
markup = re.sub(r"<!--.*?-->", "", first["index.html"].decode("utf-8"), flags=re.DOTALL)
page_refs = re.findall(r'<script\s+src="([^"]+)"', markup)
page_refs += [
    href for href in re.findall(r'<link[^>]+href="([^"]+)"', markup) if href.endswith(".css")
]
local_refs = [ref for ref in page_refs if "://" not in ref and not ref.startswith("//")]
check("the served page declares local scripts and stylesheets", bool(local_refs))
missing = sorted(ref for ref in local_refs if ref not in names)
check("every script and stylesheet the served page loads is served", not missing, ", ".join(missing))

# The pages beside the Workbench load shared files by relative path, so a
# file one of them names but the build leaves out breaks that page only.
unserved = []
for name, body in sorted(first.items()):
    if not name.endswith(".html"):
        continue
    page = re.sub(r"<!--.*?-->", "", body.decode("utf-8"), flags=re.DOTALL)
    refs = re.findall(r'<script\s+src="([^"]+)"', page)
    refs += [href for href in re.findall(r'<link[^>]+href="([^"]+)"', page) if href.endswith(".css")]
    for ref in refs:
        if "://" in ref or ref.startswith("//"):
            continue
        target = posixpath.normpath(posixpath.join(posixpath.dirname(name), ref))
        if target not in names:
            unserved.append(f"{name} -> {ref}")
check("every script and stylesheet each served page loads is served", not unserved, ", ".join(unserved))
check(
    "the per-organisation configuration slot ships commented out, not resolved",
    "organisation-config.js" in first["index.html"].decode("utf-8")
    and "organisation-config.js" not in {PurePosixPath(n).name for n in names},
)

# The Workbench writes the Word documents from the template embedded in its
# own scripts, so the site serves no report-kit file at all.
check(
    "the site serves no report-kit file",
    not any(name.startswith("report-kit/") for name in names),
    ", ".join(sorted(name for name in names if name.startswith("report-kit/"))),
)
check(
    "the site serves no report kit folder and no organisation overlay",
    not any(name.startswith("private/") or "/kits/" in f"/{name}" for name in names)
    and "private" in make_pages_site.EXCLUDED_TOP_LEVEL,
)

# The organisation scan runs on every build that has a string list to scan
# with. Invented material stands in for an organisation's own here.
sys.path.insert(0, str(ROOT / "tools"))
import organisation_leak_scan  # noqa: E402

INVENTED_HEADING = "Invented organisation heading for the site scan"
invented = organisation_leak_scan.Material([("invented-heading", organisation_leak_scan.normalise(INVENTED_HEADING))])
with tempfile.TemporaryDirectory() as tmp:
    site = Path(tmp)
    (site / "index.html").write_text("<p>Nothing to find</p>\n", encoding="utf-8")
    try:
        make_pages_site.scan_for_organisation_material(site, invented)
        clean_passes = True
    except SystemExit:
        clean_passes = False
    check("a site without organisation material passes the scan", clean_passes)
    (site / "planted.txt").write_text(f"Text\n{INVENTED_HEADING.upper()}\n", encoding="utf-8")
    try:
        make_pages_site.scan_for_organisation_material(site, invented)
        stopped = ""
    except SystemExit as error:
        stopped = str(error)
    check(
        "a site carrying an organisation string stops the build, naming the id and not the text",
        "planted.txt" in stopped and "invented-heading" in stopped and INVENTED_HEADING.casefold() not in stopped.casefold(),
        stopped,
    )
    check(
        "a checkout without an organisation string list builds without the scan",
        make_pages_site.scan_for_organisation_material(site, organisation_leak_scan.Material()) is None,
    )

check(
    "the site serves no Python runtime",
    not any("pyodide" in name or name.endswith(".whl") for name in names),
)

# Nothing a deployment would have to account for.
markdown = sorted(name for name in names if name.lower().endswith(".md"))
check("no markdown is served", not markdown, ", ".join(markdown))
development = sorted(
    name
    for name in names
    if PurePosixPath(name).parts[0]
    in {"tests", "docs", "extension", "tools", "node_modules", "dist", "distribution", "generated-reports"}
)
check("no development or local-artefact path is served", not development, ", ".join(development))

# ---- the privacy page carries the store listing's policy text ----

listing = (ROOT / "docs" / "STORE_LISTING.md").read_text(encoding="utf-8")
section = re.search(
    r"### Auditpad – privacy policy\s*\n(.*?)\n---", listing, re.DOTALL
)
check("docs/STORE_LISTING.md still carries the privacy policy text", bool(section))

page_text = normalise(
    re.sub(r"<style>.*?</style>", " ", first["privacy/index.html"].decode("utf-8"), flags=re.DOTALL)
)
chunks = []
if section:
    for block in re.split(r"\n\s*\n", section.group(1)):
        block = block.strip()
        if not block or "<" in block:
            # Placeholder lines (`<date>`, `<contact address>`) are the
            # owner's to fill at submission time; the page carries its
            # own date and contact wording.
            continue
        if block.startswith("- "):
            chunks.extend(re.split(r"\n- ", block[2:]))
        else:
            chunks.append(block)
absent = [chunk for chunk in chunks if normalise(chunk) not in page_text]
check(
    "the privacy page carries every policy paragraph from the store listing",
    bool(chunks) and not absent,
    " / ".join(normalise(chunk)[:80] for chunk in absent),
)
check(
    "the privacy page carries a heading and a dated update line",
    single_h1(first.get("privacy/index.html", b"").decode("utf-8"))
    and re.search(r'<p class="updated">[^<]*\b\d{1,2} [A-Z][a-z]+ \d{4}</p>',
                  first.get("privacy/index.html", b"").decode("utf-8")) is not None,
)

# ---- the support page serves both products and stays contact-safe ----
support_html = first.get("support/index.html", b"").decode("utf-8")
support_text = re.sub(
    r"\s+", " ", re.sub(r"<style>.*?</style>", " ", support_html, flags=re.DOTALL)
)
check(
    "the support page carries a heading and both product names",
    single_h1(support_html)
    and "Auditpad Scanner" in support_text
    and "Auditpad Workbench" in support_text,
)
check(
    "the support page links the Workbench, the privacy policy and the accessibility statement",
    'href="../index.html"' in support_html
    and 'href="../privacy/index.html"' in support_html
    and 'href="../accessibility/index.html"' in support_html,
)
check(
    "the support page names what leaves the computer, as the privacy policy does",
    "Nothing is sent to a server" not in support_text
    and "postcodes.io" in support_text,
)
check(
    "the support page names the robots.txt and sitemap reads among its network uses",
    "Only two things leave your computer" not in support_text
    and "robots.txt" in support_text
    and "sitemap" in support_text,
)
check(
    "the support page embeds no direct contact address",
    "mailto:" not in support_html and "@" not in support_text,
)
check(
    "every page of the interface links the accessibility statement",
    'href="accessibility/index.html"' in first["index.html"].decode("utf-8")
    and 'href="../accessibility/index.html"' in first["privacy/index.html"].decode("utf-8")
    and (not TEAM_GATE or 'href="../accessibility/"' in first["team/index.html"].decode("utf-8"))
    and 'href="../accessibility/index.html"' in support_html,
)

# ---- the accessibility statement states only what the checks evidence ----

statement_html = first.get("accessibility/index.html", b"").decode("utf-8")
statement_text = re.sub(
    r"\s+", " ", re.sub(r"<style>.*?</style>", " ", statement_html, flags=re.DOTALL)
)
check(
    "the statement carries its heading and a section for reporting a problem",
    single_h1(statement_html)
    and re.search(r'<h2 id="report-an-accessibility-problem">', statement_html) is not None,
)
check(
    "the statement is dated by its preparation date",
    "This statement was prepared on 13 August 2026." in statement_text,
)
check(
    "the statement claims no compliance status it cannot evidence",
    re.search(r'<h2 id="compliance-status">', statement_html) is not None
    and "fully compliant" not in statement_text
    and "partially compliant" not in statement_text,
)
check(
    "the statement names what has been tested and what has not",
    all(re.search(rf'<h2 id="{section}">[^<]+</h2>', statement_html)
        for section in ("what-has-been-tested", "what-has-not-been-tested", "known-limitations")),
)
check(
    "the statement links the Workbench and the pages beside it",
    'href="../index.html"' in statement_html
    and 'href="../privacy/index.html"' in statement_html
    and 'href="../support/index.html"' in statement_html,
)
check(
    "the statement spells accessibility in full and uses the house dash",
    "a11y" not in statement_text.lower() and "—" not in statement_text,
)
check(
    "the statement's only contact address is the product's own",
    statement_html.count("mailto:") == 1
    and 'href="mailto:accessibility@auditpad.org"' in statement_html
    and "@" not in statement_text.replace("accessibility@auditpad.org", ""),
)

# ---- the team edition ships as a gate page and ciphertext only ----

if TEAM_GATE:
    check("the site serves the team gate page", "team/index.html" in names)
    check("the site serves the encrypted team bundle", "team/pack.enc.json" in names)
else:
    check(
        "without a committed team bundle the site serves no team gate",
        "team/index.html" not in names and "team/pack.enc.json" not in names,
    )

# The gate page's own copy is checked whether or not this tree serves it.
team_html = (ROOT / "team" / "index.html").read_text(encoding="utf-8")
team_text = re.sub(
    r"\s+", " ", re.sub(r"<style>.*?</style>", " ", team_html, flags=re.DOTALL)
)
check(
    "the gate page carries its heading and a labelled passphrase field",
    single_h1(team_html)
    and 'for="passphrase"' in team_html
    and 'id="passphrase"' in team_html
    and 'type="password"' in team_html
    and 'autocomplete="current-password"' in team_html,
)
check(
    "the gate page embeds no direct contact address",
    "mailto:" not in team_html and "@" not in team_text,
)
check(
    "the gate page reads the encrypted bundle it decrypts from its own directory",
    "pack.enc.json" in team_html
    and "fettleQuestionPackDocuments" in team_html
    and "fettleProfileLayerDocuments" in team_html,
)

if TEAM_GATE:
    try:
        blob = json.loads(first["team/pack.enc.json"].decode("utf-8"))
    except (KeyError, ValueError):
        blob = {}
    check(
        "the served team pack is an encrypted envelope, not a pack document",
        blob.get("format") == "fettle-encrypted-pack"
        and blob.get("version") == 1
        and isinstance(blob.get("ciphertext"), str)
        and "operations" not in blob,
    )

# ---- the AI gate ships as a gate page and ciphertext only ----

if AI_GATE:
    check("the site serves the AI gate page", "ai/index.html" in names)
    check("the site serves the encrypted AI configuration", "ai/config.enc.json" in names)
else:
    check(
        "without a committed AI configuration the site serves no AI gate",
        "ai/index.html" not in names and "ai/config.enc.json" not in names,
    )

ai_html = (ROOT / "ai" / "index.html").read_text(encoding="utf-8")
ai_text = re.sub(
    r"\s+", " ", re.sub(r"<style>.*?</style>", " ", ai_html, flags=re.DOTALL)
)
check(
    "the AI gate carries its heading and a labelled passphrase field",
    single_h1(ai_html)
    and 'for="passphrase"' in ai_html
    and 'id="passphrase"' in ai_html
    and 'type="password"' in ai_html
    and 'autocomplete="current-password"' in ai_html,
)
check(
    "the AI gate embeds no direct contact address",
    "mailto:" not in ai_html and "@" not in ai_text,
)
check(
    "the AI gate seeds the browser session only",
    "config.enc.json" in ai_html
    and "fettleAiConfig" in ai_html
    # The gate may read the stored connection revision, and writes nothing
    # that outlives the session.
    and "seedAiConfig(config, sessionStorage, window.localStorage)" in ai_html
    and ai_html.count("localStorage") == 1
    and re.findall(r"preferences\.(\w+)", ai_html) == ["getItem"],
)

# Copy register on the hosted pages: the button, heading, lede and note text
# of every served page, and the messages the gate scripts speak, carry no
# exclamation mark and no marketing vocabulary.
MARKETING_WORDS = re.compile(
    r"\b(?:unlock|empower|seamless|robust|intuitive|streamline|leverage|utili[sz]e|supercharge|effortless)\w*\b",
    re.IGNORECASE,
)
HOSTED_COPY = re.compile(
    r"<button[^>]*>(.*?)</button>|<h1[^>]*>(.*?)</h1>|<p class=\"lede\">(.*?)</p>|<p class=\"note\">(.*?)</p>"
    r"|\b(?:refuse|say)\('((?:[^'\\]|\\.)*)'\)",
    re.DOTALL,
)
register_hits = []
register_count = 0
for name, body in sorted(first.items()):
    if not name.endswith(".html"):
        continue
    page = body.decode("utf-8", "replace")
    for match in HOSTED_COPY.finditer(page):
        text = normalise(next(group for group in match.groups() if group is not None))
        if not text:
            continue
        register_count += 1
        if "!" in text:
            register_hits.append(f"{name}: exclamation mark in \"{text}\"")
        word = MARKETING_WORDS.search(text)
        if word:
            register_hits.append(f"{name}: marketing word {word.group(0)!r} in \"{text}\"")
check("the hosted-copy scan read button, heading, lede and note text", register_count > 10, str(register_count))
check(
    "hosted page copy carries no exclamation mark and no marketing vocabulary",
    not register_hits,
    "; ".join(register_hits),
)
# House dash and no contractions, on every served page: the pages are
# published copy, so they meet the rule the report proofread applies to
# auditors' own prose. Title and heading separators count too.
CONTRACTION = re.compile(
    r"\b(?:won|don|can|isn|doesn|aren|wasn|weren|didn|couldn|shouldn|wouldn|hasn|haven|hadn|mustn|needn)['\u2019]t\b"
    r"|\b(?:it|that|there|what|here)['\u2019]s\b|\b(?:you|we|they)['\u2019]re\b|\b(?:I|you|we|they)['\u2019]ve\b|\b(?:I|you|we|they|it)['\u2019]ll\b",
    re.IGNORECASE,
)
house_style_hits = []
for name, body in sorted(first.items()):
    if not name.endswith(".html"):
        continue
    page = body.decode("utf-8", "replace")
    if "—" in page:
        house_style_hits.append(f"{name}: em dash")
    visible = re.sub(r"<style>.*?</style>", " ", page, flags=re.DOTALL)
    for hit in sorted({match.group(0) for match in CONTRACTION.finditer(visible)}):
        house_style_hits.append(f"{name}: contraction {hit!r}")
check(
    "every served page uses the spaced en dash and no contraction",
    not house_style_hits,
    "; ".join(house_style_hits),
)

# The Workbench offers to keep the key on the device, so no hosted page may
# still promise that the key is not saved there. The passphrase promise is
# the gate's own and stays.
workbench_copy = (ROOT / "app" / "workbench-copy.js").read_text(encoding="utf-8")
check(
    "the Workbench still offers to remember the key on this device",
    "rememberKeyLabel:" in workbench_copy,
)
KEY_UNSAVED_CLAIM = re.compile(
    r"(?:and|or) (?:your |the )?key[^.]*\bnot (?:saved|stored|kept)\b"
    r"|(?:your|the) key (?:is|are) (?:not|never) (?:saved|stored|kept)\b",
    re.IGNORECASE,
)
key_unsaved_pages = sorted(
    name
    for name, body in first.items()
    if name.endswith(".html")
    and KEY_UNSAVED_CLAIM.search(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", body.decode("utf-8", "replace"))))
)
check(
    "no hosted page claims the key is not saved on this device while the remember option exists",
    not key_unsaved_pages,
    ", ".join(key_unsaved_pages),
)

if AI_GATE:
    try:
        ai_blob = json.loads(first["ai/config.enc.json"].decode("utf-8"))
    except (KeyError, ValueError):
        ai_blob = {}
    check(
        "the served AI configuration is an encrypted envelope, not a readable one",
        ai_blob.get("format") == "fettle-encrypted-pack"
        and ai_blob.get("version") == 1
        and isinstance(ai_blob.get("ciphertext"), str)
        and "baseUrl" not in ai_blob
        and "model" not in ai_blob,
    )

# The AI address is shared deliberately, so no page advertises it. This is a
# publication property, not a security control.
linking_to_ai = sorted(
    name
    for name, body in first.items()
    if name.endswith(".html") and not name.startswith("ai/")
    and ('href="ai/"' in body.decode("utf-8") or 'href="../ai/"' in body.decode("utf-8"))
)
check("no public page links to the AI gate", not linking_to_ai, ", ".join(linking_to_ai))

# The public Workbench carries no address, no key and no bearer token: with
# nothing seeded there is nothing it could call.
workbench_source = b"".join(
    body for name, body in first.items() if name.endswith(".js") or name == "index.html"
).decode("utf-8", "replace")
check(
    "the served application carries no AI credential literal",
    not re.search(r"\b(?:sk|sk-or|elm)-[A-Za-z0-9_-]{16,}", workbench_source)
    and '"apiKey":' not in workbench_source
    and "'apiKey':" not in workbench_source,
)
ai_module = first.get("app/fettle-ai.js", b"").decode("utf-8")
check("the site serves the shared AI client", bool(ai_module))
check(
    "the shared AI client builds in no service address",
    not re.search(r"https?://", re.sub(r"/\*.*?\*/|//[^\n]*", "", ai_module, flags=re.DOTALL)),
)

# ---- a blob that opens with a passphrase printed in the repository ----
# Its gate stays out of the site, and the build names the command that
# encrypts the real file. The team blob stands in for a placeholder here so
# the rule is exercised whatever this tree commits.

if "team/pack.enc.json" in make_pages_site.shared._tracked_files():
    team_ciphertext = json.loads((ROOT / "team" / "pack.enc.json").read_text(encoding="utf-8"))["ciphertext"]
    real_placeholders = make_pages_site.PLACEHOLDER_CIPHERTEXTS
    make_pages_site.PLACEHOLDER_CIPHERTEXTS = dict(
        real_placeholders,
        **{"team/pack.enc.json": {hashlib.sha256(team_ciphertext.encode("utf-8")).hexdigest()}},
    )
    try:
        with tempfile.TemporaryDirectory() as tmp:
            notice = io.StringIO()
            with contextlib.redirect_stdout(notice):
                make_pages_site.main([str(Path(tmp) / "placeholder")])
            placeholder_site = set(tree(Path(tmp) / "placeholder"))
    finally:
        make_pages_site.PLACEHOLDER_CIPHERTEXTS = real_placeholders
    check(
        "a committed placeholder blob keeps its gate out of the site",
        "team/index.html" not in placeholder_site and "team/pack.enc.json" not in placeholder_site
        and "index.html" in placeholder_site,
    )
    check(
        "the build names the placeholder it left out and the command that encrypts the real file",
        "team/pack.enc.json" in notice.getvalue()
        and "node tools/encrypt-team-pack.js" in notice.getvalue(),
        notice.getvalue(),
    )
else:
    print("  (no committed team/pack.enc.json – the placeholder checks do not apply)")

# The same AI blob with no placeholder listed stands for a real one: its gate
# ships, so the AI gate checks run whether or not this tree commits the
# placeholder.

if "ai/config.enc.json" in make_pages_site.shared._tracked_files():
    real_placeholders = make_pages_site.PLACEHOLDER_CIPHERTEXTS
    make_pages_site.PLACEHOLDER_CIPHERTEXTS = {}
    try:
        with tempfile.TemporaryDirectory() as tmp:
            with contextlib.redirect_stdout(io.StringIO()):
                real_site = tree(make_pages_site.build(Path(tmp) / "real"))
    finally:
        make_pages_site.PLACEHOLDER_CIPHERTEXTS = real_placeholders
    check("the site serves the AI gate page", "ai/index.html" in real_site)
    check("the site serves the encrypted AI configuration", "ai/config.enc.json" in real_site)
    try:
        real_ai_blob = json.loads(real_site["ai/config.enc.json"].decode("utf-8"))
    except (KeyError, ValueError):
        real_ai_blob = {}
    check(
        "the served AI configuration is an encrypted envelope, not a readable one",
        real_ai_blob.get("format") == "fettle-encrypted-pack"
        and real_ai_blob.get("version") == 1
        and isinstance(real_ai_blob.get("ciphertext"), str)
        and "baseUrl" not in real_ai_blob
        and "model" not in real_ai_blob,
    )
else:
    print("  (no committed ai/config.enc.json – the AI gate checks do not apply)")

# ---- a tree without the encrypted blobs ----
# A public copy of the repository carries neither blob. The site still
# builds, leaves both gates out, and the build says so once per gate.

real_tracked = make_pages_site.shared._tracked_files
make_pages_site.shared._tracked_files = lambda: {
    path for path in real_tracked() if path not in ("team/pack.enc.json", "ai/config.enc.json")
}
try:
    with tempfile.TemporaryDirectory() as tmp:
        notice = io.StringIO()
        with contextlib.redirect_stdout(notice):
            make_pages_site.main([str(Path(tmp) / "bare")])
        bare = set(tree(Path(tmp) / "bare"))
finally:
    make_pages_site.shared._tracked_files = real_tracked
check(
    "without the blobs the site still builds, without either gate",
    "index.html" in bare
    and not any(name.startswith(("team/", "ai/")) for name in bare),
    ", ".join(sorted(name for name in bare if name.startswith(("team/", "ai/")))),
)
check(
    "the build names each gate it left out, once",
    notice.getvalue().count("No team/pack.enc.json in this tree: the site is built without the team question pack gate.") == 1
    and notice.getvalue().count("No ai/config.enc.json in this tree: the site is built without the AI configuration gate.") == 1,
    notice.getvalue(),
)
check(
    "apart from the gates, the site is the same with or without the blobs",
    bare == {name for name in names if not name.startswith(("team/", "ai/"))},
)

print()
if failures:
    print(f"{len(failures)} check(s) failed:")
    for label in failures:
        print(f"  - {label}")
    sys.exit(1)
print("All Pages site checks passed.")
sys.exit(0)
