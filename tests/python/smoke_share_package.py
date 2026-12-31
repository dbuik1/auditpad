#!/usr/bin/env python3
"""Focused smoke for the named distribution packages.

Each package must be self-describing and contain only declared files: the
embedded PACKAGE-MANIFEST.json is checked both ways against the package contents,
every recorded sha256 is recomputed, versions must agree with
distribution/versions.json and the version each product declares in the source
it ships, and rebuilding a package must reproduce the zip byte for byte.
The report and the statement are generated outside the browser with the
Node command lines, so the report kit and the suite carry those with the
modules, Word libraries and template they read, and no package carries the
Python report or statement generator.
tests/python/smoke_packaged_node_cli.py runs the command lines from an
unpacked package.

The Workbench writes the Word documents in the page, so every package that
carries it must carry the Word libraries index.html loads together with
their licence texts, and no package carries a Python runtime for the
browser. SHARE_PACKAGE_INSTRUCTIONS.md must put the browser route first,
say that both a served and a double-clicked copy generate, name the
package each generation route needs, give the command line in its Node
form, and keep Python to the tools that still need it.

Run: python tests/python/smoke_share_package.py
"""
import hashlib
import json
import posixpath
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(ROOT))

import make_share_package  # noqa: E402

failures = []


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


versions = json.loads((ROOT / "distribution" / "versions.json").read_text(encoding="utf-8"))
scanner_manifest = json.loads((ROOT / "extension" / "manifest.json").read_text(encoding="utf-8"))
check(
    "the declared scanner version matches the extension manifest",
    versions["products"]["scanner"] == scanner_manifest["version"],
    f"{versions['products']['scanner']} != {scanner_manifest['version']}",
)

for product, (relative_path, pattern) in make_share_package.VERSION_CONSTANTS.items():
    declared_constant = make_share_package.declared_version(relative_path, pattern)
    check(
        f"the declared {product} version matches the constant in {relative_path}",
        versions["products"][product] == declared_constant,
        f"{versions['products'][product]} != {declared_constant}",
    )

# The Python reference generator takes its version from the same file the
# Node command lines and the packager read. Importing it needs docxtpl.
import importlib.util  # noqa: E402

if importlib.util.find_spec("docxtpl") is not None:
    sys.path.insert(0, str(KIT))
    import generate_report  # noqa: E402

    check(
        "the Python reference generator reads the Report Kit version from report-kit-version.json",
        generate_report.REPORT_KIT_VERSION == versions["products"]["report-kit"],
        f"{generate_report.REPORT_KIT_VERSION} != {versions['products']['report-kit']}",
    )
else:
    print("NOTE: docxtpl is not installed here – the Python reference generator's version was not read.")

# The refusal, not only the agreement: a number that drifts in either
# direction has to stop the build rather than ship a mislabelled package.
_declared_version = make_share_package.declared_version
try:
    make_share_package.declared_version = lambda relative_path, pattern: "9.9.9"
    try:
        make_share_package.load_versions()
        drift_refused = False
    except SystemExit:
        drift_refused = True
finally:
    make_share_package.declared_version = _declared_version
check("packaging stops when a declared version drifts from versions.json", drift_refused)

try:
    make_share_package.declared_version("LICENSE", make_share_package.VERSION_CONSTANTS["workbench"][1])
    absence_refused = False
except SystemExit:
    absence_refused = True
check("packaging stops when a product source carries no version constant", absence_refused)

raw_markup = (ROOT / "index.html").read_text(encoding="utf-8")
markup = re.sub(r"<!--.*?-->", "", raw_markup, flags=re.DOTALL)
declared = [
    src for src in re.findall(r'<script\s+src="([^"]+)"', markup)
    if "://" not in src and not src.startswith("//")
]
check("index.html declares local script sources", bool(declared))

# The optional per-organisation configuration include ships commented out and
# its file comes from the deployment, so the package must not demand it.
commented_sources = [
    src for src in re.findall(r'<script\s+src="([^"]+)"', raw_markup)
    if src not in declared
]
check(
    "commented-out script tags are not packaged as declared sources",
    all(not (ROOT / src).exists() for src in commented_sources)
    and all(src not in make_share_package.app_script_files() for src in commented_sources),
    f"commented sources: {commented_sources}",
)

