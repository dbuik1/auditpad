#!/usr/bin/env python3
"""Build the Chrome Web Store upload package for Auditpad Scanner.

Different job from ``make_share_package.py``. That script builds the
load-unpacked and hand-to-a-colleague distributions, which nest their
contents inside a named directory and carry a ``PACKAGE-MANIFEST.json``,
a ``LICENSE`` and the extension README. The Web Store wants the opposite:
``manifest.json`` at the very root of the zip, and nothing in the archive
that the extension does not actually load, because every extra file is a
file the review has to account for.

The file list is derived, never hand-kept:

- ``manifest.json`` supplies the icons, the service worker and the side
  panel entry point (plus content scripts and web-accessible resources if
  either key is ever added);
- the side panel HTML supplies its own stylesheet and script order, and
  a packaged stylesheet supplies the files its ``url()`` references name
  (the bundled webfonts);
- the service worker supplies its ``importScripts`` list and the four
  injection file lists (``CONTENT_FILES``, ``HELPER_FILES``,
  ``BRIDGE_FILES``, ``CARD_FILES``);
- the side panel script supplies the one file it loads on demand rather
  than in its script order: the WCAG 2.2 sources snapshot the Testing
  coach quotes (``WCAG_SOURCES_SCRIPT``), which carries its own W3C
  notice;
- every packaged Scanner script supplies the extension pages it opens by
  URL (an extension-root path ending ``.html`` in a string literal, the
  form ``chrome.runtime.getURL`` and ``chrome.tabs.create`` take - the
  tutorial's practice page), and any other extension file it passes as a
  literal straight to ``chrome.runtime.getURL`` or ``fetch``. A page found
  this way is walked like any other, so its own stylesheet and scripts
  follow it in.

``vendor/AXE-CORE-LICENSE.txt``, ``vendor/FRANC-LICENSE.txt`` and
``vendor/LUCIDE-LICENSE.txt`` are added on top: axe-core is released under
the Mozilla Public License 2.0, franc under the MIT License and the side
panel's Lucide icons under the ISC License, and each requires its licence
text to travel with the distributed copy.

Anything else under ``extension/`` — the smokes, ``CLAUDE.md``,
``README.md``, and the development files named in ``DEVELOPMENT_ONLY`` —
stays out, and the build refuses to continue if a markdown file, a
``tests/`` path or a ``DEVELOPMENT_ONLY`` file ever reaches the archive.

Zip entries carry a fixed timestamp and sorted order, so the same tree
rebuilds to the same bytes.

Usage:
    python tools/make_store_package.py
"""
import json
import re
import sys
import zipfile
from pathlib import Path, PurePosixPath


ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / "extension"
DIST = ROOT / "dist"
PACKAGE_STEM = "auditpad-scanner-store"

# Fixed zip entry timestamp: content changes are the only source of byte
# differences between rebuilds of the same tree.
ZIP_EPOCH = (1980, 1, 1, 0, 0, 0)

# Licence text that must travel with what it covers: the vendored engine
# (Mozilla Public License 2.0), the vendored language identifier (MIT
# License), the side panel's Lucide icons (ISC License) and the bundled
# typefaces (SIL Open Font License 1.1).
LICENCE_FILES = [
    "vendor/AXE-CORE-LICENSE.txt",
    "vendor/FRANC-LICENSE.txt",
    "vendor/LUCIDE-LICENSE.txt",
    "fonts/OFL-atkinsonhyperlegiblenext.txt",
    "fonts/OFL-jetbrainsmono.txt",
]

# Files under extension/ that the running extension never reads, each with
# what it is for instead. The build refuses to ship one, and the orphan
# report lists them apart from files nothing reaches.
DEVELOPMENT_ONLY = {
    "tutorial/fixture-results.json": (
        "the practice page's committed detector output; the tutorial scans the "
        "page live, and the smokes hold this file to the page as a drift check"
    ),
    "vendor/axe-core.txt": (
        "the axe-core version and digest pin tools/fetch-axe.js verifies; the "
        "licence text it pins, AXE-CORE-LICENSE.txt, ships"
    ),
    "vendor/franc.txt": (
        "the sha256 pin tools/build-franc.js writes for franc.js and the "
        "smokes check; the licence text, FRANC-LICENSE.txt, ships"
    ),
}

