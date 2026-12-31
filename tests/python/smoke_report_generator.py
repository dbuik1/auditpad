#!/usr/bin/env python3
"""Focused smoke test for generated Word report output.

Run: python tests/python/smoke_report_generator.py
"""
import json
import os
import subprocess
import sys
import tempfile
import zipfile
import copy
import datetime
import io
import re
from contextlib import redirect_stderr
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate_report  # noqa: E402
from invented_overlay import INVENTED_KIT_ID, build_invented_overlay, overlay_environment  # noqa: E402
from generate_report import (  # noqa: E402
    ReportTemplateValidationError,
    evaluate_report_readiness,
    generation_image_disclosure,
    report_filename_stem,
    report_manifest_path,
    validate_template_structure,
)
sys.path.insert(0, str(ROOT / 'tests' / 'python'))
from report_accessibility_gate import report_accessibility_failures  # noqa: E402

PNG_1PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
PNG_1PX_ALT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lQn2WQAAAABJRU5ErkJggg=="
JPEG_1PX = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=="
WEBP_STUB = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=="

COPY = generate_report.REPORT_COPY
HEADING = generate_report.QUESTION_HEADING_LABELS
BROWSER_PROSE = generate_report.REPORT_BROWSER_CONTRACT['prose']
AUTOMATED_PROSE = generate_report.REPORT_AUTOMATED_PROSE
MANUAL_PROSE = generate_report.REPORT_MANUAL_PROSE
SCOPE_INTRO = generate_report.DEFAULT_SCOPE_INTRO
SEVERITY_PROSE = generate_report.REPORT_SEVERITY_CONTRACT['prose']['findingSeverity']
SEVERITY_PREFIX = SEVERITY_PROSE.split('{', 1)[0]
SITE_WIDE = AUTOMATED_PROSE['siteWideLabel']
join_words = generate_report.join_report_words


def severity_line(level):
    return SEVERITY_PROSE.format(severity=generate_report.REPORT_SEVERITY_LABELS[level])


def tool_lead_at(text, tool):
    """Where the automated section's lead sentence for this tool starts."""
    leads = [AUTOMATED_PROSE[key].format(tool=tool) for key in ('findingsPlural', 'findingsSingular', 'noErrors')]
    return min(text.index(lead) for lead in leads if lead in text)

failures = 0


def assert_ok(condition, message):
    global failures
    if condition:
        print("  OK " + message)
    else:
        print("  FAIL " + message)
        failures += 1


def report_section_texts(path):
    doc = Document(path)
    paras = []
    for p in doc.paragraphs:
        text = paragraph_text(p)
        has_image = bool(p._p.xpath(".//w:drawing"))
        if text or has_image:
            left_indent = p.paragraph_format.left_indent
            figure_fields = [field for field in p._p.xpath('.//w:fldSimple')
                             if field.get(qn('w:instr'), '').split()[:2] == ['SEQ', 'Figure']]
            figure_number = ''.join(t.text or '' for field in figure_fields for t in field.iter(qn('w:t')))
            paras.append({"text": text, "figure_number": figure_number, "lower": text.lower(), "style": p.style.name, "image": has_image, "indent": left_indent.twips if left_indent else 0, "bold": paragraph_text_runs_are_bold(p)})
    lower = [p["lower"] for p in paras]
    auto_start = lower.index("automated testing findings")
    manual_start = lower.index("detailed findings")
    followup_start = lower.index("areas to follow up") if "areas to follow up" in lower else len(paras)
    def section_text(start, end):
        return "\n".join(p["text"] or "[[IMAGE]]" for p in paras[start:end])
    return {
        "all_items": paras,
        "automated": section_text(auto_start, manual_start),
        "manual": section_text(manual_start, followup_start),
        "followup": section_text(followup_start, len(paras)),
        "automated_items": paras[auto_start:manual_start],
        "manual_items": paras[manual_start:followup_start],
    }


def document_text(path):
    return "\n".join(text for p in Document(path).paragraphs if (text := paragraph_text(p)))


def paragraph_text(paragraph):
    return "".join(t.text or "" for t in paragraph._p.xpath(".//w:t")).strip()


def paragraph_text_runs_are_bold(paragraph):
    runs = [r for r in paragraph._p.xpath(".//w:r") if "".join(t.text or "" for t in r.xpath(".//w:t")).strip()]
    if not runs:
        return False
    return all(r.find("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}rPr/{http://schemas.openxmlformats.org/wordprocessingml/2006/main}b") is not None for r in runs)


def external_relationship_targets(path):
    doc = Document(path)
    return [rel.target_ref for rel in doc.part.rels.values() if rel.is_external]


def paragraph_link_targets(path, prefix):
    """The external link targets inside the first body paragraph whose text
    starts with prefix, or None when no paragraph does."""
    doc = Document(path)
    for paragraph in doc.paragraphs:
        if paragraph.text.startswith(prefix):
            ids = paragraph._p.xpath('.//w:hyperlink/@r:id')
            return [doc.part.rels[rid].target_ref for rid in ids if rid in doc.part.rels]
    return None


def picture_alternative_texts(path):
    doc = Document(path)
    return [node.get('descr', '') for node in doc._element.xpath('.//wp:docPr')]


def picture_extent_widths_emu(path):
    doc = Document(path)
    return [int(node.get('cx', '0')) for node in doc._element.xpath('.//wp:inline/wp:extent')]


def paragraph_texts_with_breaks(path):
    """Paragraph texts with soft line breaks kept, so a paragraph break and a
    line break inside one paragraph can be told apart."""
    doc = Document(path)
    texts = []
    for p in doc.paragraphs:
        parts = []
        for node in p._p.xpath(".//w:t | .//w:br"):
            parts.append("\n" if node.tag.endswith("}br") else (node.text or ""))
        texts.append("".join(parts).strip())
    return texts


def footer_part_names(path):
    import zipfile
    with zipfile.ZipFile(path) as package:
        return [name for name in package.namelist() if name.lower().startswith('word/footer')]


