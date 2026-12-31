#!/usr/bin/env python3
"""Smoke test for the browser's reading of Word comments.

why-test: data loss – a comment filed under the wrong area, or dropped, never reaches the check it is about.

Reads one invented report with report-kit/word_report_to_json.py and with
workbench-word-comments.js, and holds the browser's comments to the
converter's.

Run: python tests/python/smoke_word_comments.py
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document
from docx.enum.text import WD_BREAK

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "report-kit"))
# The browser knows no overlay format, so the converter reads none here.
os.environ["FETTLE_OVERLAY"] = ""

from word_report_to_json import extract_review_feedback  # noqa: E402

READER = """
const fs = require('fs');
const { loadLibraries } = require('./tools/docx-runtime.js');
require('./workbench-word-comments.js').read(fs.readFileSync(process.argv[1]), { libraries: loadLibraries() })
	.then(result => process.stdout.write(JSON.stringify(result)));
"""


def comment(doc, paragraph, text):
    return doc.add_comment(runs=paragraph.runs, text=text, author="Example Reviewer", initials="ER")


def invented_report(path):
    doc = Document()
    comment(doc, doc.add_paragraph("Before any heading."), "No area yet.")
    doc.add_heading("Introduction", 1)
    comment(doc, doc.add_paragraph("An opening line."), "Under a plain heading.")
    doc.add_heading("Detailed findings", 2)
    doc.add_heading("1. Images and non-text content", 3)
    images = doc.add_paragraph("Every image\thad ")
    images.add_run("a text alternative.").add_break(WD_BREAK.LINE)
    comment(doc, images, "Which pages?")
    doc.add_heading("Keyboard access and focus", 3)
    comment(doc, doc.add_paragraph("A heading without its number."), "Number missing.")
    doc.add_heading("5. KEYBOARD access and focus", 3)
    comment(doc, doc.add_paragraph("x" * 250), "First line.").add_paragraph("Second line.")
    doc.add_heading("Colour and contrast", 4)
    comment(doc, doc.add_paragraph("A sub-heading in an area's wording."), "Sub-heading.")
    doc.add_heading("Extra detail", 5)
    comment(doc, doc.add_paragraph("Under a level 5 heading."), "Level 5.")
    doc.add_heading("99. Example extras", 3)
    comment(doc, doc.add_paragraph("A number no area has."), "Unknown number.")
    table = doc.add_table(rows=1, cols=1)
    cell = table.cell(0, 0).paragraphs[0]
    cell.add_run("A table cell.")
    comment(doc, cell, "In a table with words.")
    heading = doc.add_heading("Accessibility statement inputs", 2)
    comment(doc, heading, "On the heading itself.")
    comment(doc, doc.add_paragraph("Files were sampled."), "Section wording.")
    doc.save(path)


def main():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "invented.docx"
        invented_report(path)
        expected = extract_review_feedback(path)
        result = subprocess.run(["node", "-e", READER, str(path)], cwd=ROOT, capture_output=True, text=True, check=False)
    if result.returncode:
        print(f"  FAIL the browser reader ran\n{result.stderr}")
        return 1
    outcome = json.loads(result.stdout)
    actual = {item["id"]: item for item in outcome.get("comments", [])}
    failures = 0
    if len(expected) < 10 or len({json.dumps(item["area"]) for item in expected}) < 7:
        print("  FAIL the sample covers the converter's headings")
        failures += 1
    for item in expected:
        if actual.pop(item["id"], None) == item:
            print(f"  OK {item['text'].splitlines()[0]}")
        else:
            print(f"  FAIL {item['text']}\n    converter {item}\n    browser {next((c for c in outcome.get('comments', []) if c['id'] == item['id']), None)}")
            failures += 1
    if actual:
        print(f"  FAIL comments the converter does not have: {list(actual)}")
        failures += 1
    print(f"\n{failures} check(s) failed" if failures else "\nAll Word comment checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
