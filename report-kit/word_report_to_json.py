#!/usr/bin/env python3
"""Convert an existing Word accessibility report into an audit-tool JSON file.

This is a best-effort testing helper. It preserves the source report paragraphs
and images, extracts project details where they can be recognised, and maps
obvious numbered report sections into checklist report text. Review the imported
audit in the tool before treating it as structured audit data.

Usage:
    pip install python-docx
    python word_report_to_json.py "existing report.docx" [converted-audit.json]
"""
import base64
import datetime
import hashlib
import json
import mimetypes
import re
import sys
import zipfile
from pathlib import Path

from docx import Document
from docx.opc.exceptions import PackageNotFoundError


# The twelve test areas of the current report, derived from the shared
# report-content contract so the two can never drift.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from report_content_contract import REPORT_CONTENT_CONTRACT, load_kit_module, overlay_kit_records  # noqa: E402

AREAS = {}
SECTIONS = {}
for _area in REPORT_CONTENT_CONTRACT["manual"]["areas"]:
    _anchor = _area["anchor"]
    _label = re.sub(r"^\d+\.\s*", "", _area["label"]).strip().lower()
    if _anchor["kind"] == "area":
        AREAS[_label] = list(_area["questionIds"])
    else:
        SECTIONS[_label] = list(_area["questionIds"])

# Numbered-section maps for report formats other than the twelve areas.
# They come only from overlay report kits (report_content_contract's
# overlay_root), never from this file: a format's section numbering is its
# organisation's own structure. A kit module that defines
# converter_section_maps() contributes its numbered sections, its
# sub-sections, its platform sections and the number of the section that
# holds the platforms. Without an overlay, numbered headings that are not
# twelve-area wording keep their text in the source trace and map to no
# check.
LEGACY_SIMPLE = {}
LEGACY_SUBSEC = {}
LEGACY_MOBILE = {}
LEGACY_MOBILE_CRITERION = None


def _load_overlay_section_maps():
    global LEGACY_MOBILE_CRITERION
    for record in overlay_kit_records():
        maps = getattr(load_kit_module(record), "converter_section_maps", None)
        if not callable(maps):
            continue
        simple, subsections, mobile, mobile_criterion = maps()
        LEGACY_SIMPLE.update(simple)
        LEGACY_SUBSEC.update(subsections)
        LEGACY_MOBILE.update(mobile)
        if mobile_criterion is not None:
            LEGACY_MOBILE_CRITERION = mobile_criterion


_load_overlay_section_maps()


def is_platform_section(criterion):
    return LEGACY_MOBILE_CRITERION is not None and criterion == LEGACY_MOBILE_CRITERION


KNOWN_BROWSERS = {
    "microsoft edge": "Edge",
    "edge": "Edge",
    "mozilla firefox": "Firefox",
    "firefox": "Firefox",
    "google chrome": "Chrome",
    "chrome": "Chrome",
    "safari": "Safari",
}


def paragraph_images(paragraph):
    rel_ids = []
    for blip in paragraph._p.xpath(".//a:blip"):
        rel_id = blip.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
        if rel_id and rel_id not in rel_ids:
            rel_ids.append(rel_id)
    return rel_ids


def extract_source_report(path):
    doc = Document(path)
    rel_targets = {}
    for rel_id, rel in doc.part.rels.items():
        target = str(rel.target_ref)
        if target.startswith("media/"):
            rel_targets[rel_id] = f"word/{target}"

    image_bytes = {}
    with zipfile.ZipFile(path) as zf:
        for target in rel_targets.values():
            if target in zf.namelist():
                image_bytes[target] = zf.read(target)

    image_lookup = {}
    for target, data in image_bytes.items():
        media_name = target.split("/", 1)[1]
        mime = mimetypes.guess_type(media_name)[0] or "application/octet-stream"
        image_lookup[media_name] = {
            "name": media_name,
            "mimeType": mime,
            "sizeBytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "data": f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}",
        }

    paragraphs = []
    for index, paragraph in enumerate(doc.paragraphs):
        text = paragraph.text.strip()
        image_names = []
        for rel_id in paragraph_images(paragraph):
            target = rel_targets.get(rel_id)
            if target:
                image_names.append(target.split("/", 1)[1])
        if text or image_names:
            paragraphs.append({
                "index": index,
                "style": paragraph.style.name,
                "text": text,
                "images": image_names,
            })

    return {"paragraphs": paragraphs, "images": list(image_lookup.values())}


def text_blocks(source_report):
    return [p for p in source_report["paragraphs"] if p.get("text")]


def first_text_by_style(paragraphs, style):
    return next((p["text"] for p in paragraphs if p.get("style") == style and p.get("text")), "")


def normalise_id(value, fallback):
    stem = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return stem[:40] or fallback


