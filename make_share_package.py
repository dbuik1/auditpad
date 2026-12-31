#!/usr/bin/env python3
"""Build the named Auditpad distribution packages.

Four packages, each self-describing:

- ``auditpad-scanner`` – the extension, load-unpacked ready (manifest.json at
  the package root);
- ``auditpad-workbench`` – the no-build web app with its bundled fonts, the
  Word libraries it writes the report and the statement with, and the
  tutorial's practice site;
- ``auditpad-report-kit`` – the Node command lines that write the report and
  the statement from an exported audit, with the modules, Word libraries
  and template they read, plus the optional Python converter and template
  re-tagger with their hash-pinned dependency manifest. The Python report
  and statement generators stay in the repository as parity references and
  never ship;
- ``auditpad-suite`` – all three together with the start-here instructions,
  keeping the repository's relative layout so the Scanner loads from
  ``extension/`` exactly as the instructions describe.

The Workbench writes both Word documents in the page, from the scripts
index.html loads, so every package that carries it generates them with
nothing installed, served or opened from disk. The Word libraries' licence
texts travel with those scripts.

Every package embeds a ``PACKAGE-MANIFEST.json`` naming the package, its product
versions (from ``distribution/versions.json``), every file with its sha256,
the licences that travel with it, and the compatibility identifiers it
honours (from ``compatibility/registry.json``). Zip entries carry a fixed
timestamp so rebuilding the same tree produces the same bytes.

The packages intentionally exclude developer hand-off markdown, smoke
tests, local report examples, exported audit JSON and generated reports.

Usage:
    python make_share_package.py                 # build all four packages
    python make_share_package.py auditpad-suite    # build one
"""
import hashlib
import json
import posixpath
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path, PurePosixPath


ROOT = Path(__file__).resolve().parent

DIST = ROOT / "dist"
# Fixed zip entry timestamp: content changes are the only source of byte
# differences between rebuilds of the same tree.
ZIP_EPOCH = (1980, 1, 1, 0, 0, 0)

# The release notes page no other page links to; the Workbench packages carry
# it so a link to it opens offline. Its generator's check gates every build.
WHATS_NEW_PAGE = "whats-new/index.html"

# The tutorial's practice site. The tutorial builds its link to it in
# script, so no link walk finds it; the packages carry the whole folder so
# the link opens offline as it does on the hosted site.
PRACTICE_SITE_DIR = "practice"

# The Scanner's development artefacts never ship.
SCANNER_EXCLUDED_PARTS = {"tests", "CLAUDE.md"}

# HTML comments, so the derived file lists read what the page loads.
HTML_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)


def app_stylesheet_files():
    """Local stylesheets index.html links, and everything they pull in.

    The bundled webfonts are reached through fonts/fonts.css rather
    than from the markup, and the SIL Open Font License requires the licence
    text to travel with the fonts, so the whole directory is packaged.
    """
    markup = (ROOT / "index.html").read_text(encoding="utf-8")
    hrefs = re.findall(r'<link[^>]+href="([^"]+)"', markup)
    return [href for href in hrefs if "://" not in href and href.endswith(".css")]


def app_script_files():
    """Every local script index.html loads, in load order.

    Derived rather than listed. The Workbench gained several shared modules
    (report prose, the content and readiness contracts, the audit schema, the
    copy catalogue, the storage contract) and a hand-maintained list silently
    fell behind, so packages shipped an index.html referencing files that were
    not in the package. Reading the markup means adding a module to the app
    cannot leave the distribution broken.

    Commented-out markup is not markup the page loads: the optional
    per-organisation configuration include ships commented out and its file is
    supplied by the deployment, so packaging it would demand a file that is
    not in the repository.
    """
    markup = HTML_COMMENT.sub("", (ROOT / "index.html").read_text(encoding="utf-8"))
    sources = re.findall(r'<script\s+src="([^"]+)"', markup)
    local = [src for src in sources if "://" not in src and not src.startswith("//")]
    if not local:
        raise SystemExit("index.html declares no local script sources – refusing to build a package")
    return local


