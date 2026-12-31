#!/usr/bin/env python3
"""Focused smoke for selectable report formats (report kits).

One Word report format ships: the twelve-area report the generator produces
by default. Any further format is an overlay kit, loaded from
$FETTLE_OVERLAY/report-kit/kits/. This smoke builds an invented overlay
format (tests/fixtures/invented-overlay/) and proves that the public
registry ships the twelve-area format alone, that with no overlay nothing
else is offered, that an overlay format generates beside the default from one
audit with its own section names, that the default is untouched by the
choice existing, that an unknown format is refused rather than silently
substituted, that a malformed overlay is refused, and that the registry the
generator reads and the mirror the Workbench validates against name the
same shipped formats.

Run: python tests/python/smoke_report_kits.py
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

# No overlay unless a check builds one: the formats offered must never depend
# on what happens to sit beside the checkout.
os.environ['FETTLE_OVERLAY'] = ''

import generate_report  # noqa: E402
from invented_overlay import (  # noqa: E402
    INVENTED_KIT_ID, INVENTED_UNMAPPED_QID, build_invented_overlay,
    invented_section_label, overlay_environment,
)
from report_content_contract import overlay_kit_records, overlay_root  # noqa: E402

GENERATION_DATE = '2026-03-20'

failures = 0


def check(condition, message, detail=''):
    global failures
    if condition:
        print('  OK ' + message)
    else:
        failures += 1
        print('  FAIL ' + message + (f'\n       {detail}' if detail else ''))


def paragraph_text(paragraph):
    return ''.join(node.text or '' for node in paragraph._p.xpath('.//w:t')).strip()


def headings(path):
    """Every heading in the document, as (style, text)."""
    return [
        (paragraph.style.name, paragraph_text(paragraph))
        for paragraph in Document(path).paragraphs
        if paragraph.style.name.startswith('Heading') and paragraph_text(paragraph)
    ]


def all_text(path):
    return [paragraph_text(paragraph) for paragraph in Document(path).paragraphs]


def base_audit():
    """A default-bank audit: nothing a shipped question pack restores."""
    return {
        'preferences': {'reportTextStyle': 'structured'},
        'projectDetails': {
            'project-title': 'Report kit smoke',
            'project-url': 'https://example.test',
            'project-summary': 'Fixture for the selectable report formats.',
            'tester-name': 'Accessibility tester',
            'tester-department': 'Digital Accessibility',
            'audit-date': '2026-02',
            'publication-date': '2026-03',
            'browsers': ['Chrome'],
            'browserVersions': {'Chrome': '125'},
            'automatedTools': [],
            'contacts': [
                {'name': 'Alex Fairweather', 'email': 'alex.fairweather@example.test',
                 'phone': '', 'other': '', 'methods': ['email']},
            ],
        },
        'samplePages': [{'id': 'home', 'name': 'Home', 'url': 'https://example.test'}],
        'checklist': {
            's-summary-text': {'details': 'Summary text.'},
            'q-p2-keyboard-access': {
                'answer': 'no',
                'pages': ['home'],
                'observed': 'The filter chips did not respond to Enter or Space.',
            },
            'q-p1-alttext-exists': {
                'answer': 'yes',
                'passResult': 'Images carried text alternatives on the sample page.',
            },
            'q-p4-jaws-read-all': {
                'answer': 'yes',
                'passResult': 'The screen reader spoke the whole of the content tested.',
            },
        },
        'criteriaSnapshot': {
            'q-p2-keyboard-access': {'failOn': 'no'},
            'q-p1-alttext-exists': {'failOn': 'no'},
            'q-p4-jaws-read-all': {'failOn': 'no'},
        },
        'findings': [],
        'followUpItems': [],
    }


def pack_composed_audit():
    """The same audit with the checks a shipped question pack restores."""
    audit = base_audit()
    audit['checklist']['q-p2-spellcheck'] = {
        'answer': 'yes',
        'passResult': 'Browser spellcheck worked in the tested free-text fields.',
    }
    audit['checklist']['q-p3-desktop-custom'] = {
        'answer': 'no',
        'pages': ['home'],
        'observed': 'Chrome kept the search box visible; Edge hid the search icon.',
        'browserIssues': ['Edge'],
    }
    audit['criteriaSnapshot']['q-p2-spellcheck'] = {
        'reportPrompt': 'Which free-text fields does the site provide?',
        'failOn': 'no',
    }
    audit['criteriaSnapshot']['q-p3-desktop-custom'] = {'failOn': 'no'}
    return audit


def generate(directory, audit, name, extra_arguments=(), overlay=''):
    source = directory / f'{name}.json'
    output = directory / f'{name}.docx'
    source.write_text(json.dumps(audit), encoding='utf-8')
    result = subprocess.run(
        [sys.executable, str(KIT / 'generate_report.py'), str(source), str(output),
         '--generation-date', GENERATION_DATE, *extra_arguments],
        capture_output=True, text=True, env=overlay_environment(overlay),
    )
    return result, output


def main():
    print('Report kits')

    # ---- the shipped formats ----
    registry = json.loads((KIT / 'report-kits.json').read_text(encoding='utf-8'))
    registry_ids = [record['id'] for record in registry['kits']]
    check(registry_ids == ['twelve-area'],
          'the registry ships the twelve-area format alone', str(registry_ids))
    check(registry['defaultKit'] == 'twelve-area',
          'the twelve-area format is the default')
    check(all(record['files'] == ['report_template_tagged.docx'] for record in registry['kits']),
          'the registry lists the shipped format\'s template as its only file',
          str([record.get('files') for record in registry['kits']]))
    check(list(generate_report.REPORT_KITS) == registry_ids
          and generate_report.DEFAULT_REPORT_KIT_ID == registry['defaultKit'],
          'with no overlay the generator builds exactly the formats the registry lists',
          str(list(generate_report.REPORT_KITS)))
    check(not (KIT / 'kits').exists() and not (KIT / 'report_kit_v1.py').exists(),
          'no further format\'s files sit in the public report kit')

    # ---- where an overlay is looked for ----
    # The full rule, and its agreement with the JavaScript resolver, is
    # tests/python/smoke_fettle_overlay.py; the generator reads it here.
    sibling = ROOT.parent / 'fettle-private'
    in_repository = ROOT / 'private'
    expected = sibling if sibling.is_dir() else (in_repository if in_repository.is_dir() else None)
    check(overlay_root({}) == (str(expected) if expected else None),
          'with FETTLE_OVERLAY unset the overlay is the sibling fettle-private checkout, else the repository\'s private/ folder, if either is there',
          repr(overlay_root({})))
    check(not overlay_root({'FETTLE_OVERLAY': ''}),
          'an empty FETTLE_OVERLAY turns the overlay off', repr(overlay_root({'FETTLE_OVERLAY': ''})))
    check(not overlay_root({'FETTLE_OVERLAY': str(ROOT / 'no-such-overlay')}),
          'a FETTLE_OVERLAY naming no folder loads no overlay')
    check(overlay_root({'FETTLE_OVERLAY': str(KIT)}) == str(KIT),
          'FETTLE_OVERLAY names the overlay when set')

    # Packs restore checks that left the default bank. Every shipped format
    # has to anchor them, or choosing a format would silently drop a
    # pack-composed audit's answers from its report.
    pack_ids = {'q-p2-spellcheck', 'q-p3-desktop-custom'}
    readability = json.loads((ROOT / 'docs' / 'question-packs' / 'readability-bda.json').read_text(encoding='utf-8'))
    for operation in readability.get('operations') or []:
        question_id = (operation.get('question') or {}).get('id') or ''
        if operation.get('op') in ('add', 'restore') and question_id.startswith('q-'):
            pack_ids.add(question_id)
    check(len(pack_ids) >= 6, 'the pack-restored checks are all counted', str(len(pack_ids)))
    for kit_id, kit in generate_report.REPORT_KITS.items():
        anchored = set()
        for area in kit.contract['manual']['areas']:
            anchored.update(area['questionIds'])
        check(pack_ids <= anchored,
              f'the {kit_id} format anchors every check a pack restores',
              str(sorted(pack_ids - anchored)))

    # The Workbench validates a chosen format against its own mirror of the
    # registry; a mirror that drifts would offer a format the generator
    # cannot build.
    bank = (ROOT / 'app' / 'question-bank.js').read_text(encoding='utf-8')
    block = re.search(r'const SHIPPED_REPORT_KITS = Object\.freeze\(\[(.*?)\]\);', bank, re.DOTALL)
    mirrored = re.findall(r"id: '([^']+)', label: '([^']+)'", block.group(1) if block else '')
    check(mirrored == [(record['id'], record['label']) for record in registry['kits']],
          'the question bank mirrors the registry ids and labels', str(mirrored))
    check((ROOT / 'extension' / 'shared' / 'question-bank.js').read_text(encoding='utf-8') == bank,
          'the Scanner mirror of the question bank is byte-identical')

    with tempfile.TemporaryDirectory() as temporary:
        directory = Path(temporary)
        overlay = build_invented_overlay(directory)
        records = overlay_kit_records(str(overlay))
        check([record['id'] for record in records] == [INVENTED_KIT_ID],
              'the invented overlay holds one format', str([record['id'] for record in records]))
        overlay_kits, overlay_default = generate_report.load_report_kits(overlay_records=records)
        check(list(overlay_kits) == registry_ids + [INVENTED_KIT_ID] and overlay_default == registry['defaultKit'],
              'an overlay format is offered after the registry formats, and the default stays',
              str(list(overlay_kits)))
        invented = overlay_kits[INVENTED_KIT_ID]
        check(invented.contract_schema_version == 2 and 'severity' not in invented.contract,
              'the overlay format loads its own contract, without the severity block')

        # ---- a malformed overlay is refused ----
        def refused(mutate, label):
            broken = [dict(record) for record in records]
            mutate(broken[0])
            try:
                generate_report.load_report_kits(overlay_records=broken)
            except generate_report.ReportKitError as error:
                check(True, label, str(error))
                return
            check(False, label)
        refused(lambda record: record.update(id='twelve-area'),
                'an overlay format repeating a shipped id is refused')
        refused(lambda record: record.update(id='Not Kebab'),
                'an overlay format id that is not kebab-case is refused')
        refused(lambda record: record.update(files=['example_sections_kit.py']),
                'an overlay format that does not list its own template is refused')
        refused(lambda record: record.update(files=['../escape.docx']),
                'an overlay format listing a file outside its folder is refused')
        refused(lambda record: record.update(files=['missing.docx']),
                'an overlay format listing a file that is not there is refused')

        # ---- both formats generate from one audit ----
        audit = pack_composed_audit()
        audit['checklist'][INVENTED_UNMAPPED_QID] = {
            'answer': 'no', 'pages': ['home'],
            'observed': 'Grey placeholder text fell below the contrast minimum.',
        }
        audit['criteriaSnapshot'][INVENTED_UNMAPPED_QID] = {'failOn': 'no'}
        default_result, default_output = generate(directory, audit, 'default', overlay=overlay)
        invented_audit = dict(audit)
        invented_audit['preferences'] = dict(audit['preferences'], reportKit=INVENTED_KIT_ID)
        invented_result, invented_output = generate(directory, invented_audit, 'invented', overlay=overlay)

        check(default_result.returncode == 0 and default_output.exists(),
              'the default format generates a document', default_result.stderr)
        check(invented_result.returncode == 0 and invented_output.exists(),
              'the overlay format generates a document', invented_result.stderr)

        # ---- each format produces its own shape ----
        default_areas = [text for style, text in headings(default_output)
                         if style == 'Heading 3' and re.match(r'\d+\.', text)]
        invented_areas = [text for style, text in headings(invented_output)
                          if style == 'Heading 3' and re.match(r'\d+\.', text)]
        check(len(default_areas) == 12 and not any('Example section' in text for text in default_areas),
              'the default document keeps its twelve numbered areas', str(default_areas))
        check(invented_areas == [invented_section_label(number) for number in range(1, 13)],
              'the overlay document carries its own section names', str(invented_areas))

        default_text = '\n'.join(all_text(default_output))
        invented_text = '\n'.join(all_text(invented_output))
        check('The filter chips did not respond to Enter or Space.' in invented_text,
              'the overlay format renders a check it anchors')
        check('Browser spellcheck worked in the tested free-text fields.' in invented_text,
              'the overlay format renders a pack-restored check it anchors')
        check('Grey placeholder text fell below the contrast minimum.' in default_text
              and 'Grey placeholder text fell below the contrast minimum.' not in invented_text,
              'a check the overlay format leaves unmapped reaches only the default document')

        # ---- the default is unchanged by the choice existing ----
        unselected_audit = dict(audit)
        unselected_audit['preferences'] = {'reportTextStyle': 'structured'}
        unselected_result, unselected_output = generate(directory, unselected_audit, 'unselected')
        overlay_result, overlay_output = generate(directory, unselected_audit, 'unselected-overlay', overlay=overlay)
        selected_audit = dict(audit)
        selected_audit['preferences'] = dict(audit['preferences'], reportKit='twelve-area')
        selected_result, selected_output = generate(directory, selected_audit, 'selected')
        check(unselected_result.returncode == 0 and selected_result.returncode == 0 and overlay_result.returncode == 0,
              'an audit naming no format and one naming the default both generate')
        check(all_text(unselected_output) == all_text(selected_output),
              'naming the default format produces the same document as naming none')
        check(all_text(unselected_output) == all_text(overlay_output),
              'an overlay being present leaves the default document unchanged')

        # ---- per-finding severity prints in the twelve-area format only ----
        check(generate_report.REPORT_SEVERITY_CONTRACT['kits'] == ['twelve-area']
              and 'severity' in generate_report.REPORT_KITS['twelve-area'].contract,
              'only the twelve-area format contract carries the severity block')

        severity_finding = {
            'id': 1, 'section': 'p1-automated', 'tool': 'axe',
            'page': 'home', 'pages': ['home'],
            'description': 'A control did not expose an accessible name.',
            'wcag': '4.1.2', 'wcagText': '4.1.2 Name, Role, Value',
            'wcagCriteria': [{'wcag': '4.1.2', 'wcagText': '4.1.2 Name, Role, Value'}],
            'screenshotState': 'not-required',
        }
        plain_audit = base_audit()
        plain_audit['projectDetails']['automatedTools'] = ['axe']
        plain_audit['findings'] = [dict(severity_finding)]
        rated_audit = json.loads(json.dumps(plain_audit))
        rated_audit['findings'][0]['severity'] = 'critical'

        for kit_id, expect_term in ((INVENTED_KIT_ID, False), ('twelve-area', True)):
            plain_audit['preferences'] = dict(plain_audit['preferences'], reportKit=kit_id)
            rated_audit['preferences'] = dict(rated_audit['preferences'], reportKit=kit_id)
            plain_result, plain_output = generate(directory, plain_audit, f'{kit_id}-unrated', overlay=overlay)
            rated_result, rated_output = generate(directory, rated_audit, f'{kit_id}-rated', overlay=overlay)
            check(plain_result.returncode == 0 and rated_result.returncode == 0,
                  f'the {kit_id} format generates from a rated and an unrated audit',
                  plain_result.stderr + rated_result.stderr)
            rated_text = all_text(rated_output)
            severity_prose = generate_report.REPORT_SEVERITY_CONTRACT['prose']['findingSeverity']
            critical_term = severity_prose.format(severity=generate_report.REPORT_SEVERITY_LABELS['critical'])
            check((critical_term in rated_text) is expect_term,
                  f'the {kit_id} format {"prints the recorded severity term" if expect_term else "prints no severity term at all"}',
                  str([line for line in rated_text if line.startswith(severity_prose.split('{', 1)[0])]))
            check((all_text(plain_output) == rated_text) is not expect_term,
                  f'a recorded severity {"changes the" if expect_term else "leaves the"} {kit_id} document'
                  f'{"" if expect_term else " unchanged"}')
            check('Severity: Critical' not in all_text(plain_output),
                  f'an unrated audit prints no severity term in the {kit_id} format')

        # ---- the choice travels with the audit, and the command line wins ----
        manifest = json.loads(
            Path(generate_report.report_manifest_path(str(invented_output))).read_text(encoding='utf-8')
        )
        check(manifest['templateValidation']['kit'] == INVENTED_KIT_ID,
              'the generation manifest records the format the audit asked for',
              str(manifest['templateValidation'].get('kit')))
        override_result, override_output = generate(
            directory, invented_audit, 'override', ('--report-kit', 'twelve-area'), overlay=overlay)
        check(override_result.returncode == 0
              and 'Detailed findings' in [text for _, text in headings(override_output)]
              and not any('Example section' in text for _, text in headings(override_output)),
              'the command line overrides the format the audit asks for', override_result.stderr)

        # ---- without the overlay, its format is unknown ----
        missing_result, missing_output = generate(directory, invented_audit, 'no-overlay')
        check(missing_result.returncode == 2 and not missing_output.exists(),
              'an audit naming an overlay format stops the run when no overlay is loaded',
              missing_result.stderr)

        # ---- an unknown format is refused, not substituted ----
        unknown_flag, unknown_flag_output = generate(
            directory, audit, 'unknown-flag', ('--report-kit', 'wide-margin'), overlay=overlay)
        check(unknown_flag.returncode == 2 and not unknown_flag_output.exists(),
              'an unknown format on the command line stops the run and writes nothing')
        check('wide-margin' in unknown_flag.stderr and f'twelve-area, {INVENTED_KIT_ID}' in unknown_flag.stderr,
              'the refusal names the format asked for and the formats available',
              unknown_flag.stderr)
        unknown_audit = dict(audit)
        unknown_audit['preferences'] = dict(audit['preferences'], reportKit='wide-margin')
        unknown_stored, unknown_stored_output = generate(directory, unknown_audit, 'unknown-stored')
        check(unknown_stored.returncode == 2 and not unknown_stored_output.exists(),
              'an unknown format stored in the audit stops the run and writes nothing')

    print('\nFAILED (%d)' % failures if failures else '\nAll report kit checks passed')
    return 1 if failures else 0


if __name__ == '__main__':
    raise SystemExit(main())