def extract_project_details(paragraphs, filename_stem):
    title = first_text_by_style(paragraphs, "Title") or first_text_by_style(paragraphs, "Heading 1") or filename_stem
    plain = "\n".join(p["text"] for p in paragraphs)
    url = next((m.group(0).rstrip(").,") for m in re.finditer(r"https?://\S+", plain)), "")
    browsers = []
    browser_versions = {}
    for label, canonical in KNOWN_BROWSERS.items():
        match = re.search(rf"\b{re.escape(label)}\b(?:\s*\(([^)]+)\))?", plain, flags=re.I)
        if match and canonical not in browsers:
            browsers.append(canonical)
            if match.group(1):
                browser_versions[canonical] = match.group(1).strip()

    contact_line = next((p["text"] for p in paragraphs if is_alternative_format_line(p["text"])), "")
    contacts = parse_contacts(contact_line)

    non_heading = [p["text"] for p in paragraphs if not p["style"].startswith("Heading") and p["style"] != "Title"]
    tester_name = non_heading[0] if len(non_heading) > 0 and len(non_heading[0]) < 90 else ""
    tester_department = non_heading[1] if len(non_heading) > 1 and len(non_heading[1]) < 120 else ""

    return {
        "project-title": title,
        "project-type": "website",
        "auditTarget": "website",
        "audit-target": "website",
        "project-url": url,
        "project-summary": extract_project_summary(paragraphs),
        "tester-name": tester_name,
        "tester-department": tester_department,
        "browsers": browsers,
        "browserVersions": browser_versions,
        "automatedTools": extract_automated_tools(plain),
        "automatedToolNoErrors": {},
        "ios-device": "",
        "android-device": "",
        "contacts": contacts,
    }


# The alternative-format paragraph as current reports print it ("in another
# format") and as older reports printed it ("in an alternative format").
ALTERNATIVE_FORMAT_KEYS = ("another format", "alternative format")


def is_alternative_format_line(text):
    lower = text.lower()
    return "contact" in lower and any(key in lower for key in ALTERNATIVE_FORMAT_KEYS)


def parse_contacts(line):
    contacts = []
    if not line:
        return contacts
    body = re.sub(r"^.*?\bcontact\s+", "", line, flags=re.I)
    # Contacts are joined with a spaced en dash; older reports used a slash.
    for chunk in re.split(r"\s+[/–]\s+|;\s*", body):
        chunk = chunk.strip().rstrip(".")
        if not chunk:
            continue
        name = chunk.split(" on ")[0].split(", email")[0].split(" email")[0].strip(" ,")
        email = next(iter(re.findall(r"[\w.+-]+@[\w.-]+\.\w+", chunk)), "")
        phone = next(iter(re.findall(r"\b(?:\+?\d[\d ()-]{6,}\d)\b", chunk)), "")
        contacts.append({
            "name": name,
            "email": email,
            "phone": phone,
            "other": "",
            "methods": [m for m, v in (("email", email), ("phone", phone)) if v],
        })
    return contacts


# The browser sentences a report prints beside its project summary: the
# current openings first, then the openings older reports used, which
# existing documents still carry.
BROWSER_SENTENCE_KEYS = (
    "Testing was carried out in",
    "Each finding records whether it happened in every browser tested",
    "The site was tested on a PC",
    "We test on",
)


def extract_project_summary(paragraphs):
    intro = collect_section(paragraphs, "Introduction")
    cleaned = []
    for line in intro:
        if re.search(r"https?://", line):
            continue
        if any(key in line for key in BROWSER_SENTENCE_KEYS):
            continue
        cleaned.append(line)
    return "\n\n".join(cleaned[:3]).strip()


def extract_automated_tools(plain):
    tools = []
    if re.search(r"\bWAVE\b|WebAIM", plain, flags=re.I):
        tools.append("WAVE")
    if re.search(r"\baxe\b|axe DevTools", plain, flags=re.I):
        tools.append("axe")
    return tools


def collect_section(paragraphs, heading_text):
    lines = []
    collecting = False
    for p in paragraphs:
        style = p["style"]
        text = p["text"].strip()
        if style.startswith("Heading") and heading_text.lower() in text.lower():
            collecting = True
            continue
        if collecting and style.startswith("Heading"):
            break
        if collecting and text:
            lines.append(text)
    return lines


def mapped_qids_for_heading(criterion, heading, feature, platform):
    """Resolve a report heading to the checklist questions it carries.

    The current twelve-area headings are matched on their wording, so the
    numbering they share with an overlay kit's numbered sections cannot
    confuse them; the overlay tables answer for anything the wording does
    not match.
    """
    heading_key = re.sub(r"^\d+\.\s*", "", heading or "").strip().lower()
    if heading_key in AREAS:
        return AREAS[heading_key]
    if heading_key in SECTIONS:
        return SECTIONS[heading_key]
    if criterion in LEGACY_SIMPLE:
        return LEGACY_SIMPLE[criterion]
    if (criterion, heading_key) in LEGACY_SUBSEC:
        return LEGACY_SUBSEC[(criterion, heading_key)]
    if is_platform_section(criterion) and feature and platform:
        return LEGACY_MOBILE.get((feature.lower(), platform.lower()), [])
    return []


