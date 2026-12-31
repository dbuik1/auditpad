#!/usr/bin/env python3
"""Focused smoke: the Node report composer carries the Python generator's
wording and tables unchanged.

report-document.js ports report-kit/generate_report.py, which keeps some
report wording and check tables in Python rather than in the shared
contracts. While both generators ship, each of those is held equal here: the report copy, the baseline lines a test environment table prints, the question heading labels, the checks that
fail on "yes", the required template fields, headings and markers, the
scope sentence and the alternative-format lead.

The one deliberate difference is the unsupported-image message: the Python
generator can convert other formats when Pillow is installed, and the Node
one cannot, so each words that case for itself. The Reading copy layout's own
labels have no Python counterpart.

Run: python tests/python/smoke_report_document_sync.py
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "report-kit"))

import generate_report  # noqa: E402

OWN_WORDING = {"image_unsupported"}
# Headings and labels of the built-in Reading copy layout, which only the Node
# composer writes.
READING_COPY = {"reading_contents", "reading_contact", "reading_criteria_number", "reading_outcome_key", "reading_follow_up_general"}

# A test environment that reaches every word and rule of the baseline
# lines: a version, links to unlisted and repeated browsers, an id two
# groups claim (the device keeps it), a device on its own browser, one
# emulated in a listed browser and one in a browser no longer listed, and
# notes that are tidied, emptied by tidying, or from no known platform.
ENVIRONMENT = {
    "browsers": [
        {"id": "b1", "name": " Chrome ", "version": "131"},
        {"id": "b2", "name": "Firefox"},
        {"id": "b1", "name": "Repeated id"},
        {"id": "b3", "name": ""},
    ],
    "at": [
        {"id": "a1", "name": "Claimed id"},
        {"id": "a2", "name": "NVDA", "version": "2024.4", "browsers": ["b2", "b1", "b2", "b9"]},
        {"id": "a3", "name": "JAWS", "browsers": []},
    ],
    "tools": [{"id": "t1", "name": "axe DevTools", "browsers": ["b1"]}],
    "devices": [
        {"id": "a1", "name": "iPhone 15", "kind": "native", "mobileBrowser": "Safari on iOS"},
        {"id": "d2", "name": "Pixel 8", "kind": "emulated", "browser": "b1"},
        {"id": "d3", "name": "Galaxy", "kind": "emulated", "browser": "b9"},
    ],
    "notes": [
        {"id": "n1", "source": "android", "text": "Galaxy S25 (physical device),"},
        {"id": "n2", "source": "ios", "text": "(physical device)"},
        {"id": "n3", "source": "web", "text": "Desktop"},
    ],
}

failures = 0


def check(label, condition, detail=""):
    global failures
    if condition:
        print(f"  OK {label}")
        return
    failures += 1
    print(f"  FAIL {label}" + (f"\n       {detail}" if detail else ""))


def differences(node, python):
    keys = sorted(set(node) | set(python))
    return [f"{key}: Node {node.get(key)!r} vs Python {python.get(key)!r}" for key in keys if node.get(key) != python.get(key)]


def main():
    node = shutil.which("node")
    if not node:
        print("  FAIL Node is not on PATH. Install Node 22 or later, then re-run.")
        return 1
    dump = subprocess.run(
        [node, "-e", (
            "const d = require('./report-document.js');"
            "process.stdout.write(JSON.stringify({copy: d.REPORT_COPY, labels: d.QUESTION_HEADING_LABELS,"
            " failOnYes: d.FAIL_ON_YES, fields: d.REQUIRED_TEMPLATE_FIELDS, constants: d.STRUCTURE,"
            " environmentLines: d.environmentLines(JSON.parse(process.argv[1])),"
            " assistiveTechLine: d.REPORT_TEXT.baselineAssistiveTech('{at}')}));"
        ), json.dumps(ENVIRONMENT)],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=120,
    )
    if dump.returncode != 0:
        print("  FAIL report-document.js did not load\n       " + dump.stderr)
        return 1
    js = json.loads(dump.stdout)
    print("Node report composer and Python generator wording")

    copy_problems = [
        problem for problem in differences(
            {key: value for key, value in js["copy"].items() if key not in OWN_WORDING | READING_COPY},
            {key: generate_report.REPORT_COPY.get(key) for key in js["copy"] if key not in OWN_WORDING | READING_COPY},
        )
    ]
    check("every report message the Node composer uses reads the same as in Python", not copy_problems, "; ".join(copy_problems))
    check("the unsupported-image message is the only one worded separately",
          OWN_WORDING <= set(js["copy"]) and all(key in generate_report.REPORT_COPY for key in OWN_WORDING))

    python_lines = generate_report.environment_lines(ENVIRONMENT)
    check("a test environment table prints the same baseline lines in both generators",
          js["environmentLines"] == python_lines,
          f"Node {js['environmentLines']} vs Python {python_lines}")
    check("the assistive technology line the baseline adds reads the same",
          js["assistiveTechLine"] == generate_report.REPORT_COPY["baseline_assistive_tech"])

    label_problems = differences(js["labels"], generate_report.QUESTION_HEADING_LABELS)
    check("the question heading labels match", not label_problems, "; ".join(label_problems[:5]))
    check("the checks that fail on yes match", sorted(js["failOnYes"]) == sorted(generate_report.FAIL_ON_YES),
          f"{sorted(js['failOnYes'])} vs {sorted(generate_report.FAIL_ON_YES)}")
    check("the required template fields match", sorted(js["fields"]) == sorted(generate_report.REQUIRED_TEMPLATE_FIELDS))

    constants = js["constants"]
    check("the required section headings match, in order", constants["requiredHeading2"] == list(generate_report.REQUIRED_HEADING_2))
    check("the required markers match", constants["requiredMarkers"] == list(generate_report.REQUIRED_MARKERS))
    check("the scope sentence matches", constants["scopeIntro"] == generate_report.DEFAULT_SCOPE_INTRO,
          f"{constants['scopeIntro']} vs {generate_report.DEFAULT_SCOPE_INTRO}")
    check("the alternative-format lead matches", constants["altFormatPrefix"] == generate_report.DEFAULT_ALT_FORMAT_PREFIX)

    print()
    if failures:
        print(f"{failures} sync check(s) failed.")
        return 1
    print("All report composer sync checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
