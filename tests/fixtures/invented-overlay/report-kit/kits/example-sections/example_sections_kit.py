"""An invented overlay report format for the public smokes.

The public report kit ships one format. Loading a second format from an
overlay, choosing between two, and refusing a bad one can only be exercised
with two, so the smokes build this invented one with
tests/python/invented_overlay.py. That helper copies this folder into a
temporary overlay and writes the template beside it: the shipped tagged
template with its twelve numbered areas renamed "N. Example section X".

The format answers the shipped contract's checks under those invented names,
leaves one check unmapped so a smoke can tell the two formats apart, and
prints no per-finding severity. Its converter_section_maps() gives the Word
converter the same invented headings, so a report in this shape converts
back to an export only when the overlay is present. Nothing in it comes from
any organisation's report.
"""

import copy
import os
import re
import sys

KIT_DIRECTORY = os.path.dirname(os.path.abspath(__file__))
TEMPLATE = os.path.join(KIT_DIRECTORY, 'report_template_tagged.docx')

# Mapped by the shipped format and deliberately left out of this one.
UNMAPPED_QID = 'q-p1-text-contrast'


def section_label(number):
    return f'{number}. Example section {chr(64 + number)}'


def invented_contract(shipped):
    """The shipped contract under invented area names, one check unmapped,
    and no severity block."""
    contract = copy.deepcopy(shipped)
    contract.pop('severity', None)
    for area in contract['manual']['areas']:
        anchor = area['anchor']
        if anchor['kind'] == 'area':
            area['label'] = section_label(anchor['area'])
        else:
            area['label'] = f"{area['label']} (example)"
        area['questionIds'] = [qid for qid in area['questionIds'] if qid != UNMAPPED_QID]
    return contract


def converter_section_maps():
    """Invented numbered sections for word_report_to_json.py, keyed by
    lower-cased wording: the twelve areas by number, one sub-section under
    section 13, and one platform pair under section 14."""
    from report_content_contract import REPORT_CONTENT_CONTRACT
    contract = invented_contract(REPORT_CONTENT_CONTRACT)
    numbered = {
        area['anchor']['area']: list(area['questionIds'])
        for area in contract['manual']['areas'] if area['anchor']['kind'] == 'area'
    }
    subsections = {(13, 'example sub-section'): ['q-p2-spellcheck']}
    platforms = {('example feature', 'ios'): ['q-p3-tts-ios']}
    return numbered, subsections, platforms, 14


def build_report_kit(record, ReportKit):
    """The finished format, for generate_report.py's overlay loader."""
    # The generator is mid-import when it loads overlay kits, so its shared
    # constants are read from the module that defines ReportKit.
    host = sys.modules[ReportKit.__module__]
    contract = invented_contract(host.REPORT_CONTENT_CONTRACT)
    area_qids, section_qids, area_labels = host.report_anchor_mappings(contract['manual']['areas'])
    report_qids = set()
    for ids in list(area_qids.values()) + list(section_qids.values()):
        report_qids.update(ids)

    def validate_body(records, heading_indexes, add_error, copy_text):
        found = {}
        for entry in records:
            match = re.match(r'(\d+)\.', entry['text']) if entry['style'] == 'Heading 3' else None
            if match:
                found.setdefault(int(match.group(1)), []).append(entry)
        for area in sorted(area_qids):
            entries = found.get(area, [])
            if len(entries) != 1:
                add_error(
                    'missing-area-heading',
                    copy_text['missing_heading'].format(style='Heading 3', name=area_labels[area]),
                    f'Heading 3 area {area}',
                )
        return {'requiredAreas': sorted(area_qids)}

    def build_anchors(paragraphs, next_heading_after):
        anchors = []
        for index, paragraph in enumerate(paragraphs):
            style, text = paragraph.style.name, paragraph.text.strip()
            if style == 'Heading 3':
                match = re.match(r'(\d+)\.', text)
                area = int(match.group(1)) if match else None
                if area in area_qids:
                    anchors.append((next_heading_after(index), area_qids[area]))
            elif style == 'Heading 2' and text == 'Accessibility statement inputs':
                qids = section_qids.get('accessibility-statement-inputs')
                if qids:
                    anchors.append((next_heading_after(index), qids))
        return anchors

    return ReportKit(
        kit_id=record['id'],
        label=record['label'],
        contract_schema_version=record['contractSchemaVersion'],
        contract=contract,
        template=TEMPLATE,
        required_template_fields=host.REQUIRED_TEMPLATE_FIELDS,
        required_heading_2=host.REQUIRED_HEADING_2,
        required_markers=host.REQUIRED_MARKERS,
        heading_order_pairs=tuple(zip(host.REQUIRED_HEADING_2, host.REQUIRED_HEADING_2[1:])),
        marker_bounds=(
            ('[[CONFORMANCE]]', 'Conformance summary', 'Automated testing findings'),
            ('[[AUTOMATED]]', 'Automated testing findings', 'Detailed findings'),
        ),
        manual_heading='Detailed findings',
        question_heading_labels=host.QUESTION_HEADING_LABELS,
        fail_on_yes=host.FAIL_ON_YES,
        report_qids=report_qids,
        validate_body=validate_body,
        build_anchors=build_anchors,
        customisation_placement='inline',
    )