# The injection lists the service worker hands to chrome.scripting.
WORKER_FILE_LISTS = ["CONTENT_FILES", "HELPER_FILES", "BRIDGE_FILES", "CARD_FILES"]

# The panel script and the constants naming files it loads on demand.
PANEL_SCRIPT = "sidepanel/sidepanel.js"
PANEL_LAZY_CONSTANTS = ["WCAG_SOURCES_SCRIPT", "SAMPLE_PAGE_LIST_SCRIPT"]
# Pages the panel opens in a tab by chrome.runtime.getURL, which resolves
# against the extension root rather than the panel script's folder.
PANEL_PAGE_CONSTANTS = ["WHATS_NEW_PAGE"]

HTML_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)
LINE_COMMENT = re.compile(r"//[^\n]*")
BLOCK_COMMENT = re.compile(r"/\*.*?\*/", re.DOTALL)


def _normalise(ref, base):
    """An extension-relative posix path for a reference found in a file.

    ``base`` is the directory of the file the reference came from.
    Leading-slash references are extension-root absolute (the form the
    service worker's importScripts uses)."""
    ref = ref.split("?")[0].split("#")[0]
    if ref.startswith("/"):
        candidate = EXT / ref.lstrip("/")
    else:
        candidate = base / ref
    return str(candidate.resolve().relative_to(EXT).as_posix())


def _strip_js_comments(source):
    return LINE_COMMENT.sub("", BLOCK_COMMENT.sub("", source))


def require_current_whats_new():
    """Refuse to build when the What's-new pages are out of date with their data."""
    tools = str(Path(__file__).resolve().parent)
    if tools not in sys.path:
        sys.path.insert(0, tools)
    import make_whats_new
    make_whats_new.require_current()


def manifest_data():
    return json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))


def manifest_referenced_files(manifest):
    """Every extension file the manifest itself names."""
    refs = []
    for size, path in sorted((manifest.get("icons") or {}).items()):
        refs.append(path)
    action_icon = (manifest.get("action") or {}).get("default_icon")
    if isinstance(action_icon, str):
        refs.append(action_icon)
    elif isinstance(action_icon, dict):
        refs.extend(action_icon[size] for size in sorted(action_icon))
    popup = (manifest.get("action") or {}).get("default_popup")
    if popup:
        refs.append(popup)
    worker = (manifest.get("background") or {}).get("service_worker")
    if worker:
        refs.append(worker)
    panel = (manifest.get("side_panel") or {}).get("default_path")
    if panel:
        refs.append(panel)
    for entry in manifest.get("content_scripts") or []:
        refs.extend(entry.get("js") or [])
        refs.extend(entry.get("css") or [])
    for entry in manifest.get("web_accessible_resources") or []:
        refs.extend(entry.get("resources") or [])
    # The browser reads the managed-storage schema when it loads the
    # extension, and refuses to load it if the file is missing.
    managed = (manifest.get("storage") or {}).get("managed_schema")
    if managed:
        refs.append(managed)
    return [_normalise(ref, EXT) for ref in refs]


def html_referenced_files(relative):
    """Local stylesheets and scripts an extension HTML page loads.

    Commented-out markup is not markup the page loads, so it is stripped
    before the references are read."""
    base = (EXT / relative).parent
    markup = HTML_COMMENT.sub("", (EXT / relative).read_text(encoding="utf-8"))
    refs = re.findall(r'<script\s+[^>]*src="([^"]+)"', markup)
    refs += [
        href
        for href in re.findall(r'<link[^>]+href="([^"]+)"', markup)
        if href.endswith(".css")
    ]
    local = [ref for ref in refs if "://" not in ref and not ref.startswith("//")]
    if not local:
        raise SystemExit(
            f"{relative} declares no local scripts or stylesheets - refusing to build a package"
        )
    return [_normalise(ref, base) for ref in local]


