#!/usr/bin/env python3
"""Focused smoke for the Chrome Web Store upload package.

The upload is judged by a reviewer against a zip, so this checks the zip:
``manifest.json` sits at the archive root, every file the manifest, the
side panel and the service worker load is inside it, the tutorial's
practice page and its assets are inside it, and nothing the
review would have to account for — smokes, developer markdown, remote
script sources — got in. The archive name carries the manifest version,
and the same tree rebuilds to the same bytes.

The manifest's own store-gating limits are pinned here too: Chrome
rejects an upload whose description runs past 132 characters or whose
name runs past 45, and that rejection arrives at the dashboard rather
than in any code path a smoke would otherwise reach.

Run: python tests/python/smoke_store_package.py
"""
import json
import re
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
EXT = ROOT / "extension"
sys.path.insert(0, str(ROOT / "tools"))

import make_store_package  # noqa: E402

# Chrome Web Store field limits.
MAX_DESCRIPTION = 132
MAX_NAME = 45

failures = []


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
version = manifest["version"]

# ---- Manifest fields the store form reads ----

check(
    "the manifest description fits the store's 132-character limit",
    len(manifest["description"]) <= MAX_DESCRIPTION,
    f"{len(manifest['description'])} characters: {manifest['description']}",
)
check(
    "the manifest name fits the store's 45-character limit",
    len(manifest["name"]) <= MAX_NAME,
    f"{len(manifest['name'])} characters: {manifest['name']}",
)
check(
    "the manifest version is a store-acceptable dotted integer version",
    bool(re.fullmatch(r"\d{1,5}(\.\d{1,5}){0,3}", version))
    and all(int(part) <= 65535 for part in version.split(".")),
    version,
)
check("the manifest declares Manifest V3", manifest.get("manifest_version") == 3)

# The store listing quotes the short description the dashboard shows; the
# dashboard takes it from the manifest, so the two must say the same.
listing_text = (EXT.parent / "docs" / "STORE_LISTING.md").read_text(encoding="utf-8")
short_block = re.search(
    r"### Short description[^\n]*\n\n((?:> .*\n)+)", listing_text
)
short_text = (
    " ".join(line[2:].strip() for line in short_block.group(1).splitlines())
    if short_block
    else ""
)
check(
    "the store listing's short description is the manifest description",
    short_text == manifest["description"],
    short_text,
)

# ---- The built archive ----

