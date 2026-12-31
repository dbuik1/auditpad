#!/usr/bin/env python3
"""Focused smoke: the exemplar overlap check covers the classifier fixtures.

tests/fixtures/classifier/link-purpose-invented.json is the committed,
invented gold set the bake-off smokes run on. It must share no wording with
real reports, and tools/check_exemplar_overlap.py is the check that says so:
the fixture is a list of records with an `input` field, which is the shape
the checker reads with --json. What this pins, with invented text only:

- every candidate's link text and sentence is among the strings compared;
- the fixture passes against a report that shares none of its wording;
- a report that repeats one of its sentences fails, naming the record id
  and never a word of either;
- the fixture carries no host: every destination is a bare path.

Run: python tests/python/smoke_classifier_fixture_overlap.py
"""
import contextlib
import io
import json
import os
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'tools'))

import check_exemplar_overlap as overlap  # noqa: E402

FIXTURE = os.path.join(ROOT, 'tests', 'fixtures', 'classifier', 'link-purpose-invented.json')
failures = 0


def check(label, condition, detail=''):
    global failures
    if condition:
        print('  OK %s' % label)
        return
    print('  FAIL %s%s' % (label, ('\n    ' + detail) if detail else ''), file=sys.stderr)
    failures += 1


def run_main(argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = overlap.main(argv)
    return code, out.getvalue(), err.getvalue()


print('Classifier fixture overlap')

with open(FIXTURE, encoding='utf-8') as handle:
    records = json.load(handle)

strings = overlap.exemplar_strings(records)
compared = {text for _, _, text in strings}
check('every link text and sentence is compared',
      all(item['input']['linkText'] in compared and item['input']['surroundingText'] in compared for item in records))
check('no destination carries a host',
      all(str(item['input']['destinationPath']).startswith('/') for item in records) and '://' not in json.dumps(records))

long_sentence = next(item for item in records if len(overlap.tokenise(item['input']['surroundingText'])) >= 10)

with tempfile.TemporaryDirectory() as clean, tempfile.TemporaryDirectory() as copied:
    with open(os.path.join(clean, 'report.txt'), 'w', encoding='utf-8') as handle:
        handle.write('An invented report about a ferry timetable, its winter sailings and the harbour car park, '
                     'written for this smoke and sharing nothing with the classifier fixture.')
    code, out, _ = run_main(['--json', FIXTURE, '--dir', clean])
    check('the fixture passes against a report that shares none of its wording', code == 0 and 'PASS' in out, out)

    with open(os.path.join(copied, 'report.txt'), 'w', encoding='utf-8') as handle:
        handle.write('Opening remarks. %s Closing remarks.' % long_sentence['input']['surroundingText'])
    code, out, _ = run_main(['--json', FIXTURE, '--dir', copied])
    check('a report that repeats a fixture sentence fails, naming the record', code == 1 and long_sentence['id'] in out, out)
    check('the failure prints no word of the sentence',
          long_sentence['input']['surroundingText'] not in out and 'Opening remarks' not in out, out)

print('\nFAILED (%d)' % failures if failures else '\nAll classifier fixture overlap checks passed')
sys.exit(1 if failures else 0)
