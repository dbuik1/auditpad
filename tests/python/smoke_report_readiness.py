#!/usr/bin/env python3
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))
from generate_report import REPORT_READINESS_CONTRACT, audit_readiness_signals, evaluate_report_readiness


def main():
    cases = json.loads((ROOT / 'tests' / 'fixtures' / 'report-readiness-cases.json').read_text(encoding='utf-8'))
    failures = 0

    def check(condition, message):
        nonlocal failures
        if condition:
            print('  OK ' + message)
        else:
            print('  FAIL ' + message)
            failures += 1

    print('Report readiness (Python)')
    check(REPORT_READINESS_CONTRACT.get('schema') == 'fettle-report-readiness' and REPORT_READINESS_CONTRACT.get('schemaVersion') == 1, 'generator loads the shared machine-readable contract')

    # report-readiness-contract.json is canonical; the .js file embeds a
    # copy for the browser. The two must describe the same contract - the
    # same shape the content contract keeps.
    canonical = json.loads((KIT / 'report-readiness-contract.json').read_text(encoding='utf-8'))
    javascript_source = (ROOT / 'app' / 'report-readiness-contract.js').read_text(encoding='utf-8')
    embedded = re.search(r'FETTLE_REPORT_READINESS_CONTRACT_JSON\s*=\s*String\.raw`([\s\S]*?)`;', javascript_source)
    check(embedded is not None and json.loads(embedded.group(1)) == canonical, 'the JavaScript copy matches the canonical JSON')
    check(REPORT_READINESS_CONTRACT == canonical, 'the generator representation matches the canonical JSON')
    # Both branches of the auditor's choice are decisions: an appendix and
    # leaving the items out clear the same readiness issue, and making no
    # choice at all still holds the report at draft.
    check(REPORT_READINESS_CONTRACT['checks']['unresolvedReviews']['dispositions'] == ['appendix', 'omit'], 'the contract offers both unresolved-review dispositions')
    undecided = evaluate_report_readiness({
        'finalSummary': {'present': True},
        'unresolvedReviews': {'count': 1, 'disposition': ''},
        'templateAnchors': {'status': 'passed', 'errorCount': 0},
        'imageDisclosure': {'required': 0, 'disclosed': 0},
    })
    check(undecided['status'] == 'draft' and 'unresolved-review-disposition-missing' in undecided['issues'], 'an unresolved queue with no choice made keeps the report a draft')
    for case in cases:
        result = evaluate_report_readiness(case['signals'])
        check(result['status'] == case['status'], case['name'] + ': status')
        check(result['issues'] == case['issues'], case['name'] + ': issue codes')

    # The same cases drive report-readiness.js and report-document.js in
    # tests/js/smoke_report_readiness.js, which holds the two in parity.
    print('Image disclosure (Python)')
    image_cases = json.loads((ROOT / 'tests' / 'fixtures' / 'image-disclosure-cases.json').read_text(encoding='utf-8'))
    for case in image_cases:
        check(audit_readiness_signals(case['audit'])['imageDisclosure'] == case['imageDisclosure'], case['name'])

    print('\nFAILED (%d)' % failures if failures else '\nAll Python report-readiness checks passed')
    return 1 if failures else 0


if __name__ == '__main__':
    raise SystemExit(main())