definitions = make_share_package.package_definitions(versions)
check(
    "the four named packages are defined",
    set(definitions) == {"auditpad-scanner", "auditpad-workbench", "auditpad-report-kit", "auditpad-suite"},
)

workbench_files = definitions["auditpad-workbench"]["files"]
missing_scripts = [src for src in declared if src not in workbench_files]
check("every script index.html loads is in the Workbench package", not missing_scripts, f"missing: {missing_scripts}")

# Load order is load-bearing: script.js throws immediately when a shared
# module has not been evaluated first, so the package definition must
# preserve the order index.html declares.
packaged_scripts = [name for name in workbench_files if name in declared]
check(
    "packaged scripts preserve the load order index.html declares",
    packaged_scripts == declared,
    f"{packaged_scripts} != {declared}",
)

# The footer of index.html links to these three pages under either mode, so
# every package that opens the Workbench has to carry them.
FOOTER_PAGES = {"accessibility/index.html", "privacy/index.html", "support/index.html"}
for name in ("auditpad-workbench", "auditpad-suite"):
    files = definitions[name]["files"]
    check(
        f"{name} carries the pages the Workbench footer links to",
        all(files.get(path) == path for path in FOOTER_PAGES),
        f"missing: {sorted(path for path in FOOTER_PAGES if files.get(path) != path)}",
    )

# A link to an untracked page stops the build rather than ship a footer
# that opens a missing page.
_tracked = make_share_package._tracked_files
try:
    make_share_package._tracked_files = lambda: _tracked() - {"privacy/index.html"}
    try:
        make_share_package.app_linked_pages()
        untracked_page_refused = False
    except SystemExit:
        untracked_page_refused = True
finally:
    make_share_package._tracked_files = _tracked
check("packaging stops when a Workbench page links to a file git does not track", untracked_page_refused)

# Packages ship tracked files only: an export saved under extension/, or a
# stray file beside the fonts, never rides along. Hiding one tracked file of
# each from the tracked set stands in for such a file.
FONT_PROBE = "fonts/dm-sans-normal-300-700-latin.woff2"
try:
    make_share_package._tracked_files = lambda: _tracked() - {"extension/manifest.json", FONT_PROBE}
    untracked_definitions = make_share_package.package_definitions(versions)
finally:
    make_share_package._tracked_files = _tracked
check(
    "the Scanner and suite packages leave out a file under extension/ that git does not track",
    "manifest.json" not in untracked_definitions["auditpad-scanner"]["files"]
    and "extension/manifest.json" not in untracked_definitions["auditpad-suite"]["files"]
    and "manifest.json" in definitions["auditpad-scanner"]["files"],
)
check(
    "the Workbench and suite packages leave out a file under fonts/ that git does not track",
    FONT_PROBE not in untracked_definitions["auditpad-workbench"]["files"]
    and FONT_PROBE not in untracked_definitions["auditpad-suite"]["files"]
    and FONT_PROBE in definitions["auditpad-workbench"]["files"],
)

# Exact-path markdown allow-list: a stray developer README anywhere else
# (fonts/README.md was shipping this way) must fail, not slip through on
# its basename.
ALLOWED_MARKDOWN = {"SHARE_PACKAGE_INSTRUCTIONS.md", "README.md", "extension/README.md"}
for name, definition in definitions.items():
    packaged_markdown = set(definition["files"]) | set(definition["generated"])
    dev_markdown = [
        path for path in packaged_markdown
        if path.endswith(".md") and path not in ALLOWED_MARKDOWN
    ]
    check(f"{name} packages no developer hand-off markdown", not dev_markdown, f"found: {dev_markdown}")
    test_files = [path for path in definition["files"] if "tests/" in path or path.startswith("tests")]
    check(f"{name} packages no test files", not test_files, f"found: {test_files}")
    check(f"{name} carries the product licence", "LICENSE" in definition["files"])
    check(
        f"{name} carries start-here instructions",
        "SHARE_PACKAGE_INSTRUCTIONS.md" in definition["files"]
        or "README.md" in definition["files"]
        or "README.md" in definition["generated"],
    )
    # Windows and default macOS fold case: paths differing only by case are
    # one path there, so a package carrying both would silently lose one on
    # a recipient's machine.
    all_paths = [*definition["files"], *definition["generated"], "PACKAGE-MANIFEST.json"]
    case_folded = {}
    collisions = []
    for candidate in all_paths:
        key = candidate.lower()
        if key in case_folded and case_folded[key] != candidate:
            collisions.append(f"{candidate} / {case_folded[key]}")
        case_folded[key] = candidate
    check(f"{name} has no case-colliding paths", not collisions, "; ".join(collisions))