def extract_report_sections(paragraphs):
    sections = []
    current = None
    criterion = None
    feature = None
    for p in paragraphs:
        style = p["style"]
        text = p["text"].strip()
        if style == "Heading 3":
            if current:
                sections.append(current)
            match = re.match(r"(\d+)\.\s*(.*)", text)
            criterion = int(match.group(1)) if match else None
            feature = None
            qids = mapped_qids_for_heading(criterion, text, None, None) if criterion else []
            current = {"heading": text, "criterion": criterion, "qids": qids, "lines": []}
            continue
        if style == "Heading 4":
            if current:
                sections.append(current)
            if is_platform_section(criterion):
                feature = text
                current = None
            else:
                qids = mapped_qids_for_heading(criterion, text, None, None) if criterion else []
                current = {"heading": text, "criterion": criterion, "qids": qids, "lines": []}
            continue
        if style == "Heading 5" and is_platform_section(criterion) and feature:
            if current:
                sections.append(current)
            platform = text.split()[0]
            qids = mapped_qids_for_heading(criterion, text, feature, platform)
            current = {"heading": f"{feature} - {text}", "criterion": criterion, "qids": qids, "lines": []}
            continue
        if style == "Heading 2" and text.strip().lower() in SECTIONS:
            if current:
                sections.append(current)
            criterion = None
            feature = None
            current = {"heading": text, "criterion": None, "qids": SECTIONS[text.strip().lower()], "lines": []}
            continue
        if style.startswith("Heading"):
            if current:
                sections.append(current)
            current = None
            continue
        if current and text:
            current["lines"].append(text)
    if current:
        sections.append(current)
    return [s for s in sections if s["qids"] and s["lines"]]


def paragraph_area_index(doc_paragraphs):
    """Paragraph index -> report-area context, from the same heading walk the
    section extractor uses, so a comment anchors to the section its
    paragraph belongs to."""
    areas = {}
    criterion = None
    feature = None
    current = None
    for index, paragraph in enumerate(doc_paragraphs):
        style = paragraph.style.name
        text = paragraph.text.strip()
        if style == "Heading 3":
            match = re.match(r"(\d+)\.\s*(.*)", text)
            criterion = int(match.group(1)) if match else None
            feature = None
            qids = mapped_qids_for_heading(criterion, text, None, None) if criterion else []
            current = {"heading": text, "criterion": criterion, "qids": qids}
        elif style == "Heading 4":
            if is_platform_section(criterion):
                feature = text
                current = {"heading": text, "criterion": criterion, "qids": []}
            else:
                qids = mapped_qids_for_heading(criterion, text, None, None) if criterion else []
                current = {"heading": text, "criterion": criterion, "qids": qids}
        elif style == "Heading 5" and is_platform_section(criterion) and feature:
            platform = text.split()[0] if text.split() else ""
            qids = mapped_qids_for_heading(criterion, text, feature, platform)
            current = {"heading": f"{feature} - {text}", "criterion": criterion, "qids": qids}
        elif style == "Heading 2" and text.strip().lower() in SECTIONS:
            criterion = None
            feature = None
            current = {"heading": text, "criterion": None, "qids": SECTIONS[text.strip().lower()]}
        elif style.startswith("Heading"):
            current = {"heading": text, "criterion": None, "qids": []}
        areas[index] = current
    return areas


def extract_review_feedback(path):
    """Reviewers' Word comments with their anchor context. The generation
    pipeline never emits comments (the templates strip them), so any
    comment found in a returned draft is review feedback by construction."""
    doc = Document(str(path))
    comments = list(getattr(doc, "comments", []) or [])
    if not comments:
        return []
    from docx.oxml.ns import qn

    ref_paragraphs = {}
    for index, paragraph in enumerate(doc.paragraphs):
        for ref in paragraph._p.iter(qn("w:commentReference")):
            comment_id = ref.get(qn("w:id"))
            if comment_id is not None and comment_id not in ref_paragraphs:
                ref_paragraphs[comment_id] = index
    areas = paragraph_area_index(doc.paragraphs)

    feedback = []
    for comment in comments:
        comment_id = str(comment.comment_id)
        index = ref_paragraphs.get(comment_id)
        area = areas.get(index) if index is not None else None
        anchor_text = doc.paragraphs[index].text.strip() if index is not None else ""
        feedback.append({
            "id": f"comment-{comment_id}",
            "author": comment.author or "",
            "initials": comment.initials or "",
            "date": comment.timestamp.isoformat() if comment.timestamp else "",
            "text": comment.text or "",
            "paragraphIndex": index,
            "anchorText": anchor_text[:200],
            "area": {
                "heading": area.get("heading") or "",
                "criterion": area.get("criterion"),
                "questionIds": list(area.get("qids") or []),
            } if area else None,
        })
    return feedback