with tempfile.TemporaryDirectory() as tmp:
    first = make_store_package.build(Path(tmp) / "a")
    second = make_store_package.build(Path(tmp) / "b")

    check(
        "the archive name carries the manifest version",
        first.name == f"auditpad-scanner-store-{version}.zip",
        first.name,
    )
    check(
        "rebuilding the same tree produces the same bytes",
        first.read_bytes() == second.read_bytes(),
    )

    with zipfile.ZipFile(first) as zf:
        names = zf.namelist()
        bad = zf.testzip()
        payload = {name: zf.read(name) for name in names}

    check("the archive is readable and undamaged", bad is None, str(bad))
    # Where this checkout has an organisation string list, the store
    # archive is scanned with it, every member opened.
    import organisation_leak_scan  # noqa: E402
    material = organisation_leak_scan.load_material()
    if material:
        store_findings = organisation_leak_scan.scan_bytes(first.name, first.read_bytes(), material)
        check(
            "the store archive carries no organisation material",
            not store_findings,
            organisation_leak_scan.describe(store_findings),
        )
    check(
        "manifest.json sits at the archive root, not inside a directory",
        "manifest.json" in names,
        "top-level entries: " + ", ".join(sorted({n.split("/")[0] for n in names})),
    )
    check(
        "the packaged manifest is the repository manifest",
        payload["manifest.json"] == (EXT / "manifest.json").read_bytes(),
    )

    # Every file the load graph names must be in the archive.
    referenced = set(make_store_package.manifest_referenced_files(manifest))
    check("the manifest references files to package", bool(referenced))
    missing = sorted(referenced - set(names))
    check(
        "every file the manifest references is packaged",
        not missing,
        ", ".join(missing),
    )

    # The browser refuses to load an extension whose managed-storage schema
    # is missing or is not valid JSON.
    managed_schema = (manifest.get("storage") or {}).get("managed_schema")
    check(
        "the managed-storage schema is packaged and is valid JSON",
        bool(managed_schema) and managed_schema in names
        and isinstance(json.loads(payload[managed_schema].decode("utf-8")), dict),
        str(managed_schema),
    )

    panel = manifest["side_panel"]["default_path"]
    panel_refs = set(make_store_package.html_referenced_files(panel))
    check("the side panel declares scripts and a stylesheet", bool(panel_refs))
    missing = sorted(panel_refs - set(names))
    check(
        "every script and stylesheet the side panel loads is packaged",
        not missing,
        ", ".join(missing),
    )

    worker = manifest["background"]["service_worker"]
    worker_refs = set(make_store_package.worker_referenced_files(worker))
    check("the service worker declares modules and injection files", bool(worker_refs))
    missing = sorted(worker_refs - set(names))
    check(
        "every module the service worker imports or injects is packaged",
        not missing,
        ", ".join(missing),
    )

    check(
        "the vendored engine ships with its licence text",
        "vendor/axe.min.js" in names and "vendor/AXE-CORE-LICENSE.txt" in names,
    )

    check(
        "the vendored language identifier ships with its licence text",
        "vendor/franc.js" in names and "vendor/FRANC-LICENSE.txt" in names,
    )

    check(
        "the side panel's Lucide icons ship with their licence text",
        "vendor/LUCIDE-LICENSE.txt" in names,
    )

    # Neither on-demand script appears in the panel's initial script list.
    lazy_refs = set(make_store_package.panel_lazy_files())
    check(
        "the panel names the WCAG 2.2 sources and sample page parser it loads on demand",
        lazy_refs == {"vendor/wcag-sources.js", "shared/workbench-sample-page-list.js"},
        ", ".join(sorted(lazy_refs)),
    )
    missing = sorted(lazy_refs - set(names))
    check("every file the panel loads on demand is packaged", not missing, ", ".join(missing))
    with zipfile.ZipFile(first) as packaged:
        sources_header = packaged.read("vendor/wcag-sources.js")[:2000].decode("utf-8", "ignore") if "vendor/wcag-sources.js" in names else ""
    check(
        "the bundled WCAG 2.2 sources carry their W3C copyright and licence",
        "Copyright" in sources_header and "W3C" in sources_header and "document-license" in sources_header,
    )

    # The tutorial opens its practice page by extension URL, so no manifest
    # key or panel markup names it; the script constant that does must
    # carry the page, its stylesheet and every script it loads into the
    # archive, or the store build's tutorial opens a missing page.
    tutorial_refs = set(make_store_package.script_referenced_files("shared/tutorial.js"))
    check(
        "the walker follows the tutorial script to its practice page",
        "tutorial/practice-page.html" in tutorial_refs,
        ", ".join(sorted(tutorial_refs)),
    )
    practice_refs = set(make_store_package.html_referenced_files("tutorial/practice-page.html"))
    practice_files = {"tutorial/practice-page.html"} | practice_refs
    check(
        "the practice page declares its stylesheet",
        "tutorial/practice-page.css" in practice_refs,
        ", ".join(sorted(practice_refs)),
    )
    missing = sorted(practice_files - set(names))
    check(
        "the practice page, its stylesheet and every script it loads are packaged",
        not missing,
        ", ".join(missing),
    )

    # The panel opens its release notes in a tab by extension URL, so only
    # the script constant names the page; it must carry the page and every
    # stylesheet the page links into the archive, or the update notice's
    # link opens a missing page.
    opened_pages = set(make_store_package.panel_opened_pages())
    check(
        "the walker follows the panel script to the release notes page",
        opened_pages == {"whats-new/index.html"},
        ", ".join(sorted(opened_pages)),
    )
    notes_refs = set(make_store_package.html_referenced_files("whats-new/index.html"))
    notes_files = opened_pages | notes_refs
    check(
        "the release notes page declares its own stylesheet",
        "whats-new/whats-new.css" in notes_refs,
        ", ".join(sorted(notes_refs)),
    )
    missing = sorted(notes_files - set(names))
    check(
        "the release notes page and every stylesheet it links are packaged",
        not missing,
        ", ".join(missing),
    )
    notes_scripts = sorted(name for name in notes_refs if name.endswith(".js"))
    check(
        "the release notes page loads no script",
        not notes_scripts,
        ", ".join(notes_scripts),
    )

    # Development files stay out, and the vendored engine's licence text
    # is what ships in place of its version pin.
    shipped_dev = sorted(set(make_store_package.DEVELOPMENT_ONLY) & set(names))
    check(
        "the practice page's detector fixture and the axe-core pin are not packaged",
        {"tutorial/fixture-results.json", "vendor/axe-core.txt"} <= set(make_store_package.DEVELOPMENT_ONLY)
        and not shipped_dev,
        ", ".join(shipped_dev),
    )

    # The panel's typefaces have to be inside the archive: an installed
    # extension can only load what it ships, and a missing face silently
    # falls back to the platform's own, which is not the same product.
    font_refs = {
        ref
        for name in panel_refs
        if name.endswith(".css")
        for ref in make_store_package.css_referenced_files(name)
    }
    check("the panel stylesheet names its webfont files", bool(font_refs))
    missing = sorted(font_refs - set(names))
    check(
        "every webfont the panel stylesheet loads is packaged",
        not missing,
        ", ".join(missing),
    )
    check(
        "the bundled typefaces ship with their licence text",
        "fonts/OFL-atkinsonhyperlegiblenext.txt" in names and "fonts/OFL-jetbrainsmono.txt" in names,
    )

    # Nothing the review would have to account for.
    tests_paths = sorted(n for n in names if PurePosixPath(n).parts[0] == "tests")
    check("no smoke tests are packaged", not tests_paths, ", ".join(tests_paths))

    markdown = sorted(n for n in names if n.lower().endswith(".md"))
    check("no markdown is packaged", not markdown, ", ".join(markdown))

    unreferenced = sorted(set(names) - referenced - panel_refs - worker_refs - lazy_refs - font_refs - practice_files - notes_files - {
        "manifest.json",
        "vendor/AXE-CORE-LICENSE.txt",
        "vendor/FRANC-LICENSE.txt",
        "vendor/LUCIDE-LICENSE.txt",
        "fonts/OFL-atkinsonhyperlegiblenext.txt",
        "fonts/OFL-jetbrainsmono.txt",
    })
    check(
        "the archive holds only files the extension loads",
        not unreferenced,
        ", ".join(unreferenced),
    )

    # No remotely hosted code: Manifest V3 forbids it and the review checks.
    # A link the reader follows loads nothing into the page.
    remote = []
    for name in names:
        if not name.lower().endswith((".html", ".css")):
            continue
        text = payload[name].decode("utf-8")
        remote += [
            f"{name}: {ref}"
            for ref in re.findall(r'(?:src|href)="([^"]+)"', re.sub(r"<a\s[^>]*>", "", text))
            if "://" in ref or ref.startswith("//")
        ]
    check(
        "no packaged page loads a script or stylesheet from a remote host",
        not remote,
        ", ".join(remote),
    )

    dynamic = []
    for name in names:
        if not name.endswith(".js") or name.startswith("vendor/"):
            continue
        text = payload[name].decode("utf-8")
        text = re.sub(r"//[^\n]*", "", re.sub(r"/\*.*?\*/", "", text, flags=re.DOTALL))
        for pattern in (r"\beval\s*\(", r"\bnew\s+Function\s*\("):
            if re.search(pattern, text):
                dynamic.append(f"{name}: {pattern}")
    check(
        "no packaged Scanner code evaluates strings as code",
        not dynamic,
        ", ".join(dynamic),
    )

print()
if failures:
    print(f"{len(failures)} check(s) failed:")
    for label in failures:
        print(f"  - {label}")
    sys.exit(1)
print("All store package checks passed.")
sys.exit(0)