check(
    "the fonts developer notes stay out of the packages",
    "fonts/README.md" not in definitions["auditpad-workbench"]["files"]
    and "fonts/README.md" not in definitions["auditpad-suite"]["files"]
    and "fonts/fonts.sha256" not in definitions["auditpad-workbench"]["files"]
    and "fonts/fonts.sha256" not in definitions["auditpad-suite"]["files"],
)

check(
    "the scanner package excludes the development artefacts by name",
    "CLAUDE.md" not in definitions["auditpad-scanner"]["files"]
    and "vendor/AXE-CORE-LICENSE.txt" in definitions["auditpad-scanner"]["files"]
    and "vendor/FRANC-LICENSE.txt" in definitions["auditpad-scanner"]["files"],
)

# The vendored language identifier: MIT, so its text has to reach every
# recipient of a package that carries the extension.
for name in ("auditpad-scanner", "auditpad-suite"):
    prefix = "" if name == "auditpad-scanner" else "extension/"
    check(
        f"{name} carries the vendored identifier with its licence text",
        f"{prefix}vendor/franc.js" in definitions[name]["files"]
        and f"{prefix}vendor/FRANC-LICENSE.txt" in definitions[name]["files"],
    )
    check(
        f"{name} declares the vendored identifier's licence",
        any(
            entry["licence"] == "MIT" and "franc" in entry["component"]
            for entry in definitions[name]["licences"]
        ),
    )

# The bundled WCAG sources are loaded on demand, so no script tag in
# index.html names them; a package that opens the Workbench has to carry the
# file anyway, at the path the loader asks for, and declare the W3C terms.
for name in ("auditpad-workbench", "auditpad-suite"):
    check(
        f"{name} carries the bundled WCAG sources at the path the Workbench loads them from",
        make_share_package.app_lazy_script_files() == ["vendor/wcag-sources.js"]
        and "vendor/wcag-sources.js" in definitions[name]["files"]
        and "app/workbench-wcag-retrieval.js" in definitions[name]["files"],
    )
    check(
        f"{name} declares the W3C licences the bundled text is used under",
        any(
            "W3C Document License" in entry["licence"] and entry["file"] == "vendor/wcag-sources.js"
            for entry in definitions[name]["licences"]
        ),
    )
# The Scanner's Testing coach quotes the same text from its own mirror,
# loaded by the panel on demand, so both packages that carry the extension
# carry that copy and declare the same terms.
for name in ("auditpad-scanner", "auditpad-suite"):
    prefix = "" if name == "auditpad-scanner" else "extension/"
    check(
        f"{name} carries the Scanner's copy of the WCAG sources and the coach modules",
        f"{prefix}vendor/wcag-sources.js" in definitions[name]["files"]
        and f"{prefix}shared/workbench-coach.js" in definitions[name]["files"]
        and f"{prefix}shared/workbench-wcag-retrieval.js" in definitions[name]["files"]
        and f"{prefix}shared/wcag-exceptions.js" in definitions[name]["files"],
    )
check(
    "auditpad-scanner declares the W3C licences its bundled text is used under",
    any(
        "W3C Document License" in entry["licence"] and entry["file"] == "vendor/wcag-sources.js"
        for entry in definitions["auditpad-scanner"]["licences"]
    ),
)
check(
    "the bundled WCAG sources stay out of the report kit",
    not any("wcag-sources" in path for path in definitions["auditpad-report-kit"]["files"]),
)

