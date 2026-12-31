#!/usr/bin/env python3
"""Generate an accessibility-statement Word document from an Auditpad Workbench
audit JSON export, for the verification round before the statement is published as
a web page.

Usage:
    python generate_statement.py audit-export.json [output.docx]

The export must come from a current Workbench: the statement inputs live
under `statement` and the derived failing-criteria evidence under
`statementData` (stamped at export). The document follows the GOV.UK model
statement for the Public Sector Bodies (Websites and Mobile Applications)
(No. 2) Accessibility Regulations 2018; the legally required sentences are
reproduced exactly, and tests/python/smoke_statement_generator.py compares
them with the stored copy of the GOV.UK wording in
docs/reference/govuk-model-statement.json. Anything the auditor has not
supplied renders as a [bracketed placeholder] so an incomplete statement can
never read as finished. Same wording source as statement-html.js — keep the
two aligned.
"""
import datetime
import json
import re
import sys
from pathlib import Path

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import RGBColor

# The criterion link convention belongs to the report's shared
# report-content contract. This generator is the browser route's whole
# payload — workbench-generate.js ships it alone, without the contract module
# or its JSON beside it — so the convention is carried here rather than
# imported. tests/python/smoke_statement_generator.py pins these values
# against report-content-contract.json, so the two cannot drift apart.
WCAG_CONVENTION = {
    "baseUrl": "https://www.w3.org/TR/WCAG22/",
    "anchorStripCharacters": ["(", ")", ",", ".", "–", "—"],
}

HYPERLINK_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink"
HYPERLINK_COLOUR = RGBColor(0x05, 0x63, 0xC1)
NOT_CHECKED_AGAIN = "Not checked again this year"

EASS_URL = "https://www.equalityadvisoryservice.com/"
ECNI_URL = "https://www.equalityni.org/"
REGULATIONS = "Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018"
EU_DIRECTIVE = "Directive (EU) 2016/2102 on the accessibility of the websites and mobile applications of public sector bodies"
STANDARD_LINKS_HEADING = "Further accessibility information"
STATEMENT_PRESETS = ("uk-psbar-gb", "uk-psbar-ni", "eu-wad", "us-ada", "voluntary", "custom")
# Where the content people add can sit: after each of these parts. Keep aligned
# with statement-html.js (PEOPLE_CONTENT_PLACES).
PEOPLE_CONTENT_PLACES = ("nonAccessible", "nonCompliance", "disproportionateBurden",
                         "outOfScope", "improvements", "preparation")
MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]

REASONS = {
    "non-compliances": "non-compliances",
    "exemptions": "exemptions",
    "both": "non-compliances and exemptions",
}


def display_date(value, placeholder):
    match = re.match(r"^(\d{4})-(\d{2})(?:-(\d{2}))?$", str(value or "").strip())
    if not match:
        return placeholder
    try:
        parsed = datetime.date(int(match.group(1)), int(match.group(2)), int(match.group(3) or 1))
    except ValueError:
        return placeholder
    month = f"{MONTHS[parsed.month - 1]} {parsed.year}"
    return f"{parsed.day} {month}" if match.group(3) else month


def filled(value, placeholder):
    text = str(value or "").strip()
    return text or placeholder


def paragraphs_of(body):
    """One paragraph for each block of text separated by a blank line."""
    return [part.strip() for part in re.split(r"\n\s*\n", str(body or "")) if part.strip()]


def lines_of(body):
    """One list item for each line that holds text."""
    return [line.strip() for line in str(body or "").splitlines() if line.strip()]


def criterion_name(entry):
    """"1.1.1 Non-text Content" or "1.1.1 – Non-text Content" → "Non-text
    Content", with or without the entry's code. Keep aligned with
    workbench-utils.js (criterionParts)."""
    code = str(entry.get("criterion") or "").strip()
    text = str(entry.get("name") or "").strip()
    if code and text.startswith(code):
        return re.sub(r"^[-\u2013\u2014]\s*", "", text[len(code):].strip()).strip()
    return re.sub(r"^\d+\.\d+(?:\.\d+)?\s+", "", text).strip()


def wcag_criterion_link(entry, form="named"):
    """A criterion linked to its own section of the guidelines, written "WCAG
    2.2 1.1.1 Non-text Content", or "1.1.1 – Non-text Content" where the
    organisation chooses the short form. Keep aligned with statement-html.js
    (wcagCriterionLink)."""
    code = str(entry.get("criterion") or "").strip()
    name = criterion_name(entry)
    strip_characters = "".join(WCAG_CONVENTION["anchorStripCharacters"])
    anchor = name.translate(str.maketrans("", "", strip_characters)).lower()
    anchor = re.sub(r"\s+", "-", anchor.strip())
    if form == "short":
        display = f"{code} – {name}" if code and name else (name or code)
    else:
        display = "WCAG 2.2 " + " ".join(part for part in (code, name) if part)
    return display, (WCAG_CONVENTION["baseUrl"] + "#" + anchor if anchor else WCAG_CONVENTION["baseUrl"])


