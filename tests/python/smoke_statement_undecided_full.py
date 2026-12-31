#!/usr/bin/env python3
"""why-test: bug – the Word statement could claim full compliance for an audit
that does not support it, from an export that was edited or damaged.

Each export is stamped by statement-data.js, as the Workbench stamps it, then
changed. Both Word generators must stop with the same plain reason.

Run: python tests/python/smoke_statement_undecided_full.py
"""
import copy
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "report-kit"))

from docx import Document  # noqa: E402
import generate_statement  # noqa: E402

FULL = "is fully compliant with"
REASON = "may have been edited or damaged"
NODE = shutil.which("node")
# Every check answered and every other criterion settled by hand, so each case
# below is the only thing that can stop the claim.
COMPLETE = json.loads(subprocess.run(
    [NODE, "-e", "process.stdout.write(JSON.stringify(require('./tests/js/helpers/complete-checklist.js').completeAnswers()))"],
    cwd=ROOT, check=True, capture_output=True, text=True, encoding="utf-8", timeout=60).stdout)
AUDIT = {
    "projectDetails": {"project-title": "Sample"},
    "statement": {"complianceStatus": "fully", "siteName": "Sample site", "scope": "https://example.test"},
    "findings": [], **COMPLETE,
}
PASSED = {"2.1.1": {"result": "pass", "reason": "Checked again."}}
HAND = {"id": 1, "section": "p2", "wcag": "2.1.1", "description": "A menu needs a mouse. Ünïcode 😀"}

failures = 0


def check(label, condition, detail=""):
    global failures
    if not condition:
        failures += 1
        print(f"  FAIL {label}" + (f"\n       {detail}" if detail else ""))