check(
    "the report kit ships the converter's local module and data closure",
    {"report-kit/word_report_to_json.py", "report-kit/report_content_contract.py",
     "report-kit/fettle_overlay.py", "report-kit/report-content-contract.json",
     "report-kit/requirements.txt"} <= set(definitions["auditpad-report-kit"]["files"]),
)

# The Node command lines replace the Python generators outside the
# browser. Each resolves its modules from the folder above tools/, so the
# report kit and the suite carry them at their repository paths.
NODE_CLI = make_share_package.node_cli_files()
check(
    "the command-line closure starts from both Node generators and carries their runtime",
    {"tools/generate-report.js", "tools/generate-statement.js", "tools/docx-runtime.js",
     "app/report-document.js", "app/statement-document.js", "app/report-docx-writer.js",
     "report-kit/report_template_tagged.docx", "report-kit/report-kit-version.json",
     make_share_package.XML_PARSER_LICENCE_TEXT,
     *make_share_package.WORD_LIBRARY_LICENCE_TEXTS} <= set(NODE_CLI),
)
for name in ("auditpad-report-kit", "auditpad-suite"):
    files = definitions[name]["files"]
    check(
        f"{name} carries the Node command lines with everything they load",
        all(files.get(path) == path for path in NODE_CLI),
        f"missing: {[path for path in NODE_CLI if files.get(path) != path]}",
    )
    check(
        f"{name} declares the licences of the Word libraries and the XML parser",
        any(
            "xmldom" in entry["component"] and make_share_package.XML_PARSER_LICENCE_TEXT in entry["file"]
            for entry in definitions[name]["licences"]
        ),
    )
for name, definition in definitions.items():
    python_generators = sorted(
        path for path in definition["files"]
        if path.rsplit("/", 1)[-1] in ("generate_report.py", "generate_statement.py")
    )
    check(f"{name} carries no Python report or statement generator", not python_generators, f"found: {python_generators}")

# A require the closure cannot resolve stops the build rather than ship a
# command line that fails on first run.
_tracked = make_share_package._tracked_files
try:
    make_share_package._tracked_files = lambda: _tracked() - {"app/report-docx-writer.js"}
    try:
        make_share_package.node_cli_files()
        unresolved_refused = False
    except SystemExit:
        unresolved_refused = True
finally:
    make_share_package._tracked_files = _tracked
check("packaging stops when the command line requires a file git does not track", unresolved_refused)

# The Word libraries. The page loads them from index.html, so the script
# check above already holds them in every package that carries the
# Workbench; their licence texts have to travel beside them.
WORD_LIBRARIES = ("vendor/docx/pizzip.min.js", "vendor/docx/docxtemplater.min.js")
WORD_LICENCES = make_share_package.WORD_LIBRARY_LICENCE_TEXTS
for name in ("auditpad-workbench", "auditpad-suite"):
    files = definitions[name]["files"]
    check(
        f"{name} carries the Word libraries the page writes documents with",
        all(path in files for path in WORD_LIBRARIES) and all(path in declared for path in WORD_LIBRARIES),
    )
    check(
        f"{name} carries the Word libraries' licence texts",
        all(path in files for path in WORD_LICENCES),
        f"missing: {[path for path in WORD_LICENCES if path not in files]}",
    )
    check(
        f"{name} declares the Word libraries' licences",
        any("docxtemplater" in entry["component"] and "MIT" in entry["licence"] for entry in definitions[name]["licences"]),
    )
for name, definition in definitions.items():
    carried = [path for path in definition["files"] if "pyodide" in path or path.endswith(".whl")]
    check(f"{name} carries no Python runtime for the browser", not carried, f"found: {carried}")
check(
    "the Node-only XML parser stays out of the packages without the command line",
    not any(
        "vendor/docx/xmldom/" in path
        for name in ("auditpad-workbench", "auditpad-scanner")
        for path in definitions[name]["files"]
    ),
)