def statement_issues(derived):
    """The statement's issues as the export stamps them: one per distinct
    problem description, each with the criteria still listed beneath it and
    any planned-fix sentences. An export from before the issues were stamped
    carries only the failing criteria, and is regrouped here."""
    issues = derived.get("issues")
    if not isinstance(issues, list):
        return non_compliance_groups(object_items(derived.get("failingCriteria")))
    groups = []
    for issue in object_items(issues):
        description = "[Describe the issue.]" if issue.get("placeholder") else str(issue.get("description") or "")
        sentences = [str(sentence) for sentence in items(issue.get("planSentences")) if str(sentence).strip()]
        if issue.get("carriedFailure"):
            sentences.insert(0, NOT_CHECKED_AGAIN + ".")
        groups.append({
            "description": " ".join([description] + sentences),
            "criteria": object_items(issue.get("criteria")),
        })
    return groups


def non_compliance_groups(failing):
    """The grouping an export without stamped issues needs: one entry per
    distinct problem description, with every criterion that description fails
    gathered beneath it. A criterion with no evidence yet keeps its own
    placeholder, so each one still asks the auditor for a description."""
    groups = []
    by_description = {}
    for entry in failing:
        evidence = [item.get("reportText") for item in object_items(entry.get("manual")) if item.get("reportText")]
        evidence += items(entry.get("automated"))
        if not evidence:
            groups.append({"description": "[Describe the issue.]", "criteria": [entry]})
            continue
        for text in evidence:
            group = by_description.get(text)
            if group is None:
                group = {"description": text, "criteria": []}
                by_description[text] = group
                groups.append(group)
            if entry not in group["criteria"]:
                group["criteria"].append(entry)
    return groups


def append_hyperlink_run(paragraph, display, url):
    """Add `display` to `paragraph` as an external link, the way the report
    builds its own WCAG links."""
    r_id = paragraph.part.relate_to(url, HYPERLINK_RELATIONSHIP, is_external=True)
    hyperlink = OxmlElement("w:hyperlink")
    hyperlink.set(qn("r:id"), r_id)
    run = paragraph.add_run(display)
    run.font.color.rgb = HYPERLINK_COLOUR
    run.font.underline = True
    hyperlink.append(run._r)
    paragraph._p.append(hyperlink)
    return paragraph


def changelog_entry_sentences(entry):
    """One changelog entry's sentences — keep the wording aligned with
    statement-html.js (changelogEntrySentences)."""
    fixed = items(entry.get("fixed"))
    newly = items(entry.get("newlyFailing"))
    not_retested = items(entry.get("notRetested"))
    try:
        still = int(entry.get("stillFailing") or 0)
    except (TypeError, ValueError):
        still = 0

    def names(entries):
        return "; ".join(str(item.get("name") or item.get("criterion") or "") for item in map(mapping, entries))

    incomplete = entry.get("incompleteRetest") is True
    sentences = ["Some results from the previous audit still need to be checked." if incomplete
                 else "The website was re-tested against the WCAG 2.2 AA standard and this statement was reviewed."]
    if fixed:
        sentences.append(f"Issues fixed since the previous statement: {names(fixed)}.")
    elif incomplete or not_retested:
        sentences.append("No issues listed in the previous statement have been confirmed as fixed.")
    else:
        sentences.append("No issues listed in the previous statement have been fixed.")
    sentences.append(f"New issues found: {names(newly)}." if newly
                     else "No new issues have been recorded." if incomplete else "No new issues were found.")
    if still > 0:
        sentences.append(f"{still} issue{'' if still == 1 else 's'} from the previous statement "
                         f"{'remains' if still == 1 else 'remain'}.")
    elif not incomplete and not not_retested:
        sentences.append("No issues from the previous statement remain.")
    if not_retested:
        sentences.append(f"Issues from the previous statement that have not been re-tested: {names(not_retested)}.")
    return sentences


def compliance_sentence(status, reason_kind, subject_term="website"):
    reason = REASONS.get(reason_kind, REASONS["non-compliances"])
    subject = str(subject_term or "").strip() or "website"
    if status == "fully":
        return f"This {subject} is fully compliant with the Web Content Accessibility Guidelines version 2.2 AA standard."
    if status == "not":
        return (f"This {subject} is not compliant with the Web Content Accessibility Guidelines version 2.2 "
                f"AA standard. The {reason} are listed below.")
    return (f"This {subject} is partially compliant with the Web Content Accessibility Guidelines version 2.2 "
            f"AA standard, due to the {reason} listed below.")


