#!/usr/bin/env python3
"""Focused smoke: an organisation's overlay report format ignores the
WCAG-EM method record.

The method record (random-sample pages, each page's selection reason, the
complete processes, the recorded conformance requirements and the method
details in projectDetails) belongs to Auditpad's own report format. This
smoke builds the invented overlay format (tests/fixtures/invented-overlay/)
and generates it from one audit twice, with and without a method record,
and proves the two documents carry exactly the same text.

Run: python tests/python/smoke_method_record_overlay.py
"""
import copy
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

failures = 0


def check(condition, message, detail=''):
    global failures
    if condition:
        print('  OK ' + message)
    else:
        failures += 1
        print('  FAIL ' + message + (f'\n       {detail}' if detail else ''))


def document_text(path):
    document = Document(str(path))
    lines = [''.join(node.text or '' for node in paragraph._p.xpath('.//w:t')) for paragraph in document.paragraphs]
    for table in document.tables:
        for row in table.rows:
            lines.append(' | '.join(cell.text for cell in row.cells))
    return lines


def overlay_audit():
    return {
        'preferences': {'reportTextStyle': 'structured', 'reportKit': INVENTED_KIT_ID},
        'projectDetails': {
            'project-title': 'Overlay method smoke',
            'project-url': 'https://example.test',
            'tester-name': 'Accessibility tester',
            'audit-date': '2026-02',
            'browsers': ['Chrome'],
            'contacts': [],
        },
        'samplePages': [
            {'id': 'home', 'name': 'Home', 'url': 'https://example.test'},
            {'id': 'news', 'name': 'News item', 'url': 'https://example.test/news/7'},
        ],
        'checklist': {
            's-summary-text': {'details': 'Summary text.'},
            'q-p2-keyboard-access': {'answer': 'no', 'pages': ['home'], 'observed': 'A control could not be reached.'},
        },
        'criteriaSnapshot': {'q-p2-keyboard-access': {'failOn': 'no'}},
        'findings': [],
        'followUpItems': [],
    }


def with_method_record(audit):
    recorded = copy.deepcopy(audit)
    recorded['samplePages'][0]['selectionReason'] = 'The page most people arrive on'
    recorded['samplePages'][1]['selection'] = 'random'
    recorded['projectDetails'].update({
        'evaluationCommissioner': 'Example Borough Council',
        'technologiesReliedUpon': 'HTML\nCSS',
        'randomSampleMethod': 'Picked from the site map',
        'randomSampleNewContent': 'no',
        'randomSampleNote': 'Nothing new.',
    })
    recorded['processes'] = [{'id': 'p1', 'name': 'Read the news', 'steps': [{'pageId': 'home', 'action': 'Select News'}, {'pageId': 'news', 'action': ''}]}]
    recorded['conformanceRequirements'] = {'nonInterference': {'outcome': 'met', 'note': ''}, 'alternateVersion': 'None'}
    return recorded


def generate(directory, audit, name, overlay):
    source = directory / f'{name}.json'
    output = directory / f'{name}.docx'
    source.write_text(json.dumps(audit), encoding='utf-8')
    result = subprocess.run(
        [sys.executable, str(KIT / 'generate_report.py'), str(source), str(output), '--generation-date', '2026-03-20'],
        capture_output=True, text=True, env=overlay_environment(overlay),
    )
    return result, output


def main():
    print('Overlay format and the WCAG-EM method record')
    with tempfile.TemporaryDirectory() as temporary:
        directory = Path(temporary)
        overlay = build_invented_overlay(directory)
        plain = overlay_audit()
        plain_result, plain_output = generate(directory, plain, 'plain', overlay)
        recorded_result, recorded_output = generate(directory, with_method_record(plain), 'recorded', overlay)
        check(plain_result.returncode == 0 and recorded_result.returncode == 0,
              'the overlay format generates from both audits', plain_result.stderr + recorded_result.stderr)
        if plain_result.returncode == 0 and recorded_result.returncode == 0:
            plain_text = document_text(plain_output)
            recorded_text = document_text(recorded_output)
            check(any('Example section' in line for line in plain_text),
                  'the document is the overlay format, with its own section names')
            check(plain_text == recorded_text,
                  'the overlay format prints the same document with or without the method record',
                  next((f'{a!r} != {b!r}' for a, b in zip(plain_text, recorded_text) if a != b), 'lengths differ'))
            check(not any('WCAG-EM' in line or 'Random sample comparison' in line for line in recorded_text),
                  'and it carries none of the default format\'s method record')
    if failures:
        print(f'\n{failures} overlay method-record check(s) failed.')
        return 1
    print('\nAll overlay method-record checks passed.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
