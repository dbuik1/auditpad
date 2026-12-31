#!/usr/bin/env python3
"""Generate the WCAG 2.2 Word report from a tool JSON export.

Reproduces the full template and populates beneath each heading from the
auditor's notes: answers under the report format's own headings, automated
errors listed by testing tool with affected pages and WCAG references, and
areas to follow up from the structured follow-up items, each with its page
reference.

The shipped report format groups its detailed findings into the twelve test
areas. Further formats load from a private overlay (see
report_content_contract.overlay_root). The audit chooses one, and
`--report-kit` overrides it for a single run.

Usage:
    pip install docxtpl
    python generate_report.py "Project title Accessibility Evaluation Report dd.mm.yyyy.json" [generated-reports/report.docx]
    python generate_report.py audit-export.json --report-kit twelve-area
"""
import sys, os, json, base64, tempfile, datetime, re, zipfile
from xml.etree import ElementTree
from docxtpl import DocxTemplate, RichText
from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.shared import Mm, Pt, Twips
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph
from copy import deepcopy
from report_content_contract import REPORT_CONTENT_CONTRACT, KIT_ID_PATTERN, load_kit_module, overlay_kit_records
import report_environment

TEMPLATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'report_template_tagged.docx')
# The Report Kit's declared version, held once in report-kit-version.json
# beside this file so the Node command lines, this reference and the
# packager cannot disagree.
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'report-kit-version.json'), encoding='utf-8') as _version_file:
    REPORT_KIT_VERSION = json.load(_version_file)['version']
FONT, SIZE = 'Arial', Pt(12)
_tmp = []

REPORT_COPY = {
    'template_validation_failed': 'Report generation stopped because the template structure is incomplete.',
    'template_validation_action': 'Restore the listed template structure and run the generator again.',
    'report_not_written': 'No report was written.',
    'missing_placeholder': 'Missing required template field: {name}.',
    'missing_marker': 'Missing required report marker: {name}.',
    'duplicate_marker': 'The report marker {name} appears {count} times; it must appear once.',
    'missing_heading': 'Missing required {style} heading: {name}.',
    'duplicate_heading': 'The required {style} heading {name} appears {count} times; it must appear once.',
    'missing_context_heading': 'Missing required {style} heading {name} under {parent}.',
    'duplicate_context_heading': 'The required {style} heading {name} appears {count} times under {parent}; it must appear once.',
    'heading_order': 'The heading {first} must appear before {second}.',
    'marker_location': 'The report marker {marker} must appear between {first} and {second}.',
    'marker_location_after': 'The report marker {marker} must appear after {heading}.',
    'missing_insertion_boundary': 'No following heading was found after {name}; report content cannot be placed safely.',
    'image_missing': 'The image data is empty or is not a supported data URL.',
    'image_decode_failed': 'The image data could not be decoded.',
    'image_unsupported': 'The image format {format} could not be converted. Install Pillow to include this image.',
    'image_insert_failed': 'The image could not be inserted: {error}.',
    'image_alt_manual': 'Screenshot evidence for {context}',
    'image_alt_automated': 'Automated screenshot evidence: {context}',
    'image_alt_before_customisation': 'Screenshot before background colour customisation',
    'image_alt_browser_customisation': '{browser} browser customisation screenshot',
    'manifest_written': 'Generation manifest: {path}',
    'manifest_failed': 'The report was written, but its generation manifest could not be saved: {error}',
    'validation_manifest_failed': 'Template validation details could not be saved: {error}',
    'image_summary': 'Images: {inserted} inserted, {skipped} skipped, {failed} failed.',
    'readiness_summary': 'Report readiness: {status}.',
    'readiness_status_draft': 'Draft',
    'readiness_status_review-ready': 'Ready for report review',
    'readiness_status_publication-ready': 'Ready for publication',
    'review_appendix_heading': 'Appendix: unresolved Scanner manual checks',
    'review_appendix_intro': 'The following manual checks suggested by the Scanner remain unresolved and need consideration alongside this report.',
    'review_appendix_rule': 'Rule: {rule}.',
    'review_appendix_page': 'Page: {page}.',
    'review_appendix_state': 'Page state: {state}.',
    'review_appendix_item': 'Scanner manual check {number}',
    'other_findings_heading': 'Other findings',
    'area_not_answered': '[to be completed \u2013 no check in this area has been answered yet]',
    'assistive_tech_missing': '[to be completed \u2013 name the assistive technology tested]',
    # Worded as report-document.js REPORT_TEXT.baselineAssistiveTech and
    # baselineEnvironment, which the browser prints for the same test
    # environment; tests/python/smoke_report_document_sync.py holds the two
    # equal.
    'baseline_assistive_tech': 'Assistive technology: {at}',
    'baseline_label_browsers': 'Browsers',
    'baseline_label_at': 'Assistive technology',
    'baseline_label_tools': 'Automated tools',
    'baseline_label_devices': 'Mobile devices',
    'baseline_with': 'with',
    'baseline_emulated_in': 'emulated in',
    'baseline_emulated': 'emulated',
    'baseline_ios': 'iOS',
    'baseline_android': 'Android',
    'check_criterion': 'WCAG {criteria}',
    'finding_criterion': 'Criterion failed: {criteria}',
    'finding_criteria': 'Criteria failed: {criteria}',
    'finding_criterion_settled': 'Related criterion: {criteria}',
    'finding_criteria_settled': 'Related criteria: {criteria}',
    'finding_no_criterion': 'No WCAG criterion: this check is recommended practice beyond WCAG.',
    'finding_recommendation': 'What to change: {recommendation}',
    'mixed_finding_source': 'From automated testing and auditor observation.',
    'finding_found_on': 'Found on {count} of {total} sampled pages: {pages}',
    'finding_found_sitewide': 'Found site-wide',
    'browser_breadth_some': 'Findings name the browsers where the fault was seen, where this was recorded.',
    'not_tested_check': 'Not tested: {reason}',
    'not_tested_combination': 'Not tested {phrase}: {reason}',
    'not_tested_outcome': 'Not tested',
    'not_checked_again': 'Not checked again this year',
    'not_tested_outcome_reason': 'Reason: {reason}',
    'not_covered_outcome': 'Not covered',
    'limitations_heading': 'Testing limitations',
    'limitations_intro': 'These checks, or these browser and assistive-technology combinations, could not be tested in this audit.',
    'limitations_whole_check': 'Not tested in any combination',
    'limitations_item': '{criteria} \u2013 {question} {reason}',
    'limitations_item_unmapped': '{question} {reason}',
    'conformance_caption': 'Outcome for each WCAG 2.2 level A and AA success criterion',
    'retest_heading': 'Changes since the last audit',
    'retest_intro': 'This section compares this audit with the last audit. Each issue found then is listed as fixed, still failing or not retested, followed by the issues new in this audit.',
    'retest_intro_dated': 'This section compares this audit with the last audit, carried out in {month}. Each issue found then is listed as fixed, still failing or not retested, followed by the issues new in this audit.',
    'retest_none': 'Neither audit found an issue.',
    'retest_fixed': 'Fixed ({count})',
    'retest_still_failing': 'Still failing ({count})',
    'retest_new': 'New in this audit ({count})',
    'retest_not_retested': 'Not retested ({count})',
    'retest_not_retested_intro': 'These issues count as neither fixed nor failing until their checks are tested again.',
    'retest_item_pages': '{title} – {pages}',
    'states_tested': 'States tested on {page}: {states}.',
    'state_tested_issue': '{state} (1 issue)',
    'state_tested_issues': '{state} ({count} issues)',
    'state_tested_clear': '{state} (no issues reported)',
    'state_tested_clear_shared': '{state} (no issues beyond those listed elsewhere for this page)',
    'states_tested_lead': 'States tested on {page}:',
    'retest_item_untested': '{title} – could not be tested',
    'retest_item_untested_reason': '{title} – could not be tested: {reason}',
    'retest_item_unanswered': '{title} – no answer yet',
    'retest_item_carried': '{title} – not checked again yet',
    'retest_item_not_in_audit': '{title} – not one of this audit’s checks',
    'unknown_report_kit': 'The report format {name} is not one of the formats this report kit ships.',
    'report_kit_choices': 'Choose one of: {choices}.',
    'error_prefix': 'ERROR: {message}',
    'generation_date_unreadable': '--generation-date could not be read as a date: {value}',
    'generation_date_format': 'Give it as YYYY-MM-DD.',
    'audit_not_found': 'Audit export not found: {path}',
    'audit_unreadable': 'The audit export {path} could not be read: {message}',
    'template_problem': '- {message}',
    'report_written': 'Wrote {path}',
    # Worded as report-docx-writer.js COPY.linkedContent, which the Node
    # generator prints for the same template;
    # tests/python/smoke_template_external_links.py holds the two equal.
    'linked_content': 'The template links to content outside the file. In Word, embed or remove the linked items, then save a copy and use that copy.',
    # Worded as report-docx-writer.js COPY.strictFormat, which the Node
    # generator prints for the same template;
    # tests/python/smoke_template_strict_format.py holds the two equal.
    'strict_format': 'The template is saved as Strict Open XML. In Word, save a copy as a Word Document (.docx), then use that copy.',
}

# The words report_environment.report_lines joins a test environment's
# entries with, in the shape of REPORT_TEXT.baselineEnvironment.
BASELINE_ENVIRONMENT_WORDS = {
    'labels': {group: REPORT_COPY[f'baseline_label_{group}'] for group in report_environment.GROUPS},
    'with': REPORT_COPY['baseline_with'],
    'emulatedIn': REPORT_COPY['baseline_emulated_in'],
    'emulated': REPORT_COPY['baseline_emulated'],
    'ios': REPORT_COPY['baseline_ios'],
    'android': REPORT_COPY['baseline_android'],
}


# The older Workbench's device choices read "iPhone (physical device)";
# the report names the device alone.
def device_text(value):
    value = value if isinstance(value, str) else ''
    return re.sub(r'\s*\(\s*physical device\s*\)', '', value, flags=re.I).strip().rstrip(',').strip()


def environment_lines(record, presentation=None):
    """The baseline's lines for a test environment table, in the report's
    words: [{'group', 'label', 'items', 'text'}], empty when the record
    lists nothing."""
    if not report_environment.has_entries(record):
        return []
    return report_environment.report_lines(record, BASELINE_ENVIRONMENT_WORDS, report_environment.join_words, device_text, presentation)


def report_error(message):
    """Print an operator-facing failure line to stderr with the shared prefix."""
    print(REPORT_COPY['error_prefix'].format(message=message), file=sys.stderr)

READINESS_CONTRACT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'report-readiness-contract.json')


def load_readiness_contract(path=READINESS_CONTRACT_PATH):
    # The canonical contract is the JSON file; report-readiness-contract.js
    # embeds a copy for the browser, and the readiness smoke asserts the
    # two stay synchronised - the same shape the content contract uses.
    with open(path, encoding='utf-8') as source:
        return json.load(source)


REPORT_READINESS_CONTRACT = load_readiness_contract()


def evaluate_report_readiness(source, contract=None):
    contract = contract or REPORT_READINESS_CONTRACT
    source = source if isinstance(source, dict) else {}
    reviews = source.get('unresolvedReviews') if isinstance(source.get('unresolvedReviews'), dict) else {}
    template = source.get('templateAnchors') if isinstance(source.get('templateAnchors'), dict) else {}
    images = source.get('imageDisclosure') if isinstance(source.get('imageDisclosure'), dict) else {}
    ai_drafts = source.get('aiDraftedUnreviewed') if isinstance(source.get('aiDraftedUnreviewed'), dict) else {}

    def count(value):
        return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else 0

    template_status = template.get('status')
    if template_status not in contract['checks']['templateAnchors']['statuses']:
        template_status = 'not-checked'
    checks = {
        'finalSummary': {'present': (source.get('finalSummary') or {}).get('present') is True},
        'unresolvedReviews': {
            'count': count(reviews.get('count')),
            'disposition': str(reviews.get('disposition') or '').strip(),
        },
        'templateAnchors': {
            'status': template_status,
            'errorCount': count(template.get('errorCount')),
        },
        'imageDisclosure': {
            'required': count(images.get('required')),
            'disclosed': count(images.get('disclosed')),
        },
        'aiDraftedUnreviewed': {'count': count(ai_drafts.get('count'))},
    }
    issues = []
    if not checks['finalSummary']['present']:
        issues.append(contract['checks']['finalSummary']['issueCode'])
    if checks['unresolvedReviews']['count'] > 0 and checks['unresolvedReviews']['disposition'] not in contract['checks']['unresolvedReviews']['dispositions']:
        issues.append(contract['checks']['unresolvedReviews']['issueCode'])
    if checks['templateAnchors']['status'] == 'failed':
        issues.append(contract['checks']['templateAnchors']['issueCode'])
    if checks['imageDisclosure']['disclosed'] < checks['imageDisclosure']['required']:
        issues.append(contract['checks']['imageDisclosure']['issueCode'])
    # Advisory codes travel beside the blocking ones and never set the status.
    advisories = []
    if checks['aiDraftedUnreviewed']['count'] > 0:
        advisories.append(contract['checks']['aiDraftedUnreviewed']['issueCode'])
    status = 'draft' if issues else ('publication-ready' if checks['templateAnchors']['status'] == 'passed' else 'review-ready')
    return {
        'schema': contract['schema'],
        'schemaVersion': contract['schemaVersion'],
        'status': status,
        'issues': issues,
        'advisories': advisories,
        'checks': checks,
    }


def offered_checklist(data):
    """The answers to the checks the audit offers. A follow-up check is on
    screen only while its parent holds its failing answer; an answer left over
    from before the parent changed stays in the export but not in the report."""
    checklist = data.get('checklist') if isinstance(data.get('checklist'), dict) else {}
    criteria = data.get('criteriaSnapshot') if isinstance(data.get('criteriaSnapshot'), dict) else {}

    def entry(qid):
        value = criteria.get(qid) if isinstance(qid, str) else None
        return value if isinstance(value, dict) else {}

    def offered(qid):
        parent = entry(qid).get('parent')
        fail_on = entry(parent).get('failOn')
        if not fail_on:
            return True
        answer = checklist.get(parent)
        return isinstance(answer, dict) and answer.get('answer') == fail_on

    return {qid: answer for qid, answer in checklist.items() if offered(qid)}


def audit_readiness_signals(data, template_validation=None):
    checklist = offered_checklist(data)
    review_items = data.get('scannerReviewItems')
    if isinstance(review_items, list):
        unresolved_count = sum(1 for item in review_items if isinstance(item, dict) and item.get('disposition') == 'unresolved')
    else:
        unresolved_count = len(data.get('scannerPointers') or []) if isinstance(data.get('scannerPointers'), list) else 0
    options = data.get('reportReadinessOptions') if isinstance(data.get('reportReadinessOptions'), dict) else {}
    criteria = data.get('criteriaSnapshot') if isinstance(data.get('criteriaSnapshot'), dict) else {}

    required_images = 0
    disclosed_images = 0
    # States that disclose a missing screenshot. `not-required` removes the
    # requirement instead; `present` without an image and `lost` (no
    # screenshot taken yet) leave it outstanding.
    disclosing_states = ('declined', 'unsupported', 'failed')

    def image_state(record):
        record = record or {}
        evidence = record.get('screenshotEvidence') if isinstance(record.get('screenshotEvidence'), dict) else {}
        return str(record.get('screenshotState') or evidence.get('state') or '').strip()

    def has_image(record):
        images = record.get('images') if isinstance(record.get('images'), list) else []
        candidates = list(images) + [record.get('image')]
        return any(isinstance(value, str) and value.startswith('data:image/') for value in candidates)

    for finding in data.get('findings') or []:
        if not isinstance(finding, dict) or finding.get('section') != 'p1-automated' or has_image(finding):
            continue
        state = image_state(finding)
        if state == 'not-required':
            continue
        required_images += 1
        if state in disclosing_states:
            disclosed_images += 1

    for question_id, answer in checklist.items():
        if not isinstance(answer, dict):
            continue
        config = criteria.get(question_id) if isinstance(criteria.get(question_id), dict) else {}
        if not config.get('screenshotRequired') or not config.get('failOn') or answer.get('answer') != config.get('failOn') or has_image(answer):
            continue
        state = image_state(answer)
        if state == 'not-required':
            continue
        required_images += 1
        if state in disclosing_states:
            disclosed_images += 1

    if isinstance(review_items, list):
        for review in review_items:
            if not isinstance(review, dict) or review.get('disposition') != 'unresolved':
                continue
            if image_state(review) not in disclosing_states:
                continue
            required_images += 1
            if str(options.get('unresolvedReviewDisposition') or '').strip() in REPORT_READINESS_CONTRACT['checks']['unresolvedReviews']['dispositions']:
                disclosed_images += 1

    template_status = 'not-checked' if template_validation is None else template_validation.get('status', 'failed')
    template_errors = [] if template_validation is None else template_validation.get('errors', [])
    return {
        'finalSummary': {'present': bool(str((checklist.get('s-summary-text') or {}).get('details') or '').strip())},
        'unresolvedReviews': {
            'count': unresolved_count,
            'disposition': str(options.get('unresolvedReviewDisposition') or '').strip(),
        },
        'templateAnchors': {
            'status': template_status,
            'errorCount': len(template_errors) if isinstance(template_errors, list) else 0,
        },
        'imageDisclosure': {'required': required_images, 'disclosed': disclosed_images},
    }


def generation_image_disclosure(signals, images_manifest):
    disclosure = dict(signals.get('imageDisclosure') or {})
    required = int(disclosure.get('required') or 0)
    disclosed = int(disclosure.get('disclosed') or 0)
    outcomes = images_manifest.get('outcomes') if isinstance(images_manifest.get('outcomes'), list) else []
    for outcome in outcomes:
        if not isinstance(outcome, dict) or outcome.get('status') not in ('skipped', 'failed'):
            continue
        required += 1
        if str(outcome.get('message') or '').strip() and str(outcome.get('source') or '').strip():
            disclosed += 1
    requested = images_manifest.get('requested') if isinstance(images_manifest.get('requested'), int) else 0
    missing_outcomes = max(0, requested - len(outcomes))
    required += missing_outcomes
    disclosure['required'] = required
    disclosure['disclosed'] = disclosed
    return disclosure

REQUIRED_TEMPLATE_FIELDS = {
    'alt_format_contacts', 'android_device', 'assistive_tech', 'browsers_sentence',
    'contact_line', 'ios_device', 'project_summary', 'project_title', 'project_url',
    'report_month', 'summary_text', 'tester_department', 'tester_name',
}
# The report's section order, from document control through to the appendices.
REQUIRED_HEADING_2 = (
    'Document control',
    'Executive summary',
    'Scope and conformance target',
    'Methodology',
    'Sample',
    'Conformance summary',
    'Automated testing findings',
    'Detailed findings',
    'Severity definitions',
    'Areas to follow up',
    'Accessibility statement inputs',
    'Appendices',
)
REQUIRED_MARKERS = ('[[CONFORMANCE]]', '[[AUTOMATED]]', '[[FOLLOWUP]]')

REPORT_MANUAL_AREAS = REPORT_CONTENT_CONTRACT['manual']['areas']
REPORT_MANUAL_PROSE = REPORT_CONTENT_CONTRACT['manual']['prose']
REPORT_BROWSER_CONTRACT = REPORT_CONTENT_CONTRACT['browser']
REPORT_AUTOMATED_CONTRACT = REPORT_CONTENT_CONTRACT['automated']
REPORT_AUTOMATED_PROSE = REPORT_AUTOMATED_CONTRACT['prose']
# Auditor-set per-finding severity. Nothing derives it; a finding without one
# renders no severity line at all.
REPORT_SEVERITY_CONTRACT = REPORT_CONTENT_CONTRACT['severity']
REPORT_SEVERITY_LABELS = {level['id']: level['label'] for level in REPORT_SEVERITY_CONTRACT['levels']}


def finding_severity_label(finding):
    """The printed term for a finding's recorded severity, or ''."""
    return REPORT_SEVERITY_LABELS.get(str((finding or {}).get('severity') or '').strip(), '')


def report_anchor_mappings(areas=REPORT_MANUAL_AREAS):
    """Split the contract's areas into the two anchor kinds the report renders.

    `areas` keys the twelve detailed-findings areas by their printed number;
    `sections` keys the report sections outside that chapter.
    """
    numbered = {}
    sections = {}
    labels = {}
    for area in areas:
        anchor = area['anchor']
        question_ids = list(area['questionIds'])
        if anchor['kind'] == 'area':
            numbered[anchor['area']] = question_ids
            labels[anchor['area']] = area['label']
        elif anchor['kind'] == 'section':
            sections[anchor['section']] = question_ids
    return numbered, sections, labels


AREA_QIDS, SECTION_QIDS, AREA_LABELS = report_anchor_mappings()

