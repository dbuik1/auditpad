#!/usr/bin/env python3
"""Focused smoke for report dates and document metadata.

Acceptance gate:
  "Output metadata is explicit, sanitised, and reproducible."

Explicit    - audit, generation and publication dates are modelled separately
              and each records where it came from.
Sanitised   - the output's core properties are rebuilt, not inherited, so no
              template author, company or revision history reaches a reader.
Reproducible- the same input and the same pinned generation date produce the
              same metadata.

Run: python tests/python/smoke_report_metadata.py
"""
import copy
import datetime
import json
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))
sys.path.insert(0, str(ROOT / 'tests' / 'python'))
from report_accessibility_gate import report_accessibility_failures  # noqa: E402

import generate_report  # noqa: E402
from docx import Document  # noqa: E402

failures = []


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


# --------------------------------------------------------------------------
# Date parsing and modelling
# --------------------------------------------------------------------------

check("ISO dates parse", generate_report.parse_report_date("2026-03-04") == datetime.date(2026, 3, 4))
check("ISO timestamps parse", generate_report.parse_report_date("2026-03-04T11:22:33") == datetime.date(2026, 3, 4))
check("UK-style dates parse", generate_report.parse_report_date("04/03/2026") == datetime.date(2026, 3, 4))
check("epoch milliseconds parse", generate_report.parse_report_date(1772582400000) == datetime.date(2026, 3, 4),
      str(generate_report.parse_report_date(1772582400000)))
check("empty and unreadable values yield nothing", all(
    generate_report.parse_report_date(value) is None
    for value in (None, "", "   ", "not a date", {}, [])))
check("booleans are not read as epoch numbers", generate_report.parse_report_date(True) is None)

dates = generate_report.resolve_report_dates(
    {"projectDetails": {"audit-date": "2026-03-04", "publication-date": "2026-04-01"}},
    generation_override="2026-03-20",
)
check("an explicit audit date is used", dates["auditDate"] == "2026-03-04", json.dumps(dates))
check("an explicit publication date is used", dates["publicationDate"] == "2026-04-01")
check("a pinned generation date is used", dates["generationDate"] == "2026-03-20")
check("the report month describes the audit, not the generation run",
      dates["reportMonth"] == "March 2026", dates["reportMonth"])
check("each date records its source",
      dates["auditDateSource"] == "projectDetails.audit-date"
      and dates["publicationDateSource"] == "projectDetails.publication-date"
      and dates["generationDateSource"] == "override",
      json.dumps(dates))

# A report generated weeks after testing must still describe the testing month.
late = generate_report.resolve_report_dates(
    {"projectDetails": {"audit-date": "2026-01-09"}}, generation_override="2026-06-30")
check("a late-generated report still reports the audit month",
      late["reportMonth"] == "January 2026" and late["generationDate"] == "2026-06-30",
      json.dumps(late))

# Absent dates must fall back honestly rather than silently claiming today.
bare = generate_report.resolve_report_dates({"projectDetails": {}}, generation_override="2026-05-05")
check("a missing audit date falls back to the generation date",
      bare["auditDate"] == "2026-05-05", json.dumps(bare))
check("the fallback is disclosed rather than hidden",
      bare["auditDateSource"] == "generation-date-fallback", json.dumps(bare))

defaulted = generate_report.resolve_report_dates({"projectDetails": {}})
check("an unpinned generation date is recorded as defaulted",
      defaulted["generationDateSource"] == "generation-time-default", json.dumps(defaulted))

# --------------------------------------------------------------------------
# End-to-end: generate reports and inspect the saved packages
# --------------------------------------------------------------------------

fixture = json.loads((ROOT / "tests" / "fixtures" / "sample-interface-audit.json").read_text(encoding="utf-8"))
audit = copy.deepcopy(fixture)
audit.setdefault("projectDetails", {})
audit["projectDetails"]["audit-date"] = "2026-02-11"
audit["projectDetails"]["publication-date"] = "2026-03-01"

# What the template carries before generation, so "sanitised" can be measured
# against something rather than asserted.
template_props = Document(str(KIT / "report_template_tagged.docx")).core_properties
template_author = template_props.author or ""


