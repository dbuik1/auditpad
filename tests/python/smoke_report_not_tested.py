#!/usr/bin/env python3
"""Focused smoke for checks and combinations that could not be tested.

Generates a report from an audit carrying a "Could not test" answer with
its reason, a passing check with one combination not tested, an unmapped
check with a browser-only combination, a criterion no check covers and a
criterion still being answered, then reads the Word output: the
conformance table cells, the rewritten definitions, the check's own text
lines and the Testing limitations section. An overlay format (the invented
one in tests/fixtures/invented-overlay/) gains the limitations section too.
A private smoke checks the same for an organisation's own format.

Run: python tests/python/smoke_report_not_tested.py
"""
import importlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(Path(__file__).resolve().parent))

from invented_overlay import INVENTED_KIT_ID, build_invented_overlay, overlay_environment  # noqa: E402
from report_accessibility_gate import report_accessibility_failures  # noqa: E402

sys.path.insert(0, str(KIT))
generate_report = importlib.import_module('generate_report')
CONFORMANCE_VOCABULARY = importlib.import_module('make_master').CONFORMANCE_VOCABULARY

COPY = generate_report.REPORT_COPY


def vocabulary_entry(term):
    """The conformance vocabulary's definition line for one outcome term."""
    return next(entry for entry in CONFORMANCE_VOCABULARY if entry.startswith(term + ' \u2013'))


NVDA_FIREFOX = {'browser': 'Firefox', 'assistiveTech': 'NVDA'}
FIREFOX_ALONE = {'browser': 'Firefox', 'assistiveTech': ''}

failures = 0


def check(condition, message):
    global failures
    if condition:
        print(f'ok - {message}')
    else:
        failures += 1
        print(f'not ok - {message}')


def coverage_row(criterion, name, status, question_ids, reasons=None):
    return {
        'criterion': criterion,
        'name': name,
        'status': status,
        'questionIds': question_ids,
        'untestedReasons': reasons or [],
    }


FORM_REASON = 'The application form sends a live application when submitted, and no test environment was available.'
NVDA_REASON = 'NVDA stopped responding in Firefox on the test machine.'
SPELL_REASON = 'Spellcheck did not run in Firefox on the test machine'

FIXTURE = {
    'preferences': {'reportTextStyle': 'structured'},
    'projectDetails': {
        'project-title': 'Not tested smoke',
        'project-summary': 'Fixture for checks that could not be tested.',
        'browsers': ['Firefox', 'Chrome'],
        'assistiveTech': ['NVDA'],
    },
    'samplePages': [{'id': 'home', 'name': 'Home'}],
    'checklist': {
        'q-p2-keyboard-access': {'answer': 'unknown', 'passResult': 'Stale keyboard evidence.'},
        'q-p2-error-contrast': {'answer': 'custom', 'passResult': 'Custom contrast evidence.'},
        'q-p2-error-identification': {
            'answer': 'untested',
            'untestedReason': FORM_REASON,
            'reportText': 'Leftover text from an earlier answer.',
        },
        'q-p4-jaws-recognise-elements': {
            'answer': 'yes',
            'passResult': 'Controls were announced with their correct role and name.',
            'untestedCombinations': [
                {'browser': 'Firefox', 'assistiveTech': 'NVDA', 'reason': NVDA_REASON},
                {'browser': '', 'assistiveTech': 'NVDA', 'reason': 'Dropped: no browser.'},
            ],
        },
        'q-p2-spellcheck': {
            'answer': 'yes',
            'passResult': 'Browser spellcheck worked in the tested free-text fields.',
            'untestedCombinations': [{'browser': 'Firefox', 'assistiveTech': '', 'reason': SPELL_REASON}],
        },
        'q-p2-error-presentation': {
            'answer': 'untested',
            'untestedReason': '   ',
        },
    },
    'criteriaSnapshot': {
        'q-p2-error-contrast': {'options': [{'value': 'custom'}], 'failOn': 'no'},
        'q-p2-error-identification': {'text': 'Are input errors named and described in text?', 'failOn': 'no'},
        'q-p4-jaws-recognise-elements': {'text': 'Does the screen reader announce each control with its proper role and name?', 'failOn': 'no'},
        'q-p2-spellcheck': {'text': 'Is browser spellcheck functionality compatible with all text input fields?', 'failOn': 'no'},
        'q-p2-error-presentation': {'text': 'Are errors presented in the page?', 'failOn': 'no'},
    },
    'criterionCoverage': {
        'criteria': [
            dict(coverage_row('2.1.1', '2.1.1 Keyboard', 'passing', ['q-p2-keyboard-access']),
                 manualText='Auditor label – Manual assessment of keyboard access.',
                 handSet={'result': 'pass', 'reason': 'Manual assessment of keyboard access.', 'lookAgain': False}),
            dict(coverage_row('2.4.3', '2.4.3 Focus Order', 'passing', []), manualText='Focus follows the reading order.'),
            dict(coverage_row('1.4.10', '1.4.10 Reflow', 'needs-decision', []), decisionText='Note to the auditor'),
            coverage_row('3.3.1', '3.3.1 Error Identification', 'untested', ['q-p2-error-identification'], [FORM_REASON]),
            coverage_row('4.1.2', '4.1.2 Name, Role, Value', 'passing', ['q-p4-jaws-recognise-elements']),
            coverage_row('3.3.8', '3.3.8 Accessible Authentication (Minimum)', 'not-assessed', []),
            coverage_row('3.3.2', '3.3.2 Labels or Instructions', 'partial', ['q-p2-error-presentation']),
        ],
    },
}