def resolve_statement_template(statement, derived):
    from_derived = derived.get("statementTemplate") if isinstance(derived.get("statementTemplate"), dict) else {}
    from_statement = statement.get("template") if isinstance(statement.get("template"), dict) else {}
    raw = {**from_derived, **from_statement}
    preset = raw.get("preset") if raw.get("preset") in STATEMENT_PRESETS else "uk-psbar-gb"
    is_uk_psbar = preset in ("uk-psbar-gb", "uk-psbar-ni")
    raw_sub = raw.get("subjectTerm")
    subject_term = raw_sub.strip() if isinstance(raw_sub, str) and raw_sub.strip() and "<" not in raw_sub and ">" not in raw_sub else "website"
    raw_lang = raw.get("language")
    language = raw_lang.strip() if isinstance(raw_lang, str) and re.match(r"^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$", raw_lang.strip()) else "en-GB"
    default_sections = {
        "howAccessible": True,
        "alternativeFormats": True,
        "enforcement": is_uk_psbar or preset == "eu-wad",
        "disproportionateBurden": is_uk_psbar or preset == "eu-wad",
        "outOfScope": is_uk_psbar or preset == "eu-wad",
        "improvements": True,
        "preparation": True,
        "changelog": True,
    }
    sec_in = raw.get("sections") if isinstance(raw.get("sections"), dict) else {}
    sections = {}
    for key, default in default_sections.items():
        sections[key] = default if is_uk_psbar else (sec_in[key] if isinstance(sec_in.get(key), bool) else default)

    ch_in = raw.get("contactChannels") if isinstance(raw.get("contactChannels"), dict) else {}
    contact_channels = {
        "email": ch_in.get("email") is not False,
        "phone": ch_in.get("phone") is not False,
        "other": ch_in.get("other") is not False,
    }

    enf_in = raw.get("enforcement") if isinstance(raw.get("enforcement"), dict) else {}
    enforcement = None
    if preset == "uk-psbar-gb":
        enforcement = {"kind": "uk-gb"}
    elif preset == "uk-psbar-ni":
        enforcement = {"kind": "uk-ni"}
    elif sections["enforcement"]:
        link_url = str(enf_in.get("linkUrl") or "").strip()
        if not re.match(r"^https?://\S+$", link_url):
            link_url = ""
        enforcement = {
            "kind": "custom",
            "bodyName": str(enf_in.get("bodyName") or "").strip() or ("[name of national enforcement body]" if preset == "eu-wad" else ""),
            "linkLabel": str(enf_in.get("linkLabel") or "").strip(),
            "linkUrl": link_url,
            "customText": str(enf_in.get("customText") or "").strip(),
        }

    headings = {} if is_uk_psbar or not isinstance(raw.get("headings"), dict) else raw["headings"]
    wording = {} if is_uk_psbar or not isinstance(raw.get("wording"), dict) else raw["wording"]
    # These choices lay out the auditor's own claims, so every preset takes
    # them, the ones with locked statutory wording included.
    added = mapping(raw.get("contentPeopleAdd"))
    none = mapping(raw.get("whenNone"))
    return {
        "preset": preset,
        "is_uk_psbar": is_uk_psbar,
        "subject_term": subject_term,
        "language": language,
        "sections": sections,
        "contact_channels": contact_channels,
        "enforcement": enforcement,
        "headings": headings,
        "wording": wording,
        "criterion_form": "short" if raw.get("criterionForm") == "short" else "named",
        "content_people_add": {
            "show": added.get("show") is not False,
            "after": added.get("after") if added.get("after") in PEOPLE_CONTENT_PLACES else "nonCompliance",
            "wording": mapping(added.get("wording")),
        },
        "when_none": {key: "omit" if none.get(key) == "omit" else "say"
                      for key in ("disproportionateBurden", "outOfScope")},
    }


def claim_answer(statement, answer_key, text_key):
    """The auditor's Yes or No to a claim. Text written before the question
    existed is a claim, so it reads as yes. Keep aligned with
    statement-html.js (claimAnswer)."""
    if statement.get(answer_key) in ("yes", "no"):
        return statement[answer_key]
    return "yes" if str(statement.get(text_key) or "").strip() else ""


def list_item_text(line):
    """A line written as a sentence, set as one item of a list its lead-in
    starts. An opening capital that belongs to an abbreviation stays."""
    text = re.sub(r"\.$", "", str(line or "").strip())
    return text[0].lower() + text[1:] if re.match(r"[A-Z][^A-Z]", text) else text


def write_bullets(doc, entries):
    for text, criteria in entries:
        doc.add_paragraph(text, style="List Bullet")
        for display, url in criteria:
            append_hyperlink_run(doc.add_paragraph(style="List Bullet 2"), display, url)


def write_people_content(doc, tpl, derived, site_name, place):
    """The content people can add, printed after the part of the statement the
    organisation chose. Only the kinds the audit logged are ever listed. Keep
    aligned with statement-html.js (peopleContentBlocks)."""
    layout = tpl["content_people_add"]
    if not layout["show"] or layout["after"] != place:
        return
    entries = []
    for entry in object_items(derived.get("contentPeopleAdd")):
        own = layout["wording"].get(entry.get("kind"))
        text = list_item_text(own if isinstance(own, str) else entry.get("line"))
        if text:
            entries.append((text, [wcag_criterion_link(item, tpl["criterion_form"])
                                   for item in object_items(entry.get("criteria"))]))
    if entries:
        doc.add_paragraph(f"People can also add their own content to {site_name}, so:")
        write_bullets(doc, entries)