def css_referenced_files(relative):
    """Local files a packaged stylesheet loads through url() - the panel's
    bundled webfonts. Data URIs and remote URLs are not files to package."""
    base = (EXT / relative).parent
    source = BLOCK_COMMENT.sub("", (EXT / relative).read_text(encoding="utf-8"))
    refs = [
        ref.strip("'\"").strip()
        for ref in re.findall(r"url\(([^)]+)\)", source)
    ]
    local = [
        ref
        for ref in refs
        if "://" not in ref and not ref.startswith(("//", "data:"))
    ]
    return [_normalise(ref, base) for ref in local]


def worker_referenced_files(relative):
    """The worker's importScripts modules and its injection file lists."""
    source = _strip_js_comments((EXT / relative).read_text(encoding="utf-8"))
    base = (EXT / relative).parent

    imports = re.search(r"importScripts\((.*?)\)\s*;", source, re.DOTALL)
    if not imports:
        raise SystemExit(
            f"{relative} has no importScripts call - refusing to build a package from an unreadable load order"
        )
    # importScripts resolves against the worker's own location (the leading
    # slash in the current list makes each one extension-root absolute).
    found = [
        _normalise(ref, base)
        for ref in re.findall(r"""['\"]([^'\"]+\.js)['\"]""", imports.group(1))
    ]

    # chrome.scripting.executeScript file paths are always extension-root
    # relative, whatever directory the calling code sits in.
    for name in WORKER_FILE_LISTS:
        block = re.search(rf"const\s+{name}\s*=\s*\[(.*?)\]\s*;", source, re.DOTALL)
        if not block:
            raise SystemExit(
                f"{relative} no longer declares {name} - the injection file list must stay readable for packaging"
            )
        injected = re.findall(r"""['\"]([^'\"]+)['\"]""", block.group(1))
        if not injected:
            raise SystemExit(f"{relative}: {name} is empty - refusing to build a package")
        found += [_normalise(ref, EXT) for ref in injected]

    return found


# A quoted extension-relative path: no scheme, no template substitution.
QUOTED_PATH = r"""['"`]([A-Za-z0-9_][A-Za-z0-9_./-]*\.[A-Za-z0-9]+)['"`]"""


def script_referenced_files(relative):
    """Extension files a packaged script opens or reads by URL.

    Two forms are followed, both resolved against the extension root (the
    base ``chrome.runtime.getURL`` uses, whatever directory the script sits
    in): any quoted path ending ``.html``, because an extension page is only
    ever reached by URL and a constant naming one is how a script opens it;
    and any quoted path passed directly to ``chrome.runtime.getURL`` or
    ``fetch``. A quoted name that is not a file under ``extension/`` is not
    a reference - Scanner copy names Workbench pages too."""
    source = _strip_js_comments((EXT / relative).read_text(encoding="utf-8"))
    refs = re.findall(QUOTED_PATH, source)
    pages = [ref for ref in refs if ref.endswith(".html")]
    fetched = re.findall(
        r"(?:\bgetURL|\bfetch)\(\s*" + QUOTED_PATH, source
    )
    found = []
    for ref in pages + fetched:
        candidate = (EXT / ref.lstrip("/")).resolve()
        if EXT.resolve() in candidate.parents and candidate.is_file():
            found.append(_normalise(ref, EXT))
    return found


def panel_lazy_files():
    """The files the panel script loads on demand, by the constants that name them."""
    source = _strip_js_comments((EXT / PANEL_SCRIPT).read_text(encoding="utf-8"))
    base = (EXT / PANEL_SCRIPT).parent
    found = []
    for name in PANEL_LAZY_CONSTANTS:
        match = re.search(rf"const\s+{name}\s*=\s*['\"]([^'\"]+)['\"]", source)
        if not match:
            raise SystemExit(
                f"{PANEL_SCRIPT} no longer declares {name} - the file it loads on demand must stay readable for packaging"
            )
        found.append(_normalise(match.group(1), base))
    return found