def checklist_from_sections(sections):
    checklist = {}
    mappings = []
    for section in sections:
        text = "\n\n".join(section["lines"]).strip()
        if not text:
            continue
        primary = section["qids"][0]
        checklist[primary] = {
            "answer": infer_answer(text),
            "passResult": text,
            "details": "Imported from an existing Word report. Review the answer state and structured fields before using this as audit data.",
            "optionalFields": {"details": True},
        }
        mappings.append({
            "heading": section["heading"],
            "criterion": section["criterion"],
            "mappedQuestionIds": section["qids"],
            "storedQuestionId": primary,
        })
    return checklist, mappings


def infer_answer(text):
    lowered = text.lower()
    if any(phrase in lowered for phrase in ["not applicable", "no relevant", "no images", "not present", "were not present"]):
        return "na"
    if any(phrase in lowered for phrase in ["could be improved", "needs to", "does not", "did not", "was not", "were not", "fails"]):
        return "no"
    return "yes"


def sample_pages_from_text(paragraphs, project_url):
    urls = []
    for p in paragraphs:
        for match in re.finditer(r"https?://\S+", p["text"]):
            url = match.group(0).rstrip(").,")
            if url not in urls:
                urls.append(url)
    if project_url and project_url not in urls:
        urls.insert(0, project_url)
    pages = []
    for idx, url in enumerate(urls[:12], start=1):
        name = "Homepage" if url == project_url else f"Sample page {idx}"
        pages.append({"id": normalise_id(name, f"page-{idx}"), "name": name, "url": url})
    return pages


def follow_ups_from_report(paragraphs):
    lines = collect_section(paragraphs, "Areas to follow up")
    return [{"id": f"imported-follow-up-{i}", "text": line, "pages": ["site-wide"]} for i, line in enumerate(lines, start=1) if line]


def summary_from_report(paragraphs):
    lines = collect_section(paragraphs, "Summary")
    return "\n\n".join(lines).strip()


def convert(path):
    source_report = extract_source_report(path)
    paragraphs = text_blocks(source_report)
    project_details = extract_project_details(paragraphs, path.stem)
    checklist, mappings = checklist_from_sections(extract_report_sections(paragraphs))
    summary = summary_from_report(paragraphs)
    if summary:
        checklist["s-summary-text"] = {"details": summary}
    source_report["sectionMappings"] = mappings
    review_feedback = extract_review_feedback(path)
    result = {
        "projectDetails": project_details,
        "samplePages": sample_pages_from_text(paragraphs, project_details.get("project-url", "")),
        "preferences": {"guidedReportDetail": True, "reportTextStyle": "structured"},
        "checklist": checklist,
        "findings": [],
        "followUpItems": follow_ups_from_report(paragraphs),
        "sourceReport": source_report,
        "convertedFromWordReportAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "conversionNote": "Best-effort conversion from a finished Word report. Review structured answers, page scopes and screenshots in the Auditpad Workbench.",
    }
    if review_feedback:
        result["reviewFeedback"] = review_feedback
    return result


def output_path(input_path, requested=None):
    if requested:
        return Path(requested)
    safe_stem = re.sub(r"[^A-Za-z0-9._-]+", "-", input_path.stem).strip("-") or "converted-audit"
    return input_path.with_name(f"{safe_stem}-converted-audit.json")


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    if sys.argv[1] in ("-h", "--help"):
        print(__doc__)
        return 0
    src = Path(sys.argv[1])
    if not src.is_file():
        print(f"Word report not found: {src}", file=sys.stderr)
        return 1
    out = output_path(src, sys.argv[2] if len(sys.argv) > 2 else None)
    try:
        data = convert(src)
    except (zipfile.BadZipFile, PackageNotFoundError):
        print(f"Not a Word report this converter can read: {src}", file=sys.stderr)
        return 1
    out.write_text(json.dumps(data, indent=2), encoding="utf-8")
    print(f"Wrote {out}")
    # A reviewed draft's comments attach to the audit it came from; importing
    # the file as an audit would put them on a new, converted audit instead.
    if data.get("reviewFeedback"):
        print("To attach the reviewers' comments, open the audit this report came from in the Auditpad Workbench, "
              "then choose Tools › Import review feedback and pick this file.")
    else:
        print("Import the JSON into the Auditpad Workbench, then review the converted fields before exporting a new report.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