def write_burden(doc, statement, derived):
    """The disproportionate burden claim. Keep aligned with statement-html.js
    (burdenBlocks)."""
    why = str(statement.get("disproportionateBurden") or "").strip()
    if statement.get("burdenClaimed") != "yes":
        doc.add_paragraph(why or "[State any disproportionate-burden claims and their assessment, or state that none are claimed.]")
        return
    ticked = mapping(statement.get("burdenProblems"))
    problems = ["[Describe the issue.]" if issue.get("placeholder") else str(issue.get("description") or "")
                for issue in object_items(derived.get("issues"))
                if any(key and ticked.get(key) is True
                       for key in [issue.get("key")] + items(issue.get("sourceKeys")) if isinstance(key, str))]
    doc.add_paragraph("We are claiming that fixing these problems would be a disproportionate burden:")
    write_bullets(doc, [(text, []) for text in problems or ["[Name the problems you are claiming for.]"]])
    for paragraph in paragraphs_of(why) or ["[Say why fixing them would be a disproportionate burden.]"]:
        doc.add_paragraph(paragraph)
    review = str(statement.get("burdenReview") or "").strip()
    if review:
        doc.add_paragraph(f"When we will look at this again: {review if review[-1] in '.!?' else review + '.'}")


def write_out_of_scope(doc, statement, answer, when_none):
    """The content outside the regulations, then the auditor's note about
    users' content. Keep aligned with statement-html.js
    (nonAccessibleBlocks)."""
    claim = str(statement.get("outOfScope") or "").strip()
    claimed = statement.get("outOfScopeClaimed") == "yes"
    note = paragraphs_of(statement.get("userContent"))
    if answer == "no":
        if when_none != "omit":
            doc.add_paragraph("At this time, we believe no content is outside the scope of the accessibility regulations.")
    elif claim:
        for paragraph in paragraphs_of(claim) if claimed else [claim]:
            doc.add_paragraph(paragraph)
    elif claimed or not note:
        doc.add_paragraph("[List content that is out of scope, such as PDFs or other documents published before 23 September 2018 that are not essential to providing your services.]")
    for paragraph in note:
        doc.add_paragraph(paragraph)


def set_document_language(doc, language):
    if not language:
        return
    styles_el = doc.styles.element
    defaults = styles_el.find(qn("w:docDefaults"))
    if defaults is None:
        defaults = OxmlElement("w:docDefaults")
        styles_el.insert(0, defaults)
    rpr_default = defaults.find(qn("w:rPrDefault"))
    if rpr_default is None:
        rpr_default = OxmlElement("w:rPrDefault")
        defaults.insert(0, rpr_default)
    rpr = rpr_default.find(qn("w:rPr"))
    if rpr is None:
        rpr = OxmlElement("w:rPr")
        rpr_default.append(rpr)
    lang = rpr.find(qn("w:lang"))
    if lang is None:
        lang = OxmlElement("w:lang")
        rpr.append(lang)
    lang.set(qn("w:val"), language)


def recorded_failing_count(derived):
    """How many criteria the audit records as failing, from the stamped
    statement data: the audit's own list first, then the listed criteria,
    then the criteria under each issue. statement-data.js
    recordedFailingCount is the same rule."""
    if isinstance(derived.get("auditFailingCriteria"), list):
        return len(derived["auditFailingCriteria"])
    if isinstance(derived.get("failingCriteria"), list):
        return len(derived["failingCriteria"])
    codes = set()
    for issue in object_items(derived.get("issues")):
        for entry in object_items(issue.get("criteria")):
            code = str(entry.get("criterion") or "").strip()
            if code:
                codes.add(code)
    return len(codes)


# The criteria the Workbench offers. Keep aligned with workbench-utils.js
# (wcagCriteria).
KNOWN_CRITERIA = frozenset("""
    1.1.1 1.2.1 1.2.2 1.2.3 1.2.4 1.2.5 1.3.1 1.3.2 1.3.3 1.3.4 1.3.5 1.4.1 1.4.2 1.4.3
    1.4.4 1.4.5 1.4.10 1.4.11 1.4.12 1.4.13 2.1.1 2.1.2 2.1.4 2.2.1 2.2.2 2.3.1 2.4.1 2.4.2
    2.4.3 2.4.4 2.4.5 2.4.6 2.4.7 2.4.11 2.4.13 2.5.1 2.5.2 2.5.3 2.5.4 2.5.7 2.5.8 3.1.1
    3.1.2 3.2.1 3.2.2 3.2.3 3.2.4 3.2.6 3.3.1 3.3.2 3.3.3 3.3.4 3.3.7 3.3.8 4.1.2 4.1.3
""".split())


# Every Level AAA criterion in WCAG 2.2. One can carry a finding but never
# counts towards Level AA. workbench-utils.js LEVEL_AAA_CRITERIA is the same list.
LEVEL_AAA = frozenset("""
    1.2.6 1.2.7 1.2.8 1.2.9 1.3.6 1.4.6 1.4.7 1.4.8 1.4.9 2.1.3 2.2.3 2.2.4 2.2.5 2.2.6 2.3.2 2.3.3
    2.4.8 2.4.9 2.4.10 2.4.12 2.4.13 2.5.5 2.5.6 3.1.3 3.1.4 3.1.5 3.1.6 3.2.5 3.3.5 3.3.6 3.3.9
""".split())


