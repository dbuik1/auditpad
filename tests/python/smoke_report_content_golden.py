#!/usr/bin/env python3
"""Word renderer proof against the shared report-content golden fixture."""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
GOLDEN_PATH = ROOT / 'tests' / 'fixtures' / 'report-content-golden.json'
sys.path.insert(0, str(ROOT / 'tests' / 'python'))
from report_accessibility_gate import report_accessibility_failures  # noqa: E402


def paragraph_text(paragraph):
    return ''.join(node.text or '' for node in paragraph._p.xpath('.//w:t')).strip()


def automated_sequence(path, expected):
    expected_kinds = {record['text']: record['kind'] for record in expected}
    records = []
    in_section = False
    for paragraph in Document(path).paragraphs:
        text = paragraph_text(paragraph)
        if paragraph.style.name == 'Heading 2' and text == 'Automated testing findings':
            in_section = True
            continue
        if in_section and paragraph.style.name == 'Heading 2':
            break
        if in_section and text:
            # Word numbers a picture's caption; the preview has no number.
            if paragraph.style.name == 'Caption':
                text = re.sub(r'^Figure \d+\. ', '', text)
            records.append({'kind': expected_kinds.get(text, 'unexpected'), 'text': text})
    return records


def manual_sequence(path, expected):
    expected_kinds = {record['text']: record['kind'] for record in expected}
    records = []
    in_section = False
    for paragraph in Document(path).paragraphs:
        text = paragraph_text(paragraph)
        if paragraph.style.name == 'Heading 2' and text == 'Detailed findings':
            in_section = True
            continue
        if in_section and paragraph.style.name == 'Heading 2':
            break
        if in_section and text in expected_kinds:
            records.append({'kind': expected_kinds[text], 'text': text})
    return records


def main():
    golden = json.loads(GOLDEN_PATH.read_text(encoding='utf-8'))
    with tempfile.TemporaryDirectory() as temporary:
        source = Path(temporary) / 'audit.json'
        output = Path(temporary) / 'report.docx'
        source.write_text(json.dumps(golden['audit']), encoding='utf-8')
        subprocess.run(
            [sys.executable, str(KIT / 'generate_report.py'), str(source), str(output)],
            cwd=ROOT,
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        automated = automated_sequence(output, golden['expectedAutomatedSequence'])
        manual = manual_sequence(output, golden['expectedManualSequence'])
        gate_failures = report_accessibility_failures([output])

    print('Report-content golden fixture (Word)')
    if automated != golden['expectedAutomatedSequence']:
        print('  FAIL Word semantic sequence differs from the shared golden fixture', file=sys.stderr)
        print(json.dumps(automated, indent=2, ensure_ascii=False), file=sys.stderr)
        return 1
    print('  OK Word semantic sequence matches the shared golden fixture')
    if manual != golden['expectedManualSequence']:
        print('  FAIL Word manual sequence differs from the shared golden fixture', file=sys.stderr)
        print(json.dumps(manual, indent=2, ensure_ascii=False), file=sys.stderr)
        return 1
    print('  OK Word manual sequence matches the shared golden fixture')
    if gate_failures:
        print('  FAIL the golden report fails the accessibility release gate: ' + '; '.join(gate_failures), file=sys.stderr)
        return 1
    print('  OK the golden report passes the accessibility release gate')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