# The instructions the suite ships. The browser route leads, and both ways
# of opening the Workbench generate.
instructions = (ROOT / "SHARE_PACKAGE_INSTRUCTIONS.md").read_text(encoding="utf-8")
prose = " ".join(instructions.split())
headings = re.findall(r"^##+ .+$", instructions, re.MULTILINE)
browser_heading = next((line for line in headings if "in your browser" in line), "")
node_heading = next((line for line in headings if "Install Node.js" in line), "")
python_heading = next((line for line in headings if "Python" in line), "")
check("the instructions carry a browser generation section", bool(browser_heading))
check("the instructions carry the Node.js install section", bool(node_heading))
check(
    "the instructions lead with the browser route and keep the command line as the fallback",
    bool(browser_heading) and bool(node_heading)
    and instructions.index(browser_heading) < instructions.index(node_heading),
)
check(
    "the instructions keep Python behind the Node command line, for the tools that still need it",
    bool(python_heading) and instructions.index(node_heading) < instructions.index(python_heading)
    and "converter" in python_heading,
)
check(
    "the instructions name the Workbench's own labels",
    all(f"**{label}**" in instructions for label in ("Generate Word report", "Download Word statement")),
)
check(
    "the instructions reach the Word report and the JSON export through Final report",
    all(
        any(all(f"**{label}**" in line for label in path)
            and [line.index(f"**{label}**") for label in path] == sorted(line.index(f"**{label}**") for label in path)
            for line in instructions.splitlines())
        for path in (("Final report", "Generate Word report"), ("Final report", "Review and export"))
    ),
)
check(
    "the instructions give the command line in its Node form, in PowerShell, with Node from nodejs.org",
    "```powershell\nnode --version\n```" in instructions
    and 'node tools\\generate-report.js "your-export.json"' in instructions
    and 'node tools\\generate-statement.js "your-export.json"' in instructions
    and "https://nodejs.org" in instructions,
)
# The Node command line writes a format from an overlay too, so neither
# Python generator appears.
check(
    "the instructions write an overlay format with the Node command line, not the Python generator",
    "generate_report.py" not in instructions
    and 'node tools\\generate-report.js "your-export.json" --kit your-format-id' in instructions
    and '$env:FETTLE_OVERLAY = "C:\\path\\to\\overlay"' in instructions,
)
check(
    "the instructions name no Python statement generator",
    "generate_statement.py" not in instructions,
)
check(
    "the instructions install the Python packages only for the converter and template tools",
    "py -3 -m pip install --require-hashes -r report-kit\\requirements.txt" in instructions
    and "word_report_to_json.py" in instructions
    and "make_tagged_template.py" in instructions,
)
check(
    "the instructions name the package each generation route needs",
    "`auditpad-workbench`" in prose
    and "`auditpad-report-kit`" in prose,
)
check(
    "the instructions no longer describe a runtime download",
    not re.search(r"runtime|Download and generate|Only a served copy", instructions),
)


def sha256_of(path):
    digest = hashlib.sha256()
    digest.update(path.read_bytes())
    return digest.hexdigest()


def built_zip_bytes(dist, name):
    return sorted(dist.glob(f"{name}-*.zip"))[0].read_bytes()


expected_compatibility = make_share_package.registry_compatibility()

# The Workbench stamps every audit it writes with its current schema
# version, so the manifest has to honour that version and every older one.
schema_version = subprocess.run(
    ["node", "-e", "console.log(require(process.argv[1]).CURRENT_VERSION)", str(ROOT / "app" / "workbench-audit-schema.js")],
    capture_output=True, text=True,
)
current_audit_version = int(schema_version.stdout.strip()) if schema_version.returncode == 0 else None
check(
    "the manifest honours every Workbench audit version up to the one the Workbench writes",
    current_audit_version is not None
    and expected_compatibility["workbenchAuditVersions"] == list(range(1, current_audit_version + 1)),
    f"{expected_compatibility['workbenchAuditVersions']} against current version {current_audit_version}: {schema_version.stderr}",
)
check(
    "the manifest honours Scanner export versions 1 and 2",
    expected_compatibility["scannerExportVersions"][:2] == [1, 2],
    f"{expected_compatibility['scannerExportVersions']}",
)

NON_LOCAL_REFERENCE = re.compile(r"^(?:[A-Za-z][A-Za-z0-9+.-]*:|//|#)")


