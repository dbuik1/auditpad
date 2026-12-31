#!/usr/bin/env python3
"""Focused smoke for the report half of browser provenance.

The rule: "Preserve provenance in the evidence model and show concise browser
context in report output when results differ."

The evidence half is covered by the import smokes. This covers the output half, and
in particular the "when results differ" qualifier: a finding present in every
browser tested must produce no note, because repeating that on every line adds
length without adding information. A finding seen in some browsers and not
others must say so, because a reader cannot reconstruct it otherwise.

Run: python tests/python/smoke_report_browser_provenance.py
"""
import copy
import json
import subprocess
import sys
import tempfile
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


def run(browsers):
    return [{"browser": {"name": name}} for name in browsers]


def finding(browsers):
    return {"scannerProvenance": {"runs": run(browsers)}}


TESTED = ["Google Chrome", "Firefox", "Microsoft Edge"]


def differed_note(observed, missing):
    """The report's browser note for these browser lists, from the report content contract."""
    return generate_report.REPORT_BROWSER_CONTRACT['prose']['provenanceDiffered'].format(
        observed=generate_report.join_report_words(observed), missing=generate_report.join_report_words(missing))

# --- Label resolution goes through the shared contract ----------------------
check("browser labels use the shared report labels",
      generate_report.browser_report_label("edge") == "Microsoft Edge"
      and generate_report.browser_report_label("chrome") == "Google Chrome",
      generate_report.browser_report_label("edge"))
check("an unknown browser keeps its own name",
      generate_report.browser_report_label("Brave") == "Brave")

# --- Extracting the observed browsers ---------------------------------------
check("observed browsers come from the run list",
      generate_report.finding_browser_names(finding(["chrome", "firefox"])) == ["Google Chrome", "Firefox"],
      str(generate_report.finding_browser_names(finding(["chrome", "firefox"]))))
check("repeated runs in the same browser collapse",
      generate_report.finding_browser_names(finding(["chrome", "chrome"])) == ["Google Chrome"])
check("a finding with no provenance yields nothing",
      generate_report.finding_browser_names({}) == [])
check("malformed provenance is tolerated",
      generate_report.finding_browser_names({"scannerProvenance": {"runs": [None, {}, {"browser": None}]}}) == [])
check("a single-run provenance without a runs list still reads",
      generate_report.finding_browser_names(
          {"scannerProvenance": {"browser": {"name": "firefox"}}}) == ["Firefox"])
check("a scan its own run list leaves out is still named, as are nested ones",
      generate_report.finding_browser_names({"scannerProvenance": {
          "browser": {"name": "chrome"}, "runs": [{"browser": {"name": "edge"}, "runs": run(["firefox"])}]}})
      == ["Google Chrome", "Microsoft Edge", "Firefox"])
nested = {"browser": {"name": "firefox"}}
for _ in range(5000):
    nested = {"runs": [nested]}
check("runs nested thousands deep still read",
      generate_report.finding_browser_names({"scannerProvenance": nested}) == ["Firefox"])

# --- The "when results differ" rule -----------------------------------------
def context(found, tested, scanned=("Google Chrome", "Firefox", "Microsoft Edge")):
    return generate_report.finding_browser_context(found, tested, lambda label, _: label in scanned)


check("a browser with no record of a scan is never named as clear",
      context(finding(["chrome"]), TESTED, ["Google Chrome", "Firefox"]) == differed_note(["Google Chrome"], ["Firefox"]),
      context(finding(["chrome"]), TESTED, ["Google Chrome", "Firefox"]))
check("a finding in every tested browser produces no note",
      context(finding(["chrome", "firefox", "edge"]), TESTED) == "",
      context(finding(["chrome", "firefox", "edge"]), TESTED))
check("a finding missing from one browser says so",
      context(finding(["chrome", "firefox"]), TESTED) == differed_note(["Google Chrome", "Firefox"], ["Microsoft Edge"]),
      context(finding(["chrome", "firefox"]), TESTED))
check("a finding in only one browser says so",
      context(finding(["firefox"]), TESTED) == differed_note(["Firefox"], ["Google Chrome", "Microsoft Edge"]),
      context(finding(["firefox"]), TESTED))
check("a finding with no provenance produces no note",
      context({}, TESTED) == "")
check("a single tested browser produces no note",
      context(finding(["chrome"]), ["Google Chrome"]) == "",
      context(finding(["chrome"]), ["Google Chrome"]))
check("browsers outside the tested set are ignored rather than reported",
      context(finding(["chrome", "firefox", "edge", "brave"]), TESTED) == "",
      context(finding(["chrome", "firefox", "edge", "brave"]), TESTED))

# --- End to end through a generated document --------------------------------
fixture = json.loads((ROOT / "tests" / "fixtures" / "sample-interface-audit.json").read_text(encoding="utf-8"))