FAIL_ON_YES = {
    'q-p1-color-only',
    'q-p1-font-type',
    'q-p1-italics',
    'q-p1-capitals',
    'q-p1-underline',
    'q-p1-images-of-text',
    'q-p1-sensory-instructions',
    'q-p1-links-new-tab',
    'q-p2-context-on-focus',
    'q-p2-char-key-shortcuts',
    'q-p2-flashing',
    'q-p2-context-on-input',
}
REPORT_QIDS = set()
for _ids in AREA_QIDS.values():
    REPORT_QIDS.update(_ids)
for _ids in SECTION_QIDS.values():
    REPORT_QIDS.update(_ids)

REPORT_TOOL_RECORDS = REPORT_AUTOMATED_CONTRACT['tools']
TOOL_LINKS = {tool['label']: tool['url'] for tool in REPORT_TOOL_RECORDS}

QUESTION_HEADING_LABELS = {
    # 1. Images and non-text content
    'q-p1-alttext-exists': 'Alternative text',
    'q-p1-alttext-infographic': 'Complex images and text alternatives',
    'q-p1-images-of-text': 'Images of text',
    # 2. Colour and contrast
    'q-p1-color-only': 'Information conveyed by colour',
    'q-p1-text-contrast': 'Text contrast',
    'q-p1-non-text-contrast': 'Non-text contrast',
    'q-p2-error-contrast': 'Error message contrast',
    # 3. Text, resize, reflow and spacing
    'q-p3-resize-200': 'Text resize to 200%',
    'q-p3-text-spacing': 'Text spacing',
    'q-p3-magnification-level': 'Browser zoom to 400%',
    'q-p3-reflow': 'Reflow',
    'q-p3-os-magnifier': 'Operating system magnifier',
    'q-p3-ios-zoom': 'Magnification on iOS',
    'q-p3-android-zoom': 'Magnification on Android',
    'q-p3-orientation-ios': 'Orientation on iOS',
    'q-p3-orientation-android': 'Orientation on Android',
    # Restored by a shipped question pack; unanswered in the neutral default.
    'q-p1-fontsize': 'Font size check',
    'q-p1-font-type': 'Font type check',
    'q-p1-italics': 'Use of italics',
    'q-p1-capitals': 'Continuous capitals',
    'q-p1-underline': 'Text underlining',
    'q-p3-desktop-custom': 'Browser customisation',
    'q-p3-win-magnifier': 'Windows Magnifier',
    'q-p3-zoomtext-magnify': 'ZoomText magnification',
    'q-p3-zoomtext-colour': 'ZoomText colour schemes',
    'q-p3-ios-text': 'iOS text settings',
    'q-p3-ios-contrast': 'iOS contrast settings',
    'q-p3-android-text': 'Android text settings',
    'q-p3-android-theme': 'Android theme settings',
    # 4. Structure and relationships
    'q-p4-heading-markup': 'Heading markup',
    'q-p4-list-markup': 'List markup',
    'q-p4-table-headers': 'Table headers',
    'q-p4-landmarks': 'Landmark regions',
    'q-p1-sensory-instructions': 'Sensory characteristics',
    # 5. Keyboard access and focus
    'q-p2-keyboard-access': 'Keyboard access',
    'q-p2-keyboard-trap': 'Keyboard traps',
    'q-p2-focus-order': 'Focus order',
    'q-p2-focus-visible': 'Focus indicator',
    'q-p2-focus-not-obscured': 'Focus not obscured',
    'q-p2-context-on-focus': 'Change of context on focus',
    'q-p2-char-key-shortcuts': 'Character key shortcuts',
    'q-p2-tooltips': 'Hover and focus content',
    # 6. Links, buttons and navigation
    'q-p1-links-meaningful': 'Link wording',
    'q-p1-links-underlined': 'Link formatting',
    'q-p1-links-new-tab': 'Links opening new tabs or windows',
    'q-p1-page-title': 'Page titles',
    'q-p2-skip-link': 'Bypassing repeated navigation',
    'q-p4-descriptive-headings-labels': 'Descriptive headings and labels',
    'q-p5-multiple-ways': 'Multiple ways to find a page',
    'q-p5-consistent-navigation': 'Consistent navigation',
    'q-p5-consistent-identification': 'Consistent identification',
    'q-p5-help-section': 'Consistent help',
    # 7. Forms, labels and errors
    'q-p2-visible-labels': 'Visible labels and instructions',
    'q-p2-error-identification': 'Error identification',
    'q-p2-error-location': 'Error location',
    'q-p2-error-suggestions': 'Correction suggestions',
    'q-p2-error-presentation': 'Error presentation',
    'q-p2-status-messages': 'Status messages',
    'q-p2-context-on-input': 'Change of context on input',
    'q-p2-error-prevention': 'Error prevention',
    'q-p2-redundant-entry': 'Redundant entry',
    'q-p2-input-purpose': 'Identifying input purpose',
    'q-p2-auth': 'Accessible authentication',
    'q-p2-spellcheck': 'Free text boxes',
    # 8. Assistive technology and semantics
    'q-p4-jaws-read-all': 'Page reading',
    'q-p4-jaws-logical-order': 'Reading order',
    'q-p4-jaws-recognise-elements': 'Control names and roles',
    'q-p4-jaws-tooltips': 'Tooltip announcements',
    'q-p4-jaws-headings': 'Headings',
    'q-p4-jaws-links': 'Link names',
    'q-p4-label-in-name': 'Label in name',
    'q-p4-name-role-value': 'Name, role and value',
    'q-p3-tts-ios': 'Screen reader on iOS',
    'q-p3-tts-android': 'Screen reader on Android',
    'q-p4-dragon-navigation': 'Voice navigation',
    'q-p4-dragon-activate-links': 'Activating links by voice',
    'q-p4-dragon-dictation': 'Dictation into fields',
    'q-p4-texthelp-read-aloud': 'Reading support: read aloud',
    'q-p4-texthelp-hover': 'Reading support: hover',
    'q-p4-texthelp-spellcheck': 'Reading support: spellchecker',
    'q-p4-texthelp-mask': 'Reading support: screen mask',
    # 9. Pointer, touch and motion
    'q-p2-pointer-gestures': 'Pointer gestures',
    'q-p2-pointer-cancellation': 'Pointer cancellation',
    'q-p2-target-size': 'Target size',
    'q-p2-drag': 'Dragging movements',
    'q-p3-motion-actuation': 'Motion actuation',
    # 10. Time, movement and flashing
    'q-p2-time-limits': 'Time limits',
    'q-p2-moving-content': 'Moving, blinking or scrolling content',
    'q-p2-flashing': 'Flashing content',
    'q-p5-audio-control': 'Audio control',
    # 11. Media and documents
    'q-p5-captions': 'Captions',
    'q-p5-captions-live': 'Live captions',
    'q-p5-audio-description': 'Audio description',
    'q-p5-transcript': 'Transcripts',
    'q-p5-pdf-accessible': 'Document accessibility',
    'q-p5-doc-title': 'Document titles',
    'q-p5-doc-language': 'Document language',
    'q-p5-doc-structure': 'Document structure',
    'q-p5-doc-tables': 'Document tables',
    'q-p5-doc-form-fields': 'Document form fields',
    # 12. Language
    'q-p5-page-language': 'Page language',
    'q-p5-language-parts': 'Language of parts',
    # Accessibility statement inputs
    'q-p5-accessibility-statement': 'Accessibility statement',
    'q-p5-statement-up-to-date': 'Statement currency',
}


# ---- Report kits ----------------------------------------------------------
# A report kit is one Word report format: its content contract, its tracked
# templates, and the rules for validating and filling that shape. The
# twelve-area kit below is the default and is built from the constants above,
# so choosing nothing runs exactly the code and data the report has always
# run. Any other format is an overlay kit: its folder carries its own
# contract, templates and module, and nothing about it is named here.
#
# Kits share the report's browser records, automated-tool records, manual
# field order and manual prose: those are one contract for every format, and a
# kit whose contract disagrees is refused when it loads rather than producing a
# report built from two different rule sets.

REPORT_KITS_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'report-kits.json')

SHARED_CONTRACT_BLOCKS = ('browser', 'automated')


class ReportKitError(Exception):
    """A kit could not be loaded or was not one of the shipped formats."""


DEFAULT_SCOPE_INTRO = {
    'match': 'This report sets out the accessibility evaluation of the',
    'withAddress': 'This report sets out the accessibility evaluation of the {title} {target} at this address:',
    'withoutAddress': 'This report sets out the accessibility evaluation of the {title} {target}.',
}
DEFAULT_ALT_FORMAT_PREFIX = 'To ask for this report in another format'


class ReportKit:
    def __init__(self, kit_id, label, contract_schema_version, contract, template,
                 required_template_fields, required_heading_2, required_markers,
                 heading_order_pairs, marker_bounds, manual_heading,
                 question_heading_labels, fail_on_yes, report_qids,
                 validate_body, build_anchors, customisation_placement,
                 scope_intro=None, alt_format_prefix=None):
        self.id = kit_id
        self.label = label
        self.contract_schema_version = contract_schema_version
        self.contract = contract
        self.template = template
        self.required_template_fields = required_template_fields
        self.required_heading_2 = required_heading_2
        self.required_markers = required_markers
        self.heading_order_pairs = heading_order_pairs
        self.marker_bounds = marker_bounds
        self.manual_heading = manual_heading
        self.question_heading_labels = question_heading_labels
        self.fail_on_yes = fail_on_yes
        self.report_qids = report_qids
        self.validate_body = validate_body
        self.build_anchors = build_anchors
        # 'anchor': the browser-customisation check owns its whole report
        # anchor, as the numbered sections give it one. 'inline': it renders
        # among the other answers under its area heading.
        self.customisation_placement = customisation_placement
        # How the template's scope paragraph is found and rewritten with the
        # project title: the opening that identifies it, then the lead-in
        # printed before the project's web address and the sentence printed
        # when there is none. Each lead-in takes {title} and {target}.
        self.scope_intro = dict(DEFAULT_SCOPE_INTRO, **(scope_intro or {}))
        # The opening of the template's alternative-format paragraph, which
        # the report prints in bold.
        self.alt_format_prefix = alt_format_prefix or DEFAULT_ALT_FORMAT_PREFIX


def _twelve_area_validate_body(records, heading_indexes, add_error, copy):
    # The twelve detailed-findings areas are Heading 3s numbered "N. Label";
    # nothing else in the report opens a Heading 3 with a number, so the walk
    # needs no enclosing-section state.
    area_records = {}
    for record in records:
        if record['style'] != 'Heading 3':
            continue
        match = re.match(r'(\d+)\.', record['text'])
        if match:
            area_records.setdefault(int(match.group(1)), []).append(record)

    for area in sorted(AREA_QIDS):
        found = area_records.get(area, [])
        label = AREA_LABELS.get(area, f'{area}.')
        if not found:
            add_error(
                'missing-area-heading',
                copy['missing_heading'].format(style='Heading 3', name=label),
                f'Heading 3 area {area}',
            )
        elif len(found) != 1:
            add_error(
                'duplicate-area-heading',
                copy['duplicate_heading'].format(style='Heading 3', name=label, count=len(found)),
                f'Heading 3 area {area}',
            )
        elif not any(index > found[0]['index'] for index in heading_indexes):
            add_error(
                'missing-insertion-boundary',
                copy['missing_insertion_boundary'].format(name=label),
                f'Heading 3 area {area}',
            )
    return {'requiredAreas': sorted(AREA_QIDS)}


def _twelve_area_build_anchors(paragraphs, next_heading_after):
    # The twelve numbered Heading 3 areas under Detailed findings, plus the
    # report sections that host a check of their own.
    anchors = []
    for index, paragraph in enumerate(paragraphs):
        style, text = paragraph.style.name, paragraph.text.strip()
        if style == 'Heading 3':
            match = re.match(r'(\d+)\.', text)
            area = int(match.group(1)) if match else None
            if area in AREA_QIDS:
                anchors.append((next_heading_after(index), AREA_QIDS[area]))
        elif style == 'Heading 2' and text == 'Accessibility statement inputs':
            qids = SECTION_QIDS.get('accessibility-statement-inputs')
            if qids:
                anchors.append((next_heading_after(index), qids))
    return anchors


def _build_twelve_area_kit(record):
    return ReportKit(
        kit_id=record['id'],
        label=record['label'],
        contract_schema_version=record['contractSchemaVersion'],
        contract=REPORT_CONTENT_CONTRACT,
        template=TEMPLATE,
        required_template_fields=REQUIRED_TEMPLATE_FIELDS,
        required_heading_2=REQUIRED_HEADING_2,
        required_markers=REQUIRED_MARKERS,
        heading_order_pairs=tuple(zip(REQUIRED_HEADING_2, REQUIRED_HEADING_2[1:])),
        marker_bounds=(
            ('[[CONFORMANCE]]', 'Conformance summary', 'Automated testing findings'),
            ('[[AUTOMATED]]', 'Automated testing findings', 'Detailed findings'),
        ),
        manual_heading='Detailed findings',
        question_heading_labels=QUESTION_HEADING_LABELS,
        fail_on_yes=FAIL_ON_YES,
        report_qids=REPORT_QIDS,
        validate_body=_twelve_area_validate_body,
        build_anchors=_twelve_area_build_anchors,
        customisation_placement='inline',
    )


# The formats this generator builds from its own code. Any further format
# comes from an overlay kit, whose module supplies its own builder, so no
# format beyond these is named here.
KIT_BUILDERS = {
    'twelve-area': _build_twelve_area_kit,
}


def _kit_files(record, base_dir, origin):
    files = record.get('files')
    if not isinstance(files, list) or not files or not all(isinstance(name, str) and name for name in files):
        raise ReportKitError(f"{origin} lists no files for the report format {record.get('id')}.")
    for name in files:
        if os.path.isabs(name) or '..' in name.replace('\\', '/').split('/'):
            raise ReportKitError(f'{origin} lists a file outside its own folder: {name}.')
        if not os.path.isfile(os.path.join(base_dir, name)):
            raise ReportKitError(f'{origin} lists a file that is not there: {name}.')
    return files


def _build_overlay_kit(record):
    module = load_kit_module(record)
    builder = getattr(module, 'build_report_kit', None)
    if not callable(builder):
        raise ReportKitError(f"The report format {record['id']} module defines no build_report_kit(record, ReportKit).")
    kit = builder(record, ReportKit)
    if not isinstance(kit, ReportKit) or kit.id != record['id']:
        raise ReportKitError(f"The report format {record['id']} module did not build the format its record names.")
    return kit


def load_report_kits(path=REPORT_KITS_PATH, overlay_records=None):
    """The available formats: the registry beside the generator, then any
    overlay kits. A built-in format the registry does not list is not
    offered, so a registry can ship fewer formats than this code builds."""
    with open(path, encoding='utf-8') as source:
        registry = json.load(source)
    if registry.get('schema') != 'fettle-report-kits' or registry.get('schemaVersion') != 1:
        raise ReportKitError(f'{path} is not a version 1 fettle-report-kits registry.')
    records = registry.get('kits')
    if not isinstance(records, list) or not records:
        raise ReportKitError(f'{path} lists no report formats.')
    registry_dir = os.path.dirname(os.path.abspath(path))
    kits = {}
    kit_files = {}
    for record in records:
        kit_id = record.get('id')
        if kit_id not in KIT_BUILDERS:
            raise ReportKitError(f'{path} names a report format this generator cannot build: {kit_id}.')
        if kit_id in kits:
            raise ReportKitError(f'{path} lists the report format {kit_id} more than once.')
        kit_files[kit_id] = (_kit_files(record, registry_dir, path), registry_dir)
        kits[kit_id] = KIT_BUILDERS[kit_id](record)
    default_kit = registry.get('defaultKit')
    if default_kit not in kits:
        raise ReportKitError(f'{path} names a default report format that is not listed: {default_kit}.')
    for record in overlay_kit_records() if overlay_records is None else overlay_records:
        kit_id = record.get('id')
        origin = os.path.join(record.get('directory', ''), 'kit.json')
        if not isinstance(kit_id, str) or not re.fullmatch(KIT_ID_PATTERN, kit_id):
            raise ReportKitError(f'{origin} needs a lower-case kebab-case report format id.')
        if kit_id in kits:
            raise ReportKitError(f'{origin} repeats the report format {kit_id}, which is already available.')
        kit_files[kit_id] = (_kit_files(record, record['directory'], origin), record['directory'])
        kits[kit_id] = _build_overlay_kit(record)
    for kit in kits.values():
        files, base_dir = kit_files[kit.id]
        template = os.path.relpath(os.path.abspath(kit.template), base_dir).replace(os.sep, '/')
        if template not in files:
            raise ReportKitError(f'The {kit.id} report format does not list its own template, {template}, among its files.')
    for kit in kits.values():
        for block in SHARED_CONTRACT_BLOCKS:
            if kit.contract[block] != REPORT_CONTENT_CONTRACT[block]:
                raise ReportKitError(f'The {kit.id} report format contract disagrees with the shared {block} contract.')
        if kit.contract['manual']['fieldOrder'] != REPORT_CONTENT_CONTRACT['manual']['fieldOrder']:
            raise ReportKitError(f'The {kit.id} report format contract disagrees with the shared manual field order.')
        if kit.contract['manual']['prose'] != REPORT_CONTENT_CONTRACT['manual']['prose']:
            raise ReportKitError(f'The {kit.id} report format contract disagrees with the shared manual prose.')
        # A format prints per-finding severity when its own contract carries
        # a severity block matching the shipped levels, field order and prose.
        if 'severity' in kit.contract:
            sev = kit.contract['severity']
            for field in ('levels', 'findingFieldOrder', 'prose'):
                if sev.get(field) != REPORT_SEVERITY_CONTRACT.get(field):
                    raise ReportKitError(f'The {kit.id} report format contract disagrees with the shared severity {field}.')
    return kits, default_kit


REPORT_KITS, DEFAULT_REPORT_KIT_ID = load_report_kits()


def report_kit(kit_id=None):
    """The named format, or the default when nothing names one."""
    name = str(kit_id or '').strip() or DEFAULT_REPORT_KIT_ID
    if name not in REPORT_KITS:
        raise ReportKitError(
            REPORT_COPY['unknown_report_kit'].format(name=name)
            + ' '
            + REPORT_COPY['report_kit_choices'].format(choices=', '.join(REPORT_KITS))
        )
    return REPORT_KITS[name]


def audit_report_kit_id(data):
    """The format an audit asks for, from its preferences."""
    preferences = data.get('preferences') if isinstance(data.get('preferences'), dict) else {}
    return str(preferences.get('reportKit') or '').strip()


# The fourth answer, and the browser and assistive-technology combinations
# a tested check could not be tested in. These mirror the Workbench's
# WorkbenchUtils helpers, so the Word report and the in-app preview print
# the same lines from the same record.
NOT_TESTED_ANSWER = 'untested'


def _clean_words(value):
    return re.sub(r'\s+', ' ', str(value or '')).strip()


_STATE_LINE_CONTROLS = re.compile('[\t\n\v\f\r\u0085]')
_STATE_UNPRINTABLE = re.compile('[\u0000-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]')


def state_text(value):
    """A page state's label as the report prints it. Only a string counts.
    Control characters cannot go into a Word file and bidirectional
    formatting characters would reorder the text around the label, so both
    are removed; line and tab controls read as a space."""
    if not isinstance(value, str):
        return ''
    return _STATE_UNPRINTABLE.sub('', _STATE_LINE_CONTROLS.sub(' ', value)).strip()


def not_tested_reason(ans):
    return _clean_words((ans or {}).get('untestedReason'))


def combination_gaps(ans):
    by_key = {}
    items = (ans or {}).get('untestedCombinations')
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        browser = _clean_words(item.get('browser'))
        assistive_tech = _clean_words(item.get('assistiveTech'))
        reason = _clean_words(item.get('reason'))
        if not browser or not reason:
            continue
        key = (browser.lower(), assistive_tech.lower())
        by_key.pop(key, None)
        by_key[key] = {'browser': browser, 'assistiveTech': assistive_tech, 'reason': reason}
    return list(by_key.values())


def combination_label(gap):
    if gap.get('assistiveTech'):
        return f"{gap['assistiveTech']} and {gap['browser']}"
    return f"{gap['browser']}, without assistive technology"


def combination_phrase(gap):
    if gap.get('assistiveTech'):
        return f"with {gap['assistiveTech']} and {gap['browser']}"
    return f"in {gap['browser']}"


def fallback_fail_on(qid, kit=None):
    """Fallback for older exports that pre-date criteriaSnapshot.failOn."""
    kit = kit or REPORT_KITS[DEFAULT_REPORT_KIT_ID]
    if qid in kit.fail_on_yes:
        return 'yes'
    return 'no' if qid in kit.report_qids else ''


def safe_filename_stem(value, fallback='report'):
    stem = str(value or '').strip() or fallback
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1F]+', '', stem)
    stem = re.sub(r'\s+', ' ', stem).strip()
    return stem or fallback


