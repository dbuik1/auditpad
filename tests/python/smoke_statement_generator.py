#!/usr/bin/env python3
"""Smoke test for the accessibility-statement Word generator.

Proves the model statement's required sentences render exactly, the
non-accessible content list writes each distinct description once with its
WCAG criteria nested beneath it as links in the report's convention, claim
wording written in the Workbench replaces the disproportionate-burden and
out-of-scope placeholders, and an
export without the derived statement data is refused with the remedy stated.

Run: python tests/python/smoke_statement_generator.py
"""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))

import generate_statement
from report_content_contract import REPORT_CONTENT_CONTRACT

failures = 0


def assert_ok(condition, message):
    global failures
    if condition:
        print("  OK " + message)
    else:
        print("  FAIL " + message)
        failures += 1


EXPORT = {
    "schema": "fettle-workbench-audit",
    "schemaVersion": 2,
    "projectDetails": {"project-title": "Customer Portal", "project-url": "https://portal.example.org", "audit-date": "2026-07-01"},
    "checklist": {},
    "statement": {
        "organisationName": "Example Organisation",
        "siteName": "Customer Portal",
        "scope": "https://portal.example.org",
        "complianceStatus": "partially",
        "reasonKind": "non-compliances",
        "email": "digital.accessibility@example.org",
        "phone": "01632 960000",
        "preparedDate": "2026-07-20",
        "reviewedDate": "2026-07-28",
        "lastTestedDate": "2026-07-01",
        "testedBy": "the Example Organisation digital accessibility team",
    },
    "statementData": {
        "failingCriteria": [
            {
                "criterion": "1.1.1",
                "name": "1.1.1 Non-text Content",
                "automated": ["Images do not have a text alternative, so their content is not available to screen reader users."],
                "manual": [],
            },
            {
                "criterion": "1.4.3",
                "name": "1.4.3 Contrast (Minimum)",
                "automated": [],
                "manual": [{"questionId": "q-p2-error-contrast", "questionText": "", "reportText": "Error messages fail contrast against the page background."}],
            },
            # The same check maps to a second criterion, so the derivation
            # carries its description twice.
            {
                "criterion": "1.4.11",
                "name": "1.4.11 Non-text Contrast",
                "automated": [],
                "manual": [{"questionId": "q-p2-error-contrast", "questionText": "", "reportText": "Error messages fail contrast against the page background."}],
            },
            {
                "criterion": "2.4.7",
                "name": "2.4.7 Focus Visible",
                "automated": [],
                "manual": [{"questionId": "q-p2-focus-visible", "questionText": "", "reportText": ""}],
            },
        ],
        "unmappedFailingChecks": [],
        "notAssessedCriteria": [],
        "counts": {"failingCriteria": 4, "unmappedFailingChecks": 0, "notAssessedCriteria": 0},
    },
}


def paragraphs_between(doc, start_heading, end_heading):
    """The paragraphs of one section, so the feedback section's own bullets
    stay out of the non-compliance checks."""
    texts = [p.text for p in doc.paragraphs]
    start = texts.index(start_heading) + 1
    return doc.paragraphs[start:texts.index(end_heading)]


def bullet_texts(paragraphs, style_name):
    return [p.text for p in paragraphs if p.style.name == style_name]


def paragraph_links(paragraph):
    """Every external link in a paragraph, as (display, url)."""
    links = []
    for hyperlink in paragraph._p.findall(qn('w:hyperlink')):
        relationship_id = hyperlink.get(qn('r:id'))
        display = "".join(node.text or "" for node in hyperlink.iter(qn('w:t')))
        links.append((display, paragraph.part.rels[relationship_id].target_ref))
    return links


def bullet_links(paragraphs, style_name):
    links = []
    for paragraph in paragraphs:
        if paragraph.style.name == style_name:
            links.extend(paragraph_links(paragraph))
    return links


