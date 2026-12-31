#!/usr/bin/env python3
"""Smoke test for best-effort Word report to audit JSON conversion.

Converts a document in the shipped twelve-area shape, then one in the
invented overlay format's numbered shape (tests/fixtures/invented-overlay/),
whose section maps reach the converter only when FETTLE_OVERLAY names that
overlay.

Run: python tests/python/smoke_word_report_to_json.py
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
# No overlay unless a check builds one.
os.environ['FETTLE_OVERLAY'] = ''

from invented_overlay import build_invented_overlay, invented_section_label, overlay_environment  # noqa: E402

failures = 0


def assert_ok(condition, message):
    global failures
    if condition:
        print("  OK " + message)
    else:
        print("  FAIL " + message)
        failures += 1


def add_heading(doc, text, level):
    doc.add_heading(text, level=level)


def convert(docx_path, json_path, overlay=''):
    result = subprocess.run(
        [sys.executable, str(KIT / "word_report_to_json.py"), str(docx_path), str(json_path)],
        cwd=ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=overlay_environment(overlay),
    )
    data = json.loads(json_path.read_text(encoding="utf-8")) if result.returncode == 0 else {}
    return result, data


def current_shape_document(path):
    doc = Document()
    doc.add_paragraph("Converted Example", style="Title")
    doc.add_paragraph("Accessibility tester")
    doc.add_paragraph("Digital Accessibility")
    add_heading(doc, "Introduction", 2)
    doc.add_paragraph("This report sets out the accessibility evaluation of the Converted Example website at this address: https://example.test")
    doc.add_paragraph("This is a short project summary for converter testing.")
    doc.add_paragraph("Testing was carried out in Microsoft Edge (126), Mozilla Firefox (128) and Chrome (125). Each finding records whether it happened in every browser tested or only in some.")
    doc.add_paragraph("To ask for this report in another format, such as large print or Braille, contact Alex Fairweather on 01632 960001 or email alex.fairweather@example.test / Morgan Bell on 01632 960002 or email morgan.bell@example.test")
    add_heading(doc, "Detailed findings", 2)
    add_heading(doc, "1. Images and non-text content", 3)
    images_paragraph = doc.add_paragraph("All images tested had appropriate alternative text.")
    doc.add_comment(runs=images_paragraph.runs, text="Please name the pages this was checked on.",
                    author="Review Team", initials="RT")
    add_heading(doc, "5. Keyboard access and focus", 3)
    doc.add_paragraph("Every control could be operated from the keyboard.")
    add_heading(doc, "Summary", 2)
    doc.add_paragraph("The site is mostly accessible, with a small number of improvements recommended.")
    add_heading(doc, "Areas to follow up", 2)
    doc.add_paragraph("Ensure the search page keeps meaningful labels.")
    doc.save(path)


def invented_shape_document(path):
    doc = Document()
    doc.add_paragraph("Invented Example", style="Title")
    add_heading(doc, "Detailed findings", 2)
    add_heading(doc, invented_section_label(1), 3)
    doc.add_paragraph("Every image tested had a text alternative.")
    add_heading(doc, "13. Example extras", 3)
    add_heading(doc, "Example sub-section", 4)
    doc.add_paragraph("Spellcheck worked in the tested search box.")
    add_heading(doc, "14. Example platforms", 3)
    add_heading(doc, "Example feature", 4)
    add_heading(doc, "iOS (example)", 5)
    doc.add_paragraph("The screen reader on iOS read the whole page.")
    doc.save(path)


def main():
    from report_content_contract import REPORT_CONTENT_CONTRACT  # noqa: E402

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        docx_path = tmp / "Converted Example.docx"
        current_shape_document(docx_path)
        result, data = convert(docx_path, tmp / "converted-audit.json")
        assert_ok(result.returncode == 0, "converter exits successfully")

        invented_path = tmp / "Invented Example.docx"
        invented_shape_document(invented_path)
        overlay = build_invented_overlay(tmp)
        no_overlay_result, no_overlay = convert(invented_path, tmp / "invented-no-overlay.json")
        overlay_result, with_overlay = convert(invented_path, tmp / "invented-overlay.json", overlay)

    pd = data.get("projectDetails", {})
    checklist = data.get("checklist", {})
    source_report = data.get("sourceReport", {})

    print("Word report converter")
    assert_ok(pd.get("project-title") == "Converted Example", "project title is extracted")
    assert_ok(pd.get("project-url") == "https://example.test", "project URL is extracted")
    assert_ok(pd.get("tester-name") == "Accessibility tester", "tester name is extracted")
    assert_ok(pd.get("tester-department") == "Digital Accessibility", "tester department is extracted")
    assert_ok(pd.get("browsers") == ["Edge", "Firefox", "Chrome"], "browser list is extracted in report order")
    assert_ok(pd.get("browserVersions", {}).get("Firefox") == "128", "Firefox version is extracted")
    assert_ok(len(pd.get("contacts", [])) == 2 and pd["contacts"][0]["email"] == "alex.fairweather@example.test", "alternative-format contacts are extracted")
    assert_ok([contact["name"] for contact in pd.get("contacts", [])] == ["Alex Fairweather", "Morgan Bell"]
              and pd["contacts"][1]["phone"] == "01632 960002",
              "contacts are read from the current alternative-format wording, names and phone numbers whole")
    import word_report_to_json  # noqa: E402
    dashed = word_report_to_json.parse_contacts(
        "To ask for this report in another format, contact Alex Fairweather on 01632 960001 "
        "or email alex.fairweather@example.test – Morgan Bell on 01632 960002 or email morgan.bell@example.test")
    assert_ok([contact["name"] for contact in dashed] == ["Alex Fairweather", "Morgan Bell"],
              "contacts joined with a spaced en dash, as the report now joins them, are read apart")
    assert_ok(pd.get("project-summary", "").startswith("This is a short project summary for converter testing.")
              and "Testing was carried out in" not in pd.get("project-summary", ""),
              "the project summary leaves out the browser sentence")
    assert_ok(data.get("samplePages", [{}])[0].get("url") == "https://example.test", "sample page is created from report URL")
    assert_ok("appropriate alternative text" in checklist.get("q-p1-alttext-exists", {}).get("passResult", ""), "a twelve-area heading maps to its checklist text")
    assert_ok("operated from the keyboard" in checklist.get("q-p2-keyboard-access", {}).get("passResult", ""), "a current twelve-area heading maps by its wording, not its number")
    assert_ok("mostly accessible" in checklist.get("s-summary-text", {}).get("details", ""), "summary text is extracted")
    assert_ok(data.get("followUpItems", [{}])[0].get("text") == "Ensure the search page keeps meaningful labels.", "follow-up item is extracted")
    assert_ok(source_report.get("paragraphs") and source_report.get("sectionMappings"), "source report trace data is preserved")

    feedback = data.get("reviewFeedback", [])
    assert_ok(len(feedback) == 1, "a reviewer's Word comment is extracted as review feedback")
    if feedback:
        item = feedback[0]
        assert_ok(item.get("author") == "Review Team" and "name the pages" in item.get("text", ""),
                  "the comment keeps its author and text")
        assert_ok("appropriate alternative text" in item.get("anchorText", ""),
                  "the comment records the paragraph it anchors to")
        area = item.get("area") or {}
        assert_ok(area.get("criterion") == 1 and "q-p1-alttext-exists" in (area.get("questionIds") or []),
                  "the comment maps to the report section and its checklist questions")

    # ---- numbered sections from an overlay format ----
    assert_ok(no_overlay_result.returncode == 0 and overlay_result.returncode == 0,
              "a numbered-section document converts with and without an overlay")
    assert_ok(not (no_overlay.get("checklist") or {}).get("q-p1-alttext-exists")
              and not (no_overlay.get("checklist") or {}).get("q-p2-spellcheck"),
              "without an overlay, numbered sections the twelve areas do not name map to no check")
    assert_ok("text alternative" in json.dumps(no_overlay.get("sourceReport", {})),
              "without an overlay, the unmapped sections keep their text in the source trace")
    overlay_checklist = with_overlay.get("checklist") or {}
    assert_ok("text alternative" in overlay_checklist.get("q-p1-alttext-exists", {}).get("passResult", ""),
              "an overlay's numbered section maps by its number")
    assert_ok("Spellcheck worked" in overlay_checklist.get("q-p2-spellcheck", {}).get("passResult", ""),
              "an overlay's sub-section maps by its section number and wording")
    assert_ok("read the whole page" in overlay_checklist.get("q-p3-tts-ios", {}).get("passResult", ""),
              "an overlay's platform section maps by its feature and platform")

    # The converter reads its current-format section map straight from the
    # report content contract, keyed by lower-cased heading wording (it
    # matches headings read from arbitrary documents), so the two cannot
    # drift. Numbered-section tables come only from an overlay.
    import word_report_to_json  # noqa: E402
    import re as _re  # noqa: E402

    contract_areas = {}
    contract_sections = {}
    for area in REPORT_CONTENT_CONTRACT["manual"]["areas"]:
        label = _re.sub(r"^\d+\.\s*", "", area["label"]).strip().lower()
        if area["anchor"]["kind"] == "area":
            contract_areas[label] = list(area["questionIds"])
        else:
            contract_sections[label] = list(area["questionIds"])

    assert_ok(word_report_to_json.AREAS == contract_areas,
              "converter area map matches the report content contract")
    assert_ok(word_report_to_json.SECTIONS == contract_sections,
              "converter section map matches the report content contract")
    assert_ok(len(word_report_to_json.AREAS) == 12,
              "the converter reads all twelve test areas")
    assert_ok(not word_report_to_json.LEGACY_SIMPLE and not word_report_to_json.LEGACY_SUBSEC
              and not word_report_to_json.LEGACY_MOBILE and word_report_to_json.LEGACY_MOBILE_CRITERION is None,
              "without an overlay the converter carries no numbered-section tables")

    print("\nFAILED (%d)" % failures if failures else "\nAll Word report converter checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