# Assistive technology the report can name when the audit's own list is
# empty, in the order the baseline prints them: the question bank's list of
# the assistive technologies Auditpad offers, which the shipped contract
# carries. A tested answer to an assistive-technology check names the tool
# its check is for, and any of these names its notes mention.
ASSISTIVE_TECH_NAMES = tuple(REPORT_CONTENT_CONTRACT['assistiveTechnologies'])
ASSISTIVE_TECH_IMPLIED = (
    ('q-p3-tts-ios', 'VoiceOver'),
    ('q-p3-tts-android', 'TalkBack'),
    ('q-p4-dragon-', 'Dragon'),
    ('q-p4-texthelp-', 'Read&Write'),
)


def assistive_tech_from_answers(checklist):
    """Tools named by tested assistive-technology answers, in baseline order."""
    found = set()

    def text_of(value):
        if isinstance(value, str):
            return [value]
        if isinstance(value, list):
            return [text for item in value for text in text_of(item)]
        if isinstance(value, dict):
            return [text for item in value.values() for text in text_of(item)]
        return []

    for qid, answer in (checklist if isinstance(checklist, dict) else {}).items():
        if not (qid.startswith('q-p4-') or qid.startswith('q-p3-tts-')):
            continue
        if not isinstance(answer, dict) or answer.get('answer') not in ('yes', 'no'):
            continue
        for prefix, name in ASSISTIVE_TECH_IMPLIED:
            if qid.startswith(prefix):
                found.add(name)
        text = ' '.join(text_of(answer))
        for name in ASSISTIVE_TECH_NAMES:
            if re.search(r'(^|[^A-Za-z])' + re.escape(name) + r'(?![A-Za-z])', text):
                found.add(name)
    return [name for name in ASSISTIVE_TECH_NAMES if name in found]


AUDIT_KEYS = ('audit-date', 'auditDate', 'testing-date', 'testingDate')
PUBLICATION_KEYS = ('publication-date', 'publicationDate', 'report-date', 'reportDate')


def report_filename_date(data, report_dates):
    # The publication date for the file name, as (date, month_only): the month
    # alone when the audit records only a month or the organisation asks for
    # one, so the name gives no day the audit does not hold.
    issued = report_dates_in_force(data)['issued']
    month_only = len(issued['value']) == 7 if issued['value'] else issued['show'] == 'month'
    return datetime.date.fromisoformat(report_dates['publicationDate']), month_only


def report_filename_stem(project_title=None, date=None, month_only=False):
    # The filename date is the modelled publication date when the caller has
    # one, so regenerating an unchanged audit on a later day keeps the same
    # name; today is only the no-model fallback.
    date = date or datetime.date.today()
    return f"{safe_filename_stem(project_title, 'report')} Accessibility Evaluation Report {date.strftime('%B %Y' if month_only else '%d.%m.%Y')}"


# --- Explicit, sanitised, reproducible document dates and metadata ----------
#
# The day the generator runs is not the audit's chronology. A report can be
# generated weeks after testing and published later still, and a single date
# would leave a reader unable to tell which one they are looking at. Three
# dates are modelled separately, each with a stated source so the manifest
# can show where it came from.

def parse_report_date(value):
    """Accept an ISO date, an ISO timestamp, or an epoch milliseconds number."""
    if value in (None, ''):
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        try:
            return datetime.datetime.utcfromtimestamp(float(value) / 1000.0).date()
        except (OverflowError, OSError, ValueError):
            return None
    text = str(value).strip()
    if not text:
        return None
    # '%Y-%m' is the Workbench's month-granularity form value (owner
    # decision, July 2026) and resolves to the first of the month.
    for pattern in ('%Y-%m-%d', '%Y-%m-%dT%H:%M:%S', '%Y-%m-%dT%H:%M:%S.%f', '%Y-%m', '%d/%m/%Y', '%d.%m.%Y'):
        try:
            return datetime.datetime.strptime(text[:26] if '%f' in pattern else text[:len('2026-07-27T00:00:00')], pattern).date()
        except ValueError:
            continue
    try:
        return datetime.date.fromisoformat(text[:10])
    except ValueError:
        return None


def first_present(mapping, *keys):
    for key in keys:
        if isinstance(mapping, dict) and mapping.get(key) not in (None, ''):
            return mapping.get(key), key
    return None, None


def recorded_date(raw):
    """A stored date as YYYY-MM or YYYY-MM-DD, whichever it was given as."""
    date = parse_report_date(raw)
    if date is None:
        return ''
    month_only = re.fullmatch(r'\d{4}-(1[0-2]|0?[1-9])', str(raw).strip())
    return date.isoformat()[:7] if month_only else date.isoformat()


def date_text(value):
    """'2026-06' reads 'June 2026'; '2026-06-09' reads '9 June 2026'."""
    if not value:
        return ''
    date = datetime.date.fromisoformat(value if len(value) == 10 else f'{value}-01')
    month = date.strftime('%B %Y')
    return f'{date.day} {month}' if len(value) == 10 else month


def date_span_text(start, finish):
    if not start or start == finish:
        return date_text(finish)
    if not finish:
        return f'from {date_text(start)}'
    first, last = date_text(start).split(' '), date_text(finish).split(' ')
    if len(first) == len(last) == 3 and first[2] == last[2]:
        first = first[:1] if first[1] == last[1] else first[:2]
    return f"{' '.join(first)} to {' '.join(last)}"


def report_dates_in_force(data):
    """The report dates an audit records, held to the organisation's setting.

    The rules are workbench-utils.js's reportDatesInForce: a date without a
    setting keeps the precision it was recorded with, and no setting adds a
    day to a month.
    """
    details = data.get('projectDetails') or {}
    settings = (data.get('contentProfile') or {}).get('reportDates') or {}
    testing, issued = settings.get('testing') or {}, settings.get('issued') or {}

    def held(raw, setting):
        value = recorded_date(raw)
        if setting.get('show') == 'none':
            return ''
        return value[:7] if setting.get('show') == 'month' else value

    finish = held(first_present(details, *AUDIT_KEYS)[0], testing)
    start = '' if testing.get('show') in ('day', 'month') else held(details.get('audit-start-date'), testing)
    if finish and start[:len(finish)] > finish:
        start = ''
    value = held(first_present(details, *PUBLICATION_KEYS)[0], issued)
    return {
        'testing': {'show': testing.get('show', ''), 'text': date_span_text(start, finish)},
        'issued': {'show': issued.get('show', ''), 'value': value, 'text': date_text(value)},
    }


def resolve_report_dates(data, generation_override=None):
    """Model the audit, generation and publication dates explicitly.

    `generation_override` makes output reproducible: given the same input and
    the same override, the generated package is identical. Without it the
    generation date is today, and the manifest records that it was defaulted.
    """
    project_details = data.get('projectDetails', {}) or {}

    generation_source = 'override'
    generation_date = parse_report_date(generation_override)
    if generation_date is None:
        generation_date = datetime.date.today()
        generation_source = 'generation-time-default'

    raw_audit, audit_key = first_present(
        project_details, *AUDIT_KEYS)
    audit_date = parse_report_date(raw_audit)
    audit_source = f'projectDetails.{audit_key}' if audit_date else 'unset'
    if audit_date is None:
        # Fall back to when the audit was last saved, then to generation time.
        audit_date = parse_report_date(data.get('lastModified') or data.get('updatedAt'))
        audit_source = 'audit-last-modified' if audit_date else 'unset'
    if audit_date is None:
        audit_date = generation_date
        audit_source = 'generation-date-fallback'

    in_force = report_dates_in_force(data)
    testing, issued = in_force['testing'], in_force['issued']
    raw_publication, publication_key = (None, None) if issued['show'] == 'none' else first_present(
        project_details, *PUBLICATION_KEYS)
    publication_date = parse_report_date(raw_publication)
    publication_source = f'projectDetails.{publication_key}' if publication_date else 'unset'
    if publication_date is None:
        publication_date = generation_date
        publication_source = 'generation-date-fallback'

    def issued_or(show_day):
        if issued['show'] == 'none':
            return ''
        published = publication_date.isoformat()
        return issued['text'] or date_text(published if show_day else published[:7])

    return {
        'auditDate': audit_date.isoformat(),
        'auditDateSource': audit_source,
        'generationDate': generation_date.isoformat(),
        'generationDateSource': generation_source,
        'publicationDate': publication_date.isoformat(),
        'publicationDateSource': publication_source,
        # The report's own month line describes when testing happened, not
        # when the file was produced.
        'reportMonth': audit_date.strftime('%B %Y'),
        # What the report prints, as precisely as the audit records it.
        'testingText': '' if testing['show'] == 'none' else testing['text'],
        'issuedText': issued_or(issued['show'] == 'day'),
        'issuedDateText': issued_or(issued['show'] != 'month'),
    }


# --- Browser provenance in report output ------------------------------------
#
# The evidence model preserves which Scanner run, browser and engine produced
# each finding. The report names that context only where results differ: a
# finding present in every browser tested is the normal case and saying so on
# each line is noise. A finding seen in some browsers and not others is
# genuinely different information, and it is exactly what a reader cannot
# reconstruct from the report otherwise.

def browser_report_label(name):
    key = str(name or '').strip().lower()
    record = next((item for item in REPORT_BROWSER_CONTRACT['aliases'] if key in item['aliases']), None)
    return record['reportLabel'] if record else str(name or '').strip()


def dicts(value):
    return [entry for entry in value if isinstance(entry, dict)] if isinstance(value, list) else []


def provenance_runs(record):
    """The scan a provenance record describes, then every scan listed in it.
    An export can hold a list that leaves out the record's own scan."""
    runs, waiting = [], [record]
    while waiting:
        run = waiting.pop()
        runs.append(run)
        waiting.extend(reversed(dicts(run.get('runs'))))
    return runs


def sortable_time(value):
    """A UTC time as the Workbench writes it, or a date alone, spelt so that
    times sort as text. Any other date reads as missing. sortableTime in
    workbench-utils.js and sortable_time in generate_statement.py are the
    same rule."""
    match = isinstance(value, str) and re.fullmatch(
        r'([0-9]{4}-[0-9]{2}-[0-9]{2})(?:T([0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,3}))?Z)?', value)
    if not match:
        return ''
    time = f"{match[1]}T{match[2] or '00:00:00'}"
    try:
        datetime.datetime.strptime(time, '%Y-%m-%dT%H:%M:%S')
    except ValueError:
        return ''
    return f"{time}.{(match[3] or '').ljust(3, '0')}"


def finding_sources(finding):
    """How the Scanner says each source of a finding was found. It names a way
    only for a problem the auditor recorded there, and '' is a scan's own."""
    provenance = finding.get('scannerProvenance')
    if not isinstance(provenance, dict):
        return []
    sources = []
    for run in provenance_runs(provenance):
        listed = run.get('sourceFindings')
        for entry in listed if isinstance(listed, list) else []:
            source = entry.get('source') if isinstance(entry, dict) else None
            sources.append('' if source is None else source)
    return sources


def mixed_finding_sources(finding):
    if finding.get('mixedSources') is True:
        return True
    sources = finding_sources(finding)
    return '' in sources and any(source != '' for source in sources)


def tool_reported(finding):
    return (finding.get('section') == 'p1-automated'
            and not mixed_finding_sources(finding)
            and all(source == '' for source in finding_sources(finding)))


def wholly_scanned(finding):
    """Whether scans reported every problem a scanned finding describes. An
    import and a merge record the answer, so without a record it is no.
    workbench-utils.js whollyScanned is the same rule."""
    return (finding.get('includesUnscanned') is False and finding.get('scannerProvenance') not in (None, False, 0, '')
            and all(source == '' for source in finding_sources(finding)))


def finding_browser_names(finding):
    """Distinct browser labels a finding was actually observed in."""
    provenance = finding.get('scannerProvenance')
    if not isinstance(provenance, dict):
        return []
    names = []
    for run in provenance_runs(provenance):
        browser = run.get('browser')
        if not isinstance(browser, dict):
            continue
        label = browser_report_label(browser.get('name'))
        if label and label not in names:
            names.append(label)
    return names


def join_report_words(items):
    items = [str(item).strip() for item in items if str(item).strip()]
    if not items:
        return ''
    if len(items) == 1:
        return items[0]
    return ', '.join(items[:-1]) + ' and ' + items[-1]


TITLE_LIMIT = 120
TITLE_ABBREVIATIONS = ('etc.', 'vs.', 'cf.', 'st.', 'dr.', 'mr.', 'mrs.', 'ms.', 'prof.', 'no.', 'nos.', 'approx.', 'fig.', 'ref.', 'ca.', 'al.', 'inc.', 'ltd.', 'co.')
JS_SPACE = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'
JS_WHITESPACE = re.compile(fr'[{JS_SPACE}]+')
XML_UNPRINTABLE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]')


def finding_text(value):
    if value is None or value is False:
        return ''
    if value is True:
        return 'true'
    return str(value)


def ends_sentence(token, following):
    if not re.search(r'[.!?]["\'\u2019\u201d)\]]*$', token):
        return False
    word = re.sub(r'["\'\u2019\u201d)\]]+$', '', re.sub(r'^[("\'\u2018\u201c\[]+', '', token)).lower()
    if not word.endswith('.'):
        return True
    if re.search(r'\d\.$', word) and re.match(r'[a-z]', following):
        return False
    return word not in TITLE_ABBREVIATIONS and not re.fullmatch(r'(?:[a-z]{1,2}\.){2,}', word)


def issue_title(text, fallback=''):
    """A description's first sentence, cut at TITLE_LIMIT characters, as
    issueTitle in workbench-utils.js gives it."""
    tokens = re.findall(fr'[^{JS_SPACE}]+', str(text or ''))
    taken = []
    for at, token in enumerate(tokens):
        taken.append(token)
        if ends_sentence(token, tokens[at + 1] if at + 1 < len(tokens) else ''):
            break
    title = ' '.join(taken) or fallback.strip(JS_SPACE)
    if len(title) <= TITLE_LIMIT:
        return title
    room = TITLE_LIMIT - 3
    cut = title[:room]
    if title[room] not in JS_SPACE:
        cut = re.sub(fr'[{JS_SPACE}]+[^{JS_SPACE}]*$', '', cut)
    return cut.rstrip(JS_SPACE + ',;:\u2013\u2014-') + '...'


def finding_browser_context(finding, tested_labels, scanned_in):
    """Concise browser note, or empty when the results do not differ.

    `scanned_in(label, finding)` says whether the Scanner's run records show
    it ran in that browser wherever the finding is; without a record the
    finding's absence there says nothing, so the browser is not named.
    Empty is returned when the finding covers every tested browser, when no
    provenance was recorded at all, or when only one browser was tested - in
    each of those cases the note would add length without adding information.
    """
    tested = [label for label in tested_labels if label]
    if len(tested) < 2:
        return ''
    observed = [label for label in finding_browser_names(finding) if label in tested]
    if not observed:
        return ''
    missing = [label for label in tested if label not in observed and scanned_in(label, finding)]
    if not missing:
        return ''
    return REPORT_BROWSER_CONTRACT['prose']['provenanceDiffered'].format(
        observed=join_report_words(observed),
        missing=join_report_words(missing),
    )


def apply_core_properties(doc, project_title, dates, organisation=''):
    """Rebuild the output's core properties instead of inheriting them.

    Inherited properties carry the template author, company and revision
    history into every generated report. Each field is set deliberately, and
    the ones that would otherwise leak an individual are cleared.
    """
    props = doc.core_properties
    clean_title = re.sub(r'\s+', ' ', str(project_title or '')).strip()
    title = f"{clean_title} accessibility evaluation report" if clean_title else 'Accessibility evaluation report'
    # Core properties are capped at 255 characters by the OOXML schema.
    props.title = title[:255]
    props.subject = 'WCAG 2.2 AA accessibility audit'
    props.category = 'Accessibility audit report'
    props.comments = ''
    props.keywords = 'accessibility, WCAG 2.2, audit'
    props.author = organisation or 'Accessibility audit team'
    props.last_modified_by = organisation or 'Accessibility audit team'
    props.content_status = ''
    props.identifier = ''
    props.version = ''
    props.revision = 1

    generation = datetime.date.fromisoformat(dates['generationDate'])
    published = datetime.date.fromisoformat(dates['publicationDate'])
    # Fixed midnight times keep repeat runs byte-comparable.
    props.created = datetime.datetime(generation.year, generation.month, generation.day)
    props.modified = datetime.datetime(published.year, published.month, published.day)
    return {
        'title': props.title,
        'subject': props.subject,
        'author': props.author,
        'category': props.category,
        'created': props.created.isoformat(),
        'modified': props.modified.isoformat(),
        'revision': props.revision,
    }