def main():
    with tempfile.TemporaryDirectory() as tmp:
        export_path = Path(tmp) / "audit-export.json"
        out_path = Path(tmp) / "statement.docx"
        export_path.write_text(json.dumps(EXPORT), encoding="utf-8")

        result = subprocess.run(
            [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        print("Accessibility statement generator")
        assert_ok(result.returncode == 0, "the generator exits successfully")

        doc = Document(str(out_path))
        text = "\n".join(p.text for p in doc.paragraphs)
        headings = [p.text for p in doc.paragraphs if p.style.name.startswith("Heading")]

        assert_ok("Customer Portal" in headings[0], "the title names the website")
        assert_ok("Example Organisation is committed to making its website accessible, in accordance with the "
                  "Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018." in text,
                  "the legally required commitment sentence renders exactly")
        assert_ok("This website is partially compliant with the Web Content Accessibility Guidelines version 2.2 "
                  "AA standard, due to the non-compliances listed below." in text,
                  "the partially compliant sentence renders exactly")
        assert_ok("The content listed below is non-accessible for the following reasons." in text
                  and "for the following reasons:" not in text,
                  "the legally required non-accessible content opener renders exactly")
        section = paragraphs_between(doc, "Non-compliance with the accessibility regulations",
                                     "Disproportionate burden")
        descriptions = bullet_texts(section, "List Bullet")
        criteria = bullet_links(section, "List Bullet 2")
        assert_ok(descriptions == [
            "Images do not have a text alternative, so their content is not available to screen reader users.",
            "Error messages fail contrast against the page background.",
            "[Describe the issue.]",
        ], "each distinct description is listed once as a first-level bullet")
        assert_ok(criteria == [
            ("WCAG 2.2 1.1.1 Non-text Content", "https://www.w3.org/TR/WCAG22/#non-text-content"),
            ("WCAG 2.2 1.4.3 Contrast (Minimum)", "https://www.w3.org/TR/WCAG22/#contrast-minimum"),
            ("WCAG 2.2 1.4.11 Non-text Contrast", "https://www.w3.org/TR/WCAG22/#non-text-contrast"),
            ("WCAG 2.2 2.4.7 Focus Visible", "https://www.w3.org/TR/WCAG22/#focus-visible"),
        ], "each criterion is a linked second-level bullet, in criterion order")
        assert_ok("This fails WCAG 2.2 success criterion" not in text,
                  "the flat one-paragraph-per-criterion convention is gone")
        assert_ok(generate_statement.WCAG_CONVENTION == REPORT_CONTENT_CONTRACT["automated"]["wcag"],
                  "the browser route's carried link convention matches the report-content contract")
        assert_ok("Non-compliance with the accessibility regulations" in headings
                  and "Disproportionate burden" in headings
                  and "Content that’s not within the scope of the accessibility regulations" in headings,
                  "the legally required subsection headings render")
        assert_ok("This statement was prepared on 20 July 2026. It was last reviewed on 28 July 2026." in text,
                  "the preparation sentence renders exactly")
        assert_ok("This website was last tested on 1 July 2026 against the WCAG 2.2 AA standard." in text,
                  "the last-tested sentence uses the statement date")
        accessible = paragraphs_between(doc, "How accessible this website is", "Feedback and contact information")
        assert_ok([p.text for p in accessible] == [
            "We know some parts of this website are not fully accessible:",
            "[Describe each thing people cannot do on the website, based on the audit.]",
        ] and accessible[1].style.name == "List Bullet",
                  "an unwritten how-accessible list renders the fixed lead-in and one placeholder bullet")
        assert_ok("How we tested this website" not in headings,
                  "the statement has no testing-method section of its own")
        assert_ok(doc.core_properties.title == headings[0]
                  and doc.core_properties.author == "Example Organisation",
                  "core properties are set from the statement inputs")
        assert_ok("Changes to this statement" not in headings,
                  "a statement without retest history has no changelog section")

        # Exemption claims written in the Workbench travel in the export's
        # statement and replace their placeholders; an unwritten claim keeps
        # its placeholder.
        burden_placeholder = "[State any disproportionate-burden claims and their assessment, or state that none are claimed.]"
        scope_heading = "Content that’s not within the scope of the accessibility regulations"
        assert_ok([p.text for p in paragraphs_between(doc, "Disproportionate burden", scope_heading)] == [burden_placeholder],
                  "an unwritten disproportionate-burden claim renders its placeholder")
        burden = "We assessed the cost of rebuilding the legacy course catalogue and claim disproportionate burden until it is replaced in 2027."
        scope = "PDFs published before 23 September 2018 that are not essential to providing our services."
        claimed = dict(EXPORT)
        claimed["statement"] = dict(EXPORT["statement"], disproportionateBurden=burden, outOfScope=scope)
        export_path.write_text(json.dumps(claimed), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        claimed_doc = Document(str(out_path))
        claimed_text = "\n".join(p.text for p in claimed_doc.paragraphs)
        assert_ok(result.returncode == 0
                  and [p.text for p in paragraphs_between(claimed_doc, "Disproportionate burden", scope_heading)] == [burden],
                  "written disproportionate-burden wording renders in place of the placeholder")
        assert_ok([p.text for p in paragraphs_between(claimed_doc, scope_heading, "What we’re doing to improve accessibility")] == [scope],
                  "written out-of-scope wording renders in place of the placeholder")
        assert_ok(burden_placeholder not in claimed_text and "[List content that is out of scope" not in claimed_text,
                  "neither claim placeholder remains once both are written")

        # A retest export renders the changelog at the bottom, newest first.
        retest = dict(EXPORT)
        retest["schemaVersion"] = 3
        retest["statementData"] = dict(EXPORT["statementData"], changelog=[
            {"date": "2025-06-12", "fixed": [],
             "newlyFailing": [{"criterion": "1.4.3", "name": "1.4.3 Contrast (Minimum)"}], "stillFailing": 1},
            {"date": "2026-07-28", "fixed": [{"criterion": "2.4.7", "name": "2.4.7 Focus Visible"}],
             "newlyFailing": [], "stillFailing": 2},
        ])
        export_path.write_text(json.dumps(retest), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        doc = Document(str(out_path))
        text = "\n".join(p.text for p in doc.paragraphs)
        headings = [p.text for p in doc.paragraphs if p.style.name.startswith("Heading")]
        assert_ok(result.returncode == 0 and "28 July 2026" in headings and "12 June 2025" in headings,
                  "a retest export gains the changelog section, a heading for each entry")
        assert_ok(headings.index("28 July 2026") < headings.index("12 June 2025"),
                  "changelog entries render newest first")
        texts = [p.text for p in doc.paragraphs]

        def entry_under(heading, entry):
            """The paragraphs under one changelog date heading, when they are that entry's sentences."""
            start = texts.index(heading) + 1 if heading in texts else len(texts)
            sentences = generate_statement.changelog_entry_sentences(entry)
            shown = texts[start:start + len(sentences)]
            return " ".join(shown) if shown == sentences else ""

        newest = entry_under("28 July 2026", retest["statementData"]["changelog"][1])
        earlier = entry_under("12 June 2025", retest["statementData"]["changelog"][0])
        assert_ok(newest and earlier, "each entry prints its own sentences under its date")
        assert_ok("2.4.7 Focus Visible" in newest and re.search(r"\b2\b", newest),
                  "the newest entry names the fixed criteria and the remaining count")
        assert_ok("1.4.3 Contrast (Minimum)" in earlier and re.search(r"\b1\b", earlier) and "2.4.7" not in earlier,
                  "the frozen earlier entry renders its own record")

        # A fully compliant statement omits the non-accessible content section.
        fully = dict(EXPORT)
        fully["statement"] = dict(EXPORT["statement"], complianceStatus="fully")
        fully["statementData"] = {"failingCriteria": [], "unmappedFailingChecks": [], "notAssessedCriteria": [],
                                  "counts": {"failingCriteria": 0, "unmappedFailingChecks": 0, "notAssessedCriteria": 0}}
        fully["statementData"]["auditCheck"] = generate_statement.statement_audit_check(fully["statementData"], fully)
        export_path.write_text(json.dumps(fully), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        doc = Document(str(out_path))
        text = "\n".join(p.text for p in doc.paragraphs)
        assert_ok(result.returncode == 0
                  and "This website is fully compliant with the Web Content Accessibility Guidelines version 2.2 AA standard." in text
                  and "Non-accessible content" not in text,
                  "a fully compliant statement renders the model sentence and omits the non-accessible content section")
        assert_ok("How accessible this website is" not in text
                  and "We know some parts of this website are not fully accessible:" not in text,
                  "a fully compliant statement with nothing written omits the how-accessible section")

        # Project details reach the statement only through the auditor's
        # explicit insert in the Workbench, so an unfilled statement field
        # stays a bracketed placeholder here.
        project_only = dict(EXPORT)
        project_only["statement"] = {
            "organisationName": "Example Organisation",
            "complianceStatus": "partially",
            "reasonKind": "non-compliances",
        }
        export_path.write_text(json.dumps(project_only), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        doc = Document(str(out_path))
        text = "\n".join(p.text for p in doc.paragraphs)
        assert_ok(result.returncode == 0 and "Accessibility statement for [website name]" in text
                  and "Customer Portal" not in text,
                  "an empty website name stays a placeholder rather than taking the project title")
        assert_ok("This accessibility statement applies to [scope of statement, for example, website or "
                  "domain to which the statement applies]." in text and "portal.example.org" not in text,
                  "an empty scope stays a placeholder rather than taking the project URL")
        assert_ok("This website was last tested on [date] against the WCAG 2.2 AA standard." in text
                  and "1 July 2026" not in text,
                  "an empty last-tested date stays a placeholder rather than taking the audit date")
        assert_ok("Customer Portal" in doc.core_properties.title,
                  "the document title still names the project so the file is identifiable")

        # The stored model statement: a statement with nothing filled in
        # prints every fixed heading and sentence exactly, the sample's own
        # bracketed placeholders included.
        reference = json.loads((ROOT / "docs" / "reference" / "govuk-model-statement.json").read_text(encoding="utf-8"))
        blank = dict(EXPORT)
        blank["statement"] = {"complianceStatus": "partially", "reasonKind": "both"}
        export_path.write_text(json.dumps(blank), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        doc = Document(str(out_path))
        lines = [p.text for p in doc.paragraphs]
        text = "\n".join(lines)
        headings = [p.text for p in doc.paragraphs if p.style.name.startswith("Heading")]
        missing_headings = [key for key, heading in reference["headings"].items() if heading not in headings]
        assert_ok(result.returncode == 0 and not missing_headings,
                  "a blank statement prints every heading of the stored model statement %s" % missing_headings)
        missing_sentences = [key for key, sentence in reference["sentences"].items() if sentence not in text]
        assert_ok(not missing_sentences,
                  "a blank statement prints every fixed sentence of the stored model statement %s" % missing_sentences)
        assert_ok(reference["compliance"]["partially"]["both"] in text,
                  "the blank statement's compliance sentence is the model's")
        for status in ("partially", "not"):
            for reason, sentence in reference["compliance"][status].items():
                variant = dict(EXPORT)
                variant["statement"] = {"complianceStatus": status, "reasonKind": reason}
                export_path.write_text(json.dumps(variant), encoding="utf-8")
                subprocess.run(
                    [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
                    cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                )
                assert_ok(sentence in "\n".join(p.text for p in Document(str(out_path)).paragraphs),
                          "the %s compliant sentence for %s is the model's" % (status, reason))
        assert_ok(generate_statement.compliance_sentence("fully", "") == reference["compliance"]["fully"],
                  "the fully compliant sentence is the model's")

        # The optional wording, and the issue list the export now carries:
        # criteria the auditor unticked are left out, an issue with every
        # criterion unticked still prints, and a planned fix prints beneath
        # its issue exactly as it was derived.
        full = dict(EXPORT)
        full["statement"] = dict(
            EXPORT["statement"],
            howAccessible="some images do not have a text description\n\nsome error messages are hard to read",
            otherContact="write to the Digital Team, Example Organisation",
            responseDays="10",
            userContent="Members can add their own images to forum posts. Some of that content may not be fully accessible.",
            assurance="We test the portal each year.\n\nNew features are checked before release.",
            methodology="We tested a sample of 12 pages. Each page was checked with an automated tool and by hand.",
        )
        full["statementData"] = dict(EXPORT["statementData"], issues=[
            {"key": "finding:1", "sourceKeys": ["finding:1"], "placeholder": False,
             "description": "Images do not have a text alternative.",
             "criteria": [{"criterion": "1.1.1", "name": "1.1.1 Non-text Content"}], "untickedCriteria": [],
             "planSentences": ["We plan to fix this by the end of term.", "This fix depends on our supplier."]},
            {"key": "check:q-p2-error-contrast", "sourceKeys": ["check:q-p2-error-contrast"], "placeholder": False,
             "description": "Error messages fail contrast against the page background.",
             "criteria": [{"criterion": "1.4.3", "name": "1.4.3 Contrast (Minimum)"}],
             "untickedCriteria": [{"criterion": "1.4.11", "name": "1.4.11 Non-text Contrast"}], "planSentences": []},
            {"key": "check:q-p2-focus-visible", "sourceKeys": ["check:q-p2-focus-visible"], "placeholder": False,
             "description": "The focus outline is hard to see on the search form.",
             "criteria": [], "untickedCriteria": [{"criterion": "2.4.7", "name": "2.4.7 Focus Visible"}], "planSentences": []},
        ])
        export_path.write_text(json.dumps(full), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        doc = Document(str(out_path))
        text = "\n".join(p.text for p in doc.paragraphs)
        accessible = paragraphs_between(doc, "How accessible this website is", "Feedback and contact information")
        assert_ok(result.returncode == 0 and bullet_texts(accessible, "List Bullet") == [
            "some images do not have a text description", "some error messages are hard to read",
        ], "each line of the how-accessible field that holds text is one bullet")
        feedback = paragraphs_between(doc, "Feedback and contact information", "Enforcement procedure")
        assert_ok(bullet_texts(feedback, "List Bullet") == [
            "email digital.accessibility@example.org", "call 01632 960000",
            "write to the Digital Team, Example Organisation",
        ], "the other contact line joins the contact list")
        assert_ok("10 days" in text,
                  "the response time fills the model's request sentence")
        section = paragraphs_between(doc, "Non-compliance with the accessibility regulations", "Disproportionate burden")
        assert_ok(bullet_texts(section, "List Bullet") == [
            "Images do not have a text alternative. We plan to fix this by the end of term. This fix depends on our supplier.",
            "Error messages fail contrast against the page background.",
            "The focus outline is hard to see on the search form.",
        ], "the issue list is the one the export carries, each planned fix printed beneath its issue as typed")
        assert_ok(bullet_links(section, "List Bullet 2") == [
            ("WCAG 2.2 1.1.1 Non-text Content", "https://www.w3.org/TR/WCAG22/#non-text-content"),
            ("WCAG 2.2 1.4.3 Contrast (Minimum)", "https://www.w3.org/TR/WCAG22/#contrast-minimum"),
        ], "an unticked criterion is left out, and an issue with none left still prints its description")
        scoped = [p.text for p in paragraphs_between(doc, scope_heading, "What we’re doing to improve accessibility")]
        assert_ok(scoped == ["Members can add their own images to forum posts. Some of that content may not be fully accessible."],
                  "the note about users' content sits in the out-of-scope subsection, with no placeholder beside it")
        improving = [p.text for p in paragraphs_between(doc, "What we’re doing to improve accessibility", "Preparation of this accessibility statement")]
        assert_ok(improving[-2:] == ["We test the portal each year.", "New features are checked before release."],
                  "the standing assurance follows the improvements wording, a paragraph to each block")
        tail = [p.text for p in doc.paragraphs]
        prepared_at = tail.index("Preparation of this accessibility statement")
        assert_ok(tail[prepared_at + 1:prepared_at + 5] == [
            "This statement was prepared on 20 July 2026. It was last reviewed on 28 July 2026.",
            "This website was last tested on 1 July 2026 against the WCAG 2.2 AA standard.",
            "The test was carried out by the Example Organisation digital accessibility team.",
            "We tested a sample of 12 pages. Each page was checked with an automated tool and by hand.",
        ], "the testing method follows the fixed preparation sentences, inside the same section")

        # An export without the derived metadata is refused with the remedy.
        legacy = {k: v for k, v in EXPORT.items() if k != "statementData"}
        export_path.write_text(json.dumps(legacy), encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(KIT / "generate_statement.py"), str(export_path), str(out_path)],
            cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        assert_ok(result.returncode == 2 and "statementData" in result.stderr,
                  "an export without statementData is refused and names the missing field")

        # Invalid ISO calendar dates fall back to their placeholders without crashing.
        assert_ok(
            generate_statement.display_date("2026-00-01", "[date]") == "[date]"
            and generate_statement.display_date("2026-13-01", "[date]") == "[date]"
            and generate_statement.display_date("2026-02-31", "[date]") == "[date]"
            and generate_statement.display_date("2026-07-05", "[date]") == "5 July 2026",
            "display_date validates calendar dates cleanly before formatting",
        )

    print("\nFAILED (%d)" % failures if failures else "\nAll statement-generator checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