def stamped(**fields):
    """The audit with the statement data the Workbench would stamp on it."""
    audit = {**copy.deepcopy(AUDIT), **copy.deepcopy(fields)}
    for key, settled in COMPLETE.items():
        audit[key] = {**copy.deepcopy(settled), **audit[key]}
    script = ("const S = require('./statement-data.js');"
              "const audit = JSON.parse(require('fs').readFileSync(0, 'utf8'));"
              "process.stdout.write(JSON.stringify({ ...audit, statementData: S.deriveStatementData(audit) }));")
    ran = subprocess.run([NODE, "-e", script], input=json.dumps(audit), cwd=ROOT, check=True,
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    return json.loads(ran.stdout)


def generate(data):
    """What each command line does with an export: its exit code, its error
    text and the statement's text, or None when it wrote no file."""
    out = {}
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / "export.json"
        source.write_text(json.dumps(data), encoding="utf-8")
        for name, command in (("Python", [sys.executable, "report-kit/generate_statement.py"]),
                              ("Node", [NODE, "tools/generate-statement.js"])):
            target = Path(folder) / f"{name}.docx"
            ran = subprocess.run([*command, str(source), str(target)], cwd=ROOT, capture_output=True,
                                 text=True, encoding="utf-8", timeout=60)
            text = "\n".join(p.text for p in Document(str(target)).paragraphs) if target.exists() else None
            out[name] = (ran.returncode, ran.stderr, text)
    return out


def changed(export, change):
    export = copy.deepcopy(export)
    change(export)
    return export


clean = stamped()
decided = stamped(findings=[HAND], criterionResults=PASSED)
for label, export, full in (
    ("an audit with nothing failing", clean, True),
    ("a finding whose criterion passed by hand", decided, True),
    ("a finding on a criterion the Workbench doesn't list",
     stamped(findings=[{**HAND, "wcag": "1.4.6"}]), True),
    ("an automated Level AAA finding",
     stamped(findings=[{**HAND, "section": "p1-automated", "wcag": "1.4.6 Contrast (Enhanced)"}]), True),
    ("an undecided finding", stamped(findings=[HAND]), False),
    ("a failing check", stamped(checklist={"q-p1-alttext-exists": {"answer": "no"}}), False),
    ("a check left unanswered", stamped(checklist={"q-p2-time-limits": {}}), False),
    ("a failure set by hand", stamped(criterionResults={"1.1.1": {"result": "fail", "reason": "No text."}}), False),
    ("a second criterion beside the list",
     stamped(findings=[{**HAND, "wcag": "1.1.1", "wcagCriteria": ["2.1.1"]}], criterionResults=PASSED), False),
    *((f"a retest whose dates are {json.dumps(bad)}",
       stamped(findings=[HAND], retest={"startedAt": bad},
               criterionResults={"2.1.1": {**PASSED["2.1.1"], "setAt": bad}}), True)
      for bad in (True, 1.0, {}, {"a": 1}, [], ["2026-01-01"], None)),
    # A date the check can't tell apart from a missing one decides nothing. The
    # text start falls before every other result set by hand, in March 2026.
    *((f"a retest that starts at {json.dumps(start)} after a pass set at {json.dumps(was)}",
       stamped(findings=[HAND], retest={"startedAt": start},
               criterionResults={"2.1.1": {**PASSED["2.1.1"], "setAt": was}}), full)
      for start, was, full in (
          (["2027-01-01"], "2026-02-01", True), (2027, "2026-02-01", True),
          ("2026-02-15", ["2026-02-01"], True), ("2026-02-15", "2026-02-01", False),
          # A time with no zone would mean another moment on each computer.
          ("2026-02-15T05:00:00Z", "2026-02-15T00:30:00", True),
          ("2026-02-15T05:00:00.5Z", "2026-02-15T05:00:00.499Z", False),
          # A time no clock or calendar has reads as missing.
          ("2026-02-15T05:00:00Z", "2026-02-15T00:30:99Z", True),
          ("2026-02-15T05:00:00Z", "2026-02-14T24:00:00Z", True),
          ("2026-02-31", "2026-02-01", True), ("2026-02-15", "2026-00-01", True),
          ("2026-02-15", "0000-01-01", True))),
    ("a retest whose dates move with its result unchanged", changed(
        stamped(findings=[HAND], retest={"startedAt": "2026-01-01"},
                criterionResults={"2.1.1": {**PASSED["2.1.1"], "setAt": "2026-02-01"}}),
        lambda e: (e["retest"].update(startedAt="2026-01-02"),
                   e["criterionResults"]["2.1.1"].update(setAt="2026-02-02"))), True),
    # An empty record starts no retest, so nothing was carried into it.
    *((f"a retest that is {json.dumps(empty)}",
       stamped(findings=[HAND], retest=empty,
               criterionResults={"2.1.1": {**PASSED["2.1.1"], "basis": "previous-audit"}}), True)
      for empty in ({}, [])),
):
    for name, (code, error, text) in generate(export).items():
        check(f"{name}, {label}: writes a statement", code == 0 and text is not None, error)
        check(f"{name}, {label}: the full claim should be {'present' if full else 'absent'}",
              text is not None and (FULL in text) == full)

for label, export in (
    ("a finding added", changed(clean, lambda e: e["findings"].append(HAND))),
    ("a finding's criterion changed", changed(decided, lambda e: e["findings"][0].update(wcag="1.1.1"))),
    ("a criterion added beside the list", changed(decided, lambda e: e["findings"][0].update(
        wcag="1.1.1", wcagCriteria=["2.1.1"]))),
    ("a finding made automated", changed(decided, lambda e: e["findings"][0].update(section="p1-automated"))),
    ("a finding replaced by text", changed(clean, lambda e: e.update(findings=["bad"]))),
    ("an answer changed", changed(clean, lambda e: e["checklist"]["q-p1-alttext-exists"].update(answer="no"))),
    ("an answer removed", changed(clean, lambda e: e.update(checklist={}))),
    ("a result emptied", changed(decided, lambda e: e["criterionResults"].update({"2.1.1": {}}))),
    ("a result set to fail", changed(decided, lambda e: e["criterionResults"]["2.1.1"].update(result="fail"))),
    ("a retest's confirmed pass dated back to last year", changed(
        stamped(findings=[HAND], retest={"startedAt": "2026-01-01T00:00:00Z"},
                criterionResults={"2.1.1": {**PASSED["2.1.1"], "setAt": "2026-02-01T00:00:00Z"}}),
        lambda e: e["criterionResults"]["2.1.1"].update(setAt="2025-02-01T00:00:00Z"))),
    ("a retest added around a result marked as last year's", changed(
        stamped(findings=[HAND], criterionResults={"2.1.1": {**PASSED["2.1.1"], "basis": "previous-audit"}}),
        lambda e: e.update(retest={"baseFileName": "last.json"}))),
    ("the failing list emptied", changed(stamped(checklist={"q-p1-alttext-exists": {"answer": "no"}}),
                                         lambda e: e["statementData"].update(auditFailingCriteria=[]))),
    ("a failure left in one list only", changed(clean, lambda e: e["statementData"].update(
        failingCriteria=[{"criterion": "2.1.1"}]))),
    ("a failure left in the issues only", changed(clean, lambda e: e["statementData"].update(
        issues=[{"criteria": [{"criterion": "2.1.1"}]}]))),
    ("the undecided list emptied", changed(stamped(findings=[HAND]),
                                           lambda e: e["statementData"].update(undecidedCriteria=[]))),
    ("the open list emptied", changed(stamped(checklist={"q-p2-time-limits": {}}),
                                      lambda e: e["statementData"].update(openCriteria=[]))),
    ("the undecided list removed",changed(clean, lambda e: e["statementData"].pop("undecidedCriteria"))),
    ("the check value removed", changed(clean, lambda e: e["statementData"].pop("auditCheck", None))),
    ("empty statement data", changed(clean, lambda e: e.update(statementData={}))),
    ("statement data that is text", changed(clean, lambda e: e.update(statementData="bad"))),
    ("issues that are a number", changed(clean, lambda e: e["statementData"].update(issues=1))),
    ("an automated finding given an unlisted criterion", changed(
        stamped(findings=[{**HAND, "section": "p1-automated", "wcag": ""}]),
        lambda e: e["findings"][0].update(wcag="house-rule-4"))),
    ("a finding added and the project details replaced by text", changed(clean, lambda e: (
        e["findings"].append(HAND), e.update(projectDetails="bad")))),
    ("another audit's statement data",{**stamped(findings=[HAND]), "statementData": clean["statementData"]}),
):
    outcomes = generate(export)
    for name, (code, error, text) in outcomes.items():
        check(f"{name}, {label}: stops with exit 2 and no file", code == 2 and text is None, f"exit {code}")
        check(f"{name}, {label}: gives the plain reason alone",
              REASON in error and len(error.strip().splitlines()) == 1, error[-300:])
    check(f"{label}: both give the same reason", outcomes["Python"][1] == outcomes["Node"][1])

# A malformed file has one outcome, whichever generator reads it.
for label, export, expected in (
    ("no statement data, partial claim", {"statement": {"complianceStatus": "partially"}, "statementData": None}, 2),
    ("no statement data, full claim", {**clean, "statementData": None}, 2),
    ("a list in place of the export", [], 1),
    ("a criterion stored as an object", stamped(findings=[{**HAND, "wcag": {"code": "1.1.1"}}]), 0),
    ("a criterion stored as a number", stamped(findings=[{**HAND, "wcag": 1.4}]), 0),
    ("a criterion between unusual spaces", stamped(findings=[{**HAND, "wcag": "\ufeff\x1f odd \x85\u00a0"}]), 0),
    ("project details replaced by text", {**clean, "projectDetails": "bad"}, 0),
    ("an object property name as a criterion",
     stamped(findings=[{**HAND, "section": "p1-automated", "wcag": "constructor"}]), 0),
):
    outcomes = generate(export)
    for name, (code, error, text) in outcomes.items():
        check(f"{name}, {label}: exit {expected}", code == expected, f"exit {code} {error[-200:]}")
        check(f"{name}, {label}: a file only on success", (text is not None) == (expected == 0))
    check(f"{label}: both claim the same", outcomes["Python"][2] == outcomes["Node"][2])
    if expected == 2:
        check(f"{label}: both give the same reason", outcomes["Python"][1] == outcomes["Node"][1])

known = re.findall(r"\{ value: '([\d.]+)', text: '", (ROOT / "app" / "workbench-utils.js").read_text(encoding="utf-8"))
check("the criteria match the list in workbench-utils.js", known and set(known) == generate_statement.KNOWN_CRITERIA)
print("FAIL" if failures else "OK")
sys.exit(1 if failures else 0)