def resolve_output_path(input_path, requested=None, project_title=None, filename_date=None, month_only=False):
    if requested:
        out_path = requested
        if os.path.isdir(out_path) or not os.path.splitext(out_path)[1]:
            out_path = os.path.join(out_path, report_filename_stem(project_title, filename_date, month_only) + '.docx')
    else:
        out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'generated-reports')
        out_path = os.path.join(out_dir, report_filename_stem(project_title, filename_date, month_only) + '.docx')
    parent = os.path.dirname(os.path.abspath(out_path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    return out_path


def data_url_to_file(u):
    """Decode a data-URL image to a temp file python-docx can embed.

    python-docx embeds JPEG/PNG/GIF/BMP/TIFF natively. Anything else
    (WebP is the realistic case) is converted to PNG through Pillow when
    Pillow is installed; without Pillow the image is skipped rather than
    written under a wrong extension and left to fail inside add_picture.
    """
    if not u or not u.startswith('data:image/') or ',' not in u:
        return None, 'skipped', REPORT_COPY['image_missing']
    try:
        h, b = u.split(',', 1)
        raw = base64.b64decode(b, validate=True)
        if 'jpeg' in h or 'jpg' in h:
            ext = 'jpg'
        elif 'png' in h:
            ext = 'png'
        elif 'gif' in h:
            ext = 'gif'
        elif 'bmp' in h:
            ext = 'bmp'
        elif 'tiff' in h:
            ext = 'tiff'
        else:
            # Not a python-docx-native format - convert via Pillow if we can.
            try:
                import io
                from PIL import Image
                converted = io.BytesIO()
                Image.open(io.BytesIO(raw)).convert('RGB').save(converted, 'PNG')
                raw = converted.getvalue()
                ext = 'png'
            except Exception:
                image_format = h.split(';')[0].replace('data:', '')
                return None, 'skipped', REPORT_COPY['image_unsupported'].format(format=image_format)
        fd, path = tempfile.mkstemp(suffix='.' + ext)
        with os.fdopen(fd, 'wb') as f:
            f.write(raw)
        _tmp.append(path)
        return path, 'ready', ''
    except Exception:
        return None, 'failed', REPORT_COPY['image_decode_failed']


def image_display_width_mm(path, max_width_mm):
    """Return a screenshot's natural display width, capped at the layout width.

    Pixels are rendered at 96 dots per inch, so a small cropped capture stays
    small instead of being stretched to the cap, while a full-window capture
    is limited to the report's layout width. Captures from high-density
    displays store device pixels and render proportionally larger, still
    within the cap. Without Pillow every image takes the cap.
    """
    try:
        from PIL import Image
        with Image.open(path) as image:
            pixel_width = image.width
    except Exception:
        return max_width_mm
    if not pixel_width:
        return max_width_mm
    return min(pixel_width * 25.4 / 96.0, max_width_mm)


def style_or(doc, name, fb='List Paragraph'):
    try:
        _ = doc.styles[name]; return name
    except KeyError:
        return fb


class ReportTemplateValidationError(Exception):
    def __init__(self, validation):
        super().__init__(REPORT_COPY['template_validation_failed'])
        self.validation = validation


def paragraph_text(paragraph):
    return ''.join(node.text or '' for node in paragraph._p.xpath('.//w:t')).strip()


def template_field_names(template_path):
    with zipfile.ZipFile(template_path) as package:
        xml = package.read('word/document.xml').decode('utf-8')
    visible = re.sub(r'<[^>]+>', '', xml)
    return set(re.findall(r'\{\{\s*(?:r\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\}\}', visible))


# Any relationships part in the package, at any depth and in any case: Word
# matches part names without regard to case.
RELS_PART = re.compile(r'(^|/)_rels/[^/]*\.rels$', re.IGNORECASE)
# The relationship a settings part names its attached template with.
ATTACHED_TEMPLATE_TYPE = re.compile(r'/attachedTemplate$', re.IGNORECASE)
HYPERLINK_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'


def template_links_outside(template_path):
    """Whether the template links to content outside the file.

    Any relationship other than a hyperlink or an attached template with an
    external target counts: a linked picture, object, frame, subdocument or
    data source, which Word fetches when the report opens. The Node writer
    (report-docx-writer.js) refuses the same templates. A relationships part
    that cannot be parsed is skipped: python-docx has already failed on any
    it reads, and it writes none it did not read.
    """
    with zipfile.ZipFile(template_path) as package:
        for name in package.namelist():
            if name.endswith('/') or not RELS_PART.search(name):
                continue
            try:
                root = ElementTree.fromstring(package.read(name))
            except ElementTree.ParseError:
                continue
            for rel in root.iter():
                if rel.tag.rsplit('}', 1)[-1] != 'Relationship':
                    continue
                rel_type = rel.get('Type') or ''
                if ATTACHED_TEMPLATE_TYPE.search(rel_type):
                    continue
                if (rel.get('TargetMode') or '').strip().lower() == 'external' and rel_type != HYPERLINK_TYPE:
                    return True
    return False


# The relationship a package saved as Strict Open XML (ISO/IEC 29500 Strict)
# names its main document with, and the namespace of its WordprocessingML
# elements: the strict vocabulary alone.
STRICT_MAIN_DOCUMENT_TYPE = re.compile(r'/ooxml/officeDocument/relationships/officeDocument$', re.IGNORECASE)
STRICT_WORDPROCESSING_NS = re.compile(r'/ooxml/wordprocessingml/main$')
MAIN_DOCUMENT_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument'


def template_is_strict(template_path):
    """Whether the template is saved as Strict Open XML (ISO/IEC 29500 Strict).

    It is when its package relationships name the main document with the
    strict type, or when the main document's root element is in the strict
    WordprocessingML namespace. python-docx reads the transitional
    vocabulary only and cannot open such a package, so this reads the
    package itself, and only as far as the main document's root element.
    The Node writer (report-docx-writer.js) refuses the same templates. A
    package or part that cannot be read is left for python-docx to report.
    """
    try:
        with zipfile.ZipFile(template_path) as package:
            names = set(package.namelist())
            main = 'word/document.xml'
            if '_rels/.rels' in names:
                for rel in ElementTree.fromstring(package.read('_rels/.rels')).iter():
                    if rel.tag.rsplit('}', 1)[-1] != 'Relationship':
                        continue
                    rel_type = rel.get('Type') or ''
                    if STRICT_MAIN_DOCUMENT_TYPE.search(rel_type):
                        return True
                    if rel_type == MAIN_DOCUMENT_TYPE and rel.get('Target'):
                        main = rel.get('Target').lstrip('/')
            if main not in names:
                return False
            with package.open(main) as part:
                for _event, element in ElementTree.iterparse(part, events=('start',)):
                    namespace = element.tag[1:].split('}', 1)[0] if element.tag.startswith('{') else ''
                    return bool(STRICT_WORDPROCESSING_NS.search(namespace))
    except (OSError, zipfile.BadZipFile, ElementTree.ParseError):
        return False
    return False


def leave_out_attached_templates(doc):
    """Take the template's link to an attached template out of the report.

    Each attached-template relationship goes, with the w:attachedTemplate
    element that points at it and the w:linkStyles setting that updates the
    document's styles from that template whenever it opens, so the report
    keeps the styles it was written with. python-docx writes no
    relationships part that is left empty. The Node writer
    (report-docx-writer.js) leaves out the same. Returns how many
    relationships went.
    """
    package = doc.part.package
    removed = 0
    for source in [package, *package.iter_parts()]:
        rels = source.rels
        attached = [rId for rId, rel in rels.items() if ATTACHED_TEMPLATE_TYPE.search(rel.reltype or '')]
        if not attached:
            continue
        for rId in attached:
            del rels[rId]
            rels.related_parts.pop(rId, None)
        removed += len(attached)
        element = getattr(source, '_element', None)
        if element is None:
            continue
        for setting in list(element.iter(qn('w:attachedTemplate'), qn('w:linkStyles'))):
            setting.getparent().remove(setting)
    return removed


def validate_template_structure(template_path, kit=None):
    kit = kit or REPORT_KITS[DEFAULT_REPORT_KIT_ID]
    doc = Document(template_path)
    records = []
    for index, paragraph in enumerate(doc.paragraphs):
        records.append({
            'index': index,
            'style': paragraph.style.name,
            'text': paragraph_text(paragraph),
        })

    errors = []

    def add_error(code, message, anchor):
        errors.append({'code': code, 'anchor': anchor, 'message': message})

    fields = template_field_names(template_path)
    for name in sorted(kit.required_template_fields - fields):
        add_error(
            'missing-template-field',
            REPORT_COPY['missing_placeholder'].format(name=name),
            '{{ ' + name + ' }}',
        )

    for marker in kit.required_markers:
        count = sum(record['text'] == marker for record in records)
        if count == 0:
            add_error('missing-marker', REPORT_COPY['missing_marker'].format(name=marker), marker)
        elif count != 1:
            add_error(
                'duplicate-marker',
                REPORT_COPY['duplicate_marker'].format(name=marker, count=count),
                marker,
            )

    heading_1_count = sum(record['style'] == 'Heading 1' for record in records)
    if heading_1_count == 0:
        add_error(
            'missing-heading',
            REPORT_COPY['missing_heading'].format(style='Heading 1', name='report title'),
            'Heading 1: report title',
        )
    elif heading_1_count != 1:
        add_error(
            'duplicate-heading',
            REPORT_COPY['duplicate_heading'].format(style='Heading 1', name='report title', count=heading_1_count),
            'Heading 1: report title',
        )

    for text in kit.required_heading_2:
        count = sum(record['style'] == 'Heading 2' and record['text'] == text for record in records)
        if count == 0:
            add_error(
                'missing-heading',
                REPORT_COPY['missing_heading'].format(style='Heading 2', name=text),
                f'Heading 2: {text}',
            )
        elif count != 1:
            add_error(
                'duplicate-heading',
                REPORT_COPY['duplicate_heading'].format(style='Heading 2', name=text, count=count),
                f'Heading 2: {text}',
            )

    heading_indexes = [record['index'] for record in records if record['style'] in ('Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5')]

    # The headings that carry the auditor's answers are the kit's own shape.
    body_summary = kit.validate_body(records, heading_indexes, add_error, REPORT_COPY)

    def unique_index(style, text):
        indexes = [record['index'] for record in records if record['style'] == style and record['text'] == text]
        return indexes[0] if len(indexes) == 1 else None

    for first, second in kit.heading_order_pairs:
        first_index = unique_index('Heading 2', first)
        second_index = unique_index('Heading 2', second)
        if first_index is not None and second_index is not None and first_index >= second_index:
            add_error(
                'heading-order',
                REPORT_COPY['heading_order'].format(first=first, second=second),
                f'{first} -> {second}',
            )

    for marker, first, second in kit.marker_bounds:
        first_index = unique_index('Heading 2', first)
        second_index = unique_index('Heading 2', second)
        marker_indexes = [record['index'] for record in records if record['text'] == marker]
        if first_index is None or second_index is None or len(marker_indexes) != 1:
            continue
        if not first_index < marker_indexes[0] < second_index:
            add_error(
                'marker-location',
                REPORT_COPY['marker_location'].format(marker=marker, first=first, second=second),
                marker,
            )

    followup_heading_index = unique_index('Heading 2', 'Areas to follow up')
    followup_marker_indexes = [record['index'] for record in records if record['text'] == '[[FOLLOWUP]]']
    if followup_heading_index is not None and len(followup_marker_indexes) == 1:
        if followup_marker_indexes[0] <= followup_heading_index:
            add_error(
                'marker-location',
                REPORT_COPY['marker_location_after'].format(marker='[[FOLLOWUP]]', heading='Areas to follow up'),
                '[[FOLLOWUP]]',
            )

    validation = {
        'status': 'failed' if errors else 'passed',
        'kit': kit.id,
        'template': os.path.abspath(template_path),
        'requiredTemplateFields': sorted(kit.required_template_fields),
        'requiredMarkers': list(kit.required_markers),
        **body_summary,
        'errors': errors,
    }
    if errors:
        raise ReportTemplateValidationError(validation)
    return validation


IMAGE_DESCRIPTION_LIMIT = 240


def concise_image_description(*candidates, fallback, limit=IMAGE_DESCRIPTION_LIMIT):
    text = next((re.sub(r'\s+', ' ', str(candidate)).strip() for candidate in candidates if str(candidate or '').strip()), '')
    if not text:
        text = fallback
    if len(text) > limit:
        text = text[:limit - 3].rsplit(' ', 1)[0].rstrip(' ,;:-') + '...'
    return text


def names_state(text, label):
    """Whether a text already names a state: the state's words as whole
    words, in any letter case."""
    return re.search(r'(?<!\w)' + re.escape(label.lower()) + r'(?!\w)', str(text).lower()) is not None


def state_image_description(*candidates, fallback, state):
    """A screenshot's alternative text. A screenshot taken in a page state
    shows that state, so the text names the state as its own sentence unless
    the description already does. The state sentence counts towards the
    length limit: the description is shortened to make room, never the state
    name, and a state name too long to share the limit stands alone."""
    full = concise_image_description(*candidates, fallback=fallback)
    label = state_text(state)
    if not label or names_state(full, label):
        return full
    room = IMAGE_DESCRIPTION_LIMIT - len(label) - 2
    if room < 4:
        return label
    description = concise_image_description(*candidates, fallback=fallback, limit=room)
    return f"{description}{'' if re.search(r'[.!?]$', description) else '.'} {label}"


# The sentence a Scanner export may carry beside a screenshot to say which page
# view was on. It is imported text, so it is reduced to one line of plain text of
# bounded length before the report writes it; a non-string is no label.
MAX_IMAGE_VIEW_CHARS = 450


def clean_image_view(value):
    if not isinstance(value, str):
        return ''
    return re.sub(r'\s+', ' ', value).strip()[:MAX_IMAGE_VIEW_CHARS].strip()


def finding_screenshot_view(finding, first_image):
    """A finding's label describes its first stored screenshot and nothing
    else: it is returned only while `first_image` (the first screenshot the
    report reads from the finding) is that stored first image. A scalar
    `image` that differs from it would be read ahead of it, so the label is
    withheld."""
    view = clean_image_view(finding.get('screenshotView'))
    if not view:
        return ''
    stored = finding.get('images') if isinstance(finding.get('images'), list) else []
    first = stored[0].strip() if stored and isinstance(stored[0], str) else ''
    scalar = finding.get('image').strip() if isinstance(finding.get('image'), str) else ''
    if scalar and scalar != first:
        return ''
    return view if first and first == first_image else ''


# How many of a picture's last characters name it, as in workbench-utils.js.
PICTURE_KEY_CHARS = 4096


def picture_key(image):
    """Names one picture among a finding's own, by its length and its last
    characters. workbench-utils.js pictureKey is the same rule."""
    text = str(image if image is not None else '').strip()
    value = 0x811C9DC5
    for character in text[-PICTURE_KEY_CHARS:]:
        value = ((value ^ ord(character)) * 0x01000193) & 0xFFFFFFFF
    return f'{len(text)}-{value:08x}'


def finding_picture_words(finding, image, is_first):
    """The caption and page view of one of a finding's pictures. A picture
    the finding names has only the words beside its name; the words the
    finding itself holds describe a first picture it doesn't name.
    workbench-utils.js findingPictureWords is the same rule."""
    def clean(value):
        return value.strip() if isinstance(value, str) else ''
    listed = dicts(finding.get('pictureWords'))
    key = picture_key(image) if listed else ''
    entry = next((item for item in listed if item.get('picture') == key), None)
    if entry is not None:
        return clean(entry.get('caption')), clean_image_view(entry.get('view'))
    if not is_first:
        return '', ''
    return clean(finding.get('screenshotCaption')), finding_screenshot_view(finding, image)


def alt_with_image_view(alt, view):
    """The label as its own sentence after an image's alternative text, with
    one full stop between the two and none doubled."""
    label = clean_image_view(view)
    if not label:
        return alt
    text = str(alt if alt is not None else '').strip()
    if not text:
        return label
    return f"{text}{'' if re.search(r'[.!?]$', text) else '.'} {label}"


def summary_text_for_template(details):
    """Turn the auditor's blank-line paragraph breaks into Word paragraphs.

    docxtpl renders '\\n' as a soft line break inside one paragraph and '\\a' as
    a new paragraph carrying the same paragraph properties. A run of blank
    lines is the auditor's paragraph break, so it becomes '\\a'; a single
    newline stays a soft break.
    """
    text = str(details or '').strip()
    if not text:
        return '[to be completed]'
    return re.sub(r'\n\s*\n+', '\a', text.replace('\r\n', '\n').replace('\r', '\n'))


def report_manifest_path(output_path):
    stem, _ = os.path.splitext(output_path)
    return stem + '.generation-manifest.json'


def write_generation_manifest(path, manifest):
    manifest_parent = os.path.dirname(os.path.abspath(path))
    fd, temporary_manifest = tempfile.mkstemp(prefix='.generation-manifest-', suffix='.json', dir=manifest_parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as manifest_file:
            json.dump(manifest, manifest_file, ensure_ascii=False, indent=2)
            manifest_file.write('\n')
        os.replace(temporary_manifest, path)
    except Exception:
        try:
            os.remove(temporary_manifest)
        except OSError:
            pass
        raise


def _cleanup_temp_images():
    while _tmp:
        path = _tmp.pop()
        try:
            os.remove(path)
        except OSError:
            pass


def _run_main():
    # --generation-date pins the generation and publication dates so the same
    # input reproduces the same document; without it the generator falls back
    # to today and says so in the manifest.
    argv = list(sys.argv[1:])
    generation_override = None
    kit_override = None
    positional = []
    index = 0
    while index < len(argv):
        argument = argv[index]
        if argument in ('-h', '--help'):
            print(__doc__)
            return 0
        if argument == '--generation-date' and index + 1 < len(argv):
            generation_override = argv[index + 1]
            index += 2
            continue
        if argument.startswith('--generation-date='):
            generation_override = argument.split('=', 1)[1]
            index += 1
            continue
        # --report-kit picks the report format for this run, ahead of the one
        # the audit asks for.
        if argument == '--report-kit' and index + 1 < len(argv):
            kit_override = argv[index + 1]
            index += 2
            continue
        if argument.startswith('--report-kit='):
            kit_override = argument.split('=', 1)[1]
            index += 1
            continue
        positional.append(argument)
        index += 1

    if not positional:
        print(__doc__); sys.exit(1)
    if generation_override is not None and parse_report_date(generation_override) is None:
        report_error(REPORT_COPY['generation_date_unreadable'].format(value=generation_override))
        print(REPORT_COPY['generation_date_format'], file=sys.stderr)
        return 2

    input_path = positional[0]
    try:
        with open(input_path, encoding='utf-8-sig') as f:
            data = json.load(f)
    except FileNotFoundError:
        report_error(REPORT_COPY['audit_not_found'].format(path=input_path))
        return 1
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, RecursionError) as error:
        report_error(REPORT_COPY['audit_unreadable'].format(path=input_path, message=error))
        return 1

    # The report format: the command line first, then the audit's own choice,
    # then the default. An unknown name stops the run rather than quietly
    # producing the wrong report shape.
    try:
        kit = report_kit(kit_override or audit_report_kit_id(data))
    except ReportKitError as error:
        report_error(str(error))
        print(REPORT_COPY['report_not_written'], file=sys.stderr)
        return 2

    pd = data.get('projectDetails', {})
    report_dates = resolve_report_dates(data, generation_override)
    filename_date, month_only = report_filename_date(data, report_dates)
    out_path = resolve_output_path(
        input_path,
        positional[1] if len(positional) > 1 else None,
        pd.get('project-title'),
        filename_date=filename_date,
        month_only=month_only,
    )

    # A template saved as Strict Open XML is refused, as the Node generator
    # refuses it, before python-docx opens it.
    if template_is_strict(kit.template):
        report_error(REPORT_COPY['strict_format'])
        print(REPORT_COPY['report_not_written'], file=sys.stderr)
        return 1

    try:
        template_validation = validate_template_structure(kit.template, kit)
    except ReportTemplateValidationError as error:
        readiness = evaluate_report_readiness(audit_readiness_signals(data, error.validation))
        failure_manifest = {
            'schemaVersion': 1,
            'status': 'failed',
            'input': os.path.abspath(input_path),
            'output': os.path.abspath(out_path),
            'templateValidation': error.validation,
            'readiness': readiness,
            'images': {
                'requested': 0,
                'inserted': 0,
                'skipped': 0,
                'failed': 0,
                'outcomes': [],
            },
        }
        failure_manifest_path = report_manifest_path(out_path)
        try:
            write_generation_manifest(failure_manifest_path, failure_manifest)
        except Exception as manifest_error:
            print(REPORT_COPY['validation_manifest_failed'].format(error=str(manifest_error) or manifest_error.__class__.__name__), file=sys.stderr)
        report_error(REPORT_COPY['template_validation_failed'])
        for problem in error.validation['errors']:
            print(REPORT_COPY['template_problem'].format(message=problem['message']), file=sys.stderr)
        print(REPORT_COPY['template_validation_action'], file=sys.stderr)
        print(REPORT_COPY['report_not_written'], file=sys.stderr)
        print(json.dumps(failure_manifest, ensure_ascii=False, indent=2), file=sys.stderr)
        if os.path.exists(failure_manifest_path):
            print(REPORT_COPY['manifest_written'].format(path=failure_manifest_path), file=sys.stderr)
        return 2

    # A template that links to content outside the file is refused, as the
    # Node generator refuses it, before anything is written.
    if template_links_outside(kit.template):
        report_error(REPORT_COPY['linked_content'])
        print(REPORT_COPY['report_not_written'], file=sys.stderr)
        return 1

    checklist = offered_checklist(data)

    # The checklist also keeps answers to questions the report format does
    # not hold: a pack's own checks, and checks the format leaves out. Those
    # answers travel with the audit but print nowhere in the report.
    def reported_answers():
        return [(qid, ans) for qid, ans in checklist.items() if qid in kit.report_qids]

    findings = data.get('findings', [])
    sample_pages = data.get('samplePages', [])
    follow_up_items = data.get('followUpItems', []) or []
    criteria_snapshot = data.get('criteriaSnapshot', {}) or {}
    preferences = data.get('preferences', {}) or {}
    presentation = (data.get('contentProfile') or {}).get('reportPresentation') or {}
    report_text_style = preferences.get('reportTextStyle') if preferences.get('reportTextStyle') in ('structured', 'prose') else 'prose'
    sample_page_ids = [p.get('id') for p in sample_pages if p.get('id')]

    generation_manifest = {
        'schemaVersion': 1,
        'status': 'in-progress',
        'input': os.path.abspath(input_path),
        'output': os.path.abspath(out_path),
        'dates': report_dates,
        'templateValidation': template_validation,
        'readiness': evaluate_report_readiness(audit_readiness_signals(data, template_validation)),
        'images': {
            'requested': 0,
            'inserted': 0,
            'skipped': 0,
            'failed': 0,
            'outcomes': [],
        },
    }

    tpl = DocxTemplate(kit.template)
    BULLET = style_or(Document(kit.template), 'List Paragraph')

    def clean_device(v):
        return device_text((v or '').strip()) or 'mobile device'

    def assistive_tech_baseline():
        """The assistive technology this audit's findings are reported against."""
        names = []
        for value in pd.get('assistiveTech') or []:
            name = re.sub(r'\s+', ' ', str(value or '')).strip()
            if name and name not in names:
                names.append(name)
        if not names:
            names = assistive_tech_from_answers({qid: answer for qid, answer in checklist.items()
                                                 if not copied_answer(qid, answer)})
        if not names:
            return REPORT_COPY['assistive_tech_missing']
        if len(names) == 1:
            return names[0]
        return ', '.join(names[:-1]) + ' and ' + names[-1]

    def browser_display_name(browser):
        key = str(browser).strip().lower()
        record = next((item for item in REPORT_BROWSER_CONTRACT['aliases'] if key in item['aliases']), None)
        if record:
            return record['reportLabel']
        return str(browser).strip()

    bv = pd.get('browserVersions', {})
    parts = []
    for browser in pd.get('browsers') or []:
        label = browser_display_name(browser)
        version = report_environment.report_version(bv.get(browser), presentation.get('browserVersions'))
        parts.append(f'{label} ({version})' if version else label)

    tested_browsers = pd.get('browsers', []) or []
    tested_browser_labels = [browser_report_label(b) for b in tested_browsers]

    def join_words(items):
        items = [str(x).strip() for x in items if str(x).strip()]
        if not items:
            return ''
        if len(items) == 1:
            return items[0]
        return ', '.join(items[:-1]) + ' and ' + items[-1]

    def report_tester_names():
        names = [pd.get('tester-name', '')]
        if pd.get('secondTesterEnabled') is True:
            names.append(pd.get('secondTesterName', ''))
        return join_words(names)

    def report_tester_departments():
        departments = [pd.get('tester-department', '')]
        if pd.get('secondTesterEnabled') is True:
            if pd.get('secondTesterSameDepartment') is False:
                departments.append(pd.get('secondTesterDepartment', ''))
            else:
                departments.append(pd.get('tester-department', ''))
        seen = []
        for department in departments:
            clean = str(department or '').strip()
            if clean and clean not in seen:
                seen.append(clean)
        return join_words(seen)

    def browser_phrase(ans):
        issues = ans.get('browserIssues') or []
        selected = [b for b in tested_browsers if b in issues]
        extra = [b for b in issues if b not in selected]
        if not selected and not extra:
            return ''
        if tested_browsers and len(selected) == len(tested_browsers) and not extra:
            return REPORT_BROWSER_CONTRACT['prose']['allObserved']
        return REPORT_BROWSER_CONTRACT['prose']['selectedObserved'].format(browsers=join_words(selected + extra))

    retest = data.get('retest') if isinstance(data.get('retest'), dict) else {}
    copied_answers = retest.get('copiedAnswers')
    rechecked = retest.get('recheckedIssues')
    rechecked_checks = rechecked.get('checks') if isinstance(rechecked, dict) else None
    baseline = retest.get('baseIssues')
    baseline_checks = {record.get('questionId'): record for record in dicts(baseline.get('checks'))
                       if isinstance(record.get('questionId'), str)} if isinstance(baseline, dict) else {}

    def copied_answer(qid, ans):
        if not isinstance(ans, dict) or not ans.get('answer') or not isinstance(copied_answers, list) or qid not in copied_answers:
            return False
        if isinstance(rechecked_checks, list) and qid in rechecked_checks:
            return False
        last = baseline_checks.get(qid)
        if not last:
            return True
        observed = _clean_words(ans.get('observed'))
        if isinstance(last.get('observed'), str) and observed and observed != _clean_words(last['observed']):
            return False
        pages = ans.get('pages') if isinstance(ans.get('pages'), list) else []
        before = last.get('markedPages', last.get('pageIds')) or []
        base_sample = retest.get('baseSamplePageIds')
        if 'site-wide' in (last.get('pageIds') or []):
            if not isinstance(base_sample, list):
                return True
            covered = set(before + base_sample)
        else:
            covered = set(before)
        if 'site-wide' in pages:
            pages = [] if 'site-wide' in before else [page.get('id') for page in sample_pages]
        return not any(page not in covered for page in pages)

    comparison = data.get('retestIssueComparison')
    carried_findings = {str(entry.get('id')) for entry in dicts(comparison.get('notRetested'))
                        if entry.get('kind') == 'finding' and entry.get('state') == 'carried'} if isinstance(comparison, dict) else set()

    def carried_finding(finding):
        return isinstance(copied_answers, list) and str(finding.get('id')) in carried_findings

    def answer_state(qid, ans):
        fail_on = (criteria_snapshot.get(qid) or {}).get('failOn') or fallback_fail_on(qid, kit)
        answer = ans.get('answer')
        if not isinstance(answer, str) or not answer:
            return 'unanswered'
        if answer not in ('yes', 'no', 'na', NOT_TESTED_ANSWER):
            options = (criteria_snapshot.get(qid) or {}).get('options')
            if not isinstance(options, list) or not any(
                answer == (option.get('value') if isinstance(option, dict) else option)
                for option in options
            ):
                return 'unanswered'
        if ans.get('answer') == NOT_TESTED_ANSWER:
            return 'untested'
        if copied_answer(qid, ans):
            return 'fail' if fail_on and answer == fail_on else 'not-retested'
        if ans.get('answer') == 'na':
            return 'na'
        if fail_on and ans.get('answer') == fail_on:
            return 'fail'
        return 'pass'

    # The methodology says each finding records where in the browsers it
    # happened only when every failing check prints that record and no
    # logged or automated finding is in the report, since those carry none.
    failing_checks = [ans for qid, ans in checklist.items()
                      if qid in kit.report_qids and isinstance(ans, dict) and answer_state(qid, ans) == 'fail']
    all_recorded = bool(failing_checks) and not any(isinstance(f, dict) for f in findings) and all(
        not (ans.get('reportText') or '').strip() and browser_phrase(ans) for ans in failing_checks)
    breadth_sentence = REPORT_BROWSER_CONTRACT['prose']['breadth'] if all_recorded else REPORT_COPY['browser_breadth_some']
    if parts:
        joined = ', '.join(parts[:-1]) + (' and ' + parts[-1] if len(parts) > 1 else parts[0])
        browsers_sentence = REPORT_BROWSER_CONTRACT['prose']['tested'].format(browsers=joined, breadth=breadth_sentence)
    else:
        browsers_sentence = breadth_sentence

    target_type = 'application' if pd.get('auditTarget') == 'application' or pd.get('audit-target') == 'application' else 'website'
    target_noun = 'application' if target_type == 'application' else 'site'
    url = (pd.get('project-url', '') or '').strip()
    title_text = pd.get('project-title', '') or 'Untitled project'
    # The title is the report's heading; the address is linked in the scope
    # sentence, where it reads as a link.
    project_title = RichText()
    project_title.add(title_text, font='Arial', size=40, bold=True)
    project_url = RichText()
    if url:
        project_url.add(url, url_id=tpl.build_url_id(url), color='0563C1', underline=True, font='Arial', size=24)
    elif target_type == 'application':
        project_url.add('[application URL not applicable]', font='Arial', size=24)
    else:
        project_url.add('[URL not provided]', font='Arial', size=24)

    contacts = pd.get('contacts', []) or []
    def add_plain(rt, text, bold=False):
        if text:
            rt.add(text, font='Arial', size=24, bold=bold)

    def add_email_link(rt, email, bold=False):
        if email:
            rt.add(email, url_id=tpl.build_url_id('mailto:' + email), color='0563C1', underline=True, font='Arial', size=24, bold=bold)

    def contact_alt_format_parts(c):
        """One contact's clause as (text, email) pieces: "Name by phone on
        01632 960000, by email at a@b or by post at Address"; an email piece
        is written as a link."""
        name = (c.get('name') or '').strip()
        methods = c.get('methods') if isinstance(c.get('methods'), list) else None
        email_on = methods is None or 'email' in methods
        phone_on = methods is None or 'phone' in methods
        post_on = methods is None or 'post' in methods
        email = (c.get('email') or '').strip() if email_on else ''
        phone = (c.get('phone') or '').strip() if phone_on else ''
        post = (c.get('other') or '').strip() if post_on else ''
        if not any([name, email, phone, post]):
            return None
        ways = []
        if phone:
            ways.append([(f'by phone on {phone}', None)])
        if email:
            ways.append([('by email at ', None), (email, email)])
        if post:
            ways.append([(f'by post at {post}', None)])
        clause = [(name or 'the project team', None)]
        if ways:
            clause.append((' ', None))
            clause.extend(join_part_lists(ways, ' or '))
        return clause

    def join_part_lists(lists, last):
        out = []
        for index, parts in enumerate(lists):
            if index > 0:
                out.append((last if index == len(lists) - 1 else ', ', None))
            out.extend(parts)
        return out

    def has_alt_format_contact(c):
        methods = c.get('methods') if isinstance(c.get('methods'), list) else None
        email_on = methods is None or 'email' in methods
        phone_on = methods is None or 'phone' in methods
        post_on = methods is None or 'post' in methods
        return any([
            (c.get('name') or '').strip(),
            (c.get('email') or '').strip() if email_on else '',
            (c.get('phone') or '').strip() if phone_on else '',
            (c.get('other') or '').strip() if post_on else '',
        ])

    def contact_line_parts(c):
        """The first contact's details as (text, email) pieces joined with
        commas; an email piece is written as a link."""
        name = (c.get('name') or '').strip()
        methods = c.get('methods') if isinstance(c.get('methods'), list) else None
        email_on = methods is None or 'email' in methods
        phone_on = methods is None or 'phone' in methods
        post_on = methods is None or 'post' in methods
        email = (c.get('email') or '').strip() if email_on else ''
        phone = (c.get('phone') or '').strip() if phone_on else ''
        post = (c.get('other') or '').strip() if post_on else ''
        bits = [[(name, None)]] if name else []
        if phone:
            bits.append([('phone: ' + phone, None)])
        if email:
            bits.append([('email: ', None), (email, email)])
        if post:
            bits.append([(post, None)])
        out = []
        for index, parts in enumerate(bits):
            if index > 0:
                out.append((', ', None))
            out.extend(parts)
        return out
    alt_format = RichText()
    clauses = [clause for clause in (contact_alt_format_parts(c) for c in contacts if has_alt_format_contact(c)) if clause]
    for text, email in join_part_lists(clauses, ', or ') if clauses else [('the project team', None)]:
        if email:
            add_email_link(alt_format, email, bold=True)
        else:
            add_plain(alt_format, text, bold=True)
    add_plain(alt_format, '.', bold=True)
    contact_line = RichText()
    first_contact = next((c for c in contacts if has_alt_format_contact(c)), None)
    contact_parts = contact_line_parts(first_contact) if first_contact is not None else []
    for text, email in contact_parts or [('the project team', None)]:
        if email:
            add_email_link(contact_line, email)
        else:
            add_plain(contact_line, text)

    # A test environment listed as entries prints one baseline line per
    # group where the template names the assistive technology, in that
    # line's list, and the template's iOS and Android lines go. Each line
    # reaches the template as a field of its own, so the auditor's text is
    # escaped like every other value rather than read as template code.
    def place_baseline_lines():
        lines = report_environment.baseline_lines(
            environment_lines(pd.get('environment'), presentation),
            REPORT_COPY['baseline_assistive_tech'].format(at=assistive_tech_baseline()),
        )
        if not lines:
            return {}
        tpl.init_docx()
        # Read from the body element itself: Document.paragraphs would bind
        # the document to the body that rendering then replaces, and every
        # later edit would land in the discarded copy.
        skeleton = [Paragraph(p, None) for p in tpl.docx.element.body.iterchildren(qn('w:p'))]
        at_line = next((p for p in skeleton if '{{ assistive_tech }}' in p.text), None)
        if at_line is None:
            return {}
        first_run = at_line._p.find(qn('w:r'))
        run_props = first_run.find(qn('w:rPr')) if first_run is not None else None
        fields = {}
        for index, line in enumerate(lines):
            field = f'baseline_line_{index}'
            fields[field] = line
            item = deepcopy(at_line._p)
            for child in list(item):
                if child.tag != qn('w:pPr'):
                    item.remove(child)
            run = OxmlElement('w:r')
            if run_props is not None:
                run.append(deepcopy(run_props))
            placeholder = OxmlElement('w:t')
            placeholder.text = '{{ ' + field + ' }}'
            run.append(placeholder)
            item.append(run)
            at_line._p.addprevious(item)
        for p in skeleton:
            if p._p is at_line._p or '{{ ios_device }}' in p.text or '{{ android_device }}' in p.text:
                p._p.getparent().remove(p._p)
        return fields

    baseline_fields = place_baseline_lines()

    tpl.render({
        **baseline_fields,
        'project_title': project_title,
        'tester_name': report_tester_names(),
        'tester_department': report_tester_departments(),
        'report_month': report_dates['testingText'],
        'audit_target_label': 'application' if target_type == 'application' else 'website',
        'project_url': project_url,
        'project_summary': pd.get('project-summary', '') or '',
        'browsers_sentence': browsers_sentence,
        'alt_format_contacts': alt_format,
        'contact_line': contact_line,
        'assistive_tech': assistive_tech_baseline(),
        'ios_device': clean_device(pd.get('ios-device')),
        'android_device': clean_device(pd.get('android-device')),
        'summary_text': summary_text_for_template(checklist.get('s-summary-text', {}).get('details', '')),
    # Every plain value above is auditor-typed text that lands inside Word
    # XML. Autoescape keeps a stray '<', '&' or a closing tag in that text as
    # literal characters; the RichText values pass through untouched and the
    # newline-to-break conversion runs after rendering, so both survive.
    }, autoescape=True)
    doc = tpl.docx
    paras = doc.paragraphs

    def clear_paragraph_content(p):
        for child in list(p._p):
            if child.tag != qn('w:pPr'):
                p._p.remove(child)

    title = next((p for p in paras if p.style.name == 'Heading 1'), None)
    if title is not None:
        for r in title.runs:
            r.font.name = FONT
            r.font.size = Pt(20)
            r.bold = True

    W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
    ref_ppr = None
    for p in paras:
        if p.style.name == 'List Paragraph' and p._p.pPr is not None and p._p.pPr.find(W + 'numPr') is not None:
            ref_ppr = p._p.pPr
            break

    def para_before(boundary, text, style='Normal', bold=False):
        p = boundary.insert_paragraph_before(text, style=style)
        for r in p.runs:
            r.font.name, r.font.size, r.bold = FONT, SIZE, bold
        return p

    def force_paragraph_bold(p):
        for run_el in p._p.xpath('.//w:r'):
            rpr = run_el.find(qn('w:rPr'))
            if rpr is None:
                rpr = OxmlElement('w:rPr')
                run_el.insert(0, rpr)
            if rpr.find(qn('w:b')) is None:
                rpr.append(OxmlElement('w:b'))
        for r in p.runs:
            r.font.name, r.font.size, r.bold = FONT, SIZE, True

    def append_hyperlink_run(paragraph, display, url):
        # A Word hyperlink is written only for an http, https or mailto
        # address, the rule the browser writer applies; any other target is
        # written as its display text.
        if not re.match(r'(?i)(https?|mailto):', str(url or '').strip()):
            run = paragraph.add_run(display)
            run.font.name, run.font.size = FONT, SIZE
            return paragraph
        part = paragraph.part
        r_id = part.relate_to(url, 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', is_external=True)
        hl = OxmlElement('w:hyperlink'); hl.set(qn('r:id'), r_id)
        r = OxmlElement('w:r')
        rPr = OxmlElement('w:rPr')
        rf = OxmlElement('w:rFonts'); rf.set(qn('w:ascii'), 'Arial'); rf.set(qn('w:hAnsi'), 'Arial'); rPr.append(rf)
        sz = OxmlElement('w:sz'); sz.set(qn('w:val'), '24'); rPr.append(sz)
        col = OxmlElement('w:color'); col.set(qn('w:val'), '0563C1'); rPr.append(col)
        u = OxmlElement('w:u'); u.set(qn('w:val'), 'single'); rPr.append(u)
        r.append(rPr)
        t = OxmlElement('w:t'); t.set(qn('xml:space'), 'preserve'); t.text = display; r.append(t)
        hl.append(r)
        paragraph._p.append(hl)
        return paragraph

    for p in paras:
        if p.text.strip().startswith(kit.scope_intro['match']):
            clear_paragraph_content(p)
            lead = kit.scope_intro['withAddress' if url else 'withoutAddress']
            run = p.add_run(lead.format(title=title_text, target=target_type))
            run.font.name, run.font.size = FONT, SIZE
            if url:
                p.add_run(' ')
                append_hyperlink_run(p, url, url)
            break

    def add_fragments(p, fragments):
        for fragment in fragments:
            text = fragment.get('text', '')
            if not text:
                continue
            url = fragment.get('url')
            if url:
                append_hyperlink_run(p, text, url)
            else:
                run = p.add_run(text)
                run.font.name, run.font.size = FONT, SIZE
        return p

    def para_before_fragments(boundary, fragments, style='Normal'):
        return add_fragments(boundary.insert_paragraph_before('', style=style), fragments)

    # A check's label is a heading one level below the heading its area sits
    # under, as in the HTML report; a template without that heading style
    # sets it bold instead.
    label_level = [4]

    def heading_before(boundary, text):
        style_name = f'Heading {label_level[0]}'
        try:
            doc.styles[style_name]
        except KeyError:
            style_name = None
        if style_name:
            return boundary.insert_paragraph_before(text, style=style_name)
        p = para_before(boundary, text, 'Normal', bold=True)
        p.paragraph_format.space_before = Pt(6)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.keep_with_next = True
        return p

    def anchor_label_level(boundary):
        element = boundary._p.getprevious()
        while element is not None:
            style = element.find(qn('w:pPr') + '/' + qn('w:pStyle')) if element.tag == qn('w:p') else None
            style_id = style.get(qn('w:val')) if style is not None else ''
            match = re.fullmatch(r'Heading(\d)', style_id or '')
            if match:
                return min(6, int(match.group(1)) + 1)
            element = element.getprevious()
        return 4

    for p in paras:
        if p.text.strip().startswith(kit.alt_format_prefix):
            force_paragraph_bold(p)
            break

    def bullet_before(boundary, text):
        from copy import deepcopy
        p = boundary.insert_paragraph_before(text, style=BULLET)
        if ref_ppr is not None:
            old = p._p.pPr
            new = deepcopy(ref_ppr)
            if old is not None:
                p._p.remove(old)
            p._p.insert(0, new)
        for r in p.runs:
            r.font.name, r.font.size, r.bold = FONT, SIZE, False
        return p

    caption_fields = {}

    def numbered_caption_before(boundary, label, text):
        try:
            style = doc.styles['Caption']
        except KeyError:
            style = doc.styles.add_style('Caption', WD_STYLE_TYPE.PARAGRAPH, builtin=True)
        caption = boundary.insert_paragraph_before(f'{label} ', style=style)
        field = OxmlElement('w:fldSimple')
        field.set(qn('w:instr'), f' SEQ {label} \\* ARABIC ')
        number_run = caption.add_run('0')
        field.append(number_run._r)
        caption_fields[field] = (label, number_run)
        caption._p.append(field)
        caption.add_run('. ' + XML_UNPRINTABLE.sub('', text))
        caption.paragraph_format.keep_with_next = label == 'Table'

    def image_before(boundary, u, alt_text, source, max_width_mm=120, caption_text=None):
        images_manifest = generation_manifest['images']
        images_manifest['requested'] += 1
        outcome = {
            'number': images_manifest['requested'],
            'source': source,
            'alternativeText': alt_text,
        }
        path, preparation_status, preparation_message = data_url_to_file(u)
        if not path:
            outcome['status'] = preparation_status
            outcome['message'] = preparation_message
            images_manifest[preparation_status] += 1
            images_manifest['outcomes'].append(outcome)
            return False
        paragraph = None
        try:
            paragraph = boundary.insert_paragraph_before('', style='Normal')
            picture = paragraph.add_run().add_picture(path, width=Mm(image_display_width_mm(path, max_width_mm)))
            picture._inline.docPr.set('descr', alt_text)
        except Exception as error:
            if paragraph is not None and paragraph._p.getparent() is not None:
                paragraph._p.getparent().remove(paragraph._p)
            outcome['status'] = 'failed'
            outcome['message'] = REPORT_COPY['image_insert_failed'].format(error=str(error) or error.__class__.__name__)
            images_manifest['failed'] += 1
            images_manifest['outcomes'].append(outcome)
            return False
        paragraph.paragraph_format.keep_with_next = True
        numbered_caption_before(boundary, 'Figure', caption_text or alt_text)
        outcome['status'] = 'inserted'
        images_manifest['inserted'] += 1
        images_manifest['outcomes'].append(outcome)
        return True

    # parent bullet indent (twips) for computing the WCAG sub-bullet indent
    parent_left = 720
    if ref_ppr is not None:
        ind = ref_ppr.find(qn('w:ind'))
        if ind is not None and ind.get(qn('w:left')):
            try:
                parent_left = int(ind.get(qn('w:left')))
            except ValueError:
                pass

    def wcag_link(f):
        """Return (display, url) for a finding's WCAG criterion, or (None, None)."""
        # The Workbench stores 'custom' where no numbered criterion is set.
        code = (f.get('wcag') or '').strip()
        code = '' if code == 'custom' else code
        wt = (f.get('wcagText') or '').strip()
        name = wt
        if code and wt.startswith(code):
            name = wt[len(code):].strip(' -\u2013\u2014')
        else:
            name = re.sub(r'^\d+\.\d+(?:\.\d+)?\s+', '', wt)
        if not name and not code:
            return None, None
        display = f"{code} {name}" if (code and name) else (name or code)
        strip_characters = ''.join(REPORT_AUTOMATED_CONTRACT['wcag']['anchorStripCharacters'])
        anchor = name.translate(str.maketrans('', '', strip_characters)).lower()
        anchor = re.sub(r'\s+', '-', anchor.strip())
        base_url = REPORT_AUTOMATED_CONTRACT['wcag']['baseUrl']
        url = base_url + '#' + anchor if anchor else base_url
        return display, url

    def finding_criteria(f):
        items = f.get('wcagCriteria') if isinstance(f.get('wcagCriteria'), list) else []
        out = []
        for item in items:
            if not isinstance(item, dict):
                continue
            display, url = wcag_link({'wcag': item.get('wcag', ''), 'wcagText': item.get('wcagText') or item.get('text', '')})
            if display:
                out.append((display, url))
        if out:
            return sorted(out, key=lambda item: criterion_sort_key(item[0]))
        display, url = wcag_link(f)
        return [(display, url)] if display else []

    def criterion_sort_key(display):
        nums = re.findall(r'\d+', display or '')
        return tuple(int(n) for n in nums[:3]) if nums else (999,)

    def recorded_finding_page_ids(f):
        if f.get('siteWide') is True:
            return ['site-wide']
        ids = f.get('pages') if isinstance(f.get('pages'), list) else []
        return [pid for pid in (ids or [f.get('page')]) if not isinstance(pid, (dict, list))]

    def finding_page_ids(f):
        return normalise_sitewide_page_ids(recorded_finding_page_ids(f), convert_all=f.get('siteWide') is not False)

    def normalise_sitewide_page_ids(ids, convert_all=True):
        valid = set(sample_page_ids + ['site-wide'])
        out = []
        for pid in ids or []:
            if pid in valid and pid not in out:
                out.append(pid)
        if 'site-wide' in out:
            return ['site-wide']
        if convert_all and sample_page_ids and all(pid in out for pid in sample_page_ids):
            return ['site-wide']
        return out

    def finding_images(f):
        images = []
        if isinstance(f.get('images'), list):
            images.extend(f.get('images') or [])
        if f.get('image'):
            images.insert(0, f.get('image'))
        out = []
        for src in images:
            if isinstance(src, str) and src.startswith('data:image/') and src not in out:
                out.append(src)
        return out

    def wcag_subbullet_before(boundary, display, url, level=1):
        from copy import deepcopy
        p = boundary.insert_paragraph_before('', style=BULLET)
        if ref_ppr is not None:
            old = p._p.pPr
            new = deepcopy(ref_ppr)
            if old is not None:
                p._p.remove(old)
            p._p.insert(0, new)
        p.paragraph_format.left_indent = Twips(parent_left + (360 * level))
        numPr = p._p.pPr.find(qn('w:numPr')) if p._p.pPr is not None else None
        if numPr is not None:
            ilvl = numPr.find(qn('w:ilvl'))
            if ilvl is None:
                ilvl = OxmlElement('w:ilvl'); numPr.insert(0, ilvl)
            ilvl.set(qn('w:val'), str(level))
        return append_hyperlink_run(p, display, url)

    def subbullet_before(boundary, text, level=1):
        from copy import deepcopy
        p = boundary.insert_paragraph_before(text, style=BULLET)
        if ref_ppr is not None:
            old = p._p.pPr
            new = deepcopy(ref_ppr)
            if old is not None:
                p._p.remove(old)
            p._p.insert(0, new)
        p.paragraph_format.left_indent = Twips(parent_left + (360 * level))
        numPr = p._p.pPr.find(qn('w:numPr')) if p._p.pPr is not None else None
        if numPr is not None:
            ilvl = numPr.find(qn('w:ilvl'))
            if ilvl is None:
                ilvl = OxmlElement('w:ilvl'); numPr.insert(0, ilvl)
            ilvl.set(qn('w:val'), str(level))
        for r in p.runs:
            r.font.name, r.font.size, r.bold = FONT, SIZE, False
        return p

    def is_heading(p):
        return p.style.name in ('Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5')

    def next_heading_after(idx):
        for j in range(idx + 1, len(paras)):
            if is_heading(paras[j]):
                return paras[j]
        return None

    page_by_id = {p.get('id'): p.get('name', '') for p in sample_pages}
    page_addresses = {p.get('id'): str(p.get('url') or '').strip() for p in sample_pages}

    def join_fragment_lists(lists, last, between=', '):
        fragments = []
        for index, parts in enumerate(lists):
            if index:
                fragments.append({'text': last if index == len(lists) - 1 else between})
            fragments.extend(parts)
        return fragments

    def fragment_text(fragments):
        return ''.join(fragment['text'] for fragment in fragments)

    def page_fragments(ids, last=' and ', unique=False):
        pages = []
        seen = {}
        for pid in ids:
            name = (REPORT_AUTOMATED_PROSE['siteWideLabel'] if pid == 'site-wide' else page_by_id.get(pid, '')) or ''
            text = name.strip() if last == ' and ' else name
            if not text:
                continue
            url = '' if pid == 'site-wide' else page_addresses.get(pid, '')
            if not re.match(r'(?i)(https?|mailto):', url):
                url = ''
            if unique and name in seen:
                if url and not seen[name].get('url'):
                    seen[name]['url'] = url
                continue
            fragment = {'text': text, **({'url': url} if url else {})}
            pages.append([fragment])
            if unique:
                seen[name] = fragment
        return join_fragment_lists(pages, last)

    def scope_with_state(fragments, state):
        return fragments + [{'text': (' – ' if fragments else '') + state}] if state else fragments

    def answer_page_ids(ans):
        raw_ids = ans.get('pages') if isinstance(ans.get('pages'), list) else []
        page_ids = [pid for pid in raw_ids if pid in page_by_id]
        if 'site-wide' in raw_ids:
            return []
        if sample_page_ids and all(pid in page_ids for pid in sample_page_ids):
            return []
        if len(page_ids) > 3:
            return []
        return [pid for pid in page_ids if page_by_id.get(pid)]

    def add(bits, text):
        text = (text or '').strip()
        if text:
            bits.append(text)

    def optional_enabled(ans, key, default=True):
        flags = ans.get('optionalFields') or {}
        if key in flags:
            return bool(flags.get(key))
        return default

    def checklist_image_enabled(qid, ans):
        if not ans.get('image'):
            return False
        state = answer_state(qid, ans)
        if state == 'fail':
            return True
        if state == 'pass':
            return optional_enabled(ans, 'passScreenshot')
        return False

    def sentence(text):
        text = (text or '').strip()
        if not text:
            return ''
        return text if text[-1] in '.!?' else text + '.'

    def optional_detail(state):
        return ((state == 'pass' and presentation.get('requirePassDetail') is False)
                or (state == 'fail' and presentation.get('requireFailDetail') is False))

    def evidence_text(qid, ans):
        # A check that could not be tested prints only its reason: any text
        # left from an earlier answer would contradict it. A tested check
        # gains one line for each browser and assistive-technology
        # combination it could not be tested in.
        state = answer_state(qid, ans)
        if state == 'not-retested':
            return sentence(REPORT_COPY['not_checked_again'])
        if state == 'untested':
            reason = not_tested_reason(ans)
            return sentence(REPORT_COPY['not_tested_check'].format(reason=reason)) if reason else ''
        text = answer_evidence_text(qid, ans)
        if state == 'fail' and copied_answer(qid, ans):
            return '\n'.join(filter(None, [copied_failure_outcome(), text]))
        if not text and optional_detail(state):
            text = 'Pass' if state == 'pass' else 'Fail'
        if state not in ('pass', 'fail'):
            return text
        gap_lines = [
            sentence(REPORT_COPY['not_tested_combination'].format(phrase=combination_phrase(gap), reason=gap['reason']))
            for gap in combination_gaps(ans)
        ]
        return '\n'.join([line for line in [text] + gap_lines if line]).strip()

    def copied_failure_outcome():
        return sentence(f"Fail – {REPORT_COPY['not_checked_again']}")

    def answer_scope_fragments(ans, explicit_pages=False):
        # Where a failed check was found, whatever wording the check has:
        # the pages with their share of the sample, or site-wide when the
        # answer says so or names every page of a sample. One sampled page
        # shows nothing about the rest of a site, so a one-page sample is
        # site-wide only where the answer says so. Empty when no sampled page
        # is recorded.
        raw_ids = ans.get('pages') if isinstance(ans.get('pages'), list) else []
        site_wide = [{'text': REPORT_COPY['finding_found_sitewide']}]
        if 'site-wide' in raw_ids:
            return site_wide
        ids = []
        for pid in raw_ids:
            if pid in page_by_id and pid not in ids:
                ids.append(pid)
        if not ids or (not explicit_pages and len(sample_page_ids) == 1):
            return []
        if not explicit_pages and sample_page_ids and all(pid in ids for pid in sample_page_ids):
            return site_wide
        pages = page_fragments(ids, unique=True)
        return prose_fragments(REPORT_COPY['finding_found_on'], 'pages', pages, count=len(ids), total=len(sample_page_ids)) if pages else []

    def answer_evidence_text(qid, ans):
        bits = []
        prose = []
        state = answer_state(qid, ans)
        primary_report_text = (ans.get('reportText') or '').strip()
        if state != 'unanswered' and primary_report_text:
            return primary_report_text
        if state == 'na':
            values = {
                'reason': ans.get('naReason', ''),
                'caveat': ans.get('naCaveat') if optional_enabled(ans, 'naCaveat') else '',
                'details': ans.get('details') if optional_enabled(ans, 'details') else '',
                'browserNote': ans.get('browserNote'),
            }
            for key in REPORT_CONTENT_CONTRACT['manual']['fieldOrder']['na']:
                add(bits, values[key])
            if report_text_style == 'prose':
                for key in REPORT_CONTENT_CONTRACT['manual']['fieldOrder']['na']:
                    add(prose, sentence(values[key]))
                return '\n'.join([' '.join(prose).strip()]) if prose else ''
            return '\n'.join(bits).strip()
        if state == 'pass':
            values = {
                'scope': REPORT_MANUAL_PROSE['scopeChecked'].format(scope=ans.get('passScope', '')) if optional_enabled(ans, 'passScope') and ans.get('passScope') else '',
                'result': ans.get('passResult') or ans.get('narrative'),
                'caveat': ans.get('passCaveat') if optional_enabled(ans, 'passCaveat') else '',
                'details': ans.get('details') if optional_enabled(ans, 'details') else '',
                'browserNote': ans.get('browserNote') if optional_enabled(ans, 'browserNote') else '',
            }
            for key in REPORT_CONTENT_CONTRACT['manual']['fieldOrder']['pass']:
                add(bits, values[key])
            if report_text_style == 'prose':
                prose_values = dict(values)
                prose_values['scope'] = REPORT_MANUAL_PROSE['testingCovered'].format(scope=ans.get('passScope', '')) if optional_enabled(ans, 'passScope') and ans.get('passScope') else ''
                for key in REPORT_CONTENT_CONTRACT['manual']['fieldOrder']['pass']:
                    add(prose, sentence(prose_values[key]))
                return '\n'.join([' '.join(prose).strip()]) if prose else ''
            return '\n'.join(bits).strip()
        if state != 'fail':
            return ''
        pages = [page_by_id[pid] for pid in answer_page_ids(ans)]
        values = {
            'pages': REPORT_MANUAL_PROSE['pageReference'].format(pages=', '.join(pages)) if pages else '',
            'component': REPORT_MANUAL_PROSE['affectedComponent'].format(component=ans['component'].strip()) if (ans.get('component') or '').strip() else '',
            'impact': REPORT_MANUAL_PROSE['userImpact'].format(impact=ans['impact'].strip()) if (ans.get('impact') or '').strip() else '',
            'observed': REPORT_MANUAL_PROSE['observedBehaviour'].format(observed=ans['observed'].strip()) if (ans.get('observed') or '').strip() else '',
            'details': ans.get('details') if optional_enabled(ans, 'details') else '',
            'browserImpact': browser_phrase(ans),
            'browserNote': ans.get('browserNote') if optional_enabled(ans, 'browserNote') else '',
        }
        for key in REPORT_CONTENT_CONTRACT['manual']['fieldOrder']['fail']:
            add(bits, values[key])
        if report_text_style == 'prose':
            prose_values = {
                'pages': REPORT_MANUAL_PROSE['foundOn'].format(pages=', '.join(pages)) if pages else '',
                'component': REPORT_MANUAL_PROSE['componentWas'].format(component=ans['component'].strip()) if (ans.get('component') or '').strip() else '',
                'impact': ans.get('impact'),
                'observed': ans.get('observed'),
                'details': values['details'],
                'browserImpact': values['browserImpact'],
                'browserNote': values['browserNote'],
            }
            for key in REPORT_CONTENT_CONTRACT['manual']['fieldOrder']['fail']:
                add(prose, sentence(prose_values[key]))
            return '\n'.join([' '.join(prose).strip()]) if prose else ''
        return '\n'.join(bits).strip()

    def report_prompt(qid, include_question_text=False):
        snap = criteria_snapshot.get(qid) or {}
        prompt = (snap.get('reportPrompt') or '').strip()
        if prompt:
            return prompt
        if include_question_text:
            text = (snap.get('text') or '').strip()
            if text:
                return text
        return ''

    def question_heading_label(qid, prompt=''):
        if qid in kit.question_heading_labels:
            return kit.question_heading_labels[qid]
        text = (prompt or (criteria_snapshot.get(qid) or {}).get('text') or '').strip()
        text = re.sub(r'^\d+\.\s*', '', text)
        text = re.sub(r'\s*\([^)]*\)\s*', ' ', text)
        text = text.strip(' ?.')
        starters = [
            'Do all ', 'Does the ', 'Does ', 'Do ', 'Are all ', 'Are ', 'Is there ', 'Is any ', 'Is ',
            'How does the ', 'How does ', 'Can all ', 'Can ',
        ]
        for starter in starters:
            if text.lower().startswith(starter.lower()):
                text = text[len(starter):]
                break
        text = text.strip(' ?.')
        if not text:
            return ''
        words = text.split()
        if len(words) > 7:
            text = ' '.join(words[:7])
        return text[:1].upper() + text[1:]

    def browser_short_name(browser):
        key = str(browser or '').strip().lower()
        record = next((item for item in REPORT_BROWSER_CONTRACT['aliases'] if key in item['aliases']), None)
        if record:
            return record['shortLabel']
        return str(browser or '').strip()

    def customisation_browser_order(browsers):
        order = {key: index for index, key in enumerate(REPORT_BROWSER_CONTRACT['customisationOrder'])}
        clean = [b for b in browsers if str(b or '').strip()]
        def sort_key(browser):
            key = str(browser).strip().lower()
            record = next((item for item in REPORT_BROWSER_CONTRACT['aliases'] if key in item['aliases']), None)
            return (order.get(record['key'] if record else '', 50), key)
        return sorted(clean, key=sort_key)

    def sentences_containing(text, needle):
        needle = str(needle or '').strip().lower()
        if not needle:
            return []
        parts = re.split(r'(?<=[.!?])\s+', (text or '').strip())
        return [part.strip() for part in parts if needle in part.lower()]

    def browser_customisation_text(ans, browser):
        label = browser_short_name(browser)
        full = browser_display_name(browser)
        note = ans.get('browserNote') or ''
        observed = ans.get('observed') or ans.get('passResult') or ans.get('narrative') or ''
        picked = sentences_containing(note, label) or sentences_containing(note, full)
        if picked:
            return ' '.join(picked)
        picked = sentences_containing(observed, label) or sentences_containing(observed, full)
        if picked:
            return ' '.join(picked)
        if observed:
            return observed
        if answer_state('q-p3-desktop-custom', ans) == 'pass':
            return f'No {label} customisation issues were recorded.'
        return ''

    def customisation_block(boundary):
        qid = 'q-p3-desktop-custom'
        ans = checklist.get(qid, {})
        txt = evidence_text(qid, ans)
        if not txt and not checklist_image_enabled(qid, ans) and not ans.get('answer'):
            para_before(boundary, '[to be completed]', 'Normal')
            return
        if answer_state(qid, ans) in ('untested', 'not-retested'):
            heading_before(boundary, 'Background colour customisation')
            write_check_criteria(boundary, qid, ans)
            para_before(boundary, txt or '[to be completed]', 'Normal')
            return

        heading_before(boundary, 'Background colour customisation')
        write_check_criteria(boundary, qid, ans)
        carried_failure = copied_answer(qid, ans)
        if carried_failure:
            para_before(boundary, copied_failure_outcome(), 'Normal')
        before_image = ans.get('customisationBeforeImage') or ans.get('beforeImage') or ans.get('image')
        if before_image:
            heading_before(boundary, 'Before')
            image_before(
                boundary,
                before_image,
                alt_with_image_view(
                    concise_image_description(
                        ans.get('beforeImageCaption'),
                        ans.get('screenshotCaption'),
                        fallback=REPORT_COPY['image_alt_before_customisation'],
                    ),
                    ans.get('imageView') if before_image == ans.get('image') else '',
                ),
                {'kind': 'manual', 'questionId': qid, 'role': 'before-customisation'},
            )

        browser_results = ans.get('browserResults') if isinstance(ans.get('browserResults'), list) else []
        if browser_results:
            for result in browser_results:
                label = (result.get('browser') or result.get('name') or '').strip()
                if not label:
                    continue
                heading_before(boundary, browser_short_name(label))
                para_before(boundary, (result.get('text') or result.get('observed') or '').strip() or (txt if optional_detail(answer_state(qid, ans)) else '[to be completed]'), 'Normal')
                result_images = [result.get('image')] + (result.get('images') if isinstance(result.get('images'), list) else [])
                for image_index, image in enumerate(result_images):
                    if image:
                        image_before(
                            boundary,
                            image,
                            concise_image_description(
                                result.get('screenshotCaption'),
                                result.get('caption'),
                                result.get('text'),
                                result.get('observed'),
                                fallback=REPORT_COPY['image_alt_browser_customisation'].format(browser=browser_short_name(label)),
                            ),
                            {
                                'kind': 'manual',
                                'questionId': qid,
                                'role': 'browser-customisation',
                                'browser': browser_short_name(label),
                                'imageIndex': image_index,
                            },
                        )
            return

        browsers = customisation_browser_order(tested_browsers or ans.get('browserIssues') or [])
        seen = []
        for browser in browsers:
            label = browser_short_name(browser)
            if not label or label in seen:
                continue
            seen.append(label)
            heading_before(boundary, label)
            para_before(boundary, browser_customisation_text(ans, browser) or (txt if optional_detail(answer_state(qid, ans)) else '[to be completed]'), 'Normal')
        if not seen:
            for line in (answer_evidence_text(qid, ans) if carried_failure else txt).splitlines():
                para_before(boundary, line, 'Normal')

    def criteria_for_check(qid, failing, include_code=False):
        """The criteria one check maps to, as "1.1.1 Non-text Content"."""
        coverage = data.get('criterionCoverage')
        rows = coverage.get('criteria') if isinstance(coverage, dict) else None
        names = []
        for row in rows if isinstance(rows, list) else []:
            if not isinstance(row, dict) or not str(row.get('criterion') or '').strip():
                continue
            question_ids = row.get('failureQuestionIds') if failing else row.get('questionIds')
            if question_ids in (None, False, ''):
                question_ids = row.get('questionIds')
            if isinstance(question_ids, list) and qid in question_ids:
                code = str(row['criterion']).strip()
                name = re.sub(r'\s+', ' ', str(row.get('name') or code)).strip()
                names.append(f'{code} {name}' if include_code and name != code and not name.startswith(code + ' ') else name)
        return names

    def criterion_lines(criteria, name_of):
        """The criteria a failing check or a finding names, as (template,
        criteria) lines. One the auditor has recorded as passed or not
        applicable is named without a failure."""
        coverage = data.get('criterionCoverage')
        rows = coverage.get('criteria') if isinstance(coverage, dict) else None
        closed = {str(row.get('criterion') or '').strip() for row in dicts(rows) if row.get('status') in ('passing', 'na')}
        failed, settled = [], []
        for entry in criteria:
            code = re.search(r'[0-9]+\.[0-9]+\.[0-9]+', name_of(entry))
            (settled if code and code.group(0) in closed else failed).append(entry)
        return [(REPORT_COPY[key], entries) for key, entries in (
            ('finding_criterion' if len(failed) == 1 else 'finding_criteria', failed),
            ('finding_criterion_settled' if len(settled) == 1 else 'finding_criteria_settled', settled)) if entries]

    def write_check_criteria(boundary, qid, ans):
        if presentation.get('showCheckCriterion') is False:
            return
        failing = answer_state(qid, ans) == 'fail'
        criteria = criteria_for_check(qid, failing, include_code=not failing)
        if criteria:
            if failing:
                for template, names in criterion_lines(criteria, lambda name: name):
                    para_before(boundary, template.format(criteria=join_words(names)), 'Normal')
            else:
                para_before(boundary, REPORT_COPY['check_criterion'].format(criteria=join_words(criteria)), 'Normal')
        elif failing and (criteria_snapshot.get(qid) or {}).get('authorityCategory') == 'usability-guidance':
            para_before(boundary, REPORT_COPY['finding_no_criterion'], 'Normal')

    def notes_block(qids, boundary):
        # A format whose template gives the browser-customisation check an
        # anchor of its own writes that section's whole contents there.
        if kit.customisation_placement == 'anchor' and qids == ['q-p3-desktop-custom']:
            customisation_block(boundary)
            return
        entries = []
        for qid in qids:
            ans = checklist.get(qid, {})
            txt = evidence_text(qid, ans)
            if txt or checklist_image_enabled(qid, ans) or ans.get('answer'):
                entries.append((qid, ans, txt))
        if not entries:
            para_before(boundary, REPORT_COPY['area_not_answered'], 'Normal')
            return

        include_question_text = len(entries) > 1
        for qid, ans, txt in entries:
            # Browser customisation carries a before screenshot and a
            # per-browser result list, so it writes its own block.
            if kit.customisation_placement == 'inline' and qid == 'q-p3-desktop-custom':
                customisation_block(boundary)
                continue
            show_question = include_question_text or copied_answer(qid, ans)
            prompt = report_prompt(qid, show_question)
            heading = question_heading_label(qid, prompt) if (prompt or (show_question and qid in kit.question_heading_labels)) else ''
            if heading:
                heading_before(boundary, heading)
            failing = answer_state(qid, ans) == 'fail'
            write_check_criteria(boundary, qid, ans)
            # The structured wording names up to three pages itself; a check
            # with report wording, or with more pages, gets the scope here.
            report_text = (ans.get('reportText') or '').strip()
            inline_pages = answer_page_ids(ans) if failing and not report_text else []
            scope = answer_scope_fragments(ans) if failing and not inline_pages else []
            if scope:
                para_before_fragments(boundary, scope)
            if txt:
                template = REPORT_MANUAL_PROSE['foundOn' if report_text_style == 'prose' else 'pageReference']
                prefix = prose_fragments(template, 'pages', page_fragments(inline_pages, last=', ')) if inline_pages else []
                prefix_text = fragment_text(prefix)
                for index, line in enumerate(txt.splitlines()):
                    if index == 0 and prefix_text and line.startswith(prefix_text):
                        para_before_fragments(boundary, prefix + [{'text': line[len(prefix_text):]}])
                    else:
                        para_before(boundary, line, 'Normal')
            elif ((failing and presentation.get('requireFailDetail') is True)
                  or (answer_state(qid, ans) == 'pass' and presentation.get('requirePassDetail') is True)
                  or not checklist_image_enabled(qid, ans)):
                para_before(boundary, '[to be completed]', 'Normal')
            recommendation = re.sub(r'\s+', ' ', str(ans.get('recommendation') or '')).strip() if failing else ''
            if recommendation:
                para_before(boundary, sentence(REPORT_COPY['finding_recommendation'].format(recommendation=recommendation)), 'Normal')
            if checklist_image_enabled(qid, ans):
                context = question_heading_label(qid, report_prompt(qid, True)) or 'manual accessibility check'
                image_before(
                    boundary,
                    ans['image'],
                    alt_with_image_view(
                        concise_image_description(
                            ans.get('screenshotCaption'),
                            ans.get('observed'),
                            ans.get('reportText'),
                            ans.get('passResult'),
                            ans.get('narrative'),
                            ans.get('details'),
                            fallback=REPORT_COPY['image_alt_manual'].format(context=context),
                        ),
                        ans.get('imageView'),
                    ),
                    {'kind': 'manual', 'questionId': qid, 'role': 'evidence'},
                )

    # Automated findings: tool-led, with affected pages, indented WCAG
    # sub-bullets and screenshots in the same derived finding order.
    def report_tool_label(tool_name):
        raw = (tool_name or '').strip()
        record = next((tool for tool in REPORT_TOOL_RECORDS if tool['key'].lower() == raw.lower()), None)
        if record:
            return record['label']
        return raw

    def tool_fragment(label):
        return {'text': label, 'url': TOOL_LINKS.get(label)}

    def linked_tool_list_fragments(labels):
        clean = [label for label in labels if label]
        fragments = []
        for index, label in enumerate(clean):
            if index > 0:
                fragments.append({'text': ' and ' if index == len(clean) - 1 else ', '})
            fragments.append(tool_fragment(label))
        return fragments

    def prose_fragments(template, token, fragments, **values):
        marker = '\x00REPORT_FRAGMENT\x00'
        rendered = template.format(**{**values, token: marker})
        before, after = rendered.split(marker)
        return [{'text': before}] + fragments + [{'text': after}]

    def selected_automated_tool_records():
        records = []
        seen = set()
        # Every tool without a key of its own is stored as Other, its names
        # joined by commas in automatedToolOther; each is a tool of its own.
        for tool in pd.get('automatedTools', []) or []:
            if tool == 'Other':
                keys = [name.strip() for name in str(pd.get('automatedToolOther') or '').split(',')]
            else:
                keys = [(tool or '').strip()]
            for key in keys:
                if not key or key in seen:
                    continue
                seen.add(key)
                records.append({'key': key, 'label': report_tool_label(key), 'selected': True})
        for f in findings:
            if not tool_reported(f):
                continue
            key = (f.get('tool') or '').strip()
            if key and key not in seen:
                seen.add(key)
                records.append({'key': key, 'label': report_tool_label(key), 'selected': False})
        return records

    def automated_findings():
        return [f for f in findings if tool_reported(f)]

    def automated_findings_for_tool(tool_key):
        return [f for f in automated_findings() if (f.get('tool') or '').strip() == tool_key]

    def finding_state_label(f):
        # Optional page-state qualifier (a page-state scan): the
        # page was scanned with a dialog or menu open. Display-only – it
        # never joins the page-id maths, so Site-wide derivation is
        # untouched.
        return state_text(f.get('stateLabel'))

    def page_scope_sort_key(f):
        # The state label is a secondary key so a page's base findings stay
        # together, ahead of its state findings – each scope bullet is then
        # emitted exactly once by the consecutive-scope grouping.
        names = fragment_text(page_fragments(finding_page_ids(f), last=', ', unique=True))
        kind = 'site-wide' if names == REPORT_AUTOMATED_PROSE['siteWideLabel'] else 'page'
        rank = REPORT_AUTOMATED_CONTRACT['scopeOrder'].index(kind)
        return (rank, names.lower(), finding_state_label(f).lower())

    def ordered_automated_findings_for_tool(tool_key):
        return sorted(
            automated_findings_for_tool(tool_key),
            key=lambda f: (
                page_scope_sort_key(f),
                criterion_sort_key(finding_criteria(f)[0][0] if finding_criteria(f) else ''),
                (f.get('description') or '').lower()
            )
        )

    def finding_scope_fragments(f):
        pages = page_fragments(finding_page_ids(f), unique=True)
        return scope_with_state(pages or [{'text': REPORT_AUTOMATED_PROSE['pageNotRecordedLabel']}], finding_state_label(f))

    STATES_IN_ONE_LINE = 3

    def state_coverage(included):
        """The states tested on each sample page that records page states:
        each state with the number of the report's findings on that
        page in that state. The counts come from the findings printed, so a
        finding left out of the report is never counted, and a finding stored
        as on every page counts on each page. A Scanner state the tester
        renamed on its findings is left out when no printed finding keeps its
        name, so the renamed state carries the count alone. A state with no
        printed finding is never called clear of failures when its scan found
        failures shared with the rest of the page. Up to STATES_IN_ONE_LINE
        states read as one sentence; more read as a lead-in and a list, one
        state per item."""
        blocks = []
        for page in sample_pages:
            if not isinstance(page, dict) or not page.get('id'):
                continue
            scans = [scan for scan in (page.get('stateScans') if isinstance(page.get('stateScans'), list) else []) if isinstance(scan, dict)]
            listed = [label for label in (state_text(value) for value in (page.get('states') if isinstance(page.get('states'), list) else [])) if label]
            if not listed and not scans:
                continue

            on_page = [f for f in included if page['id'] in recorded_finding_page_ids(f)
                       or 'site-wide' in recorded_finding_page_ids(f)]
            labels = []
            for label in listed + [state_text(scan.get('label')) for scan in scans] + [finding_state_label(f) for f in on_page]:
                if label and label not in labels:
                    labels.append(label)

            def count_in(label):
                return sum(1 for f in on_page if finding_state_label(f) == label)

            def renamed(label):
                return any(state_text(f.get('scannerStateLabel')) == label and finding_state_label(f) != label for f in on_page)

            def shared_in(label):
                for scan in scans:
                    if state_text(scan.get('label')) != label:
                        continue
                    shared = scan.get('sharedInstanceCount')
                    also = scan.get('alsoOnPage')
                    if (isinstance(shared, (int, float)) and not isinstance(shared, bool) and shared > 0) or (isinstance(also, list) and also):
                        return True
                return False

            shown = [label for label in labels if count_in(label) or not renamed(label)]
            if not shown:
                continue
            name = (page.get('name') or '').strip() if isinstance(page.get('name'), str) else ''
            name = name or ((page.get('url') or '').strip() if isinstance(page.get('url'), str) else '')
            if not name:
                continue
            states = []
            for label in shown:
                count = count_in(label)
                if not count:
                    states.append(REPORT_COPY['state_tested_clear_shared' if shared_in(label) else 'state_tested_clear'].format(state=label))
                else:
                    states.append(REPORT_COPY['state_tested_issue' if count == 1 else 'state_tested_issues'].format(state=label, count=count))
            if len(states) > STATES_IN_ONE_LINE:
                blocks.append({'lead': REPORT_COPY['states_tested_lead'].format(page=name), 'states': states})
            else:
                blocks.append({'line': REPORT_COPY['states_tested'].format(page=name, states='; '.join(states))})
        return blocks

    # Only the formats the shared contract names carry a severity block, so
    # the field order is the shared three fields everywhere else.
    severity_contract = kit.contract.get('severity')
    finding_field_order = REPORT_AUTOMATED_CONTRACT['findingFieldOrder']
    if severity_contract:
        finding_field_order = severity_contract['findingFieldOrder']

    def finding_states_on(f, pid):
        # The page states a finding is in on one page: those its occurrences
        # there were scanned in, else the finding's own. An occurrence with no
        # state is on the page itself, unless the auditor has since named the
        # state of a finding the Scanner recorded without one.
        scanned = (state_text(f.get('scannerStateLabel')), state_text(f.get('scannerStateId')))
        own = scanned if scanned[0] else (finding_state_label(f), '')
        held = [(state_text(entry.get('stateLabel')), state_text(entry.get('stateId')))
                for entry in dicts(f.get('sourceOccurrences')) if entry.get('workbenchPageId') == pid]
        return [state if state[0] or scanned[0] else own for state in held] or [own]

    def scanned_in(label, f):
        # Whether the Scanner's run records prove it scanned, in one browser,
        # every page and page state a finding is in. A page entered in a run
        # only for a scan of one of its states has no scan time of its own.
        # A retest keeps last year's scans beside its own, and a page state
        # does not record which browser scanned it when.
        if isinstance(data.get('retest'), dict) and data['retest']:
            return False
        ids = finding_page_ids(f)
        page_ids = sample_page_ids if 'site-wide' in ids else ids
        if not wholly_scanned(f):
            return False
        runs = [run for run in dicts(data.get('scannerRuns'))
                if isinstance(run.get('browser'), dict)
                and browser_report_label(run['browser'].get('name')) == label]

        def page_scanned(run, pid):
            return any(page.get('workbenchPageId') == pid and sortable_time(page.get('scannedAt')) != ''
                       for entry in dicts(run.get('exports')) for page in dicts(entry.get('coverage')))

        def state_scanned(run, pid, state):
            page = next((page for page in sample_pages if page.get('id') == pid), {})
            label_held, id_held = state
            return any(
                sortable_time(scan.get('scannedAt')) != '' and bool(run.get('runKey'))
                and run.get('runKey') in (scan.get('runKeys') if isinstance(scan.get('runKeys'), list) else [])
                and state_text(scan.get('label')) == label_held
                and (not id_held or not state_text(scan.get('id')) or state_text(scan.get('id')) == id_held)
                for scan in dicts(page.get('stateScans')))

        return bool(page_ids) and all(
            any(state_scanned(run, pid, state) if state[0] else page_scanned(run, pid) for run in runs)
            for pid in page_ids for state in finding_states_on(f, pid))

    def automated_finding_report_fields(f):
        description = finding_text(f.get('description')).strip(JS_SPACE) or REPORT_AUTOMATED_PROSE['missingDescription']
        # Concise browser context, only where results differ between browsers.
        context = finding_browser_context(f, tested_browser_labels, scanned_in)
        if context:
            description = f'{description} {context}'.strip()
        if carried_finding(f):
            description = f"{description} {sentence(REPORT_COPY['not_checked_again'])}"
        label = finding_severity_label(f) if severity_contract else ''
        values = {
            'scope': finding_scope_fragments(f),
            'description': description,
            'criteria': finding_criteria(f),
            'severity': severity_contract['prose']['findingSeverity'].format(severity=label) if label else '',
        }
        return {key: values[key] for key in finding_field_order}

    def has_no_error_confirmation(tool_key):
        return (pd.get('automatedToolNoErrors') or {}).get(tool_key) is True

    def remove_paragraph(p):
        parent = p._p.getparent()
        if parent is not None:
            parent.remove(p._p)

    def automated_section_boundaries():
        # The format's own automated-findings heading: the one that opens the
        # [[AUTOMATED]] marker's section.
        automated_heading = next((first for marker, first, _ in kit.marker_bounds if marker == '[[AUTOMATED]]'), None)
        auto_heading = None
        manual_heading = None
        for p in doc.paragraphs:
            if p.style.name == 'Heading 2' and p.text.strip() == automated_heading:
                auto_heading = p
                continue
            if auto_heading is not None and p.style.name == 'Heading 2' and p.text.strip() == kit.manual_heading:
                manual_heading = p
                break
        return auto_heading, manual_heading

    def clear_automated_template_body(auto_heading, manual_heading):
        clearing = False
        for p in list(doc.paragraphs):
            if p._p is auto_heading._p:
                clearing = True
                continue
            if p._p is manual_heading._p:
                break
            if clearing:
                remove_paragraph(p)

    def finding_screenshots(boundary, f):
        images = finding_images(f)
        if not images:
            return
        by_tool = tool_reported(f)
        state = finding_state_label(f)
        pages = scope_with_state(page_fragments(finding_page_ids(f), last=', ', unique=True), state)
        criteria = '; '.join(display for display, _ in finding_criteria(f))
        caption_values = {
            'scope': pages or ([] if by_tool else [{'text': REPORT_AUTOMATED_PROSE['pageNotRecordedLabel']}]),
            'tool': [{'text': report_tool_label(f.get('tool'))}] if by_tool else [],
            'criteria': [{'text': criteria}] if criteria else [],
        }
        caption_bits = [caption_values[key] for key in REPORT_AUTOMATED_CONTRACT['screenshotContextOrder'] if fragment_text(caption_values[key])]
        for index, image in enumerate(images):
            # The page view is the last part of its picture's caption context.
            own_caption, image_view = finding_picture_words(f, image, index == 0)
            bare_context = ' – '.join(map(fragment_text, caption_bits))
            # An added format prints the scope, tool and criteria above each
            # picture; the shipped one ends the numbered caption with them.
            if kit.id not in KIT_BUILDERS:
                caption_context = join_fragment_lists(caption_bits + ([[{'text': image_view}]] if image_view else []), ' – ', ' – ')
                caption_template = REPORT_AUTOMATED_PROSE['screenshotNumbered' if len(images) > 1 else 'screenshot']
                force_paragraph_bold(para_before_fragments(boundary, prose_fragments(caption_template, 'context', caption_context, number=index + 1)))
            figure_words = alt_with_image_view(
                state_image_description(
                    own_caption,
                    fallback=_clean_words(f.get('title')) or issue_title(f.get('description'), REPORT_AUTOMATED_PROSE['missingDescription']),
                    state='' if kit.id in KIT_BUILDERS and state in bare_context else state,
                ),
                image_view,
            )
            if kit.id in KIT_BUILDERS and bare_context and bare_context not in figure_words:
                figure_words = f'{figure_words} – {bare_context}'
            image_before(
                boundary,
                image,
                alt_with_image_view(
                    state_image_description(
                        own_caption,
                        f.get('description'),
                        fallback=(REPORT_AUTOMATED_PROSE['screenshotAlt'] if by_tool else REPORT_COPY['image_alt_manual']).format(context=bare_context or (f.get('description') or 'finding evidence')),
                        state=state,
                    ),
                    image_view,
                ),
                {
                    'kind': 'automated',
                    'findingId': f.get('id'),
                    'tool': (f.get('tool') or '').strip(),
                    'imageIndex': index,
                } if by_tool else {
                    'kind': 'manual',
                    'findingId': f.get('id'),
                    'role': 'evidence',
                    'imageIndex': index,
                },
                130,
                figure_words,
            )

    def insert_automated_report(boundary):
        records = selected_automated_tool_records()
        labels = [r['label'] for r in records]
        if labels:
            para_before_fragments(
                boundary,
                prose_fragments(
                    REPORT_AUTOMATED_PROSE['intro'],
                    'tools',
                    linked_tool_list_fragments(labels),
                    target=target_noun,
                ),
                'Normal',
            )
            para_before(boundary, REPORT_AUTOMATED_PROSE['limitations'], 'Normal')
            included = [f for record in records for f in ordered_automated_findings_for_tool(record['key'])]
            for block in state_coverage(included + logged_findings):
                if 'line' in block:
                    para_before(boundary, block['line'], 'Normal')
                    continue
                para_before(boundary, block['lead'], 'Normal')
                for state in block['states']:
                    bullet_before(boundary, state)
        else:
            para_before(boundary, REPORT_AUTOMATED_PROSE['completionMarker'], 'Normal')
            return

        ordered_for_screenshots = []
        for record in records:
            fs = ordered_automated_findings_for_tool(record['key'])
            ordered_for_screenshots.extend(fs)
            if fs:
                template = REPORT_AUTOMATED_PROSE['findingsSingular' if len(fs) == 1 else 'findingsPlural']
                para_before_fragments(
                    boundary,
                    prose_fragments(template, 'tool', [tool_fragment(record['label'])]),
                    'Normal',
                )
                # Page-led nesting: each page/scope appears once, with every
                # error on it nested beneath (page -> error -> criteria),
                # rather than repeating the page per error.
                last_scope = None
                for f in fs:
                    fields = automated_finding_report_fields(f)
                    for key in finding_field_order:
                        if key == 'scope':
                            if fields['scope'] != last_scope:
                                add_fragments(bullet_before(boundary, ''), fields['scope'])
                                last_scope = fields['scope']
                        elif key == 'description':
                            subbullet_before(boundary, fields['description'], level=1)
                        elif key == 'criteria' and presentation.get('showFindingCriterion') is not False:
                            for display, url in fields['criteria']:
                                wcag_subbullet_before(boundary, display, url, level=2)
                        elif key == 'severity' and fields['severity']:
                            subbullet_before(boundary, fields['severity'], level=2)
            elif record['selected'] and has_no_error_confirmation(record['key']):
                para_before_fragments(
                    boundary,
                    prose_fragments(REPORT_AUTOMATED_PROSE['noErrors'], 'tool', [tool_fragment(record['label'])]),
                    'Normal',
                )

        for f in ordered_for_screenshots:
            finding_screenshots(boundary, f)

    # Findings logged by hand, with no tool behind them. Each prints under the
    # test area of its own check, else the first area holding a check for its
    # first criterion, else under a heading of its own after the last area.
    def criterion_check_ids(code):
        coverage = data.get('criterionCoverage')
        rows = coverage.get('criteria') if isinstance(coverage, dict) else None
        for row in rows if isinstance(rows, list) else []:
            if isinstance(row, dict) and str(row.get('criterion') or '').strip() == code:
                question_ids = row.get('questionIds')
                failure_ids = row.get('failureQuestionIds')
                return (question_ids if isinstance(question_ids, list) else []) + (failure_ids if isinstance(failure_ids, list) else [])
        return []

    def finding_area(f, area_groups):
        def holding(ids):
            return next((qids for qids in area_groups if any(qid in ids for qid in qids)), None)
        own = holding([finding_text(f.get('questionId')).strip(JS_SPACE)])
        if own:
            return own
        codes = [re.search(r'\d+\.\d+\.\d+', display) for display, _ in finding_criteria(f)]
        code = next((match.group(0) for match in codes if match), '')
        return holding(criterion_check_ids(code)) if code else None

    def logged_scope(f):
        ids = recorded_finding_page_ids(f)
        scope = answer_scope_fragments({'pages': ids}, explicit_pages=f.get('siteWide') is False) or page_fragments(ids, unique=True)
        return scope_with_state(scope or [{'text': REPORT_AUTOMATED_PROSE['pageNotRecordedLabel']}], finding_state_label(f))

    def finding_criterion_lines(f):
        if presentation.get('showFindingCriterion') is False:
            return []
        return criterion_lines(finding_criteria(f), lambda entry: entry[0])

    def logged_finding_block(boundary, f):
        description = finding_text(f.get('description')).strip(JS_SPACE)
        title = issue_title(description, REPORT_AUTOMATED_PROSE['missingDescription'])
        heading_before(boundary, XML_UNPRINTABLE.sub('', title))
        for template, criteria in finding_criterion_lines(f):
            fragments = []
            for index, (display, link) in enumerate(criteria):
                if index:
                    fragments.append({'text': ' and ' if index == len(criteria) - 1 else ', '})
                fragments.append({'text': display, 'url': link})
            para_before_fragments(boundary, prose_fragments(template, 'criteria', fragments), 'Normal')
        para_before_fragments(boundary, logged_scope(f))
        if carried_finding(f):
            para_before(boundary, sentence(REPORT_COPY['not_checked_again']), 'Normal')
        if mixed_finding_sources(f):
            para_before(boundary, REPORT_COPY['mixed_finding_source'], 'Normal')
        clean = JS_WHITESPACE.sub(' ', description)
        if clean and clean != title:
            for line in description.splitlines():
                if line.strip(JS_SPACE):
                    para_before(boundary, XML_UNPRINTABLE.sub('', line), 'Normal')
        severity = automated_finding_report_fields(f).get('severity')
        if severity:
            para_before(boundary, severity, 'Normal')
        recommendation = re.sub(r'\s+', ' ', str(f.get('recommendation') or '')).strip()
        if recommendation:
            para_before(boundary, sentence(REPORT_COPY['finding_recommendation'].format(recommendation=recommendation)), 'Normal')
        finding_screenshots(boundary, f)

    logged_findings = sorted(
        [f for f in findings if isinstance(f, dict) and not tool_reported(f)],
        key=lambda f: (
            page_scope_sort_key(f),
            criterion_sort_key(finding_criteria(f)[0][0] if finding_criteria(f) else ''),
            finding_text(f.get('description')).lower(),
        ),
    )

    # Where each answer goes: the kit walks its own template's headings and
    # returns the insertion boundary for every group of questions.
    anchors = kit.build_anchors(paras, next_heading_after)
    section_checks = {qid for area in kit.contract['manual']['areas'] if area['anchor']['kind'] == 'section' for qid in area['questionIds']}
    test_areas = [(boundary, qids) for boundary, qids in anchors if boundary is not None and not section_checks.intersection(qids)]
    finding_areas = [(f, finding_area(f, [qids for _, qids in test_areas])) for f in logged_findings]

    for boundary, qids in anchors:
        if boundary is not None:
            label_level[0] = anchor_label_level(boundary)
            notes_block(qids, boundary)
            for f, area in finding_areas:
                if area is qids:
                    logged_finding_block(boundary, f)
    unplaced = [f for f, area in finding_areas if area is None]
    if unplaced and test_areas:
        boundary = test_areas[-1][0]
        boundary.insert_paragraph_before(REPORT_COPY['other_findings_heading'], style='Heading 3')
        label_level[0] = 4
        for f in unplaced:
            logged_finding_block(boundary, f)

    auto_heading, manual_heading = automated_section_boundaries()
    if auto_heading is not None and manual_heading is not None:
        clear_automated_template_body(auto_heading, manual_heading)
        insert_automated_report(manual_heading)
    else:
        marker = next((p for p in doc.paragraphs if p.text.strip() == '[[AUTOMATED]]'), None)
        if marker is not None:
            insert_automated_report(marker)
            remove_paragraph(marker)

    # Conformance summary — one row per WCAG 2.2 A/AA success criterion, from
    # the same coverage derivation the accessibility statement reads. "Not
    # tested" means an auditor could not test an applicable criterion, and
    # its cell carries the reason; "Not covered" means no check in the audit
    # covers the criterion. A criterion still being answered prints the
    # completion marker, so unfinished work is never read as either.
    CONFORMANCE_OUTCOMES = {
        'passing': 'Pass',
        'failing': 'Fail',
        'na': 'Not applicable',
        'untested': REPORT_COPY['not_tested_outcome'],
        'not-retested': REPORT_COPY['not_checked_again'],
        'not-assessed': REPORT_COPY['not_covered_outcome'],
    }

    def conformance_rows():
        coverage = data.get('criterionCoverage')
        rows = coverage.get('criteria') if isinstance(coverage, dict) else None
        if not isinstance(rows, list):
            return []
        out = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            criterion = str(row.get('criterion') or '').strip()
            if not criterion:
                continue
            name = re.sub(r'\s+', ' ', str(row.get('name') or criterion)).strip()
            status = str(row.get('status') or '')
            lines = [CONFORMANCE_OUTCOMES.get(status, REPORT_AUTOMATED_PROSE['completionMarker'])]
            if status == 'failing' and row.get('carriedFailure'):
                lines.append(REPORT_COPY['not_checked_again'])
            # A result set by hand prints the auditor's reason alone.
            # manualText words the same reason for the auditor's own lists.
            hand_set = row.get('handSet')
            # The reason for a result still to be confirmed waits with it.
            hand_reason = '' if isinstance(hand_set, dict) and hand_set.get('pending') else _clean_words(
                hand_set.get('reason') if isinstance(hand_set, dict) else row.get('manualText'))
            if hand_reason:
                lines.append(REPORT_COPY['not_tested_outcome_reason'].format(reason=sentence(hand_reason)))
            if status == 'untested':
                reasons = row.get('untestedReasons') if isinstance(row.get('untestedReasons'), list) else []
                for reason in reasons:
                    clean = _clean_words(reason)
                    if clean:
                        lines.append(REPORT_COPY['not_tested_outcome_reason'].format(reason=sentence(clean)))
            out.append((name, lines))
        return out

    cmarker = next((p for p in doc.paragraphs if p.text.strip() == '[[CONFORMANCE]]'), None)
    if cmarker is not None:
        rows = conformance_rows()
        if rows:
            table = doc.add_table(rows=1, cols=2)
            try:
                table.style = doc.styles['Table Grid']
            except KeyError:
                pass
            # A marked header row repeats on every page and is read by
            # assistive technology as the column headers.
            header_flag = OxmlElement('w:tblHeader')
            table.rows[0]._tr.get_or_add_trPr().append(header_flag)
            header = table.rows[0].cells
            for cell, text in zip(header, ('Success criterion', 'Outcome')):
                cell.text = ''
                run = cell.paragraphs[0].add_run(text)
                run.bold = True
                run.font.name = FONT
                run.font.size = SIZE
            for name, outcome_lines in rows:
                cells = table.add_row().cells
                for cell, lines in zip(cells, ([name], outcome_lines)):
                    cell.text = ''
                    for index, text in enumerate(lines):
                        paragraph = cell.paragraphs[0] if index == 0 else cell.add_paragraph()
                        run = paragraph.add_run(text)
                        run.font.name = FONT
                        run.font.size = SIZE
            caption_text = REPORT_COPY['conformance_caption']
            numbered_caption_before(cmarker, 'Table', caption_text)
            metadata = OxmlElement('w:tblCaption')
            metadata.set(qn('w:val'), caption_text)
            table._tbl.tblPr.insert_element_before(metadata, 'w:tblDescription', 'w:tblPrChange')
            cmarker._p.addprevious(table._tbl)
            remove_paragraph(cmarker)
        else:
            clear_paragraph_content(cmarker)
            run = cmarker.add_run(REPORT_AUTOMATED_PROSE['completionMarker'])
            run.font.name = FONT
            run.font.size = SIZE

    # Testing limitations — every check that could not be tested, then every
    # combination a tested check could not be tested in, grouped by
    # combination. A check that assesses no WCAG criterion is listed by its
    # question text. The section sits after the findings, before the first
    # closing section the template carries, and is left out when there is
    # nothing to list.
    def limitation_rows():
        coverage = data.get('criterionCoverage')
        criteria_rows = coverage.get('criteria') if isinstance(coverage, dict) else []
        criteria_by_question = {}
        for row in criteria_rows if isinstance(criteria_rows, list) else []:
            if not isinstance(row, dict):
                continue
            name = _clean_words(row.get('name') or row.get('criterion'))
            for qid in row.get('questionIds') or []:
                if name and name not in criteria_by_question.setdefault(qid, []):
                    criteria_by_question[qid].append(name)
        whole = []
        by_combination = {}
        for qid, ans in reported_answers():
            if not isinstance(ans, dict):
                continue
            state = answer_state(qid, ans)
            if state == 'untested':
                reason = not_tested_reason(ans)
                if reason:
                    whole.append((qid, reason))
            elif state in ('pass', 'fail'):
                for gap in combination_gaps(ans):
                    label = combination_label(gap)
                    by_combination.setdefault(label, []).append((qid, gap['reason']))
        return criteria_by_question, whole, by_combination

    def limitation_item(criteria_by_question, qid, reason):
        question = _clean_words((criteria_snapshot.get(qid) or {}).get('text') or report_prompt(qid, True)) or qid
        criteria_names = criteria_by_question.get(qid) or []
        if criteria_names:
            return REPORT_COPY['limitations_item'].format(criteria=', '.join(criteria_names), question=question, reason=sentence(reason))
        return REPORT_COPY['limitations_item_unmapped'].format(question=question, reason=sentence(reason))

    criteria_by_question, whole_checks, combination_rows = limitation_rows()
    if whole_checks or combination_rows:
        closing_names = ('Severity definitions', 'Summary', 'Areas to follow up')
        limitations_boundary = next(
            (p for p in doc.paragraphs if p.style.name == 'Heading 2' and p.text.strip() in closing_names),
            None,
        )
        if limitations_boundary is None:
            limitations_boundary = doc.add_paragraph('', style='Normal')

        def styled_before(text, style, size):
            p = limitations_boundary.insert_paragraph_before(text, style=style)
            for run in p.runs:
                run.font.name, run.font.size = FONT, size
                if style.startswith('Heading'):
                    run.bold = True
            return p

        styled_before(REPORT_COPY['limitations_heading'], 'Heading 2', Pt(16))
        styled_before(REPORT_COPY['limitations_intro'], 'Normal', SIZE)
        groups = []
        if whole_checks:
            groups.append((REPORT_COPY['limitations_whole_check'], whole_checks))
        groups.extend(combination_rows.items())
        for group_heading, items in groups:
            styled_before(group_heading, 'Heading 3', Pt(14))
            for qid, reason in items:
                bullet_before(limitations_boundary, limitation_item(criteria_by_question, qid, reason))
        if not limitations_boundary.text.strip() and limitations_boundary.style.name == 'Normal' and limitations_boundary._p.getnext() is None:
            remove_paragraph(limitations_boundary)

    # The severity scale prints only beside a finding that carries a
    # severity; otherwise its section goes, heading and all.
    prints_severity_scale = bool(kit.contract.get('severity')) and any(
        finding_severity_label(f) for f in (data.get('findings') or []) if isinstance(f, dict)
    )
    if not prints_severity_scale:
        removing = False
        for p in list(doc.paragraphs):
            if p.style.name == 'Heading 2':
                removing = p.text.strip() == 'Severity definitions'
            if removing:
                remove_paragraph(p)

    # Changes since the last audit — printed from the comparison a retest's
    # export carries (retestIssueComparison), never derived here, so this
    # report and the Workbench's list the same issues in the same groups.
    # The section sits just before Areas to follow up.
    def retest_entries(value):
        if not isinstance(value, list):
            return []
        out = []
        for entry in value:
            if not isinstance(entry, dict):
                continue
            title = _clean_words(entry.get('title'))
            if not title:
                continue
            page_ids = [str(pid).strip() for pid in entry.get('pageIds') or [] if str(pid).strip()]
            state = None
            if entry.get('state') is not None:
                state = str(entry.get('state')).strip()
                state = state if state in ('untested', 'unknown', 'carried') else 'unanswered'
            state_label = _clean_words(state_text(entry.get('stateLabel'))) if entry.get('kind') == 'finding' else ''
            out.append({'title': title, 'pageIds': page_ids, 'state': state, 'reason': _clean_words(entry.get('reason')),
                        'stateLabel': state_label, 'recommendation': _clean_words(entry.get('recommendation'))})
        return out

    comparison = data.get('retestIssueComparison')
    if isinstance(comparison, dict):
        def retest_scoped(entry, with_page_names):
            pages = page_fragments(normalise_sitewide_page_ids(entry['pageIds'])) if with_page_names else []
            scope = scope_with_state(pages, entry['stateLabel'])
            if not scope:
                return entry['title']
            return prose_fragments(REPORT_COPY['retest_item_pages'], 'pages', scope, title=entry['title'].rstrip('.'))

        def retest_with_pages(entry):
            return retest_scoped(entry, True)

        def retest_still_failing_line(entry):
            line = retest_with_pages(entry)
            if not entry['recommendation']:
                return line
            remedy = REPORT_COPY['finding_recommendation'].format(recommendation=entry['recommendation'])
            if isinstance(line, str):
                return f'{sentence(line)} {sentence(remedy)}'
            ending = ''.join(run['text'] for run in line)[-1:]
            stop = '' if ending in '.!?' else '.'
            return line + [{'text': f'{stop} {sentence(remedy)}'}]

        def retest_not_retested_line(entry):
            if entry['state'] == 'untested':
                if entry['reason']:
                    return REPORT_COPY['retest_item_untested_reason'].format(title=entry['title'], reason=sentence(entry['reason']))
                return REPORT_COPY['retest_item_untested'].format(title=entry['title'])
            if entry['state'] == 'carried':
                return REPORT_COPY['retest_item_carried'].format(title=entry['title'])
            if entry['state'] == 'unknown':
                return REPORT_COPY['retest_item_not_in_audit'].format(title=entry['title'])
            return REPORT_COPY['retest_item_unanswered'].format(title=entry['title'])

        retest_groups = []
        for key, list_key, line, intro in (
            ('retest_fixed', 'fixed', lambda entry: retest_scoped(entry, False), ''),
            ('retest_still_failing', 'stillFailing', retest_still_failing_line, ''),
            ('retest_new', 'newIssues', retest_with_pages, ''),
            ('retest_not_retested', 'notRetested', retest_not_retested_line, REPORT_COPY['retest_not_retested_intro']),
        ):
            entries = retest_entries(comparison.get(list_key))
            if entries:
                retest_groups.append((REPORT_COPY[key].format(count=len(entries)), intro, [line(entry) for entry in entries]))
        retest = data.get('retest')
        base_date = parse_report_date(retest.get('baseAuditDate')) if isinstance(retest, dict) else None
        retest_intro = (REPORT_COPY['retest_intro_dated'].format(month=base_date.strftime('%B %Y'))
                        if base_date else REPORT_COPY['retest_intro'])

        retest_boundary = next(
            (p for p in doc.paragraphs if p.style.name == 'Heading 2' and p.text.strip() == 'Areas to follow up'),
            None,
        )
        if retest_boundary is None:
            retest_boundary = doc.add_paragraph('', style='Normal')

        def retest_before(text, style, size):
            p = retest_boundary.insert_paragraph_before(text, style=style)
            for run in p.runs:
                run.font.name, run.font.size = FONT, size
                if style.startswith('Heading'):
                    run.bold = True
            return p

        retest_before(REPORT_COPY['retest_heading'], 'Heading 2', Pt(16))
        retest_before(retest_intro, 'Normal', SIZE)
        if not retest_groups:
            retest_before(REPORT_COPY['retest_none'], 'Normal', SIZE)
        for group_heading, group_intro, lines in retest_groups:
            retest_before(group_heading, 'Heading 3', Pt(14))
            if group_intro:
                retest_before(group_intro, 'Normal', SIZE)
            for line in lines:
                if isinstance(line, list):
                    add_fragments(bullet_before(retest_boundary, ''), line)
                else:
                    bullet_before(retest_boundary, line)
        if not retest_boundary.text.strip() and retest_boundary.style.name == 'Normal' and retest_boundary._p.getnext() is None:
            remove_paragraph(retest_boundary)

    # Areas to follow up — from structured items, each with its page reference.
    fmarker = next((p for p in doc.paragraphs if p.text.strip() == '[[FOLLOWUP]]'), None)
    if fmarker is not None:
        by_id = {p['id']: p.get('name', '') for p in sample_pages}

        def page_names(ids):
            out = ['Site-wide' if i == 'site-wide' else by_id.get(i, '') for i in normalise_sitewide_page_ids(ids or [])]
            return [x for x in out if x]

        lines = []
        covered_recommendation_qids = set()
        for it in follow_up_items:
            text = re.sub(r'\s+', ' ', (it.get('text') or '').strip())
            if not text:
                continue
            for qid in it.get('sourceRecommendations') or []:
                if isinstance(qid, str) and qid.strip():
                    covered_recommendation_qids.add(qid.strip())
            pgs = page_names(it.get('pages'))
            lines.append(text + (f" ({', '.join(pgs)})" if pgs else ''))
        seen = set(lines)
        for qid, ans in reported_answers():
            if qid in covered_recommendation_qids:
                continue
            text = re.sub(r'\s+', ' ', (ans.get('recommendation') or '').strip())
            if not text:
                continue
            pgs = page_names(ans.get('pages'))
            line = text + (f" ({', '.join(pgs)})" if pgs else '')
            if line not in seen:
                lines.append(line)
                seen.add(line)
        if not lines:
            lines = ['[to be completed]']
        for ln in lines:
            bullet_before(fmarker, ln)
        fmarker._p.getparent().remove(fmarker._p)

    readiness_options = data.get('reportReadinessOptions') if isinstance(data.get('reportReadinessOptions'), dict) else {}
    if readiness_options.get('unresolvedReviewDisposition') == 'appendix':
        if isinstance(data.get('scannerReviewItems'), list):
            unresolved_reviews = [item for item in data.get('scannerReviewItems') if isinstance(item, dict) and item.get('disposition') == 'unresolved']
        else:
            unresolved_reviews = [item for item in (data.get('scannerPointers') or []) if isinstance(item, dict)]
        if unresolved_reviews:
            appendix_heading = doc.add_paragraph(REPORT_COPY['review_appendix_heading'], style='Heading 2')
            for run in appendix_heading.runs:
                run.font.name, run.font.size, run.bold = FONT, Pt(16), True
            appendix_intro = doc.add_paragraph(REPORT_COPY['review_appendix_intro'], style='Normal')
            for run in appendix_intro.runs:
                run.font.name, run.font.size = FONT, SIZE
            for index, review in enumerate(unresolved_reviews, start=1):
                description = re.sub(r'\s+', ' ', str(review.get('description') or review.get('check') or '')).strip() or REPORT_COPY['review_appendix_item'].format(number=index)
                details = []
                rule_id = str(review.get('ruleId') or '').strip()
                if rule_id:
                    details.append(REPORT_COPY['review_appendix_rule'].format(rule=rule_id))
                context = review.get('context') if isinstance(review.get('context'), dict) else {}
                page_id = review.get('page') or context.get('pageId')
                page = 'Site-wide' if page_id == 'site-wide' else page_by_id.get(page_id, '')
                if page:
                    details.append(REPORT_COPY['review_appendix_page'].format(page=page))
                page_state = state_text(review.get('pageState')) or state_text(context.get('stateLabel'))
                if page_state:
                    details.append(REPORT_COPY['review_appendix_state'].format(state=page_state))
                text = description + (f" {' '.join(details)}" if details else '')
                paragraph = doc.add_paragraph(text, style=BULLET)
                for run in paragraph.runs:
                    run.font.name, run.font.size = FONT, SIZE

    # Rebuild the core properties immediately before saving, so nothing
    # inherited from the template reaches the reader.
    # Use the raw title, not the rendered one: project_title may hold a
    # hyperlink RichText fragment by this point, and core properties take
    # plain text with a 255-character limit.
    generation_manifest['metadata'] = apply_core_properties(
        doc,
        str(pd.get('project-title') or '').strip(),
        report_dates,
        organisation=str(pd.get('organisation') or pd.get('tester-organisation') or '').strip(),
    )
    leave_out_attached_templates(doc)

    caption_numbers = {'Figure': 0, 'Table': 0}
    for field in doc.element.body.iter(qn('w:fldSimple')):
        if field in caption_fields:
            label, run = caption_fields[field]
            caption_numbers[label] += 1
            run.text = str(caption_numbers[label])

    tpl.save(out_path)
    _cleanup_temp_images()
    image_counts = generation_manifest['images']
    readiness_signals = audit_readiness_signals(data, template_validation)
    readiness_signals['imageDisclosure'] = generation_image_disclosure(readiness_signals, image_counts)
    generation_manifest['readiness'] = evaluate_report_readiness(readiness_signals)
    generation_manifest['status'] = 'completed-with-warnings' if image_counts['skipped'] or image_counts['failed'] else 'completed'
    manifest_path = report_manifest_path(out_path)
    try:
        write_generation_manifest(manifest_path, generation_manifest)
    except Exception as error:
        print(REPORT_COPY['manifest_failed'].format(error=str(error) or error.__class__.__name__), file=sys.stderr)
        print(json.dumps(generation_manifest, ensure_ascii=False, indent=2), file=sys.stderr)
        return 3
    print(REPORT_COPY['report_written'].format(path=out_path))
    print(REPORT_COPY['image_summary'].format(
        inserted=image_counts['inserted'],
        skipped=image_counts['skipped'],
        failed=image_counts['failed'],
    ))
    readiness = generation_manifest['readiness']
    print(REPORT_COPY['readiness_summary'].format(status=REPORT_COPY['readiness_status_' + readiness['status']]))
    print(REPORT_COPY['manifest_written'].format(path=manifest_path))
    return 0


def main():
    try:
        return _run_main()
    finally:
        _cleanup_temp_images()


if __name__ == '__main__':
    raise SystemExit(main())
