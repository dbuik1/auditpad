#!/usr/bin/env python3
"""Write the What's-new pages from ``distribution/releases.json``.

The release notes for auditors live in one data file, newest release first.
Each product bundles one generated page, so a link to it works offline, from
``file://`` and inside the extension:

- ``whats-new/index.html`` — the Workbench's page, on the hosted site and in
  the share packages;
- ``extension/whats-new/index.html`` — the Scanner's page, in the extension
  folder the share package carries.

Both pages carry the same releases. Each lists its own product first within
a release. Every string from the data is HTML-escaped, and the same data
generates the same bytes.

``--check`` writes nothing and exits non-zero, naming the problem, when a
page differs from what the data generates, when the data is malformed, or
when the newest version the data gives for a product differs from that
product's version in ``distribution/versions.json``, or when a product's
version there has no heading of its own on the pages. The three packagers
call ``require_current()`` and refuse to build on a failure.

Each release is an ``h2`` with the id ``v<suite>``, and each product within
it an ``h3`` with the id ``<product>-v<version>``, dots as hyphens, such as
``scanner-v0-9-1``. The Scanner and the Workbench link to their own
product's id.

Usage:
    python tools/make_whats_new.py            # write both pages
    python tools/make_whats_new.py --check    # verify, write nothing
"""
import html
import json
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "distribution" / "releases.json"
VERSIONS = ROOT / "distribution" / "versions.json"

DATA_NAME = "distribution/releases.json"
TOOL_NAME = "tools/make_whats_new.py"

# Data key -> display name, and the key distribution/versions.json uses.
PRODUCTS = {
    "scanner": ("Auditpad Scanner", "scanner"),
    "workbench": ("Auditpad Workbench", "workbench"),
    "reportKit": ("Auditpad Report Kit", "report-kit"),
}

MONTHS = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)

VERSION = re.compile(r"^\d+\.\d+\.\d+$")

GENERATED_NOTE = (
    f"<!-- Generated from {DATA_NAME} by {TOOL_NAME}. Edit the data and run the tool; "
    "changes made here are overwritten. -->"
)