def generate_with(findings_provenance, browsers):
    audit = copy.deepcopy(fixture)
    audit.setdefault("projectDetails", {})["browsers"] = browsers
    automated = [f for f in audit.get("findings", []) if f.get("section") == "p1-automated"]
    if not automated:
        raise AssertionError("fixture has no automated findings to attach provenance to")
    automated[0]["scannerProvenance"] = {"runs": run(findings_provenance)}
    automated[0]["includesUnscanned"] = False
    audit["scannerRuns"] = [
        {"runKey": name, "browser": {"name": name}, "exports": [{"coverage": [
            {"workbenchPageId": page["id"], "scannedAt": "2026-07-14T10:00:00.000Z"} for page in audit["samplePages"]]}]}
        for name in ("chrome", "firefox", "edge")]
    return report_text(audit), automated[0].get("description", "")


def report_text(audit):
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "audit.json"
        source.write_text(json.dumps(audit), encoding="utf-8")
        output = Path(tmp) / "report.docx"
        result = subprocess.run(
            [sys.executable, str(KIT / "generate_report.py"), str(source), str(output)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if result.returncode != 0:
            raise AssertionError(f"generation failed: {result.stderr[-2000:]}")
        gate_failures = report_accessibility_failures([output])
        check("the generated report passes the accessibility release gate", not gate_failures, "; ".join(gate_failures))
        document = Document(str(output))
        return "\n".join(p.text for p in document.paragraphs)


differing_text, description = generate_with(["chrome", "firefox"], ["Chrome", "Firefox", "Edge"])
check("a differing finding carries its browser note into the document",
      differed_note(["Google Chrome", "Firefox"], ["Microsoft Edge"]) in differing_text,
      differing_text[:600])
check("the note sits with the finding it describes",
      any(differed_note(["Google Chrome", "Firefox"], ["Microsoft Edge"]) in line and description[:30] in line
          for line in differing_text.splitlines()),
      "\n".join(line for line in differing_text.splitlines() if "but not in" in line)[:600])

matching_text, _ = generate_with(["chrome", "firefox", "edge"], ["Chrome", "Firefox", "Edge"])
check("a finding present in every browser adds no note to the document",
      "but not in" not in matching_text,
      "\n".join(line for line in matching_text.splitlines() if "but not in" in line)[:600])

# --- Run records as the Scanner exports them ---------------------------------
# The same cases as tests/js/smoke_report_document.js.
exported = json.loads(subprocess.run(
    ["node", str(ROOT / "tests" / "js" / "helpers" / "browser-coverage-audits.js")],
    cwd=ROOT, stdout=subprocess.PIPE, text=True, check=True).stdout)
for case in exported:
    text = report_text(case["audit"])
    check(f"when {case['name']}, the report {'names' if case['claimed'] else 'does not name'} the other browser as clear",
          (differed_note(["Google Chrome"], ["Firefox"]) in text) == case["claimed"], text[:600])

malformed_coverage = copy.deepcopy(fixture)
malformed_coverage["criterionCoverage"] = {"criteria": [{
    "criterion": "1.4.1", "status": "failing",
    "questionIds": "q-p2-keyboard-access", "failureQuestionIds": ["q-p1-color-only"],
}]}
logged_description = "The example key relies on colour."
malformed_coverage["findings"].append({
    "id": 9001, "section": "manual", "wcag": "1.4.1", "description": logged_description,
})
malformed_lines = report_text(malformed_coverage).splitlines()
manual_areas = json.loads((KIT / "report-content-contract.json").read_text(encoding="utf-8"))["manual"]["areas"]
colour_area = next(index for index, area in enumerate(manual_areas) if "q-p1-color-only" in area["questionIds"])
check("a text-valued check list is ignored and the failure check places the finding",
      malformed_lines.index(manual_areas[colour_area]["label"]) < malformed_lines.index(logged_description)
      < malformed_lines.index(manual_areas[colour_area + 1]["label"]))

guarded_coverage = copy.deepcopy(fixture)
failed_check = "q-p1-color-only"
guarded_coverage["checklist"][failed_check] = {"answer": "yes", "observed": "The key relies on colour."}
guarded_coverage["criterionCoverage"] = {"criteria": [
    {"criterion": "1.4.1", "name": "Example of malformed coverage", "status": "failing",
     "failureQuestionIds": f"prefix {failed_check} suffix", "questionIds": [failed_check]},
    {"criterion": "1.4.3", "name": "Example of fallback coverage", "status": "failing",
     "failureQuestionIds": None, "questionIds": [failed_check]},
]}
coverage_lines = report_text(guarded_coverage).splitlines()
criterion_line = generate_report.REPORT_COPY["finding_criterion"]
check("failure check IDs match a list only and null falls back to the check list",
      criterion_line.format(criteria="Example of fallback coverage") in coverage_lines)

if failures:
    print(f"\n{len(failures)} browser-provenance check(s) failed.")
    sys.exit(1)
print("\nBrowser provenance report checks passed.")
sys.exit(0)