def png_data_url(width, height):
    from PIL import Image
    import base64
    buffer = io.BytesIO()
    Image.new('RGB', (width, height), (200, 200, 200)).save(buffer, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')


def main():
    fixture = {
        # The layout assertions below pin the structured-paragraph output,
        # so the fixture opts into it explicitly (the fallback is joined
        # prose, matching the Workbench default).
        "preferences": {"reportTextStyle": "structured"},
        "projectDetails": {
            "project-title": "Generator smoke",
            "project-url": "https://example.test",
            "project-summary": "Fixture for automated report output.",
            "tester-name": "Accessibility tester",
            "tester-department": "Harbourside Usability Lab",
            "secondTesterEnabled": True,
            "secondTesterName": "Second tester",
            "secondTesterSameDepartment": False,
            "secondTesterDepartment": "Riverside Content Office",
            "browsers": ["Edge", "Firefox", "Chrome"],
            "browserVersions": {"Edge": "126", "Firefox": "128", "Chrome": "125"},
            "automatedTools": ["WAVE", "axe", "Other"],
            "automatedToolOther": "Siteimprove",
            "automatedToolNoErrors": {"Siteimprove": True},
            "contacts": [
                {"name": "Alex Fairweather", "email": "alex.fairweather@example.test", "phone": "01632 960001", "other": "", "methods": ["email", "phone"]},
                {"name": "Morgan Bell", "email": "morgan.bell@example.test", "phone": "01632 960002", "other": "", "methods": ["email", "phone"]},
            ],
        },
        "samplePages": [
            {"id": "home", "name": "Home", "url": "https://example.test"},
            {"id": "form", "name": "Request form", "url": "https://example.test/form"},
            {"id": "help", "name": "Help", "url": "https://example.test/help"},
        ],
        "checklist": {
            "s-summary-text": {"details": "Summary text."},
            "q-p2-spellcheck": {
                "answer": "yes",
                "passScope": "Search fields on Home.",
                "passResult": "Browser spellcheck worked in the tested free-text fields.",
                "image": PNG_1PX_ALT,
                "optionalFields": {"passScope": False, "passScreenshot": False},
            },
            "q-p1-links-meaningful": {
                "answer": "no",
                "pages": ["form"],
                "observed": "Related cards used repeated Read more link text.",
                "recommendation": "Ensure policy links have meaningful hypertext.",
            },
            "q-p2-keyboard-access": {
                "answer": "no",
                "pages": ["home", "form", "help"],
                "observed": "The filter chips did not respond to Enter or Space.",
                "recommendation": "Implement the filters as native buttons.",
                "screenshotCaption": "Keyboard focus on the filter chip.",
                "image": PNG_1PX,
            },
            "q-p2-focus-order": {
                "answer": "yes",
                "passResult": "Focus order followed the visible page order on the sample pages.",
            },
            "q-p2-focus-visible": {
                "answer": "yes",
                "reportText": "Keyboard focus indicators remained visible in the tested workflows.",
                "passResult": "Keyboard focus indicators were visible on the sampled interactive elements.",
            },
            "q-p2-tooltips": {
                "answer": "no",
                "pages": ["home"],
                "observed": "Tooltip text was not available from keyboard focus.",
                "browserIssues": ["Edge", "Firefox", "Chrome"],
                "browserNote": "This occurred in Chrome.",
                "recommendation": "Make tooltip text available to keyboard users.",
                "recommendationCoverage": "Covered by the shared interaction component follow-up.",
            },
            "q-p2-error-location": {
                "answer": "yes",
                "passResult": "Error messages were visually associated with the relevant fields.",
            },
            "q-p2-error-identification": {
                "answer": "na",
                "naReason": "The sampled search field did not require validation.",
                "details": "Leaving the search field blank returned all results.",
                "optionalFields": {"details": True},
            },
            "q-p2-error-presentation": {
                "answer": "no",
                "pages": ["form"],
                "observed": "The validation error appeared in a browser-controlled pop-up.",
                "browserIssues": ["Chrome", "Safari"],
                "recommendation": "Use inline validation errors instead of browser pop-ups.",
            },
            "q-p2-error-contrast": {
                "answer": "yes",
                "passResult": "Error messages had sufficient colour contrast.",
            },
            "q-p1-text-contrast": {
                "answer": "yes",
                "passResult": "Body and heading text met the minimum contrast ratio for its size.",
            },
            "q-p2-error-suggestions": {
                "answer": "yes",
            },
            "q-p4-jaws-read-all": {
                "answer": "yes",
                "passResult": "The screen reader spoke the whole of the content tested with nothing missing.",
            },
            "q-p4-jaws-links": {
                "answer": "no",
                "pages": ["form"],
                "observed": "Several links were listed under repeated Read more text.",
                "recommendation": "Give each link text that stands on its own.",
            },
            "q-p3-desktop-custom": {
                "answer": "no",
                "pages": ["site-wide"],
                "observed": "Chrome allowed the background colour to be customised while keeping the search box visible. Firefox did not customise the search box. Edge changed most content but made the search icon hard to see.",
                "browserNote": "Chrome customisation worked with the Color Changer extension. Firefox did not customise the search box. Edge introduced an overlay over the search icon.",
                "browserIssues": ["Firefox", "Edge"],
                "image": PNG_1PX,
                "recommendation": "Improve browser customisation support across browsers.",
                "optionalFields": {"browserNote": True},
            },
        },
        "criteriaSnapshot": {
            "q-p2-spellcheck": {
                "text": "Does browser spellcheck keep working in every free-text field?",
                "reportPrompt": "Which free-text fields does the site provide?",
                "failOn": "no",
            },
            "q-p2-error-identification": {
                "text": "Are input errors named and described in text, so the user is told what went wrong and where?",
                "failOn": "no",
            },
            "q-p2-error-location": {
                "text": "Do error messages point to the field at fault, rather than only reporting at the top of the form?",
                "failOn": "no",
            },
            "q-p2-error-suggestions": {
                "text": "Does the site suggest how to fix an error when a correction is known?",
                "failOn": "no",
            },
            "q-p2-error-presentation": {
                "text": "Are errors shown within the page itself, rather than through pop-up alerts that interrupt?",
                "failOn": "no",
            },
            "q-p4-jaws-read-all": {
                "text": "Can the screen reader speak the whole page, with nothing missing?",
                "failOn": "no",
            },
            "q-p4-jaws-links": {
                "text": "Does the screen reader links list present every link under a name that stands on its own?",
                "failOn": "no",
            },
            "q-p2-error-contrast": {
                "text": "Does every error message meet the 4.5:1 contrast ratio against its background?",
                "failOn": "no",
            },
            "q-p1-text-contrast": {
                "text": "Does the text on every sample page meet the minimum contrast against its background?",
                "failOn": "no",
            },
            "q-p2-tooltips": {"failOn": "no"},
            "q-p2-keyboard-access": {
                "text": "Can every control on the page be reached and operated with the keyboard by itself?",
                "failOn": "no",
            },
            "q-p2-focus-order": {
                "text": "Does keyboard focus move through the page in an order that preserves its meaning?",
                "failOn": "no",
            },
            "q-p2-focus-visible": {
                "text": "Can you always see which element has keyboard focus as you move through the page?",
                "failOn": "no",
            },
            "q-p3-desktop-custom": {
                "text": "Does the site stay usable when the browser is told to override its fonts and colours?",
                "failOn": "no",
            },
        },
        "findings": [
            {
                "id": 1,
                "section": "p1-automated",
                "wcag": "1.1.1",
                "wcagText": "1.1.1 Non-text Content",
                "wcagCriteria": [{"wcag": "1.1.1", "wcagText": "1.1.1 Non-text Content"}],
                "description": "A linked image was missing alternative text.",
                "image": PNG_1PX,
                "page": "home",
                "pages": ["home", "form", "help"],
                "tool": "WAVE",
                # Auditor-set severity, on this finding only: the report must
                # print the term here and nothing at all on the others.
                "severity": "serious",
            },
            {
                # Same tool and same scope as finding 1: page-led nesting must
                # list the shared scope once with both errors beneath it.
                "id": 3,
                "section": "p1-automated",
                "wcag": "2.4.4",
                "wcagText": "2.4.4 Link Purpose (In Context)",
                "wcagCriteria": [{"wcag": "2.4.4", "wcagText": "2.4.4 Link Purpose (In Context)"}],
                "description": "Repeated banner links used identical link text.",
                "image": "",
                "page": "home",
                "pages": ["home", "form", "help"],
                "tool": "WAVE",
            },
            {
                "id": 2,
                "section": "p1-automated",
                "wcag": "4.1.2",
                "wcagText": "4.1.2 Name, Role, Value",
                "wcagCriteria": [
                    {"wcag": "4.1.2", "wcagText": "4.1.2 Name, Role, Value"},
                    {"wcag": "3.3.2", "wcagText": "3.3.2 Labels or Instructions"},
                ],
                "description": "A custom filter did not expose a role or selected state.",
                "image": PNG_1PX,
                "images": [PNG_1PX, PNG_1PX_ALT],
                "page": "home",
                "pages": ["home", "form"],
                "tool": "axe",
            },
            {
                # State-labelled finding (a page-state scan): the page was
                # scanned with a dialog open, so the scope bullet must be
                # qualified with the state and stay separate from base scopes.
                "id": 4,
                "section": "p1-automated",
                "wcag": "2.4.3",
                "wcagText": "2.4.3 Focus Order",
                "wcagCriteria": [{"wcag": "2.4.3", "wcagText": "2.4.3 Focus Order"}],
                "description": "Focus was not moved into the cookie settings dialog when it opened.",
                "image": PNG_1PX,
                "page": "home",
                "pages": ["home"],
                "tool": "WAVE",
                "stateLabel": "Cookie settings dialog open",
            },
        ],
        "followUpItems": [
            {
                "text": "Rebuild shared\ninteraction components.",
                "pages": ["home", "form", "help"],
                "sourceRecommendations": ["q-p2-keyboard-access"],
            }
        ],
        "scannerReviewItems": [
            {
                "sourceId": "review-1",
                "ruleId": "focus-order-review",
                "disposition": "unresolved",
                "description": "Confirm the focus order after the results are filtered.",
                "page": "form",
                "pageState": "Filtered results shown",
                "screenshotState": "failed",
                "screenshotReason": "The page changed before capture completed."
            }
        ],
        "reportReadinessOptions": {"unresolvedReviewDisposition": "appendix"},
    }

    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "audit.json"
        out = Path(tmp) / "report.docx"
        src.write_text(json.dumps(fixture), encoding="utf-8")
        report_run = subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(src), str(out)], cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        sections = report_section_texts(out)
        report_text = document_text(out)
        external_targets = external_relationship_targets(out)
        contact_line_targets = paragraph_link_targets(out, "For questions about this report, contact ")
        picture_alts = picture_alternative_texts(out)
        manifest_path = Path(report_manifest_path(out))
        generation_manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
        # The other branch of the auditor's choice: unresolved reviews left out
        # of the report entirely, which still satisfies the readiness contract.
        omit_fixture = copy.deepcopy(fixture)
        omit_fixture["reportReadinessOptions"] = {"unresolvedReviewDisposition": "omit"}
        omit_src = Path(tmp) / "omit-audit.json"
        omit_out = Path(tmp) / "omit-report.docx"
        omit_src.write_text(json.dumps(omit_fixture), encoding="utf-8")
        subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(omit_src), str(omit_out)], cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        omit_text = document_text(omit_out)
        omit_manifest = json.loads(Path(report_manifest_path(omit_out)).read_text(encoding='utf-8'))
        app_fixture = copy.deepcopy(fixture)
        app_fixture["projectDetails"]["auditTarget"] = "application"
        app_fixture["projectDetails"]["project-url"] = ""
        app_src = Path(tmp) / "application-audit.json"
        app_out = Path(tmp) / "application-report.docx"
        app_src.write_text(json.dumps(app_fixture), encoding="utf-8")
        subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(app_src), str(app_out)], cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        app_text = document_text(app_out)
        web_app_fixture = copy.deepcopy(fixture)
        web_app_fixture["projectDetails"]["auditTarget"] = "application"
        web_app_src = Path(tmp) / "web-application-audit.json"
        web_app_out = Path(tmp) / "web-application-report.docx"
        web_app_src.write_text(json.dumps(web_app_fixture), encoding="utf-8")
        subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(web_app_src), str(web_app_out)], cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        web_app_text = document_text(web_app_out)
        # Image-format robustness: JPEG embeds natively (intake compression
        # now stores JPEG); a format python-docx cannot embed (WebP) must be
        # skipped or Pillow-converted, never crash the generation.
        format_fixture = copy.deepcopy(fixture)
        format_fixture["findings"][0]["image"] = JPEG_1PX
        format_fixture["findings"][0]["images"] = [JPEG_1PX]
        format_fixture["findings"].append(dict(format_fixture["findings"][0], id=990, image=WEBP_STUB, images=[WEBP_STUB], description="WebP robustness finding."))
        format_fixture["findings"].append(dict(format_fixture["findings"][0], id=991, image="data:image/png;base64,not-valid", images=[], description="Invalid image robustness finding."))
        fmt_src = Path(tmp) / "format-audit.json"
        fmt_out = Path(tmp) / "format-report.docx"
        fmt_src.write_text(json.dumps(format_fixture), encoding="utf-8")
        fmt_run = subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(fmt_src), str(fmt_out)], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        format_generation_ok = fmt_run.returncode == 0 and fmt_out.exists()
        format_has_image = format_generation_ok and any(item["image"] for item in report_section_texts(fmt_out)["automated_items"])
        format_manifest_path = Path(report_manifest_path(fmt_out))
        format_manifest = json.loads(format_manifest_path.read_text(encoding='utf-8')) if format_manifest_path.exists() else {}

        # Screenshot sizing: a small capture keeps its natural on-screen size
        # (96 dpi), a full-window capture is capped at the layout width.
        sizing_fixture = copy.deepcopy(fixture)
        sizing_fixture["findings"] = [dict(fixture["findings"][0], id=980, image=png_data_url(384, 100), images=[png_data_url(384, 100)], description="Small capture sizing finding.")]
        sizing_fixture["findings"].append(dict(fixture["findings"][0], id=981, image=png_data_url(1920, 400), images=[png_data_url(1920, 400)], description="Full window sizing finding."))
        sizing_fixture["checklist"]["q-p2-keyboard-access"]["image"] = png_data_url(1920, 400)
        sizing_src = Path(tmp) / "sizing-audit.json"
        sizing_out = Path(tmp) / "sizing-report.docx"
        sizing_src.write_text(json.dumps(sizing_fixture), encoding="utf-8")
        subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(sizing_src), str(sizing_out)], cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        sizing_widths = picture_extent_widths_emu(sizing_out)

        # The shape the Workbench now writes: screenshots in the images array,
        # with no scalar image field on the finding at all.
        array_only_fixture = copy.deepcopy(fixture)
        array_only_finding = dict(fixture["findings"][0], id=970, images=[PNG_1PX_ALT], description="Array-only screenshot finding.")
        array_only_finding.pop("image", None)
        array_only_fixture["findings"] = [array_only_finding]
        array_only_src = Path(tmp) / "array-only-audit.json"
        array_only_out = Path(tmp) / "array-only-report.docx"
        array_only_src.write_text(json.dumps(array_only_fixture), encoding="utf-8")
        subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(array_only_src), str(array_only_out)], cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        array_only_alts = picture_alternative_texts(array_only_out)
        array_only_items = report_section_texts(array_only_out)["automated_items"]
        report_footer_parts = footer_part_names(out)

        # Summary paragraphs: a blank line in the auditor's summary is a
        # paragraph break in the Word document, and a single newline stays a
        # soft break inside the same paragraph. Both kits share the field.
        summary_fixture = copy.deepcopy(fixture)
        summary_fixture["checklist"]["s-summary-text"] = {
            "details": "First summary paragraph.\n\nSecond summary paragraph.\nSoft break inside the second."
        }
        summary_src = Path(tmp) / "summary-audit.json"
        summary_src.write_text(json.dumps(summary_fixture), encoding="utf-8")
        summary_kit_paragraphs = {}
        # A second format comes from an overlay, so the invented one stands
        # in for it here.
        invented_overlay = build_invented_overlay(tmp)
        for kit_id in (generate_report.DEFAULT_REPORT_KIT_ID, INVENTED_KIT_ID):
            kit_out = Path(tmp) / f"summary-report-{kit_id}.docx"
            command = [sys.executable, str(KIT / "generate_report.py"), str(summary_src), str(kit_out)]
            if kit_id != generate_report.DEFAULT_REPORT_KIT_ID:
                command += ["--report-kit", kit_id]
            subprocess.run(command, cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                           env=overlay_environment(invented_overlay))
            summary_kit_paragraphs[kit_id] = paragraph_texts_with_breaks(kit_out)

        blank_summary_fixture = copy.deepcopy(fixture)
        blank_summary_fixture["checklist"]["s-summary-text"] = {"details": "   \n  "}
        blank_summary_src = Path(tmp) / "blank-summary-audit.json"
        blank_summary_out = Path(tmp) / "blank-summary-report.docx"
        blank_summary_src.write_text(json.dumps(blank_summary_fixture), encoding="utf-8")
        subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(blank_summary_src), str(blank_summary_out)], cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        blank_summary_paragraphs = paragraph_texts_with_breaks(blank_summary_out)

        # Template injection: every auditor-typed value rendered through the
        # Word template lands inside XML text. Characters that would close a
        # text run or open a new one must reach the document as literal text,
        # never as markup, while paragraph and line breaks still work.
        injection_fixture = copy.deepcopy(fixture)
        injection_fixture["projectDetails"]["project-summary"] = (
            'Alpha & Beta </w:t></w:r><w:r><w:t>INJECTED-RUN <tag> "quote"'
        )
        injection_fixture["projectDetails"]["tester-name"] = "Tester <one> & partner"
        injection_fixture["projectDetails"]["contacts"][0]["name"] = "Contact & Co </w:t>"
        injection_fixture["checklist"]["s-summary-text"] = {
            "details": "Summary & first.\n\nSecond </w:t> paragraph.\nSoft & break."
        }
        injection_src = Path(tmp) / "injection-audit.json"
        injection_out = Path(tmp) / "injection-report.docx"
        injection_src.write_text(json.dumps(injection_fixture), encoding="utf-8")
        subprocess.run([sys.executable, str(KIT / "generate_report.py"), str(injection_src), str(injection_out)], cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        injection_text = document_text(injection_out)
        injection_paragraphs = paragraph_texts_with_breaks(injection_out)
        with zipfile.ZipFile(injection_out) as package:
            injection_xml = package.read("word/document.xml").decode("utf-8")

        accessibility_gate_failures = report_accessibility_failures([
            out, omit_out, app_out, web_app_out, fmt_out, sizing_out, array_only_out,
            Path(tmp) / f"summary-report-{generate_report.DEFAULT_REPORT_KIT_ID}.docx",
            blank_summary_out, injection_out,
        ])

        invalid_template = Path(tmp) / 'invalid-template.docx'
        invalid_doc = Document(KIT / 'report_template_tagged.docx')
        changed = set()
        for paragraph in invalid_doc.paragraphs:
            text = paragraph_text(paragraph)
            if text == '[[FOLLOWUP]]':
                paragraph.text = 'FOLLOWUP MARKER REMOVED'
                changed.add('marker')
            elif text == '[[CONFORMANCE]]':
                paragraph.text = 'CONFORMANCE MARKER REMOVED'
                changed.add('conformance-marker')
            elif paragraph.style.name == 'Heading 3' and text.startswith('12.'):
                paragraph.text = 'Language of the content'
                changed.add('area')
            elif paragraph.style.name == 'Heading 2' and text == 'Severity definitions':
                paragraph.text = 'How bad is it'
                changed.add('section')
            elif '{{ report_month }}' in text:
                paragraph.text = text.replace('{{ report_month }}', 'REPORT MONTH REMOVED')
                changed.add('field')
        invalid_doc.save(invalid_template)
        invalid_template_before = invalid_template.read_bytes()
        invalid_validation = None
        try:
            validate_template_structure(invalid_template)
        except ReportTemplateValidationError as error:
            invalid_validation = error.validation
        invalid_template_unchanged = invalid_template.read_bytes() == invalid_template_before

        invalid_out = Path(tmp) / 'invalid-report.docx'
        # The generator opens the selected report kit's template, so the
        # broken fixture is put in the default kit's place.
        default_kit = generate_report.REPORT_KITS[generate_report.DEFAULT_REPORT_KIT_ID]
        original_template = default_kit.template
        original_argv = sys.argv
        invalid_stderr = io.StringIO()
        try:
            default_kit.template = str(invalid_template)
            sys.argv = ['generate_report.py', str(src), str(invalid_out)]
            with redirect_stderr(invalid_stderr):
                invalid_exit = generate_report.main()
        finally:
            default_kit.template = original_template
            sys.argv = original_argv
        invalid_report_absent = not invalid_out.exists()
        invalid_manifest_path = Path(report_manifest_path(invalid_out))
        invalid_generation_manifest = json.loads(invalid_manifest_path.read_text(encoding='utf-8')) if invalid_manifest_path.exists() else {}

    text = sections["automated"]
    automated_items = sections["automated_items"]
    manual_text = sections["manual"]
    manual_items = sections["manual_items"]
    all_items = sections["all_items"]
    followup_text = sections["followup"]
    plain = text.replace("–", "-")

    print("Automated report generator")
    assert_ok(not accessibility_gate_failures, "every default-format report passes the accessibility release gate" + "".join("; " + failure for failure in accessibility_gate_failures))
    assert_ok(report_filename_stem("Sample Audit Project", datetime.date(2026, 6, 12)) == "Sample Audit Project Accessibility Evaluation Report 12.06.2026", "default report filename uses project title, report name and day.month.year")
    with tempfile.TemporaryDirectory() as filename_dir:
        dated_path = generate_report.resolve_output_path(
            "audit.json", filename_dir, "Sample Audit Project",
            filename_date=datetime.date(2026, 3, 20))
        assert_ok(dated_path.endswith("Sample Audit Project Accessibility Evaluation Report 20.03.2026.docx"),
                  "the default output filename uses the modelled publication date, not the run day")
        month_audit = {"projectDetails": {"publication-date": "2027-01"}}
        month_date, month_only = generate_report.report_filename_date(month_audit, generate_report.resolve_report_dates(month_audit))
        assert_ok(report_filename_stem("Portal", month_date, month_only) == "Portal Accessibility Evaluation Report January 2027",
                  "a publication date given as a month names the file by the month")
    assert_ok("Accessibility tester and Second tester" in report_text, "report context includes both tester names")
    assert_ok("Harbourside Usability Lab and Riverside Content Office" in report_text, "report context includes both tester departments when they differ")
    assert_ok("Generator smoke" in report_text and "https://example.test" in external_targets, "the project URL is exported as a hyperlink relationship")
    assert_ok("This report sets out the accessibility evaluation of the Generator smoke website at this address: https://example.test" in report_text, "website scope sentence names the tested site and appends its URL")
    assert_ok("https://example.testThis report sets out" not in report_text and report_text.count("at this address: https://example.test") == 1, "scope sentence does not retain the URL placeholder in the same paragraph")
    for kit_id, kit_paragraphs in summary_kit_paragraphs.items():
        assert_ok(kit_paragraphs.count("First summary paragraph.") == 1
                  and kit_paragraphs.count("Second summary paragraph.\nSoft break inside the second.") == 1,
                  f"{kit_id} kit prints each blank-line summary paragraph as its own Word paragraph")
        assert_ok(not any("First summary paragraph." in p and "Second summary paragraph." in p for p in kit_paragraphs),
                  f"{kit_id} kit does not run the summary paragraphs together in one Word paragraph")
        assert_ok(not any(p.startswith("First summary paragraph.\n") for p in kit_paragraphs),
                  f"{kit_id} kit does not print the summary paragraph break as a soft line break")
    assert_ok("[to be completed]" in blank_summary_paragraphs, "a summary holding only whitespace still prints the completion marker")
    assert_ok('Alpha & Beta </w:t></w:r><w:r><w:t>INJECTED-RUN <tag> "quote"' in injection_text, "a project summary carrying XML markup reaches the report as literal text")
    assert_ok("<w:t>INJECTED-RUN" not in injection_xml and "&lt;/w:t&gt;" in injection_xml, "auditor-typed markup is escaped in the document XML and opens no run of its own")
    assert_ok("Tester <one> & partner" in injection_text, "a tester name carrying angle brackets and an ampersand prints as typed")
    assert_ok("Contact & Co </w:t>" in injection_text, "a contact name carrying a closing tag prints as typed")
    assert_ok("Summary & first." in injection_paragraphs and "Second </w:t> paragraph.\nSoft & break." in injection_paragraphs, "escaped summary text keeps its paragraph and line breaks")
    assert_ok("Microsoft Edge (126)" in report_text, "browser sentence writes Edge as Microsoft Edge")
    assert_ok("Firefox (128)" in report_text and "Mozilla Firefox" not in report_text and "Google Chrome (125)" in report_text, "browser sentence uses Firefox and Google Chrome in the first sentence")
    assert_ok(BROWSER_PROSE['tested'].format(browsers=join_words(["Microsoft Edge (126)", "Firefox (128)", "Google Chrome (125)"]),
                                             breadth=generate_report.REPORT_COPY['browser_breadth_some']) in report_text, "browser sentence matches the neutral report wording")
    alt_format_item = next((item for item in all_items
                            if "alex.fairweather@example.test" in item["text"] and "morgan.bell@example.test" in item["text"]), None)
    alt_format_text = alt_format_item["text"] if alt_format_item else ""
    contact_values = ["Alex Fairweather", "01632 960001", "alex.fairweather@example.test", "Morgan Bell", "01632 960002", "morgan.bell@example.test"]
    assert_ok(all(value in alt_format_text for value in contact_values)
              and [alt_format_text.index(value) for value in contact_values] == sorted(alt_format_text.index(value) for value in contact_values)
              and alt_format_text.endswith("morgan.bell@example.test."),
              "alternative-format contacts read as one sentence, a clause per contact, ending in a full stop")
    assert_ok("mailto:alex.fairweather@example.test" in external_targets and "mailto:morgan.bell@example.test" in external_targets, "alternative-format email addresses are mailto links")
    assert_ok(alt_format_item and alt_format_item["bold"], "alternative-format paragraph is fully bold")
    assert_ok(any(all(value in item["text"] for value in contact_values[:3]) and "Morgan Bell" not in item["text"] for item in all_items),
              "the contact line names the first contact on its own")
    assert_ok(contact_line_targets == ["mailto:alex.fairweather@example.test"], f"the contact line's email address is a mailto link ({contact_line_targets!r})")
    for retired in ("please contact", "e.g., large print", "for comparative purposes", "picked up the following", "processed through"):
        assert_ok(retired not in report_text and retired not in text, f"the report no longer prints the retired wording {retired!r}")
    assert_ok(AUTOMATED_PROSE['intro'].format(target="site", tools=join_words(["WAVE WebAIM Evaluation Tool", "axe DevTools", "Siteimprove"])) in text,
              "automated intro names selected tools in report order")
    assert_ok("https://wave.webaim.org/" in external_targets and "https://chromewebstore.google.com/detail/axe-devtools-web-accessib/lhdoppojpmngadmnindnejefpokejbdd" in external_targets, "automated tool names are external links")
    assert_ok(SCOPE_INTRO['withoutAddress'].format(title="Generator smoke", target="application") in app_text and "evaluation of the Generator smoke website" not in app_text and "at this address:" not in app_text, "application reports without an address name the tested application in a complete sentence")
    assert_ok(SCOPE_INTRO['withAddress'].format(title="Generator smoke", target="application") + " https://example.test" in web_app_text, "web application reports use application wording and append the URL when supplied")
    assert_ok(AUTOMATED_PROSE['intro'].split('{tools}', 1)[0].format(target="application") in app_text, "application reports use application wording in the automated section")
    assert_ok("Video on Axe DevTools Automated Testing" not in text and "[[AUTOMATED]]" not in text, "template-only automated placeholder text is removed")
    assert_ok("No automated findings were recorded" not in text, "selected no-error tools do not produce a blanket no-errors sentence")
    assert_ok(tool_lead_at(text, "WAVE WebAIM Evaluation Tool") < tool_lead_at(text, "axe DevTools") < tool_lead_at(text, "Siteimprove"), "automated tools render tool-led in selected-tool order")
    assert_ok(sum("A custom filter did not expose a role or selected state." in item['text'] for item in automated_items if not item['figure_number']) == 1, "multi-page duplicate finding appears once outside its figure captions")
    assert_ok(SITE_WIDE in text, "automated findings tagged to every sample page export as Site-wide")
    assert_ok("Home and Request form" in text, "multi-page finding lists affected pages as the parent bullet")
    assert_ok("Affected page:" not in text and "Affected pages:" not in text and "Scope: Site-wide." not in text, "automated findings do not use affected-page sub-bullets")
    assert_ok(text.index("Home and Request form") < text.index("A custom filter did not expose a role or selected state.") < plain.index("3.3.2 Labels or Instructions"), "automated finding order is page, description, criterion")
    page_indent = next((item["indent"] for item in automated_items if item["text"] == "Home and Request form"), -1)
    desc_indent = next((item["indent"] for item in automated_items if item["text"] == "A custom filter did not expose a role or selected state."), -1)
    criterion_indent = next((item["indent"] for item in automated_items if "3.3.2" in item["text"] and "Labels or Instructions" in item["text"]), -1)
    assert_ok(0 <= page_indent < desc_indent < criterion_indent, "automated finding indentation is page, description, criterion")
    sitewide_scope_bullets = [item for item in automated_items if item["text"] == SITE_WIDE]
    assert_ok(len(sitewide_scope_bullets) == 1, "page-led nesting lists a shared scope once per tool")
    second_desc_indent = next((item["indent"] for item in automated_items if item["text"] == "Repeated banner links used identical link text."), -1)
    assert_ok(second_desc_indent == desc_indent, "both errors on the shared scope sit at the description level beneath it")
    assert_ok(plain.index("3.3.2 Labels or Instructions") < plain.index("4.1.2 Name, Role, Value"), "multi-criterion finding criteria are numerically ordered")
    assert_ok(AUTOMATED_PROSE['noErrors'].format(tool="Siteimprove") in text, "confirmed no-error tool is reported with custom wording")
    figures = [item for item in automated_items if item['figure_number']]
    assert_ok([int(item['figure_number']) for item in figures] == [1, 2, 3, 4],
              "automated screenshot captions are numbered in document order")
    assert_ok(all(item['style'] == 'Caption' for item in figures), "automated screenshots use the Word caption style")
    assert_ok(bool(figures) and "A linked image was missing alternative text." in figures[0]['text'],
              "automated screenshot captions follow finding order")
    assert_ok(bool(figures) and SITE_WIDE in figures[0]['text'] and "WAVE WebAIM Evaluation Tool" in figures[0]['text'],
              "an automated screenshot caption names the scope and the tool")
    assert_ok(sum("A custom filter did not expose a role or selected state." in item['text'] for item in figures) == 2,
              "both screenshots from the same finding use its title")
    assert_ok("Home – Cookie settings dialog open" in text, "a state-labelled finding qualifies its scope with the state, spaced en dash joined")
    state_scope_indent = next((item["indent"] for item in automated_items if item["text"] == "Home – Cookie settings dialog open"), -1)
    state_desc_indent = next((item["indent"] for item in automated_items if item["text"] == "Focus was not moved into the cookie settings dialog when it opened."), -1)
    sitewide_indent = next((item["indent"] for item in automated_items if item["text"] == SITE_WIDE), -1)
    assert_ok(state_scope_indent == sitewide_indent and state_desc_indent == desc_indent, "the state-qualified scope is its own page-level bullet with its error nested beneath")
    assert_ok(text.index(SITE_WIDE) < text.index("Home – Cookie settings dialog open"), "base scopes keep their place, with the state scope emitted separately after them")
    finding_text = "\n".join(item['text'] for item in automated_items if not item['figure_number'])
    assert_ok("Site-wide – " not in finding_text and "Home and Request form – " not in finding_text, "base findings never gain a state qualifier")
    assert_ok(any("Cookie settings dialog open" in item['text'] for item in figures),
              "the automated screenshot caption names the recorded state")
    # Auditor-set severity: printed beside the criterion for the one finding
    # that records one, and absent everywhere else.
    severity_lines = [item for item in automated_items if item["text"].startswith(SEVERITY_PREFIX)]
    assert_ok([item["text"] for item in severity_lines] == [severity_line("serious")],
              "only the finding with a recorded severity prints a severity line")
    assert_ok(severity_lines and severity_lines[0]["indent"] == criterion_indent,
              "the severity line sits at the criterion level beneath its finding")
    assert_ok(text.index("A linked image was missing alternative text.") < text.index("1.1.1 Non-text Content") < text.index(severity_line("serious")),
              "the severity follows the description and the criterion it belongs to")
    assert_ok(text.count(SEVERITY_PREFIX) == 1 and all(severity_line(level) not in text for level in ("critical", "moderate", "minor")),
              "findings without a severity print no severity line")
    template_prompt = "Does every field carry a visible label, with any format or requirement stated where the user meets it?"
    assert_ok(template_prompt in manual_text, "manual report output keeps the template's guiding prompts")
    assert_ok(manual_text.index(template_prompt) < manual_text.index("Browser spellcheck worked in the tested free-text fields."), "the area's guiding prompts appear before its evidence text")
    assert_ok("Search fields on Home." not in manual_text, "stored disabled optional pass fields are omitted from manual report output")
    assert_ok(sum(1 for item in manual_items if item["image"]) == 2, "stored disabled optional pass screenshots are omitted from manual report output")
    error_location_heading = next((item for item in manual_items if item["text"] == HEADING['q-p2-error-location']), None)
    contrast_heading = next((item for item in manual_items if item["text"] == HEADING['q-p2-error-contrast']), None)
    assert_ok(error_location_heading and error_location_heading["style"] == "Heading 4", "a check's label under a test area is a Heading 4, one level below the area")
    assert_ok(contrast_heading and contrast_heading["style"] == "Heading 4", "colour contrast response heading is a concise Heading 4")
    assert_ok(manual_text.index("Body and heading text met the minimum contrast ratio for its size.")
              < manual_text.index("Error messages had sufficient colour contrast."),
              "the contrast area groups general and error-message contrast under one heading, in contract order")
    assert_ok("Do error messages point to the field at fault" not in manual_text, "manual grouped sections do not repeat full question prompts as response headings")
    assert_ok("Background colour customisation" in manual_text and "Before" in manual_text and "Chrome" in manual_text and "Firefox" in manual_text and "Edge" in manual_text, "browser customisation output uses the report-example sequence")
    customisation_idx = manual_text.index("Background colour customisation")
    before_idx = manual_text.index("Before", customisation_idx)
    assert_ok(customisation_idx < before_idx < manual_text.index("Chrome", before_idx) < manual_text.index("Firefox", before_idx) < manual_text.index("Edge", before_idx), "browser customisation output orders before image and browser findings")
    assert_ok("Not applicable:" not in manual_text, "N/A report text omits the generic Not applicable prefix")
    blank_marker_idx = manual_text.index("[to be completed]", manual_text.index("Error messages were visually associated with the relevant fields."))
    assert_ok(manual_text.index("Error messages were visually associated with the relevant fields.") < blank_marker_idx, "answered grouped criteria without report text keep a completion marker")
    assert_ok("Page reference: Site-wide." not in manual_text, "manual failures tagged site-wide do not print a redundant page reference")
    assert_ok(MANUAL_PROSE['pageReference'].format(pages="Request form") in manual_text, "manual failures tagged to a small page subset still print page references")
    assert_ok(MANUAL_PROSE['observedBehaviour'].format(observed="The filter chips did not respond to Enter or Space.") in manual_text, "legacy exports without failOn metadata still render failing evidence")
    assert_ok(all(HEADING[qid] in manual_text for qid in ("q-p2-keyboard-access", "q-p2-focus-order", "q-p2-focus-visible")), "keyboard grouped criteria use concise report headings")
    assert_ok("Keyboard focus indicators remained visible in the tested workflows." in manual_text, "primary reportText is used in generated manual criterion output")
    assert_ok("Keyboard focus indicators were visible on the sampled interactive elements." not in manual_text, "primary reportText takes precedence over legacy structured pass wording")
    assert_ok("Every control on the page be reached" not in manual_text and "Keyboard focus move through the page in" not in manual_text and "You always see which element has keyboard" not in manual_text, "generated response headings are not clipped question fragments")
    default_bank_labels = {
        qid: label for qid, label in generate_report.QUESTION_HEADING_LABELS.items()
        if qid not in generate_report.AREA_QIDS.get(3, []) or not qid.startswith('q-p3-zoomtext')
    }
    assert_ok(all(brand not in label for qid, label in default_bank_labels.items()
                  for brand in ("JAWS", "Dragon", "Read&Write")),
              "report response headings carry no assistive-technology brand name")
    assert_ok(HEADING['q-p4-jaws-read-all'] in manual_text and HEADING['q-p4-jaws-links'] in manual_text, "the tool-neutral screen-reader checks use concise report headings")
    assert_ok("Screen reader links list present every link" not in manual_text, "the screen-reader response headings are not clipped question fragments")
    assert_ok(MANUAL_PROSE['observedBehaviour'].format(observed="Related cards used repeated Read more link text.") in manual_text, "fallback fail-state mapping covers report criterion failures without criteriaSnapshot")
    assert_ok(BROWSER_PROSE['selectedObserved'].format(browsers=join_words(["Chrome", "Safari"])) in manual_text, "browser-impact wording preserves extra browser values outside the tested-browser setup")
    browser_phrase_idx = next((i for i, item in enumerate(manual_items) if item["text"] == BROWSER_PROSE['allObserved']), -1)
    browser_note_idx = next((i for i, item in enumerate(manual_items) if item["text"] == "This occurred in Chrome."), -1)
    assert_ok(browser_phrase_idx >= 0 and browser_note_idx == browser_phrase_idx + 1, "structured generator output keeps browser impact and browser note as separate adjacent paragraphs")
    observed_idx = next((i for i, item in enumerate(manual_items) if item["text"] == MANUAL_PROSE['observedBehaviour'].format(observed="The filter chips did not respond to Enter or Space.")), -1)
    image_after_evidence = observed_idx >= 0 and any(item["image"] for item in manual_items[observed_idx + 1:observed_idx + 4])
    assert_ok("Screenshot note: Keyboard focus on the filter chip." not in manual_text, "legacy screenshot captions are omitted from manual report output")
    assert_ok(image_after_evidence, "manual criterion screenshots sit immediately after their evidence text")
    assert_ok(len(picture_alts) == 6 and all(picture_alts), "every inserted evidence image has non-empty DOCX alternative text")
    natural_small_emu = 3657600  # 384 px at 96 dpi = 101.6 mm
    capped_emu = 4680000  # the 130 mm automated layout cap
    manual_capped_emu = 4320000  # the 120 mm manual layout cap
    assert_ok(any(abs(cx - natural_small_emu) <= 50 for cx in sizing_widths), "a small capture keeps its natural on-screen size instead of stretching to the layout width")
    assert_ok(capped_emu in sizing_widths, "a full-window capture is capped at the automated layout width")
    assert_ok(manual_capped_emu in sizing_widths, "a full-window manual screenshot is capped at the manual layout width")
    assert_ok(max(sizing_widths) <= capped_emu, "no report image exceeds the layout width cap")
    assert_ok(generate_report.image_display_width_mm("/nonexistent-image-path.png", 120) == 120, "an unreadable image falls back to the layout width cap")
    assert_ok(report_footer_parts == [], "the generated report carries no footer part")
    assert_ok("Keyboard focus on the filter chip." in picture_alts, "manual image alternative text uses the recorded screenshot caption")
    assert_ok("A linked image was missing alternative text." in picture_alts, "automated image alternative text uses the finding description")
    assert_ok("[to be completed]" in manual_text, "unresolved manual criterion areas show a to-be-completed marker")
    assert_ok(f"Rebuild shared interaction components. ({SITE_WIDE})" in followup_text, "structured follow-up items tagged to every sample page export as Site-wide")
    assert_ok("Implement the filters as native buttons." not in followup_text, "merged source recommendations are not duplicated in follow-up output")
    assert_ok("Make tooltip text available to keyboard users. (Home)" in followup_text, "legacy coverage notes no longer suppress follow-up recommendations")
    assert_ok("Ensure policy links have meaningful hypertext. (Request form)" in followup_text, "standalone criterion recommendations are still included in follow-up output")
    assert_ok(COPY['review_appendix_heading'] in report_text, "the selected unresolved-review disposition creates a report appendix")
    assert_ok("Confirm the focus order after the results are filtered." in report_text and COPY['review_appendix_rule'].format(rule="focus-order-review") in report_text, "the unresolved-review appendix includes every review description and rule")
    assert_ok(COPY['review_appendix_page'].format(page="Request form") in report_text
              and COPY['review_appendix_state'].format(state="Filtered results shown") in report_text, "the unresolved-review appendix retains page and state context")
    assert_ok("Screenshot status" not in report_text
              and "The page changed before capture completed" not in report_text, "the unresolved-review appendix leaves out text about missing screenshots")
    assert_ok("Appendix: unresolved Scanner manual checks" not in omit_text and "Confirm the focus order after the results are filtered." not in omit_text, "leaving unresolved reviews out of the report writes no appendix")
    assert_ok('unresolved-review-disposition-missing' not in omit_manifest.get('readiness', {}).get('issues', []), "leaving unresolved reviews out satisfies the unresolved-review readiness check")

    assert_ok(any(item["image"] for item in array_only_items), "a finding storing its screenshot only in the images array has it inserted into the report")
    assert_ok("Array-only screenshot finding." in array_only_alts, "the inserted array-only screenshot keeps the finding description as its alternative text")
    assert_ok(format_generation_ok, "generation succeeds with JPEG evidence and an unembeddable WebP image present")
    assert_ok(format_has_image, "JPEG evidence images embed in the generated report")
    assert_ok(generation_manifest.get('status') == 'completed' and generation_manifest.get('images', {}).get('requested') == 6, "generation manifest records every requested image")
    assert_ok(generation_manifest.get('images', {}).get('inserted') == 6 and len(generation_manifest.get('images', {}).get('outcomes', [])) == 6, "generation manifest records every successful image insertion")
    assert_ok(str(manifest_path) in report_run.stdout and COPY['image_summary'].format(inserted=6, skipped=0, failed=0) in report_run.stdout, "CLI output identifies the manifest and summarises image outcomes")
    format_images = format_manifest.get('images', {})
    assert_ok(format_images.get('requested') == len(format_images.get('outcomes', [])) and format_images.get('requested', 0) > 0, "format robustness manifest accounts for every image request")
    assert_ok(format_images.get('requested') == sum(format_images.get(key, 0) for key in ('inserted', 'skipped', 'failed')), "format robustness manifest totals inserted, skipped and failed images")
    assert_ok(format_images.get('failed', 0) >= 1 and any(outcome.get('message') == 'The image data could not be decoded.' for outcome in format_images.get('outcomes', [])), "generation manifest exposes a deterministic image failure and its reason")
    format_disclosure = format_manifest.get('readiness', {}).get('checks', {}).get('imageDisclosure', {})
    assert_ok(format_disclosure.get('required', 0) >= format_images.get('failed', 0) and format_disclosure.get('disclosed', 0) >= format_images.get('failed', 0), "generation readiness incorporates failed image outcomes from the image manifest")
    disclosed_failure = generation_image_disclosure(
        {'imageDisclosure': {'required': 0, 'disclosed': 0}},
        {'requested': 1, 'outcomes': [{'status': 'failed', 'source': 'Automated finding 1', 'message': 'The image data could not be decoded.'}]},
    )
    disclosed_failure_readiness = evaluate_report_readiness({
        'finalSummary': {'present': True},
        'unresolvedReviews': {'count': 0, 'disposition': ''},
        'templateAnchors': {'status': 'passed', 'errorCount': 0},
        'imageDisclosure': disclosed_failure,
    })
    assert_ok(disclosed_failure == {'required': 1, 'disclosed': 1}, "a failed generator image becomes a deterministic disclosure requirement and outcome")
    assert_ok(disclosed_failure_readiness.get('status') == 'publication-ready' and 'image-disclosure-incomplete' not in disclosed_failure_readiness.get('issues', []), "a failed image with a complete manifest disclosure satisfies the shared readiness contract")

    # AI provenance is a flag in the data and nothing in the document. The
    # generator has never read reportTextProvenance, so this is a pin rather
    # than a behaviour: a footnote added later would read as a claim about the
    # audit rather than a note about how a sentence was started.
    ai_stamp = {
        "source": "ai",
        "contentVersion": 1,
        "templateVersion": 1,
        "ai": {
            "model": "test-ai-model",
            "service": "ai.example.test",
            "generatedAt": "2026-08-20T09:00:00.000Z",
            "feature": "summary-draft",
            "promptVersion": 1,
            "contextFingerprint": "fai1:a1b2c3d4e5f60718",
        },
    }
    ai_fixture = copy.deepcopy(fixture)
    ai_fixture["checklist"]["s-summary-text"]["detailsProvenance"] = copy.deepcopy(ai_stamp)
    first_question = next(
        key for key, value in ai_fixture["checklist"].items()
        if isinstance(value, dict) and str(value.get("reportText") or "").strip()
    )
    ai_fixture["checklist"][first_question]["reportTextProvenance"] = copy.deepcopy(ai_stamp)
    ai_fixture["aiProvenance"] = {"s-summary-text": copy.deepcopy(ai_stamp)}
    # The record of which summary issues were drafted stays out of the report.
    ai_fixture["aiSummaryDrafts"] = {
        "criterion:" + first_question: {
            "fingerprint": "fai1:0f1e2d3c4b5a6978", "outcome": "inserted", "at": "2026-08-20T09:00:00.000Z",
        },
        "opening": {"fingerprint": "fai1:8a7b6c5d4e3f2011", "outcome": "dismissed", "at": "2026-08-20T09:00:00.000Z"},
        "automated:1": {"fingerprint": "fai1:1a2b3c4d5e6f7081", "outcome": "left-out", "at": "2026-08-20T09:00:00.000Z"},
    }
    with tempfile.TemporaryDirectory() as ai_tmp:
        ai_src = Path(ai_tmp) / "ai-audit.json"
        ai_out = Path(ai_tmp) / "ai-report.docx"
        ai_src.write_text(json.dumps(ai_fixture), encoding="utf-8")
        subprocess.run(
            [sys.executable, str(KIT / "generate_report.py"), str(ai_src), str(ai_out)],
            cwd=ROOT, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        ai_report_text = document_text(ai_out)
        ai_markers = [
            marker for marker in (
                "AI drafted", "AI-drafted", "fai1:", "test-ai-model",
                "ai.example.test", "summary-draft", "contextFingerprint",
                "aiSummaryDrafts", "inserted", "dismissed", "left-out",
            )
            if marker in ai_report_text
        ]
        assert_ok(not ai_markers, "the generated report carries no AI marking of any kind (%s)" % ", ".join(ai_markers))
        assert_ok(
            report_text.strip() == ai_report_text.strip(),
            "AI provenance changes nothing in the generated document",
        )

    invalid_anchors = {error.get('anchor') for error in (invalid_validation or {}).get('errors', [])}
    assert_ok(changed == {'marker', 'conformance-marker', 'area', 'section', 'field'}, "invalid-template fixture removes each required anchor type")
    assert_ok(invalid_validation is not None and (invalid_validation or {}).get('status') == 'failed', "required-template validation fails before generation")
    assert_ok('{{ report_month }}' in invalid_anchors and '[[FOLLOWUP]]' in invalid_anchors, "required-template validation reports missing fields and markers")
    assert_ok('Heading 3 area 12' in invalid_anchors, "required-template validation reports a missing test-area heading")
    assert_ok('Heading 2: Severity definitions' in invalid_anchors, "required-template validation reports a missing report section")
    assert_ok('[[CONFORMANCE]]' in invalid_anchors, "required-template validation reports the missing conformance-table marker")
    assert_ok(invalid_template_unchanged, "template validation is read-only")
    assert_ok(invalid_exit == 2 and invalid_report_absent, "invalid templates stop generation before a report is written")
    assert_ok(invalid_generation_manifest.get('status') == 'failed' and invalid_generation_manifest.get('templateValidation', {}).get('errors'), "invalid templates write a machine-readable failure manifest")
    assert_ok(COPY['template_validation_action'] in invalid_stderr.getvalue(), "invalid-template diagnostics give an actionable recovery step")

    # Every operator message resolves through REPORT_COPY: no print call in
    # the generator starts with a bare string literal, and the failure prefix
    # comes from the copy table through one helper.
    generator_source = (KIT / "generate_report.py").read_text(encoding="utf-8")
    bare_prints = [
        generator_source[m.start():m.start() + 60].splitlines()[0]
        for m in re.finditer(r"print\(\s*f?['\"]", generator_source)
    ]
    assert_ok(not bare_prints, "no print call in generate_report.py starts with a bare string literal (%s)" % "; ".join(bare_prints))
    assert_ok("'ERROR: '" not in generator_source and "ERROR:" in generate_report.REPORT_COPY["error_prefix"], "the ERROR prefix lives in REPORT_COPY and is printed through report_error")
    for key in ("generation_date_unreadable", "generation_date_format", "report_written", "template_problem"):
        assert_ok(key in generate_report.REPORT_COPY, "REPORT_COPY carries %s" % key)
    date_run = subprocess.run(
        [sys.executable, str(KIT / "generate_report.py"), "--generation-date", "not-a-date", "missing-audit.json"],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    assert_ok(
        date_run.returncode == 2
        and generate_report.REPORT_COPY["generation_date_unreadable"].format(value="not-a-date") in date_run.stderr
        and generate_report.REPORT_COPY["generation_date_format"] in date_run.stderr,
        "an unreadable --generation-date fails through the REPORT_COPY messages",
    )

    print("\nFAILED (%d)" % failures if failures else "\nAll automated report-generator checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