def app_lazy_script_files():
    """Local scripts the Workbench loads on demand rather than from
    index.html, so the markup does not name them.

    The bundled WCAG sources are the one such file: the Testing coach
    loads them the first time a pass quotes them. The path is read from the
    module that loads it, so the package and the loader cannot disagree.
    """
    source = (ROOT / "app" / "workbench-wcag-retrieval.js").read_text(encoding="utf-8")
    match = re.search(r"const\s+SNAPSHOT_SCRIPT\s*=\s*'([^']+)'", source)
    if not match:
        raise SystemExit(
            "workbench-wcag-retrieval.js no longer declares SNAPSHOT_SCRIPT – the bundled WCAG sources must stay readable for packaging"
        )
    return [match.group(1)]


def _unique(names):
    seen = set()
    ordered = []
    for name in names:
        if name in seen:
            continue
        seen.add(name)
        ordered.append(name)
    return ordered


def _font_directory_files():
    """The tracked files of fonts/: binaries, stylesheet and the licence
    texts of the SIL Open Font License. The directory's developer notes and
    hash manifest stay behind – they describe regeneration tooling that is
    not packaged."""
    return sorted(
        path for path in _tracked_files()
        if posixpath.dirname(path) == "fonts"
        and posixpath.basename(path) not in ("README.md", "fonts.sha256")
    )


def _practice_site_files():
    """The tracked files of the tutorial's practice site: its pages,
    stylesheet, script, images and answer key."""
    return sorted(
        path for path in _tracked_files()
        if path.startswith(f"{PRACTICE_SITE_DIR}/")
    )