def generate(tmp, name, kit=None, overlay=''):
    src = Path(tmp) / f'{name}.json'
    out = Path(tmp) / f'{name}.docx'
    src.write_text(json.dumps(FIXTURE), encoding='utf-8')
    command = [sys.executable, str(KIT / 'generate_report.py'), str(src), str(out)]
    if kit:
        command += ['--report-kit', kit]
    run = subprocess.run(command, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                         env=overlay_environment(overlay))
    check(run.returncode == 0, f'the {kit or "default"} report generates ({run.stderr.strip()[-300:]})')
    return Document(str(out))


def section_after(paragraphs, heading, stop_style='Heading 2'):
    texts = []
    started = False
    for p in paragraphs:
        if not started:
            started = p.style.name == 'Heading 2' and p.text.strip() == heading
            continue
        if p.style.name == stop_style:
            break
        texts.append((p.style.name, p.text.strip()))
    return texts


def main():
    with tempfile.TemporaryDirectory() as tmp:
        doc = generate(tmp, 'default')
        paragraphs = doc.paragraphs
        texts = [p.text.strip() for p in paragraphs]

        # Conformance table: two columns; "Not tested" carries its reason in
        # the same cell, "Not covered" names the missing check, and a
        # criterion still being answered prints the completion marker.
        table = next(t for t in doc.tables if t.rows[0].cells[0].text.strip() == 'Success criterion')
        cells = {row.cells[0].text.strip(): row.cells[1] for row in table.rows[1:]}
        check(len(table.columns) == 2, 'the conformance table keeps its two columns')
        by_hand = [p.text for p in cells['2.1.1 Keyboard'].paragraphs]
        check(by_hand == ['Pass', COPY['not_tested_outcome_reason'].format(reason='Manual assessment of keyboard access.')],
              f"the conformance cell includes the manual decision's reason without the auditor's label ({by_hand})")
        check('Focus follows the reading order.' in cells['2.4.3 Focus Order'].text,
              'the conformance cell includes the manual decision of an export without a separate reason')
        check(cells['1.4.10 Reflow'].text.strip() == '[to be completed]',
              'a criterion waiting for a decision prints the marker, never the note to the auditor')
        check(FIXTURE['checklist']['q-p2-keyboard-access']['passResult'] not in texts,
              'an unknown answer cannot print stale pass evidence')
        check(FIXTURE['checklist']['q-p2-error-contrast']['passResult'] in texts,
              'a configured option retains its evidence')
        untested_cell = [p.text for p in cells['3.3.1 Error Identification'].paragraphs]
        check(untested_cell == [COPY['not_tested_outcome'], COPY['not_tested_outcome_reason'].format(reason=FORM_REASON)],
              f'a criterion not tested prints "Not tested" and its reason in one cell ({untested_cell})')
        check(cells['4.1.2 Name, Role, Value'].text.strip() == 'Pass',
              'a combination not tested leaves the criterion at Pass')
        check(cells['3.3.8 Accessible Authentication (Minimum)'].text.strip() == COPY['not_covered_outcome'],
              'a criterion no check covers prints "Not covered", never "Not tested"')
        check(cells['3.3.2 Labels or Instructions'].text.strip() == '[to be completed]',
              'a criterion still being answered prints the completion marker')

        # Definitions: the report defines "Not tested" as applicable but not
        # testable, and "Not covered" follows it.
        not_tested_definition = vocabulary_entry(COPY['not_tested_outcome'])
        definition_index = next((i for i, t in enumerate(texts) if t == not_tested_definition), None)
        check(definition_index is not None, 'the report prints the "Not tested" definition')
        definition_index = len(texts) if definition_index is None else definition_index
        check(texts[definition_index + 1:definition_index + 2] == [vocabulary_entry(COPY['not_covered_outcome'])],
              'the "Not covered" definition follows it')
        check(definition_index + 1 < len(paragraphs)
              and paragraphs[definition_index + 1].style.name == paragraphs[definition_index].style.name,
              'the "Not covered" definition keeps the list style')
        check(texts[definition_index + 2:definition_index + 3] == [vocabulary_entry('[to be completed]')],
              'the legend explains the completion marker after "Not covered"')
        check(not any('not assessed in this audit' in t for t in texts),
              'the old "not assessed" definition is gone')

        # Check text: the reason alone for a check not tested, and one line
        # per combination for a tested check.
        check(COPY['not_tested_check'].format(reason=FORM_REASON) in texts, 'the check not tested prints its reason')
        check('Leftover text from an earlier answer.' not in texts,
              'text left from an earlier answer is not printed beside "Not tested"')
        check(COPY['not_tested_combination'].format(phrase=generate_report.combination_phrase(NVDA_FIREFOX), reason=NVDA_REASON) in texts,
              'a passing check gains a line for its combination not tested')
        check(not any('Dropped: no browser' in t for t in texts),
              'a combination without a browser is not printed')

        # Testing limitations: whole checks first, then one group per combination.
        section = section_after(paragraphs, COPY['limitations_heading'])
        check(bool(section), 'the Testing limitations section is written')
        headings = [t for style, t in section if style == 'Heading 3']
        check(headings == [COPY['limitations_whole_check'], generate_report.combination_label(NVDA_FIREFOX),
                           generate_report.combination_label(FIREFOX_ALONE)],
              f'limitations are grouped: whole checks first, then each combination ({headings})')
        items = [t for style, t in section if style not in ('Heading 3', 'Normal')]
        check(COPY['limitations_item'].format(criteria='3.3.1 Error Identification', question='Are input errors named and described in text?',
                                              reason=FORM_REASON) in items,
              'a whole check lists its criteria, its question and its reason')
        check(COPY['limitations_item'].format(criteria='4.1.2 Name, Role, Value',
                                              question='Does the screen reader announce each control with its proper role and name?',
                                              reason=NVDA_REASON) in items,
              'a combination lists the check it affects')
        check(COPY['limitations_item_unmapped'].format(question='Is browser spellcheck functionality compatible with all text input fields?',
                                                       reason=f'{SPELL_REASON}.') in items,
              'a check mapped to no criterion is listed by its question text')
        check(not any('Are errors presented in the page?' in t for t in items),
              'a "Could not test" answer without its reason is not listed')
        heading_order = [p.text.strip() for p in paragraphs if p.style.name == 'Heading 2']
        # No finding here carries a severity, so the severity scale is left
        # out and the limitations close the findings.
        check('Severity definitions' not in heading_order
              and heading_order[heading_order.index(COPY['limitations_heading']) + 1] == 'Areas to follow up',
              f'Testing limitations sits directly before Areas to follow up when no finding has a severity ({heading_order})')

        invented = generate(tmp, 'invented', INVENTED_KIT_ID, build_invented_overlay(tmp))
        invented_headings = [p.text.strip() for p in invented.paragraphs if p.style.name == 'Heading 2']
        check(COPY['limitations_heading'] in invented_headings and 'Severity definitions' not in invented_headings,
              f'an overlay format lists the limitations too ({invented_headings})')

        clean = dict(FIXTURE)
        clean['checklist'] = {'q-p2-error-identification': {'answer': 'yes', 'passResult': 'Errors were named.'}}
        src = Path(tmp) / 'clean.json'
        out = Path(tmp) / 'clean.docx'
        src.write_text(json.dumps(clean), encoding='utf-8')
        subprocess.run([sys.executable, str(KIT / 'generate_report.py'), str(src), str(out)], cwd=ROOT, check=True,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        check('Testing limitations' not in [p.text.strip() for p in Document(str(out)).paragraphs],
              'an audit with nothing untested has no Testing limitations section')

        gate_failures = report_accessibility_failures([Path(tmp) / 'default.docx', out])
        check(not gate_failures, 'the default-format reports pass the accessibility release gate' + ''.join(f'; {failure}' for failure in gate_failures))

    if failures:
        print(f'{failures} check(s) failed')
        sys.exit(1)
    print('smoke_report_not_tested: all checks passed')
    sys.exit(0)


if __name__ == '__main__':
    main()