# The hosted page shares the other hosted pages' shell: the Workbench's stored
# theme through pages/theme.js, its fonts, and its colour tokens. Dark values
# appear twice because the attribute serves a stored choice and the media
# query serves a reader with no stored choice. Every colour is a style.css
# token with its value there, and `node tools/sync-mirrors.js --check` fails
# on one that drifts, here or in the page this writes.
WORKBENCH_PAGE = """<!DOCTYPE html>
@@NOTE@@
<html lang="en-GB">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Auditpad release notes</title>
    <script src="../app/reading-settings.js"></script>
    <script src="../pages/theme.js"></script>
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 64 64%27%3E%3Cstyle%3Epath{fill:%233347a0}%40media (prefers-color-scheme:dark){path{fill:%23fff}}%3C/style%3E%3Cpath fill-rule=%27evenodd%27 d=%27M4 4H60V60H4V44H12V52H52V12H12V20H4Z M0 28H16V20L32 32L16 44V36H0Z M36 20H44V44H36Z%27/%3E%3C/svg%3E" />
    <link rel="stylesheet" href="../fonts/fonts.css" />
    <link rel="stylesheet" href="../pages/reading.css" />
    <style>
        :root {
            --bg: #f3f3f3;
            --text: #0b0b0b;
            --text-secondary: #2c2c2c;
            --accent: #0b0b0b;
            --border: #868686;
            --ring: #0b0b0b;
            --ring-ground: #ffdd33;
            --focus-ring: 0 0 0 3px var(--ring-ground), 0 0 0 6px var(--ring);
            color-scheme: light;
        }
        @media (prefers-color-scheme: dark) {
            :root:not([data-theme='light']) {
                --bg: #1e1e1e;
                --text: #f0f0f0;
                --text-secondary: #e5e5e5;
                --accent: #f0f0f0;
                --border: #6c6c6c;
                --ring: #ffdd33;
                --ring-ground: #0f0f0f;
                color-scheme: dark;
            }
        }
        :root[data-theme='dark'] {
            --bg: #1e1e1e;
            --text: #f0f0f0;
            --text-secondary: #e5e5e5;
            --accent: #f0f0f0;
            --border: #6c6c6c;
            --ring: #ffdd33;
            --ring-ground: #0f0f0f;
            color-scheme: dark;
        }
        * { box-sizing: border-box; corner-shape: squircle; }
        body {
            margin: 0;
            background: var(--bg);
            color: var(--text);
            font-family: 'Atkinson Hyperlegible Next', -apple-system, BlinkMacSystemFont, sans-serif;
            font-size: 1.0625rem;
            line-height: 1.6;
        }
        /* One reading measure across the site: running prose is capped at 46rem. */
        main {
            max-width: 46rem;
            margin: 0 auto;
            padding: 2.5rem 1.25rem 2.5rem;
        }
        h1 {
            font-size: 1.75rem;
            line-height: 1.3;
            margin: 0 0 0.5rem;
        }
        h2 {
            font-size: 1.4375rem;
            line-height: 1.3;
            margin: 2.5rem 0 0.75rem;
        }
        h3 {
            font-size: 1.1875rem;
            line-height: 1.4;
            margin: 1.5rem 0 0.5rem;
        }
        p, li { margin: 0 0 1rem; }
        ul { padding-left: 1.4rem; margin: 0 0 1rem; }
        li { margin-bottom: 0.5rem; }
        a { color: var(--accent); }
        a:focus-visible {
            outline: 2px solid transparent;
            box-shadow: var(--focus-ring);
            border-radius: 6px;
        }
        .page-toc {
            margin: 1rem 0 2rem;
            padding: 0.75rem 0;
            border-top: 1px solid var(--border);
            border-bottom: 1px solid var(--border);
        }
        .page-toc-title {
            font-size: 1rem;
            font-weight: 700;
            color: var(--text-secondary);
            margin: 0 0 0.5rem;
        }
        .page-toc-list {
            display: flex;
            flex-wrap: wrap;
            gap: 0.375rem 1.25rem;
            list-style: none;
            margin: 0;
            padding: 0;
        }
        .page-toc .toc-item { margin: 0; }
        .page-toc a {
            display: inline-block;
            padding: 0.125rem 0;
        }
        @media (forced-colors: active) {
            .page-toc { border-color: CanvasText; }
            a:focus-visible {
                outline: 3px solid Highlight;
                outline-offset: 2px;
                box-shadow: none;
            }
        }
        footer {
            max-width: 46rem;
            margin: 0 auto;
            padding: 0 1.25rem 4rem;
            color: var(--text-secondary);
        }
        footer nav {
            padding-top: 1rem;
            border-top: 1px solid var(--border);
        }
        .page-links {
            display: flex;
            flex-wrap: wrap;
            gap: 0.5rem 1.5rem;
            list-style: none;
            margin: 0 0 1rem;
            padding: 0;
        }
        .page-links li { margin: 0; }
    </style>
</head>
<body>
    <main>
        <h1>Auditpad release notes</h1>
@@TOC@@
@@RELEASES@@
    </main>
    <footer>
        <nav aria-label="Related pages">
            <ul class="page-links">
                <li><a href="../index.html">Open Auditpad Workbench</a></li>
                <li><a href="../support/index.html">Support</a></li>
                <li><a href="../privacy/index.html">Privacy policy</a></li>
                <li><a href="../accessibility/index.html">Auditpad’s accessibility statement</a></li>
            </ul>
        </nav>
    </footer>
</body>
</html>
"""

# The Scanner page links the panel's stylesheet, as the extension's other
# bundled pages link theirs: it carries the colour tokens, the bundled fonts,
# the light and dark values and the focus ring. A packaged extension page runs
# under the extension's content security policy, so the page has no inline
# script and no inline style, and it loads nothing from the network. The
# hand-kept whats-new.css beside the page holds its reading measure.
SCANNER_PAGE = """<!DOCTYPE html>
@@NOTE@@
<html lang="en-GB">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Auditpad release notes</title>
    <link rel="icon" type="image/png" href="../icons/icon-32.png">
    <link rel="stylesheet" href="../sidepanel/sidepanel.css">
    <link rel="stylesheet" href="whats-new.css">
</head>
<body>
    <main id="main-content">
        <h1>Auditpad release notes</h1>
@@TOC@@
@@RELEASES@@
    </main>
</body>
</html>
"""

# Python here indents with spaces and the pages indent with tabs, so the
# templates above step by four spaces and each step becomes one tab.
_STEP = re.compile(r"^(?: {4})+", re.MULTILINE)


