#!/usr/bin/env python3
"""Focused smoke: the Node command lines work from an unpacked package.

The report kit and the suite are built, each zip is unpacked into a fresh
scratch folder, and the commands SHARE_PACKAGE_INSTRUCTIONS.md gives are
run there with Node: `node tools/generate-report.js <export>` and
`node tools/generate-statement.js <export>`, from the package folder,
writing to the default report-kit/generated-reports/. A package that
leaves out a module, a Word library or the template fails here rather than
on a recipient's machine. Neither package carries a Python report or
statement generator. Where the Python packages are installed, the
converter the packages still ship reads the generated report back.

Run: python tests/python/smoke_packaged_node_cli.py
"""
import copy
import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import make_share_package  # noqa: E402

failures = []


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


NODE = shutil.which("node")
check("Node is available to run the packaged command lines", bool(NODE))
if not NODE:
    sys.exit(1)

versions = json.loads((ROOT / "distribution" / "versions.json").read_text(encoding="utf-8"))
audit = json.loads((ROOT / "tests" / "fixtures" / "sample-interface-audit.json").read_text(encoding="utf-8"))
# The statement needs the statement data a current Workbench derives; an
# invented minimum is enough for the document to be written.
statement_audit = copy.deepcopy(audit)
statement_audit["statement"] = {"siteName": "Invented Portal", "complianceStatus": "partially", "preparedDate": "2026-07-01"}
statement_audit["statementData"] = {
    "issues": [{"description": "Images do not have a text alternative.", "criteria": [{"criterion": "1.1.1", "name": "1.1.1 Non-text Content"}]}],
    "changelog": [],
}


def run(arguments, cwd):
    return subprocess.run(arguments, cwd=cwd, capture_output=True, text=True, timeout=300)


def is_word_document(path):
    try:
        with zipfile.ZipFile(path) as archive:
            return "word/document.xml" in archive.namelist()
    except (OSError, zipfile.BadZipFile):
        return False


converter_available = importlib.util.find_spec("docx") is not None

with tempfile.TemporaryDirectory() as tmp:
    original_dist = make_share_package.DIST
    try:
        make_share_package.DIST = Path(tmp) / "dist"
        make_share_package.main(["auditpad-report-kit", "auditpad-suite"])
        for name in ("auditpad-report-kit", "auditpad-suite"):
            archive_path = next(make_share_package.DIST.glob(f"{name}-*.zip"))
            scratch = Path(tmp) / f"unpacked-{name}"
            scratch.mkdir()
            with zipfile.ZipFile(archive_path) as archive:
                archive.extractall(scratch)
            package = next(p for p in scratch.iterdir() if p.is_dir())

            python_generators = sorted(
                str(p.relative_to(package)) for p in package.rglob("*")
                if p.name in ("generate_report.py", "generate_statement.py")
            )
            check(f"{name} unpacks with no Python report or statement generator", not python_generators, f"found: {python_generators}")

            # Both command lines name the version the package was built at,
            # read from the version file the package carries.
            for cli in ("generate-report.js", "generate-statement.js"):
                version_run = run([NODE, str(Path("tools") / cli), "--version"], package)
                check(
                    f"{name}: the packaged {cli} --version names the Report Kit version",
                    version_run.returncode == 0
                    and version_run.stdout.strip() == f"Auditpad Report Kit {versions['products']['report-kit']}",
                    (version_run.stdout + version_run.stderr)[-600:],
                )

            # As the instructions describe: the export saved in the package
            # folder, the command run from there.
            (package / "your-export.json").write_text(json.dumps(audit), encoding="utf-8")
            (package / "statement-export.json").write_text(json.dumps(statement_audit), encoding="utf-8")

            report_run = run([NODE, str(Path("tools") / "generate-report.js"), "your-export.json"], package)
            generated = package / "report-kit" / "generated-reports"
            reports = sorted(generated.glob("*.docx")) if generated.is_dir() else []
            manifests = sorted(generated.glob("*.generation-manifest.json")) if generated.is_dir() else []
            check(
                f"{name}: the packaged report command line writes a Word report to report-kit/generated-reports/",
                report_run.returncode == 0 and len(reports) == 1 and is_word_document(reports[0]),
                (report_run.stdout + report_run.stderr)[-600:],
            )
            manifest = json.loads(manifests[0].read_text(encoding="utf-8")) if manifests else {}
            check(
                f"{name}: the packaged report command line writes its generation manifest",
                bool(reports)
                and manifest.get("status") in ("completed", "completed-with-warnings")
                and Path(manifest.get("output", "")).resolve() == reports[0].resolve(),
            )

            statement_path = package / "statement.docx"
            statement_run = run([NODE, str(Path("tools") / "generate-statement.js"), "statement-export.json", "statement.docx"], package)
            check(
                f"{name}: the packaged statement command line writes a Word statement",
                statement_run.returncode == 0 and is_word_document(statement_path),
                (statement_run.stdout + statement_run.stderr)[-600:],
            )

            if converter_available and reports:
                converted = package / "converted-audit.json"
                converter_run = run(
                    [sys.executable, str(Path("report-kit") / "word_report_to_json.py"), str(reports[0]), str(converted)],
                    package,
                )
                readable = False
                if converted.is_file():
                    try:
                        readable = isinstance(json.loads(converted.read_text(encoding="utf-8")), dict)
                    except ValueError:
                        readable = False
                check(
                    f"{name}: the packaged converter reads the generated report back to JSON",
                    converter_run.returncode == 0 and readable,
                    (converter_run.stdout + converter_run.stderr)[-600:],
                )
        if not converter_available:
            print("NOTE: python-docx is not installed here – the packaged converter was not run.")
    finally:
        make_share_package.DIST = original_dist

if failures:
    print(f"\n{len(failures)} packaged command-line check(s) failed.")
    sys.exit(1)
print("\nPackaged command-line checks passed.")
sys.exit(0)