def _tracked_files():
    """The set of git-tracked paths. Every file list is gated on it so an
    ignored or untracked local artefact (an exported audit, a generated
    report, a scratch note) can never ride into a package."""
    result = subprocess.run(
        ["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, text=True
    )
    if result.returncode != 0:
        raise SystemExit("git ls-files failed – packaging needs the repository checkout to know which files are tracked")
    return {path for path in result.stdout.split("\0") if path}


def _python_tool_closure(entry_files):
    """Entry tools plus every repository-local module and data file they
    reference. Derived, not listed: the report kit once shipped without
    the content-contract module its generator imports on line one, so a
    recipient's first run was a ModuleNotFoundError. Import lines
    (including indented and comma-separated ones) are resolved to
    report-kit/ .py files; quoted .json/.js/.docx literals are shipped as
    data files only when git tracks them, including the ones a report kit
    keeps in its own folder. Names are relative to report-kit/, where both
    the repository and the packages keep them.
    """
    tracked = _tracked_files()
    shipped = set(entry_files)
    queue = [name for name in entry_files if name.endswith(".py")]
    while queue:
        source = (ROOT / "report-kit" / queue.pop()).read_text(encoding="utf-8")
        module_names = []
        for line in source.splitlines():
            statement = line.strip()
            from_match = re.match(r"from\s+([A-Za-z_][A-Za-z0-9_]*)\s+import\b", statement)
            if from_match:
                module_names.append(from_match.group(1))
                continue
            import_match = re.match(r"import\s+(.+)", statement)
            if import_match:
                for part in import_match.group(1).split(","):
                    module_names.append(part.strip().split(" as ")[0].split(".")[0])
        for module in module_names:
            candidate = f"{module}.py"
            if f"report-kit/{candidate}" in tracked and candidate not in shipped:
                shipped.add(candidate)
                queue.append(candidate)
        for match in re.finditer(r"""['\"]([A-Za-z0-9_][A-Za-z0-9_./-]*\.(?:json|js|docx))['\"]""", source):
            candidate = match.group(1)
            if f"report-kit/{candidate}" in tracked:
                shipped.add(candidate)
    return sorted(shipped)


# The licence texts of the Word libraries index.html loads. The minified
# builds carry only a banner, and the MIT License asks for the notice to
# accompany every copy, so the texts travel with the scripts. The XML parser vendored beside
# them serves Node alone and is never loaded by the page.
WORD_LIBRARY_LICENCE_TEXTS = (
    "vendor/docx/DOCXTEMPLATER-LICENSE.txt",
    "vendor/docx/PIZZIP-LICENSE.txt",
    "vendor/docx/pizzip.min.js.LICENSE.txt",
    "vendor/docx/PAKO-LICENSE.txt",
)
XML_PARSER_LICENCE_TEXT = "vendor/docx/xmldom/XMLDOM-LICENSE.txt"

# The Workbench draws its icons from Lucide, whose licence asks for its text
# to accompany every copy of the glyphs.
ICON_LICENCE_TEXT = "vendor/lucide/LUCIDE-LICENSE.txt"


# The command lines that write the Word report and the statement outside
# the browser. They run on Node alone. Each resolves the modules, the
# vendored Word libraries and the report template from the folder above
# tools/, so all of them travel at their repository paths.
NODE_CLI_ENTRIES = ("tools/generate-report.js", "tools/generate-statement.js", "tools/generate-acr.js")
NODE_CLI_DATA = ("report-kit/report_template_tagged.docx",)
NODE_VENDOR_DIRECTORY = "vendor/docx/"
REQUIRE_RELATIVE = re.compile(r"""require\(\s*['"](\.{1,2}/[^'"]+)['"]\s*\)""")
REQUIRE_FROM_ROOT = re.compile(r"""require\(\s*path\.join\(\s*ROOT\s*,((?:\s*['"][^'"]+['"]\s*,?)+)\s*\)\s*\)""")


# Links a page follows, as opposed to resources it loads.
PAGE_LINK = re.compile(r"""<a\s[^>]*href=["']([^"']+)["']""")
# Scripts a linked page loads. The Workbench's own scripts come from
# app_script_files(); the pages beside it load theirs by relative path.
PAGE_SCRIPT = re.compile(r"""<script\s[^>]*src=["']([^"']+)["']""")
PAGE_STYLESHEET = re.compile(r"""<link\s[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["']""")
NON_LOCAL_LINK = re.compile(r"^(?:[A-Za-z][A-Za-z0-9+.-]*:|//|#)")


def _linked_page_target(page, href):
    """The repository path a local link on ``page`` opens, or None for an
    in-page, external or non-file link. A folder link stops the build: a
    copy opened from disk shows a folder listing there, not the page."""
    if NON_LOCAL_LINK.match(href):
        return None
    path = href.split("#", 1)[0].split("?", 1)[0]
    if not path:
        return None
    target = posixpath.normpath(posixpath.join(posixpath.dirname(page), path))
    if target == ".." or target.startswith("../"):
        raise SystemExit(f"{page} links to {href}, outside the package – link only to files the package carries")
    if path.endswith("/") or path in (".", ".."):
        raise SystemExit(f"{page} links to the folder {href} – end the link with index.html so a copy opened from disk opens the page")
    return target


def app_linked_pages():
    """Local files the Workbench's pages link to, followed page by page,
    and the scripts and stylesheets the pages beside the Workbench load.

    The footer of index.html links to the accessibility statement, the
    privacy policy and the support page, and they link to one another, so a
    package that opens the Workbench carries every page a recipient can
    reach from it. A link to a file git does not track stops the build: the
    recipient would otherwise open a missing page.
    """
    tracked = _tracked_files()
    reached = {"index.html"}
    linked = []
    queue = ["index.html"]
    while queue:
        page = queue.pop(0)
        markup = HTML_COMMENT.sub("", (ROOT / page).read_text(encoding="utf-8"))
        scripts = [*PAGE_SCRIPT.findall(markup), *PAGE_STYLESHEET.findall(markup)] if page != "index.html" else []
        for href in [*PAGE_LINK.findall(markup), *scripts]:
            target = _linked_page_target(page, href)
            if target is None or target in reached:
                continue
            if target not in tracked:
                raise SystemExit(
                    f"{page} links to {href}, which git does not track – commit {target} or remove the link"
                )
            reached.add(target)
            linked.append(target)
            if target.endswith(".html"):
                queue.append(target)
    return linked


def _resolve_module(candidate, tracked):
    for name in (candidate, f"{candidate}.js", f"{candidate}/index.js"):
        if name in tracked:
            return name
    return None


def node_cli_files():
    """The Node command lines plus every repository file they load.

    Modules are followed through ``require('./name.js')`` and
    ``require(path.join(ROOT, 'name.js'))``, ROOT being the repository root
    in every tool that declares it. The Word libraries are read by path
    rather than required, so the whole vendored directory travels, licence
    texts included. A require that names no tracked file stops the build:
    the recipient would otherwise meet the missing module on first run.
    """
    tracked = _tracked_files()
    shipped = set()
    queue = list(NODE_CLI_ENTRIES)
    while queue:
        name = queue.pop()
        if name in shipped:
            continue
        shipped.add(name)
        source = (ROOT / name).read_text(encoding="utf-8")
        base = posixpath.dirname(name)
        candidates = [posixpath.normpath(posixpath.join(base, rel)) for rel in REQUIRE_RELATIVE.findall(source)]
        for arguments in REQUIRE_FROM_ROOT.findall(source):
            candidates.append("/".join(re.findall(r"""['"]([^'"]+)['"]""", arguments)))
        for candidate in candidates:
            resolved = _resolve_module(candidate, tracked)
            if resolved is None:
                raise SystemExit(
                    f"{name} requires {candidate}, which git does not track – the command line would fail on a recipient's machine"
                )
            queue.append(resolved)
    missing = [path for path in NODE_CLI_DATA if path not in tracked]
    if missing:
        raise SystemExit("The command line reads untracked file(s): " + ", ".join(missing))
    vendored = {path for path in tracked if path.startswith(NODE_VENDOR_DIRECTORY)}
    return sorted(shipped | vendored | set(NODE_CLI_DATA))


def _scanner_files():
    """The extension's tracked files, minus development artefacts,
    extension-relative. An export saved under extension/, or any other
    untracked file there, stays out of the package."""
    files = []
    for path in _tracked_files():
        if not path.startswith("extension/"):
            continue
        relative = PurePosixPath(path).relative_to("extension")
        if relative.parts[0] in SCANNER_EXCLUDED_PARTS:
            continue
        files.append(relative.as_posix())
    return sorted(files)


# Each product declares its own version in the source it ships: the Scanner
# in its manifest, the Workbench in a single constant and the report kit in
# report-kit/report-kit-version.json, which its command lines require.
# Reading the declarations is a build-time check, so matching the literal is
# enough – no module is imported to ask it.
VERSION_CONSTANTS = {
    "workbench": ("app/workbench-utils.js", re.compile(r"""WORKBENCH_VERSION\s*=\s*['"]([^'"]+)['"]""")),
    "report-kit": ("report-kit/report-kit-version.json", re.compile(r"""["']version["']\s*:\s*["']([^"']+)["']""")),
}


def declared_version(relative_path, pattern):
    source = (ROOT / relative_path).read_text(encoding="utf-8")
    match = pattern.search(source)
    if not match:
        raise SystemExit(
            f"{relative_path} declares no version constant – packaging cannot verify the version it would ship"
        )
    return match.group(1)


def load_versions():
    versions = json.loads((ROOT / "distribution" / "versions.json").read_text(encoding="utf-8"))
    scanner_manifest = json.loads((ROOT / "extension" / "manifest.json").read_text(encoding="utf-8"))
    sources = {"scanner": ("extension/manifest.json", scanner_manifest["version"])}
    for product, (relative_path, pattern) in VERSION_CONSTANTS.items():
        sources[product] = (relative_path, declared_version(relative_path, pattern))
    for product, (source, actual) in sources.items():
        declared = versions["products"][product]
        if declared != actual:
            raise SystemExit(
                f"distribution/versions.json declares {product} {declared} but {source} says {actual} – align them before packaging"
            )
    return versions


def registry_compatibility():
    """The compatibility identifiers a recipient can rely on, taken from the
    maintained registry rather than a second hand-kept list."""
    registry = json.loads((ROOT / "compatibility" / "registry.json").read_text(encoding="utf-8"))
    by_id = {entry["id"]: entry["value"] for entry in registry["entries"]}

    # Every registered version of a format, so a version added to the
    # registry reaches the manifest without a second edit here.
    def versions_of(prefix):
        values = sorted(value for key, value in by_id.items() if key.startswith(prefix))
        if not values:
            raise SystemExit(f"compatibility/registry.json registers no {prefix}* entry – packaging cannot state what it honours")
        return values

    return {
        "scannerExportFormat": by_id["scanner-export-format"],
        "scannerExportVersions": versions_of("scanner-export-version-"),
        "workbenchAuditSchema": by_id["workbench-audit-schema"],
        "workbenchAuditVersions": versions_of("workbench-audit-version-"),
        "reportReadinessContract": by_id["report-readiness-contract"],
        "reportReadinessVersion": by_id["report-readiness-version-1"],
    }


LICENCES = {
    "product": {"component": "Auditpad", "licence": "MIT", "file": "LICENSE"},
    "axe": {"component": "axe-core (vendored)", "licence": "MPL-2.0", "file": "vendor/AXE-CORE-LICENSE.txt"},
    "franc": {"component": "franc (vendored)", "licence": "MIT", "file": "vendor/FRANC-LICENSE.txt"},
    "fonts": {"component": "Atkinson Hyperlegible Next, DM Sans and JetBrains Mono (bundled)", "licence": "OFL-1.1", "file": "fonts/OFL-atkinsonhyperlegiblenext.txt, fonts/OFL-dmsans.txt, fonts/OFL-jetbrainsmono.txt"},
    "scanner-fonts": {"component": "Atkinson Hyperlegible Next and JetBrains Mono (bundled)", "licence": "OFL-1.1", "file": "fonts/OFL-atkinsonhyperlegiblenext.txt, fonts/OFL-jetbrainsmono.txt"},
    "icons": {"component": "Lucide icons (vendored)", "licence": "ISC; some glyphs derive from Feather (MIT)", "file": ICON_LICENCE_TEXT},
    "scanner-icons": {"component": "Lucide icons (vendored)", "licence": "ISC; some glyphs derive from Feather (MIT)", "file": "vendor/LUCIDE-LICENSE.txt"},
    "suite-axe": {"component": "axe-core (vendored)", "licence": "MPL-2.0", "file": "extension/vendor/AXE-CORE-LICENSE.txt"},
    "suite-franc": {"component": "franc (vendored)", "licence": "MIT", "file": "extension/vendor/FRANC-LICENSE.txt"},
    "suite-icons": {"component": "Lucide icons (vendored)", "licence": "ISC; some glyphs derive from Feather (MIT)", "file": f"{ICON_LICENCE_TEXT}, extension/vendor/LUCIDE-LICENSE.txt"},
    # The W3C licences ask for a link to each document, its copyright line
    # and its status wherever a portion is copied; the data file carries
    # all three for every source, so it is its own notice.
    "wcag": {"component": "WCAG 2.2 and Understanding WCAG 2.2 text (bundled)", "licence": "W3C Document License; W3C Software and Document License", "file": "vendor/wcag-sources.js"},
    "python": {
        "component": "Python dependencies of the optional converter and template re-tagger (installed, not bundled)",
        "licence": "per-package pins in report-kit/requirements.txt",
        "file": "report-kit/requirements.txt",
    },
    # PizZip and docxtemplater are dual licensed and taken under the MIT License; the
    # PizZip build embeds pako.
    "word": {"component": "PizZip, pako and docxtemplater (vendored)", "licence": "MIT; pako is MIT AND Zlib", "file": ", ".join(WORD_LIBRARY_LICENCE_TEXTS)},
    # The command lines also carry the XML parser the libraries need under
    # Node.
    "word-node": {
        "component": "PizZip, pako, docxtemplater and @xmldom/xmldom (vendored)",
        "licence": "MIT; pako is MIT AND Zlib",
        "file": ", ".join([*WORD_LIBRARY_LICENCE_TEXTS, XML_PARSER_LICENCE_TEXT]),
    },
}


def package_definitions(versions):
    """Package name -> products, licences and {package path: repo path}."""
    workbench = {"LICENSE": "LICENSE", "index.html": "index.html"}
    if WHATS_NEW_PAGE not in _tracked_files():
        raise SystemExit(f"{WHATS_NEW_PAGE} is not tracked by git – generate it with python3 tools/make_whats_new.py and commit it")
    workbench[WHATS_NEW_PAGE] = WHATS_NEW_PAGE
    for rel in _unique([
        *app_script_files(), *app_lazy_script_files(), *app_stylesheet_files(), *_font_directory_files(),
        *app_linked_pages(), *_practice_site_files(),
    ]):
        workbench[rel] = rel
    for rel in WORD_LIBRARY_LICENCE_TEXTS:
        workbench[rel] = rel
    workbench[ICON_LICENCE_TEXT] = ICON_LICENCE_TEXT

    # The report and statement are generated with Node. Python remains only
    # for the tools with no Node counterpart: converting an existing Word
    # report to JSON and re-tagging the template after its master changes.
    python_files = _python_tool_closure([
        "word_report_to_json.py",
        "make_tagged_template.py",
        "report_template_master.docx",
        "report_template_tagged.docx",
        "requirements.txt",
    ])
    # The kit package keeps the repository layout, as the suite does, so
    # one set of instructions serves both.
    report_kit = {"LICENSE": "LICENSE"}
    for rel in node_cli_files():
        report_kit[rel] = rel
    for rel in python_files:
        report_kit[f"report-kit/{rel}"] = f"report-kit/{rel}"

    scanner = {"LICENSE": "LICENSE"}
    for rel in _scanner_files():
        scanner[rel] = f"extension/{rel}"

    suite = {"SHARE_PACKAGE_INSTRUCTIONS.md": "SHARE_PACKAGE_INSTRUCTIONS.md"}
    suite.update(workbench)
    suite.update(report_kit)
    for rel in _scanner_files():
        suite[f"extension/{rel}"] = f"extension/{rel}"

    # Start-here text for the packages whose contents do not explain
    # themselves. The Scanner package already carries its own README (the
    # extension's install guide lands at the package root); the suite
    # carries the shared instructions file.
    workbench_readme = (
        "# Auditpad Workbench\n\n"
        "The browser audit workspace. Open `index.html` in a browser –\n"
        "everything runs locally, and the audit stays on your machine.\n\n"
        "## Generating the Word report and the accessibility statement\n\n"
        "The Workbench writes both documents in your browser. Open\n"
        "**Final report**, then choose **Generate Word report**; the statement has its own\n"
        "**Download Word statement** action. Nothing is installed or fetched.\n\n"
        "For the command line instead, the `auditpad-report-kit` package generates\n"
        "both from an exported audit JSON with Node.js.\n\n"
        "`PACKAGE-MANIFEST.json` lists this package's contents, versions and\n"
        "licences.\n"
    )
    report_kit_readme = (
        "# Auditpad Report Kit\n\n"
        "Writes the Word report and the accessibility statement from a\n"
        "Workbench JSON export, on your machine.\n\n"
        "## Install Node.js\n\n"
        "Install Node.js 22 or later once: download the LTS installer from\n"
        "https://nodejs.org and run it. Nothing else is installed – the Word\n"
        "libraries travel in the `vendor` folder.\n\n"
        "## Generate the report and the statement\n\n"
        "In PowerShell, move into this package folder, then run:\n\n"
        "```powershell\n"
        "node tools\\generate-report.js \"your-export.json\"\n"
        "node tools\\generate-statement.js \"your-export.json\"\n"
        "```\n\n"
        "Both documents are written to `report-kit\\generated-reports\\`. Add an\n"
        "output path after the export to write somewhere else. To put the report\n"
        "into your organisation's own Word template, add\n"
        "`--template \"organisation-template.docx\"`; mark where the report goes\n"
        "with a paragraph holding only `{{@body}}`.\n\n"
        "## Tools that need Python\n\n"
        "Two optional tools still need Python 3.11 or later. Install their\n"
        "pinned packages once:\n\n"
        "```powershell\n"
        "py -3 -m pip install --require-hashes -r report-kit\\requirements.txt\n"
        "```\n\n"
        "`py -3 report-kit\\word_report_to_json.py \"existing report.docx\" \"converted-audit.json\"`\n"
        "converts an existing Word report to JSON, including reviewers'\n"
        "comments. `py -3 report-kit\\make_tagged_template.py` re-tags the Word\n"
        "template after its master changes.\n\n"
        "A report format your organisation keeps in its own overlay folder is\n"
        "generated by the same command: set `FETTLE_OVERLAY` to the overlay\n"
        "folder and add `--kit your-format-id`.\n\n"
        "`PACKAGE-MANIFEST.json` lists this package's contents, versions and\n"
        "licences.\n"
    )

    products = versions["products"]
    return {
        "auditpad-scanner": {
            "version": products["scanner"],
            "products": {"scanner": products["scanner"]},
            "licences": [LICENCES["product"], LICENCES["axe"], LICENCES["franc"], LICENCES["scanner-fonts"], LICENCES["scanner-icons"], LICENCES["wcag"]],
            "files": scanner,
            "generated": {},
        },
        "auditpad-workbench": {
            "version": products["workbench"],
            "products": {"workbench": products["workbench"]},
            "licences": [LICENCES["product"], LICENCES["fonts"], LICENCES["icons"], LICENCES["wcag"], LICENCES["word"]],
            "files": workbench,
            "generated": {"README.md": workbench_readme},
        },
        "auditpad-report-kit": {
            "version": products["report-kit"],
            "products": {"report-kit": products["report-kit"]},
            "licences": [LICENCES["product"], LICENCES["word-node"], LICENCES["python"]],
            "files": report_kit,
            "generated": {"README.md": report_kit_readme},
        },
        "auditpad-suite": {
            "version": versions["suite"],
            "products": dict(products),
            "licences": [
                LICENCES["product"], LICENCES["suite-axe"], LICENCES["suite-franc"], LICENCES["fonts"], LICENCES["suite-icons"], LICENCES["wcag"],
                LICENCES["word-node"], LICENCES["python"],
            ],
            "files": suite,
            "generated": {},
        },
    }


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def build_package(name, definition, versions):
    # Windows and default macOS filesystems fold case, so two package paths
    # differing only by case are one path there and silently overwrite each
    # other. The scanner package once shipped MANIFEST.json beside the
    # extension's manifest.json for exactly this reason.
    folded = {}
    for candidate in [*definition["files"], *definition["generated"], "PACKAGE-MANIFEST.json"]:
        key = candidate.lower()
        if key in folded and folded[key] != candidate:
            raise SystemExit(
                f"{name}: {candidate} and {folded[key]} collide on case-insensitive filesystems – rename one"
            )
        folded[key] = candidate

    # Version-named, not date-named: the same tree must rebuild to the
    # same bytes on any day, so nothing date-shaped may enter the arcnames.
    stamp = definition["version"]
    out_dir = DIST / f"{name}-{stamp}"
    zip_path = DIST / f"{name}-{stamp}.zip"

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    missing = [repo for repo in definition["files"].values() if not (ROOT / repo).exists()]
    if missing:
        raise SystemExit(f"{name}: missing file(s): " + ", ".join(sorted(set(missing))))

    manifest_files = []
    for package_path, repo_path in sorted(definition["files"].items()):
        src = ROOT / repo_path
        dest = out_dir / package_path
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
        manifest_files.append({"path": package_path, "sha256": sha256_of(src)})
    for package_path, content in sorted(definition["generated"].items()):
        dest = out_dir / package_path
        # Bytes, not text: text mode translates newlines to CRLF on Windows,
        # which broke the recorded sha256 of every generated file there.
        dest.write_bytes(content.encode("utf-8"))
        manifest_files.append({"path": package_path, "sha256": hashlib.sha256(content.encode("utf-8")).hexdigest()})
    manifest_files.sort(key=lambda entry: entry["path"])

    manifest = {
        "package": name,
        "suiteVersion": versions["suite"],
        "products": definition["products"],
        "licences": definition["licences"],
        "compatibility": registry_compatibility(),
        "files": manifest_files,
    }
    (out_dir / "PACKAGE-MANIFEST.json").write_bytes(
        (json.dumps(manifest, indent="\t", sort_keys=True) + "\n").encode("utf-8")
    )

    if zip_path.exists():
        zip_path.unlink()
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for file in sorted(out_dir.rglob("*")):
            if not file.is_file():
                continue
            arcname = f"{out_dir.name}/{PurePosixPath(file.relative_to(out_dir).as_posix())}"
            info = zipfile.ZipInfo(arcname, date_time=ZIP_EPOCH)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            # Pin the recorded creator OS too, so a Windows build matches a
            # POSIX build byte for byte.
            info.create_system = 3
            zf.writestr(info, file.read_bytes())

    print(f"Wrote {out_dir}")
    print(f"Wrote {zip_path}")


def require_current_whats_new():
    """Refuse to build when the What's-new pages are out of date with their data."""
    tools = str(ROOT / "tools")
    if tools not in sys.path:
        sys.path.insert(0, tools)
    import make_whats_new
    make_whats_new.require_current()


def main(argv=None):
    requested = list(argv if argv is not None else sys.argv[1:])
    versions = load_versions()
    require_current_whats_new()
    definitions = package_definitions(versions)
    unknown = [name for name in requested if name not in definitions]
    if unknown:
        raise SystemExit("Unknown package(s): " + ", ".join(unknown) + ". Known: " + ", ".join(definitions))
    for name in requested or definitions:
        build_package(name, definitions[name], versions)


if __name__ == "__main__":
    main()