def unresolved_references(package_dir, page):
    """Local href and src targets on a packaged page that open no file in
    the package. A folder target counts as unresolved: opened from disk,
    the browser shows a folder listing there, not its index.html."""
    markup = re.sub(r"<!--.*?-->", "", (package_dir / page).read_text(encoding="utf-8"), flags=re.DOTALL)
    broken = []
    for reference in re.findall(r"""\b(?:href|src)=["']([^"']+)["']""", markup):
        if NON_LOCAL_REFERENCE.match(reference):
            continue
        path = reference.split("#", 1)[0].split("?", 1)[0]
        if not path:
            continue
        target = posixpath.normpath(posixpath.join(posixpath.dirname(page), path))
        if path.endswith("/") or target.startswith("..") or not (package_dir / target).is_file():
            broken.append(f"{page}: {reference}")
    return broken

with tempfile.TemporaryDirectory() as tmp:
    original_dist = make_share_package.DIST
    try:
        make_share_package.DIST = Path(tmp) / "dist"
        make_share_package.main([])
        first_build = {name: built_zip_bytes(make_share_package.DIST, name) for name in definitions}

        for name in definitions:
            out_dirs = [p for p in make_share_package.DIST.glob(f"{name}-*") if p.is_dir()]
            check(f"{name} builds one package directory", len(out_dirs) == 1)
            out_dir = out_dirs[0]
            # Version-named, never date-named: a date in the name enters the
            # zip arcnames and breaks cross-day reproducibility.
            check(
                f"{name} is named by its version",
                out_dir.name == f"{name}-{definitions[name]['version']}",
                out_dir.name,
            )
            manifest = json.loads((out_dir / "PACKAGE-MANIFEST.json").read_text(encoding="utf-8"))

            on_disk = {
                str(p.relative_to(out_dir).as_posix())
                for p in out_dir.rglob("*") if p.is_file()
            } - {"PACKAGE-MANIFEST.json"}
            listed = {entry["path"] for entry in manifest["files"]}
            check(
                f"{name} contains exactly the files its manifest declares",
                on_disk == listed,
                f"undeclared: {sorted(on_disk - listed)}; missing: {sorted(listed - on_disk)}",
            )
            check(
                f"{name} manifest hashes verify against the packaged files",
                all(sha256_of(out_dir / entry["path"]) == entry["sha256"] for entry in manifest["files"]),
            )
            check(
                f"{name} manifest names its package and suite version",
                manifest["package"] == name and manifest["suiteVersion"] == versions["suite"],
            )
            check(
                f"{name} manifest carries the registry compatibility identifiers",
                manifest["compatibility"] == expected_compatibility,
            )
            check(
                f"{name} manifest names at least the product licence",
                any(entry["licence"] == "MIT" for entry in manifest["licences"]),
            )
            licence_files = [
                part.strip()
                for entry in manifest["licences"]
                for part in entry["file"].split(",")
                if part.strip()
            ]
            missing_licence_files = [path for path in licence_files if path not in on_disk]
            check(
                f"{name} ships every licence text named in its manifest",
                not missing_licence_files,
                f"missing: {missing_licence_files}",
            )
            # Report formats supplied by an organisation overlay are never
            # public, so no package carries the overlay folder or a kit folder.
            overlay_paths = sorted(
                path for path in on_disk
                if path.startswith("private/") or "/kits/" in f"/{path}"
            )
            check(
                f"{name} carries no organisation overlay or report kit folder",
                not overlay_paths,
                f"found: {overlay_paths}",
            )

        scanner_dir = next(p for p in make_share_package.DIST.glob("auditpad-scanner-*") if p.is_dir())
        packaged_scanner = json.loads((scanner_dir / "manifest.json").read_text(encoding="utf-8"))
        check(
            "the scanner package is load-unpacked ready at its root",
            packaged_scanner["version"] == versions["products"]["scanner"]
            and (scanner_dir / "vendor").is_dir(),
        )

        workbench_dir = next(p for p in make_share_package.DIST.glob("auditpad-workbench-*") if p.is_dir())
        names = {p.name for p in workbench_dir.rglob("*") if p.is_file()}
        check("the Workbench package contains the application shell", {"index.html", "style.css"} <= names)
        check("the Workbench package bundles the fonts", len({n for n in names if n.endswith(".woff2")}) >= 4)
        check(
            "the Workbench package carries the font licences",
            {"OFL-dmsans.txt", "OFL-jetbrainsmono.txt"} <= names,
        )

        # Where this checkout has an organisation string list, the built
        # packages are scanned with it, archives and Office files opened.
        sys.path.insert(0, str(ROOT / "tools"))
        import organisation_leak_scan  # noqa: E402
        material = organisation_leak_scan.load_material()
        if material:
            package_findings = organisation_leak_scan.scan_tree(make_share_package.DIST, material)
            check(
                "no share package carries organisation material",
                not package_findings,
                organisation_leak_scan.describe(package_findings),
            )

        suite_dir = next(p for p in make_share_package.DIST.glob("auditpad-suite-*") if p.is_dir())
        check(
            "the suite keeps the repository layout the instructions describe",
            (suite_dir / "SHARE_PACKAGE_INSTRUCTIONS.md").exists()
            and (suite_dir / "extension" / "manifest.json").exists()
            and (suite_dir / "index.html").exists()
            and (suite_dir / "tools" / "generate-report.js").exists()
            and (suite_dir / "report-kit" / "report_template_tagged.docx").exists()
            and not (suite_dir / "report-kit" / "generate_report.py").exists(),
        )

        # The tutorial builds its practice-site link in script, where no
        # markup scan sees it, so the address is read from the module.
        tutorial_links = subprocess.run(
            ["node", "-e", "process.stdout.write(JSON.stringify([require(process.argv[1]).PRACTICE_SITE]))",
             str(ROOT / "app" / "workbench-tutorial.js")],
            capture_output=True, text=True,
        )
        script_built_links = json.loads(tutorial_links.stdout) if tutorial_links.returncode == 0 else []
        check(
            "the tutorial's practice-site address can be read for the link check",
            len(script_built_links) == 1 and all(isinstance(link, str) and link for link in script_built_links),
            tutorial_links.stderr,
        )

        # Every page a recipient can open from the Workbench, the tutorial's
        # practice site included, and every file those pages load, is in the
        # package.
        for name in ("auditpad-workbench", "auditpad-suite"):
            package_dir = next(p for p in make_share_package.DIST.glob(f"{name}-*") if p.is_dir())
            broken = [
                f"workbench-tutorial.js: {link}" for link in script_built_links
                if link.endswith("/") or not (package_dir / link).is_file()
            ]
            practice_pages = sorted(
                p.relative_to(package_dir).as_posix()
                for p in (package_dir / make_share_package.PRACTICE_SITE_DIR).glob("*.html")
            )
            for page in ("index.html", *sorted(FOOTER_PAGES), make_share_package.WHATS_NEW_PAGE, *practice_pages):
                if (package_dir / page).is_file():
                    broken.extend(unresolved_references(package_dir, page))
                else:
                    broken.append(f"{page}: not in the package")
            check(f"every local link and resource on the {name} Workbench pages resolves in the package", not broken, "; ".join(broken))

        workbench_licences = [
            path for path in WORD_LICENCES
            if not (workbench_dir / path).is_file() or len((workbench_dir / path).read_text(encoding="utf-8")) < 40
        ]
        check(
            "the built Workbench package carries the Word libraries' licence texts",
            not workbench_licences,
            f"missing or empty: {workbench_licences}",
        )

        # Reproducibility: the same tree rebuilds to the same bytes.
        make_share_package.main(["auditpad-report-kit", "auditpad-scanner", "auditpad-suite"])
        check(
            "rebuilding reproduces the report-kit zip byte for byte",
            built_zip_bytes(make_share_package.DIST, "auditpad-report-kit") == first_build["auditpad-report-kit"],
        )
        check(
            "rebuilding reproduces the scanner zip byte for byte",
            built_zip_bytes(make_share_package.DIST, "auditpad-scanner") == first_build["auditpad-scanner"],
        )
        check(
            "rebuilding reproduces the suite zip byte for byte",
            built_zip_bytes(make_share_package.DIST, "auditpad-suite") == first_build["auditpad-suite"],
        )
    finally:
        make_share_package.DIST = original_dist

if failures:
    print(f"\n{len(failures)} share-package check(s) failed.")
    sys.exit(1)
print("\nShare-package checks passed.")
sys.exit(0)
