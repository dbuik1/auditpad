"""Focused smoke for the evaluation report's content from the Python generator.

Generates a report from the invented full-functionality sample with the
Assistive technology field empty and the new-tab check marked advisory in
its criteria snapshot, then reads the Word output: the baseline names the
tools the tested assistive-technology checks name, in the composer's
order; the failing advisory check says it fails no WCAG criterion; area 8
is named for assistive technology; the legend explains "[to be completed]";
and the default file name is an accessibility evaluation report.

Run: python tests/python/smoke_report_evaluation_content.py
"""
import copy
import datetime
import importlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))

from generate_report import assistive_tech_from_answers, report_filename_stem  # noqa: E402

REPORT = importlib.import_module('generate_report')
AREA_LABELS = REPORT.AREA_LABELS
QUESTION_HEADING_LABELS = REPORT.QUESTION_HEADING_LABELS
REPORT_COPY = REPORT.REPORT_COPY
join_report_words = REPORT.join_report_words
CONFORMANCE_VOCABULARY = importlib.import_module('make_master').CONFORMANCE_VOCABULARY

failures = 0


def check(condition, message):
    global failures
    if condition:
        print(f'ok - {message}')
    else:
        failures += 1
        print(f'not ok - {message}')


SAMPLE = json.loads((ROOT / 'tests' / 'fixtures' / 'sample-full-functionality-audit.json').read_text(encoding='utf-8'))
DERIVED = ['JAWS', 'VoiceOver', 'TalkBack', 'Dragon', 'Read&Write']
NO_CRITERION = REPORT_COPY['finding_no_criterion']
LEGEND = next(term for term in CONFORMANCE_VOCABULARY if term.startswith('[to be completed]'))

check(assistive_tech_from_answers(SAMPLE['checklist']) == DERIVED,
      'tested assistive-technology checks name their tools, in the composer\'s order')
check(assistive_tech_from_answers({'q-p4-jaws-read-all': {'answer': 'na', 'naReason': 'JAWS was not available.'}}) == [],
      'notes on an untested check name nothing')
check(report_filename_stem('Sample Audit Project', datetime.date(2026, 6, 12))
      == 'Sample Audit Project Accessibility Evaluation Report 12.06.2026',
      'the default file name is an accessibility evaluation report')


def generate(audit):
    with tempfile.TemporaryDirectory() as folder:
        src = Path(folder) / 'audit.json'
        out = Path(folder) / 'report.docx'
        src.write_text(json.dumps(audit), encoding='utf-8')
        run = subprocess.run([sys.executable, str(KIT / 'generate_report.py'), str(src), str(out)], cwd=ROOT,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        check(run.returncode == 0, f'the report generates ({run.stderr.strip()[-300:]})')
        return [p.text.strip() for p in Document(str(out)).paragraphs]


audit = copy.deepcopy(SAMPLE)
audit['projectDetails'].pop('assistiveTech', None)
snapshot = dict(audit.get('criteriaSnapshot') or {})
snapshot['q-p1-links-new-tab'] = {'failOn': 'yes', 'authorityCategory': 'usability-guidance'}
audit['criteriaSnapshot'] = snapshot
texts = generate(audit)

baseline_at = next((i for i, t in enumerate(texts) if t.endswith(': ' + join_report_words(DERIVED))), None)
check(baseline_at is not None,
      f'with the field empty the baseline names the derived tools ({join_report_words(DERIVED)})')
title_at = next((i for i, t in enumerate(texts) if t == QUESTION_HEADING_LABELS['q-p1-links-new-tab']), None)
check(title_at is not None and texts[title_at + 1] == NO_CRITERION,
      'a failing advisory check says it fails no WCAG criterion, under its title')
check(texts.count(NO_CRITERION) == 1, 'a failing check that is not advisory prints no such line')
check(AREA_LABELS[8] in texts, 'area 8 is named for assistive technology')
check(LEGEND in texts, 'the legend explains the completion marker')

named = copy.deepcopy(audit)
named['projectDetails']['assistiveTech'] = ['NVDA']
named_texts = generate(named)
check(baseline_at is not None and named_texts[baseline_at].endswith(': NVDA'), 'a filled field wins over the answers')

if failures:
    print(f'{failures} evaluation report check(s) failed.')
    sys.exit(1)
print('All evaluation report content checks passed.')