def generate(target_dir, name, payload, generation_date=None):
    source = Path(target_dir) / f"{name}.json"
    source.write_text(json.dumps(payload), encoding="utf-8")
    output = Path(target_dir) / f"{name}.docx"
    command = [sys.executable, str(KIT / "generate_report.py"), str(source), str(output)]
    if generation_date:
        command += ["--generation-date", generation_date]
    result = subprocess.run(command, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if result.returncode != 0:
        raise AssertionError(f"generation failed: {result.stderr[-2000:]}")
    manifest = json.loads(Path(generate_report.report_manifest_path(str(output))).read_text(encoding="utf-8"))
    return output, manifest


with tempfile.TemporaryDirectory() as tmp:
    first, first_manifest = generate(tmp, "first", audit, generation_date="2026-03-20")

    check("the manifest records the modelled dates", "dates" in first_manifest, json.dumps(list(first_manifest)))
    check("the manifest records the resulting metadata", "metadata" in first_manifest)
    check("the manifest dates match the modelled audit date",
          first_manifest["dates"]["auditDate"] == "2026-02-11", json.dumps(first_manifest.get("dates")))

    props = Document(str(first)).core_properties
    check("the output title names the project", audit["projectDetails"]["project-title"] in (props.title or ""), props.title)
    check("the output title stays inside the schema limit", len(props.title or "") <= 255, str(len(props.title or "")))
    check("the output declares its subject", "WCAG 2.2" in (props.subject or ""), props.subject)
    check("the output declares a category", bool((props.category or "").strip()), props.category)
    check("inherited comments are cleared", not (props.comments or "").strip(), repr(props.comments))
    check("the output author is set deliberately", bool((props.author or "").strip()), props.author)
    check("the output does not inherit the template author",
          not template_author or props.author != template_author,
          f"template author {template_author!r}, output author {props.author!r}")
    check("revision history does not carry over", props.revision == 1, str(props.revision))
    check("created reflects the pinned generation date",
          props.created and props.created.date() == datetime.date(2026, 3, 20), str(props.created))
    check("modified reflects the publication date",
          props.modified and props.modified.date() == datetime.date(2026, 3, 1), str(props.modified))

    # No identifying residue in the visible metadata.
    joined = " ".join(str(value or "") for value in (
        props.title, props.subject, props.author, props.category,
        props.comments, props.keywords, props.last_modified_by))
    check("metadata carries no email address", "@" not in joined, joined)

    # Reproducible: same input, same pinned date, same metadata part.
    second, _ = generate(tmp, "second", audit, generation_date="2026-03-20")
    with zipfile.ZipFile(first) as a, zipfile.ZipFile(second) as b:
        core_a = a.read("docProps/core.xml")
        core_b = b.read("docProps/core.xml")
    check("repeated generation reproduces identical core properties", core_a == core_b,
          f"{core_a[:400]!r}\n{core_b[:400]!r}")

    # And genuinely responsive: changing the pinned date must change the output,
    # or the check above would hold for a metadata block that ignores its input.
    third, _ = generate(tmp, "third", audit, generation_date="2026-09-09")
    with zipfile.ZipFile(third) as c:
        core_c = c.read("docProps/core.xml")
    check("a different pinned generation date changes the metadata", core_a != core_c)

    gate_failures = report_accessibility_failures([first, second, third])
    check("the generated reports pass the accessibility release gate", not gate_failures, "; ".join(gate_failures))

    # An unreadable pinned date must fail loudly rather than silently defaulting.
    bad_source = Path(tmp) / "bad.json"
    bad_source.write_text(json.dumps(audit), encoding="utf-8")
    bad = subprocess.run(
        [sys.executable, str(KIT / "generate_report.py"), str(bad_source),
         str(Path(tmp) / "bad.docx"), "--generation-date", "the-third-of-never"],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    check("an unreadable generation date is refused", bad.returncode == 2, f"exit {bad.returncode}")
    check("the refusal explains the expected format", "YYYY-MM-DD" in bad.stderr, bad.stderr[-400:])
    check("no report is written after a refused date",
          not os.path.exists(Path(tmp) / "bad.docx"))

if failures:
    print(f"\n{len(failures)} report-metadata check(s) failed.")
    sys.exit(1)
print("\nReport metadata and date checks passed.")
sys.exit(0)