def panel_opened_pages():
    """The pages the panel opens in a tab, by the constants that name them."""
    source = _strip_js_comments((EXT / PANEL_SCRIPT).read_text(encoding="utf-8"))
    found = []
    for name in PANEL_PAGE_CONSTANTS:
        match = re.search(rf"const\s+{name}\s*=\s*['\"]([^'\"]+)['\"]", source)
        if not match:
            raise SystemExit(
                f"{PANEL_SCRIPT} no longer declares {name} - the page it opens in a tab must stay readable for packaging"
            )
        found.append(_normalise(match.group(1), EXT))
    return found


def package_files():
    """Every file the store package ships, extension-relative and sorted."""
    manifest = manifest_data()
    shipped = {"manifest.json"}
    queue = list(manifest_referenced_files(manifest)) + list(LICENCE_FILES) + panel_lazy_files() + panel_opened_pages()

    while queue:
        relative = queue.pop()
        if relative in shipped:
            continue
        shipped.add(relative)
        if relative.endswith(".html"):
            queue.extend(html_referenced_files(relative))
        elif relative.endswith(".css"):
            queue.extend(css_referenced_files(relative))
        elif relative.endswith(".js") and PurePosixPath(relative).parts[0] != "vendor":
            if relative == (manifest.get("background") or {}).get("service_worker"):
                queue.extend(worker_referenced_files(relative))
            queue.extend(script_referenced_files(relative))

    missing = sorted(name for name in shipped if not (EXT / name).is_file())
    if missing:
        raise SystemExit(
            "Missing file(s) the extension loads: " + ", ".join(missing)
        )

    excluded = sorted(
        name
        for name in shipped
        if name.endswith(".md")
        or PurePosixPath(name).parts[0] == "tests"
        or name in DEVELOPMENT_ONLY
    )
    if excluded:
        raise SystemExit(
            "Development file(s) reached the store package: " + ", ".join(excluded)
        )

    return sorted(shipped)


def unreferenced_files(shipped):
    """Files under extension/ that nothing in the load graph reaches.

    Reported, not fatal: the smokes and the developer markdown are
    deliberately left behind, and a genuinely orphaned module is
    something for a person to look at rather than a build to refuse."""
    everything = {
        str(p.relative_to(EXT).as_posix())
        for p in EXT.rglob("*")
        if p.is_file()
    }
    left = {
        name
        for name in everything - set(shipped)
        if PurePosixPath(name).parts[0] != "tests"
        and not name.endswith(".md")
        and name not in DEVELOPMENT_ONLY
    }
    return sorted(left)


def build(out_dir=None):
    """Build the store zip. Returns its path."""
    require_current_whats_new()
    manifest = manifest_data()
    version = manifest["version"]
    shipped = package_files()

    out_dir = Path(out_dir) if out_dir else DIST
    out_dir.mkdir(parents=True, exist_ok=True)
    zip_path = out_dir / f"{PACKAGE_STEM}-{version}.zip"
    if zip_path.exists():
        zip_path.unlink()

    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for relative in shipped:
            info = zipfile.ZipInfo(relative, date_time=ZIP_EPOCH)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            # Pin the recorded creator OS too, so a Windows build matches a
            # POSIX build byte for byte.
            info.create_system = 3
            zf.writestr(info, (EXT / relative).read_bytes())

    return zip_path


def main(argv=None):
    argv = list(argv if argv is not None else sys.argv[1:])
    if argv:
        raise SystemExit("Usage: python tools/make_store_package.py")
    shipped = package_files()
    zip_path = build()
    print(f"Wrote {zip_path} ({len(shipped)} files)")
    orphans = unreferenced_files(shipped)
    if orphans:
        print("Not packaged (nothing in the load graph reaches them):")
        for name in orphans:
            print(f"  {name}")
    print("Kept out as development files:")
    for name, purpose in sorted(DEVELOPMENT_ONLY.items()):
        print(f"  {name} - {purpose}")


if __name__ == "__main__":
    main()