def is_level_aaa(code):
    """workbench-utils.js isLevelAaa is the same rule."""
    return re.split(r"[ \t\n]", code.strip(JS_SPACE))[0] in LEVEL_AAA


# What JavaScript's trim removes, which str.strip does not match exactly.
JS_SPACE = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def mapping(value):
    return value if isinstance(value, dict) else {}


def items(value):
    return value if isinstance(value, list) else []


def object_items(value):
    return [entry for entry in items(value) if isinstance(entry, dict)]


def criterion_codes(entry):
    """The known criteria one stored entry names. The code may sit only in its
    text, and one text can name several. Where none is known the first field
    stands as it is. statement-data.js criterionCodes is the same rule."""
    if isinstance(entry, str):
        fields = [entry]
    else:
        fields = [mapping(entry).get(key) for key in ("wcag", "wcagText", "text")]
    texts = [field if isinstance(field, str) else "" for field in fields]
    known = [found for text in texts for found in re.findall(r"[0-9]+\.[0-9]+(?:\.[0-9]+)?", text)
             if found in KNOWN_CRITERIA]
    return known or [texts[0].strip(JS_SPACE)]


def finding_criteria_codes(finding):
    """Every criterion in the finding's list, and every known one its own
    fields name. statement-data.js findingCriteriaCodes is the same rule."""
    listed = {code for entry in items(mapping(finding).get("wcagCriteria")) for code in criterion_codes(entry)}
    own = set(criterion_codes(finding))
    codes = listed | (own & KNOWN_CRITERIA if listed & KNOWN_CRITERIA else own)
    return {code for code in codes if code and not is_level_aaa(code)}


def sortable_time(value):
    """A UTC time as the Workbench writes it, or a date alone, spelt so that
    times sort as text. Any other date reads as missing. workbench-utils.js
    sortableTime is the same rule."""
    match = isinstance(value, str) and re.fullmatch(
        r"([0-9]{4}-[0-9]{2}-[0-9]{2})(?:T([0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,3}))?Z)?", value)
    if not match:
        return ""
    time = f"{match[1]}T{match[2] or '00:00:00'}"
    try:
        datetime.datetime.strptime(time, "%Y-%m-%dT%H:%M:%S")
    except ValueError:
        return ""
    return f"{time}.{(match[3] or '').ljust(3, '0')}"


def result_carried(retest, entry):
    """Whether a result set by hand is last year's, carried into a retest.
    workbench-utils.js criterionResultCarried is the same rule."""
    if not retest:
        return False
    if entry.get("basis") == "previous-audit":
        return True
    set_at = sortable_time(entry.get("setAt"))
    return set_at != "" and set_at < sortable_time(retest.get("startedAt"))


def statement_audit_check(derived, data):
    """The check value the Workbench stamps on statement data: what decides a
    full compliance claim, from the audit and from the lists derived from it.
    statement-data.js statementAuditCheck is the same rule."""
    def utf16(text):
        return text.encode("utf-16-be", "surrogatepass")

    derived, data = mapping(derived), mapping(data)

    def criterion(entry):
        code = mapping(entry).get("criterion")
        return code if isinstance(code, str) else "?"

    def codes_of(key):
        stamped = derived.get(key)
        return " ".join(sorted(map(criterion, stamped), key=utf16)) if isinstance(stamped, list) else "none"

    findings = []
    for finding in items(data.get("findings")):
        if finding in (None, False, 0, ""):
            continue
        kind = "automated" if mapping(finding).get("section") == "p1-automated" else "written"
        findings.append(f"finding {kind} {' '.join(sorted(finding_criteria_codes(finding), key=utf16))}")
    retest = mapping(data.get("retest"))
    copied = items(retest.get("copiedAnswers"))
    checked = items(mapping(retest.get("recheckedIssues")).get("checks"))
    answers = [f"answer {key} {entry['answer']}{' carried' if key in copied and key not in checked else ''}"
               for key, entry in mapping(data.get("checklist")).items()
               if isinstance(entry, dict) and isinstance(entry.get("answer"), str) and entry["answer"]]
    results = [f"result {code} {entry['result']}{' carried' if result_carried(retest, entry) else ''}"
               for code, entry in mapping(data.get("criterionResults")).items()
               if code in KNOWN_CRITERIA - LEVEL_AAA and mapping(entry).get("result") in ("pass", "fail", "na")]
    issues = "none"
    if isinstance(derived.get("issues"), list):
        issues = " ".join(sorted({criterion(entry) for issue in derived["issues"]
                                  for entry in items(mapping(issue).get("criteria"))}, key=utf16))
    lines = "\n".join([
        *sorted(findings, key=utf16), *sorted(answers, key=utf16), *sorted(results),
        f"audit {codes_of('auditFailingCriteria')}",
        f"failing {codes_of('failingCriteria')}",
        f"undecided {codes_of('undecidedCriteria')}",
        f"open {codes_of('openCriteria')}",
        f"issues {issues}",
    ])
    # 32-bit FNV-1a over UTF-16 code units.
    units = utf16(lines)
    value = 0x811C9DC5
    for index in range(0, len(units), 2):
        value = ((value ^ (units[index] << 8 | units[index + 1])) * 0x01000193) & 0xFFFFFFFF
    return f"{value:08x}"