def _tab_indented(template):
    return _STEP.sub(lambda match: "\t" * (len(match.group(0)) // 4), template)


# Page path -> (template, products in display order).
PAGES = {
    "whats-new/index.html": (_tab_indented(WORKBENCH_PAGE), ("workbench", "reportKit", "scanner")),
    "extension/whats-new/index.html": (_tab_indented(SCANNER_PAGE), ("scanner", "workbench", "reportKit")),
}


def load_releases(path=None):
    """The parsed data file."""
    return json.loads(Path(path or DATA).read_text(encoding="utf-8"))


def _version_key(value):
    return tuple(int(part) for part in value.split("."))


def validate(data, versions=None):
    """Every problem with the data, as sentences naming the fix."""
    problems = []
    releases = data.get("releases") if isinstance(data, dict) else None
    if not isinstance(releases, list) or not releases:
        return [f"{DATA_NAME} has no releases list – add a \"releases\" array, newest release first"]

    newest = {}
    previous_suite = None
    previous_date = None
    previous_versions = {}
    seen_ids = set()
    for index, release in enumerate(releases):
        label = f"release {index + 1}"
        if not isinstance(release, dict):
            problems.append(f"{DATA_NAME}: {label} is not an object")
            continue
        suite = release.get("suite")
        if isinstance(suite, str) and suite:
            label = f"release {suite}"
        if not isinstance(suite, str) or not VERSION.match(suite):
            problems.append(f"{DATA_NAME}: {label} has no suite version like 0.9.0")
            suite = None
        elif suite in seen_ids:
            problems.append(f"{DATA_NAME}: {label} appears twice")
        else:
            seen_ids.add(suite)

        released = None
        raw_date = release.get("date")
        if not isinstance(raw_date, str) or not raw_date:
            problems.append(f"{DATA_NAME}: {label} has no date – add one like 2026-10-20")
        else:
            try:
                released = date.fromisoformat(raw_date)
            except ValueError:
                problems.append(f"{DATA_NAME}: {label} has the date {raw_date!r}, which is not like 2026-10-20")

        if not isinstance(release.get("summary"), str) or not release["summary"].strip():
            problems.append(f"{DATA_NAME}: {label} has no summary sentence")

        if suite and previous_suite and _version_key(suite) >= _version_key(previous_suite):
            problems.append(f"{DATA_NAME}: {label} is not older than {previous_suite} – list releases newest first")
        if released and previous_date and released > previous_date:
            problems.append(f"{DATA_NAME}: {label} is dated after the release above it – list releases newest first")
        previous_suite = suite or previous_suite
        previous_date = released or previous_date

        products = release.get("products")
        if not isinstance(products, dict) or not products:
            problems.append(f"{DATA_NAME}: {label} lists no products – leave out a product it did not change, not all of them")
            continue
        for key, entry in products.items():
            where = f"{label}, {key}"
            if key not in PRODUCTS:
                problems.append(f"{DATA_NAME}: {where} is not a known product – use {', '.join(PRODUCTS)}")
                continue
            if not isinstance(entry, dict):
                problems.append(f"{DATA_NAME}: {where} is not an object")
                continue
            version = entry.get("version")
            if not isinstance(version, str) or not VERSION.match(version):
                problems.append(f"{DATA_NAME}: {where} has no version like 0.9.0")
            else:
                newest.setdefault(key, version)
                older = previous_versions.get(key)
                if older and _version_key(version) >= _version_key(older):
                    problems.append(f"{DATA_NAME}: {where} {version} is not older than {older} in the release above – list releases newest first")
                previous_versions[key] = version
            changes = entry.get("changes")
            if (
                not isinstance(changes, list)
                or not changes
                or not all(isinstance(change, str) and change.strip() for change in changes)
            ):
                problems.append(f"{DATA_NAME}: {where} has no changes – list at least one, or leave the product out")

    if versions is not None:
        declared = versions.get("products", {})
        for key, (name, versions_key) in PRODUCTS.items():
            if key in newest and declared.get(versions_key) != newest[key]:
                problems.append(
                    f"{name} is {declared.get(versions_key)} in distribution/versions.json but {newest[key]} "
                    f"is the newest in {DATA_NAME} – add the {declared.get(versions_key)} release or correct the version"
                )
        if not problems:
            problems.extend(_missing_product_headings(releases, declared))
    return problems


def _missing_product_headings(releases, declared):
    """A product version in distribution/versions.json whose heading id the
    generated markup lacks. The products link to that id for the version they
    run, so a missing one opens the page at the top."""
    ids = set()
    for release in releases:
        ids.update(re.findall(r'\bid="([^"]+)"', _release_markup(release, tuple(PRODUCTS))))
    problems = []
    for key, (name, versions_key) in PRODUCTS.items():
        version = declared.get(versions_key)
        if isinstance(version, str) and VERSION.match(version) and product_heading_id(key, version) not in ids:
            problems.append(
                f"{name} {version} in distribution/versions.json has no release in {DATA_NAME}, "
                f"so its release notes link has no heading to open – add a release that lists {key} {version}"
            )
    return problems


def _escape(value):
    """Text for an element body. Quotes stay as written; they only need
    escaping inside an attribute, and the data never reaches one."""
    return html.escape(value, quote=False)


def format_date(value):
    """An ISO date as ``20 October 2026``; month names are fixed here so the
    output does not depend on the machine's locale."""
    parsed = date.fromisoformat(value)
    return f"{parsed.day} {MONTHS[parsed.month - 1]} {parsed.year}"


def release_id(suite):
    return "v" + suite.replace(".", "-")


def product_heading_id(key, version):
    """The id of one product's heading within a release. Products version
    independently, so one suite release can carry a Scanner version that
    differs from its suite version; the id names the product and its own
    version so that each product's link opens its own notes."""
    return f"{PRODUCTS[key][1]}-v{version.replace('.', '-')}"


def _release_markup(release, order):
    ident = release_id(release["suite"])
    lines = [
        f'\t\t<section aria-labelledby="{ident}">',
        f'\t\t\t<h2 id="{ident}">{_escape(release["suite"])} – {_escape(format_date(release["date"]))}</h2>',
        f'\t\t\t<p>{_escape(release["summary"])}</p>',
    ]
    for key in order:
        entry = release["products"].get(key)
        if not entry:
            continue
        name = PRODUCTS[key][0]
        lines.append(
            f'\t\t\t<h3 id="{product_heading_id(key, entry["version"])}">'
            f'{_escape(name)} {_escape(entry["version"])}</h3>'
        )
        lines.append("\t\t\t<ul>")
        lines.extend(f"\t\t\t\t<li>{_escape(change)}</li>" for change in entry["changes"])
        lines.append("\t\t\t</ul>")
    lines.append("\t\t</section>")
    return "\n".join(lines)


def _toc_markup(releases):
    lines = [
        '\t\t<nav class="page-toc" aria-label="Releases on this page">',
        '\t\t\t<div class="page-toc-title" aria-hidden="true">Releases on this page</div>',
        '\t\t\t<ul class="page-toc-list">',
    ]
    for release in releases:
        ident = release_id(release["suite"])
        lines.append(f'\t\t\t\t<li class="toc-item"><a href="#{ident}">{_escape(release["suite"])}</a></li>')
    lines.extend([
        "\t\t\t</ul>",
        "\t\t</nav>",
    ])
    return "\n".join(lines)


def render(page, data):
    """The generated markup for one page path in PAGES."""
    template, order = PAGES[page]
    body = "\n\n".join(_release_markup(release, order) for release in data["releases"])
    return (
        template
        .replace("@@NOTE@@", GENERATED_NOTE)
        .replace("@@TOC@@", _toc_markup(data["releases"]))
        .replace("@@RELEASES@@", "\n" + body + "\n")
    )


def check(root=None, data=None, versions=None):
    """Every reason the pages cannot ship, as sentences naming the fix.
    An empty list means the data is sound and both pages match it."""
    root = Path(root) if root else ROOT
    if data is None:
        try:
            data = load_releases(root / "distribution" / "releases.json")
        except (OSError, ValueError) as error:
            return [f"{DATA_NAME} cannot be read ({error}) – restore it"]
    if versions is None:
        try:
            versions = json.loads((root / "distribution" / "versions.json").read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            return [f"distribution/versions.json cannot be read ({error}) – restore it"]
    problems = validate(data, versions)
    if problems:
        return problems
    for page in PAGES:
        try:
            current = (root / page).read_bytes()
        except OSError:
            problems.append(f"{page} is missing – run python3 {TOOL_NAME}")
            continue
        if current != render(page, data).encode("utf-8"):
            problems.append(f"{page} differs from {DATA_NAME} – run python3 {TOOL_NAME} and commit the result")
    return problems


def require_current(root=None):
    """For the packagers: stop the build when the check finds anything."""
    problems = check(root)
    if problems:
        raise SystemExit("The What's-new pages cannot ship:\n  " + "\n  ".join(problems))


def write(root=None):
    """Write both pages. Returns their paths."""
    root = Path(root) if root else ROOT
    data = load_releases(root / "distribution" / "releases.json")
    versions = json.loads((root / "distribution" / "versions.json").read_text(encoding="utf-8"))
    problems = validate(data, versions)
    if problems:
        raise SystemExit("Not writing the What's-new pages:\n  " + "\n  ".join(problems))
    written = []
    for page in PAGES:
        target = root / page
        target.parent.mkdir(parents=True, exist_ok=True)
        # Bytes, not text: text mode translates newlines on Windows, which
        # would make the same data generate different bytes there.
        target.write_bytes(render(page, data).encode("utf-8"))
        written.append(target)
    return written


def main(argv=None):
    argv = list(argv if argv is not None else sys.argv[1:])
    if argv not in ([], ["--check"]):
        raise SystemExit("Usage: python tools/make_whats_new.py [--check]")
    if argv:
        problems = check()
        if problems:
            raise SystemExit("\n".join(problems))
        print("What's-new pages match distribution/releases.json")
        return
    for path in write():
        print(f"Wrote {path.relative_to(ROOT).as_posix()}")


if __name__ == "__main__":
    main()
