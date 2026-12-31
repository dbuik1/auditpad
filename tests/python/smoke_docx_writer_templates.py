#!/usr/bin/env python3
"""Focused smoke: the Node report generator renders onto organisations'
templates it has never seen, and the result passes the accessibility gate.

The four invented templates in tests/fixtures/docx-templates differ in the
ways real ones do: a python-docx (Word-derived) style set with a custom
table style and a header and footer carrying page numbers; a
LibreOffice-shaped one with outline-numbered headings and a content-control
anchor; a hand-written one with localised style IDs and a numbering style
link; and a bare one with Normal only and a landscape body section. Each is
built, the sample audit is rendered onto it with
`node tools/generate-report.js --template`, and the output is checked with
python-docx and with tools/check_docx_accessibility.py against its own
template, which fails any footer or page number the template did not carry.

Run: python tests/python/smoke_docx_writer_templates.py
"""
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from docx import Document

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests" / "fixtures" / "docx-templates"
AUDIT = ROOT / "tests" / "fixtures" / "sample-full-functionality-audit.json"
sys.path.insert(0, str(ROOT / "tools"))

from check_docx_accessibility import check_docx  # noqa: E402

TEMPLATES = {
    "t1-northwind": "make_t1_northwind.py",
    "t2-harbour": "make_t2_harbour.py",
    "t3-stadtwerke": "make_t3_stadtwerke.py",
    "t4-bare": "make_t4_bare.py",
}

failures = 0


def check(label, condition, detail=""):
    global failures
    if condition:
        print(f"  OK {label}")
        return
    failures += 1
    print(f"  FAIL {label}" + (f"\n       {detail}" if detail else ""))


def part_names(path, prefix):
    with zipfile.ZipFile(path) as package:
        return sorted(name for name in package.namelist() if name.startswith(prefix))


def part_text(path, name):
    with zipfile.ZipFile(path) as package:
        return package.read(name).decode("utf-8") if name in package.namelist() else ""


def main():
    node = shutil.which("node")
    if not node:
        print("  FAIL Node is not on PATH. Install Node 22 or later, then re-run.")
        return 1
    print("Reports on invented organisation templates")
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        for name, maker in TEMPLATES.items():
            template = tmp / f"{name}.docx"
            output = tmp / f"{name}-report.docx"
            built = subprocess.run([sys.executable, str(FIXTURES / maker), str(template)], capture_output=True, text=True, timeout=120)
            check(f"{name}: the invented template builds", built.returncode == 0 and template.is_file(), built.stdout + built.stderr)
            if built.returncode != 0:
                continue
            run = subprocess.run(
                [node, "tools/generate-report.js", str(AUDIT), str(output), "--generation-date", "2026-03-14", "--template", str(template)],
                cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=300,
            )
            check(f"{name}: the report is written", run.returncode == 0 and output.is_file(), run.stdout + run.stderr)
            if not output.is_file():
                continue

            document = Document(str(output))
            texts = [paragraph.text for paragraph in document.paragraphs]
            check(f"{name}: python-docx opens the report and finds its sections",
                  "Detailed findings" in texts and "Automated testing findings" in texts)
            check(f"{name}: no body anchor is left behind", not any("@body" in text for text in texts))
            headings = {paragraph.style.name for paragraph in document.paragraphs if paragraph.text in ("Detailed findings", "Methodology")}
            check(f"{name}: section headings use the template's Heading 2", headings == {"Heading 2"}, str(headings))
            check(f"{name}: the template's headers and footers are kept, and none added",
                  part_names(output, "word/header") == part_names(template, "word/header")
                  and part_names(output, "word/footer") == part_names(template, "word/footer"))
            # A template's own layout tables are the organisation's to fix;
            # the report must add no failure the template does not already have.
            # A failure is named without its quoted text, which changes once
            # the template's fields are filled.
            unquoted = lambda failure: re.sub(r'\("[^"]*"\)', "", failure)  # noqa: E731
            gate = check_docx(str(output), str(template))
            inherited = {unquoted(failure) for failure in check_docx(str(template), str(template))}
            added = [failure for failure in gate if unquoted(failure) not in inherited]
            check(f"{name}: the report adds no accessibility gate failure to its template's own", not added, "; ".join(added))
            check(f"{name}: the report's pictures all carry alternative text",
                  document.inline_shapes and all(shape._inline.docPr.get("descr") for shape in document.inline_shapes))
            check(f"{name}: no run is given a font of Auditpad's choosing",
                  "Arial" not in part_text(output, "word/document.xml"))
            manifest = json.loads(output.with_suffix(".generation-manifest.json").read_text(encoding="utf-8"))
            organisation = manifest.get("organisationTemplate") or {}
            check(f"{name}: the manifest names the template and lists fields the report does not supply",
                  organisation.get("name") == template.name and isinstance(organisation.get("missingFields"), list))

        t4 = tmp / "t4-bare-report.docx"
        if t4.is_file():
            styles = part_text(t4, "word/styles.xml")
            check("t4-bare: the built-in styles the report needs are added to a template without them",
                  all(f'w:val="{style}"' in styles for style in ("heading 1", "heading 2", "List Paragraph", "Hyperlink")))
            widths = [shape.width.mm for shape in Document(str(t4)).inline_shapes]
            check("t4-bare: pictures stay within the landscape section's width", widths and max(widths) <= 247, str(widths))
        t3 = tmp / "t3-stadtwerke-report.docx"
        if t3.is_file():
            check("t3-stadtwerke: the template's language is replaced with the report's",
                  'w:val="en-GB"' in part_text(t3, "word/styles.xml") and "de-DE" not in part_text(t3, "word/styles.xml"))
    print()
    if failures:
        print(f"{failures} template check(s) failed.")
        return 1
    print("All organisation template checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