class StatementDataMismatch(ValueError):
    """A full compliance claim whose statement data does not belong to the
    audit beside it."""

    def __init__(self):
        super().__init__("This export says the site is fully compliant, but its statement data does not match "
                         "the audit in the same file, so no statement was written. The file may have been edited "
                         "or damaged. Export the audit again from Auditpad Workbench, then re-run this command.")


def recorded_open_count(derived):
    """How many criteria the audit has not finished testing. An export
    stamped without the list counts none. statement-data.js
    recordedOpenCount is the same rule."""
    open_criteria = derived.get("openCriteria")
    return len(open_criteria) if isinstance(open_criteria, list) else 0


def fully_compliant_blockers(derived):
    """How many criteria keep the statement from claiming full compliance:
    the failing ones, the ones a hand-written finding names with no decision
    yet, and the ones not fully tested. statement-data.js fullyCompliantBlockers is the same
    rule."""
    undecided = derived.get("undecidedCriteria")
    return (recorded_failing_count(derived) + (len(undecided) if isinstance(undecided, list) else 0)
            + recorded_open_count(derived))


def publishable_compliance_status(requested, blocker_count):
    """The statement may claim full compliance only once every criterion has
    been tested and none fails; until then a stored "fully" publishes as
    partially compliant. statement-data.js publishableComplianceStatus is
    the same rule."""
    status = requested if requested in ("fully", "partially", "not") else "partially"
    if status == "fully" and blocker_count > 0:
        return "partially"
    return status


