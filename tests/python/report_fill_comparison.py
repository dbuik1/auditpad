"""Helpers for the smokes that hold the JavaScript report against the Python
reference generator (report-kit/generate_report.py).

The JavaScript composer fills the shipped template's guidance to the
auditor from the audit – Document control, the scope list, the methodology
after its browsers sentence, and the Sample section – and leaves out the
guidance the audit has no data for (the executive summary prompt, the
statement-input bullets, the Appendices section and the baseline's
closing prompt). It also counts the parts still to complete on the console.
The Python reference does neither and prints the template's text as it
stands. That difference is deliberate: the reference stays the record of
everything else the report carries, and these helpers take the filled
parts out of both sides before the comparison.

The filled parts are proven on their own by
tests/js/smoke_report_template_guidance.js and
tests/js/smoke_report_preview_model.js. Organisation templates and supplied
report formats are not filled, so they are compared whole apart from the
console list.
"""
import json
import re
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path

from docx import Document

ROOT = Path(__file__).resolve().parents[2]

PARTS_SUMMARY = re.compile(r"^\d+ parts? still to complete:$")


def summary_lines(stdout):
    """The console lines both generators print: without the report and
    manifest paths, and without the JavaScript generator's list of parts
    still to complete."""
    lines = []
    in_parts = False
    for line in stdout.splitlines():
        if line.startswith(("Wrote ", "Generation manifest: ")):
            continue
        if PARTS_SUMMARY.match(line):
            in_parts = True
            continue
        if in_parts and line.startswith("- "):
            continue
        in_parts = False
        lines.append(line)
    return lines


@lru_cache(maxsize=1)
def report_text():
    """The template's guidance and the headings and sentences that bound the
    filled parts, as report-document.js holds them."""
    node = shutil.which("node")
    script = (
        "const r = require(process.argv[1]);"
        "process.stdout.write(JSON.stringify({ guidance: r.TEMPLATE_GUIDANCE, text: r.REPORT_TEXT, copy: r.REPORT_COPY }));"
    )
    run = subprocess.run([node, "-e", script, str(ROOT / "app" / "report-document.js")], capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(run.stdout)


def _clean(text):
    return re.sub(r"\s+", " ", text or "").strip()


def comparable(lines, reference=False):
    """The paragraph texts of a report on the shipped template, without the
    parts the JavaScript composer fills. `reference` marks the Python
    generator's text, whose guidance paragraphs are taken out as well."""
    data = report_text()
    text = data["text"]
    headings = text["headings"]
    guidance = data["guidance"]
    guidance_lines = set()
    for value in guidance.values():
        for item in value if isinstance(value, list) else [value]:
            guidance_lines.add(_clean(item))
    baseline_intro = _clean(text["baselineIntro"])
    conformance_target = _clean(text["conformanceTarget"])
    contact_lead = _clean(text["contactLine"])

    out = []
    region = None
    for line in lines:
        clean = _clean(line)
        if reference and clean in guidance_lines:
            continue
        if reference and clean.startswith(baseline_intro):
            line = text["baselineIntro"]
            clean = baseline_intro
        if clean == headings["documentControl"]:
            region = "documentControl"
            out.append(line)
            continue
        if clean == headings["methodology"]:
            region = "methodology-first"
            out.append(line)
            continue
        if clean == headings["sample"]:
            region = "sample"
            out.append(line)
            continue
        if clean == conformance_target:
            region = "scope"
            out.append(line)
            continue
        if clean in (headings["executiveSummary"], headings["conformance"], text["baselineHeading"]):
            region = None
            out.append(line)
            continue
        if region == "documentControl":
            if clean.startswith(contact_lead):
                out.append(line)
            continue
        if region == "methodology-first":
            # The browsers sentence is printed by both; what follows is filled.
            out.append(line)
            region = "methodology"
            continue
        if region in ("methodology", "sample", "scope"):
            continue
        out.append(line)
    return out


def reading_paragraphs(path, reference=False, breaks=False):
    """Keep shared prose while allowing the Word reading layout's cover,
    contents, outcome key, picture captions and grouped lists."""
    data = report_text()
    headings = data["text"]["headings"]
    copy = data["copy"]
    legend = set(data["text"]["conformanceLegend"])
    old_captions = ("Screenshot:", "Screenshot ")
    paragraphs = Document(path).paragraphs
    worksheet = {
        p.text for p in Document(ROOT / "report-kit" / "report_template_tagged.docx").paragraphs
        if p.style.name == "List Paragraph" and p.text.rstrip().endswith("?")
    }
    out = []
    criteria = []
    region = None
    opened = False
    for p in paragraphs:
        style = p.style.name.lower()
        tags = ".//w:t | .//w:br" if breaks else ".//w:t"
        text = "".join("\n" if el.tag.endswith("}br") else (el.text or "") for el in p._p.xpath(tags)).strip()
        if not text:
            continue
        if text == headings["executiveSummary"]:
            opened = True
        if not opened and style not in ("heading 1", "title"):
            continue
        if style.startswith("toc") or style in ("caption", "contact", "control record") or text == copy["reading_outcome_key"]:
            continue
        if text == headings["documentControl"]:
            continue
        if text in legend:
            continue
        if style.startswith("heading"):
            out.extend(criteria)
            criteria.clear()
        if style in ("heading 2", "heading 2 compact"):
            region = text
        if region in (headings["followUp"], copy["limitations_heading"]) and text != region:
            continue
        if reference and text.startswith(old_captions) and style == "normal":
            continue
        if reference and region == headings["detailed"] and text in worksheet:
            continue
        if region == headings["detailed"] and any(
            text.startswith(copy[key].split("{criteria}")[0])
            for key in ("finding_criterion", "finding_criteria", "finding_criterion_settled", "finding_criteria_settled")
        ):
            criteria.append(text)
            continue
        out.append(text)
    out.extend(criteria)
    return comparable(out, reference=reference)


def parity_tables(path, *, reading=False, reference=False):
    """Rejoin the WCAG number and compare each criterion's original result
    and reason. Supplied formats are compared in their original layout."""
    columns = report_text()["text"]["conformanceColumns"]
    out = []
    for table in Document(path).tables:
        rows = [[cell.text.strip() for cell in row.cells] for row in table.rows]
        if reading and rows[0][-2:] == columns:
            header, *body = rows
            if not reference:
                header = header[1:]
                body = [[label or code, outcome] for code, label, outcome in body]
            # The legacy table includes the number when supplied in the name.
            body = [[strip_criterion_code(label), outcome] for label, outcome in body]
            rows = [header, *sorted(body)]
        out.append(rows)
    return out


def strip_criterion_code(label):
    return re.sub(r"^\d+\.\d+\.\d+\s+(?=\S)", "", label)