def build_statement_document(data):
    statement = mapping(data.get("statement"))
    derived = mapping(data.get("statementData"))
    if (statement.get("complianceStatus") == "fully"
            and derived.get("auditCheck") != statement_audit_check(derived, data)):
        raise StatementDataMismatch()
    pd = mapping(data.get("projectDetails"))
    tpl = resolve_statement_template(statement, derived)
    sub = tpl["subject_term"]

    def heading_of(key, fallback):
        val = tpl["headings"].get(key)
        return val.strip() if isinstance(val, str) and val.strip() else fallback

    # Statement fields only: Project details values reach the statement text
    # through the auditor's explicit insert in the Workbench, never here.
    site_name = filled(statement.get("siteName"), f"[{sub} name]")
    organisation_name = str(statement.get("organisationName") or "").strip()
    scope = filled(statement.get("scope"),
                   f"[scope of statement, for example, {sub} or domain to which the statement applies]")
    # Document chrome, not statement text: the file's title still names the
    # project when the statement's own website name is blank.
    document_name = filled(statement.get("siteName") or pd.get("project-title"), sub)
    status = publishable_compliance_status(statement.get("complianceStatus"), fully_compliant_blockers(derived))
    email = str(statement.get("email") or "").strip()
    phone = str(statement.get("phone") or "").strip()
    other_contact = str(statement.get("otherContact") or "").strip()

    doc = Document()

    # A fully compliant statement lists nothing as non-accessible, so the
    # content people add stays out of it wherever the outline puts it.
    def people_content(place):
        if status != "fully":
            write_people_content(doc, tpl, derived, site_name, place)

    set_document_language(doc, tpl["language"])
    doc.add_heading(f"Accessibility statement for {site_name}", level=1)
    doc.add_paragraph(f"This accessibility statement applies to {scope}.")
    doc.add_paragraph(tpl["wording"].get("introRunBy") or f"This {sub} is run by {organisation_name or '[name of organisation]'}.")

    # One list item per line the auditor wrote. A fully compliant statement
    # with nothing written has no known problems to list, so it leaves the
    # section out.
    known_problems = lines_of(statement.get("howAccessible"))
    if tpl["sections"]["howAccessible"] and (known_problems or status != "fully"):
        doc.add_heading(heading_of("howAccessible", f"How accessible this {sub} is"), level=2)
        doc.add_paragraph(f"We know some parts of this {sub} are not fully accessible:")
        for item in known_problems or [f"[Describe each thing people cannot do on the {sub}, based on the audit.]"]:
            doc.add_paragraph(item, style="List Bullet")

    doc.add_heading(heading_of("feedback", "Feedback and contact information"), level=2)
    doc.add_paragraph("If you find any problems not listed on this page or think we’re not meeting "
                      f"accessibility requirements, contact: "
                      f"{filled(statement.get('feedbackContact'), '[provide both details of how to report these issues to your organisation, and contact details for the unit or person responsible for dealing with these reports]')}.")
    contacts = []
    if tpl["contact_channels"]["email"]:
        contacts.append(f"email {email or '[email address]'}")
    if tpl["contact_channels"]["phone"]:
        contacts.append(f"call {phone or '[phone number]'}")
    if tpl["contact_channels"]["other"] and other_contact:
        contacts.append(other_contact)
    if tpl["sections"]["alternativeFormats"] and contacts:
        doc.add_paragraph(tpl["wording"].get("alternativeFormatsIntro")
                          or f"If you need information on this {sub} in a different format like accessible PDF, large print, easy read, audio recording or braille:")
        for c in contacts:
            doc.add_paragraph(c, style="List Bullet")
    doc.add_paragraph(tpl["wording"].get("responseTime")
                      or f"We’ll consider your request and get back to you in {filled(statement.get('responseDays'), '[number]')} days.")

    if tpl["sections"]["enforcement"] and tpl["enforcement"]:
        doc.add_heading(heading_of("enforcement", "Enforcement procedure"), level=2)
        enf = tpl["enforcement"]
        if enf["kind"] == "uk-gb":
            enforcement = doc.add_paragraph("The Equality and Human Rights Commission (EHRC) is responsible for enforcing the "
                                            f"{REGULATIONS} (the ‘accessibility regulations’). If you’re not happy with how we "
                                            "respond to your complaint, ")
            append_hyperlink_run(enforcement, "contact the Equality Advisory and Support Service (EASS)", EASS_URL)
            enforcement.add_run(".")
        elif enf["kind"] == "uk-ni":
            enforcement = doc.add_paragraph("The Equality Commission for Northern Ireland (ECNI) is responsible for enforcing the "
                                            f"{REGULATIONS} (the ‘accessibility regulations’) in Northern Ireland. If you’re not happy with how we "
                                            "respond to your complaint, ")
            append_hyperlink_run(enforcement, "contact the Equality Commission for Northern Ireland", ECNI_URL)
            enforcement.add_run(".")
        elif enf.get("customText"):
            doc.add_paragraph(enf["customText"])
        else:
            body_fallback = "[name of national enforcement body]" if tpl["preset"] == "eu-wad" else "[name of enforcement body]"
            p = doc.add_paragraph(f"If you are not satisfied with our response, you can escalate your complaint to {enf.get('bodyName') or body_fallback}")
            if enf.get("linkUrl"):
                p.add_run(" ")
                append_hyperlink_run(p, enf.get("linkLabel") or enf.get("bodyName") or enf["linkUrl"], enf["linkUrl"])
            p.add_run(".")

    doc.add_heading(heading_of("technical", f"Technical information about this {sub}’s accessibility"), level=2)
    if tpl["wording"].get("commitment"):
        doc.add_paragraph(tpl["wording"]["commitment"])
    elif tpl["is_uk_psbar"]:
        doc.add_paragraph(f"{organisation_name or '[Name of organisation]'} is committed to making its {sub} accessible, in accordance with the {REGULATIONS}.")
    elif tpl["preset"] == "eu-wad":
        doc.add_paragraph(f"{organisation_name or '[Name of organisation]'} is committed to making its {sub} accessible, in accordance with {EU_DIRECTIVE} and EN 301 549.")
    elif tpl["preset"] == "us-ada":
        doc.add_paragraph(f"{organisation_name or '[Name of organisation]'} is committed to ensuring digital accessibility for people with disabilities in line with WCAG 2.2 Level AA, the Americans with Disabilities Act (ADA) and Section 508.")
    else:
        doc.add_paragraph(f"{organisation_name or '[Name of organisation]'} is committed to making this {sub} accessible to everyone.")

    doc.add_heading(heading_of("compliance", "Compliance status"), level=3)
    doc.add_paragraph(f"The {sub} has been tested against the Web Content Accessibility Guidelines (WCAG) 2.2 AA standard.")
    doc.add_paragraph(compliance_sentence(status, statement.get("reasonKind"), sub))

    if status != "fully":
        doc.add_heading(heading_of("nonAccessible", "Non-accessible content"), level=2)
        doc.add_paragraph("The content listed below is non-accessible for the following reasons.")
        people_content("nonAccessible")
        doc.add_heading(heading_of("nonCompliance", "Non-compliance with the accessibility regulations" if tpl["is_uk_psbar"] else "Non-compliance with the accessibility standard"), level=3)
        groups = statement_issues(derived)
        if not groups:
            doc.add_paragraph("[List each accessibility problem, and the WCAG success criterion it fails.]")
        write_bullets(doc, [(group["description"],
                             [wcag_criterion_link(entry, tpl["criterion_form"]) for entry in group["criteria"]])
                            for group in groups])
        people_content("nonCompliance")
        if tpl["sections"]["disproportionateBurden"]:
            none = claim_answer(statement, "burdenClaimed", "disproportionateBurden") == "no"
            if not none or tpl["when_none"]["disproportionateBurden"] != "omit":
                doc.add_heading(heading_of("disproportionateBurden", "Disproportionate burden"), level=3)
                if none:
                    doc.add_paragraph("We are not currently claiming that any accessibility problems would be a disproportionate burden to fix.")
                else:
                    write_burden(doc, statement, derived)
        people_content("disproportionateBurden")
        if tpl["sections"]["outOfScope"]:
            answer = claim_answer(statement, "outOfScopeClaimed", "outOfScope")
            when_none = tpl["when_none"]["outOfScope"]
            # The auditor's own note about users' content prints under this
            # heading, so the heading stays for as long as there is one.
            if answer != "no" or when_none != "omit" or paragraphs_of(statement.get("userContent")):
                doc.add_heading(heading_of("outOfScope", "Content that’s not within the scope of the accessibility regulations"), level=3)
                write_out_of_scope(doc, statement, answer, when_none)
        people_content("outOfScope")

    if tpl["sections"]["improvements"]:
        doc.add_heading(heading_of("improvements", "What we’re doing to improve accessibility"), level=2)
        doc.add_paragraph(filled(statement.get("improvements"),
                                 "[Describe how and when you plan to improve accessibility, or link to your roadmap.]"))
        for paragraph in paragraphs_of(statement.get("assurance")):
            doc.add_paragraph(paragraph)
    people_content("improvements")

    if tpl["sections"]["preparation"]:
        doc.add_heading(heading_of("preparation", "Preparation of this accessibility statement"), level=2)
        doc.add_paragraph(f"This statement was prepared on "
                          f"{display_date(statement.get('preparedDate'), '[date when it was first published]')}. "
                          f"It was last reviewed on "
                          f"{display_date(statement.get('reviewedDate'), '[date when it was last reviewed]')}.")
        doc.add_paragraph(f"This {sub} was last tested on "
                          f"{display_date(statement.get('lastTestedDate'), '[date]')} "
                          "against the WCAG 2.2 AA standard.")
        doc.add_paragraph(f"The test was carried out by "
                          f"{filled(statement.get('testedBy'), '[add name of organisation that carried out test, or indicate that you did your own testing]')}.")
        # How the website was tested follows who tested it, inside this section.
        for paragraph in paragraphs_of(statement.get("methodology")):
            doc.add_paragraph(paragraph)
    people_content("preparation")

    # Adapted sections carried in statementData: custom sections and standing links.
    custom_sections = [
        {"heading": str(s.get("heading") or "").strip(), "body": str(s.get("body") or "").strip()}
        for s in (derived.get("customSections") or [])
        if isinstance(s, dict) and str(s.get("heading") or "").strip() and str(s.get("body") or "").strip()
    ]
    standard_links = [
        {"label": str(l.get("label") or "").strip(), "url": str(l.get("url") or "").strip()}
        for l in (derived.get("standardLinks") or [])
        if isinstance(l, dict) and str(l.get("label") or "").strip() and re.match(r"^https?://\S+$", str(l.get("url") or "").strip())
    ]
    for sec in custom_sections:
        doc.add_heading(sec["heading"], level=2)
        for paragraph in paragraphs_of(sec["body"]):
            doc.add_paragraph(paragraph)
    if standard_links:
        doc.add_heading(heading_of("standardLinks", STANDARD_LINKS_HEADING), level=2)
        for link in standard_links:
            append_hyperlink_run(doc.add_paragraph(style="List Bullet"), link["label"], link["url"])

    changelog = object_items(derived.get("changelog"))
    if tpl["sections"]["changelog"] and changelog:
        doc.add_heading(heading_of("changelog", "Changes to this statement"), level=2)
        for entry in reversed(changelog):
            doc.add_heading(display_date(entry.get("date"), "[date of this review]"), level=3)
            for sentence in changelog_entry_sentences(entry):
                doc.add_paragraph(sentence)

    core = doc.core_properties
    core.title = f"Accessibility statement for {document_name}"
    core.author = organisation_name
    core.language = tpl["language"]
    core.comments = ""
    return doc


def statement_output_path(input_path, requested, site_name):
    if requested:
        return Path(requested)
    safe = re.sub(r'[<>:"/\\|?*\x00-\x1F]+', "", f"Accessibility statement {site_name}")
    safe = re.sub(r"\s+", " ", safe).strip() or "Accessibility statement"
    out_dir = Path(__file__).resolve().parent / "generated-reports"
    out_dir.mkdir(parents=True, exist_ok=True)
    return out_dir / f"{safe}.docx"


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    if sys.argv[1] in ("-h", "--help"):
        print(__doc__)
        return 0
    input_path = Path(sys.argv[1])
    if not input_path.is_file():
        print(f"Audit export not found: {input_path}", file=sys.stderr)
        return 1
    try:
        with open(input_path, encoding="utf-8-sig") as handle:
            data = json.load(handle)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, RecursionError) as error:
        print(f"The audit export {input_path} could not be read: {error}", file=sys.stderr)
        return 1
    if not isinstance(data, dict):
        print(f"The audit export {input_path} could not be read: expected a JSON object.", file=sys.stderr)
        return 1
    if data.get("statementData") is None:
        print("This export has no statementData. Export the audit again from a current Auditpad Workbench, "
              "then re-run this command.", file=sys.stderr)
        return 2
    pd = mapping(data.get("projectDetails"))
    statement = mapping(data.get("statement"))
    site_name = filled(statement.get("siteName") or pd.get("project-title"), "website")
    try:
        doc = build_statement_document(data)
    except StatementDataMismatch as error:
        print(error, file=sys.stderr)
        return 2
    out_path = statement_output_path(input_path, sys.argv[2] if len(sys.argv) > 2 else None, site_name)
    doc.save(out_path)
    print(f"Wrote {out_path}")
    print("Review the bracketed placeholders before sharing the statement.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
