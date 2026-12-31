#!/usr/bin/env python3
"""Focused smoke for tools/check_exemplar_overlap.py.

The checker compares committed exemplar wording with a directory of reports
and must never print a word of either. What this pins, with invented text:

- tokenising folds case and punctuation, and the 5-gram and longest-run
  measures give the numbers the limits are written against;
- a string that shares a run of eight words with a report fails, a string
  that shares many 5-grams without a long run fails on the share, and a
  string that shares only a short phrase passes;
- identifiers such as question keys are not compared;
- a missing or empty report directory is skipped with a clear message and
  exit code 0, and a bad exemplar file exits 2;
- an exemplar module Node cannot load, or a set with no string to compare,
  exits 2 and never prints PASS;
- the output carries record ids, field paths, report numbers and scores, and
  none of the invented words from the report or the exemplars;
- rejected outputs and notes are compared as well as inputs and outputs.

Run: python tests/python/smoke_check_exemplar_overlap.py
"""
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'tools'))

import check_exemplar_overlap as overlap  # noqa: E402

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


print('Exemplar overlap checker')

# ---- the measures ---------------------------------------------------------
check('tokenising folds case, punctuation and curly apostrophes',
      overlap.tokenise("The Zebra’s stripes, in 2026!") == ['the', "zebra's", 'stripes', 'in', '2026'])
check('5-grams of a six word text are two', len(overlap.grams(overlap.tokenise('one two three four five six'))) == 2)

REPORT_TEXT = ('The harbour ferry timetable listed seven quiet departures before noon. '
               'Passengers waiting beside the lighthouse shelter asked whether the ticket hatch '
               'would open at all that morning. Quokkas wandered across the pier unnoticed.')
report = overlap.build_index(overlap.tokenise(REPORT_TEXT))

same_run = 'passengers waiting beside the lighthouse shelter asked whether the ticket hatch'
check('a copied run is measured in words', overlap.score(overlap.tokenise(same_run), report)['run'] == 11)
partial = overlap.tokenise('Visitors waiting beside the lighthouse shelter asked politely')
check('a partial run stops at the first changed word', overlap.score(partial, report)['run'] == 6)
check('unrelated text shares nothing', overlap.score(overlap.tokenise('A library card renewal form had two missing labels.'), report)['shared'] == 0)

# ---- the pass and fail rules ----------------------------------------------
def record(rid, **fields):
    base = {'id': rid, 'input': {}, 'output': {}}
    base.update(fields)
    return base


records_clean = [record('ex-clean-0001', output={'description': 'A library card renewal form had two missing labels.'})]
failures_clean, summary_clean = overlap.check(records_clean, [report])
check('unrelated wording passes', not failures_clean and summary_clean['worst']['run'] < 5)

copied = record('ex-copy-0001', output={'description': 'Their remark: ' + same_run + ' and then left.'})
failures_copy, _ = overlap.check([copied], [report])
check('a run of eight or more words fails', len(failures_copy) == 1 and failures_copy[0]['run'] >= 8 and failures_copy[0]['id'] == 'ex-copy-0001')

SHORT = 'passengers waiting beside the lighthouse shelter'
share_only = record('ex-share-0001', output={'description': SHORT + ' and the harbour ferry timetable listed seven quiet departures'})
failures_share, _ = overlap.check([share_only], [report], max_run=50, max_share=0.10)
check('a high 5-gram share fails even without a long run', len(failures_share) == 1 and failures_share[0]['shared'] >= 2)

phrase_only = record('ex-phrase-0001', output={'description': 'Staff said ' + SHORT + ' were never told about delays on any later route.'})
failures_phrase, _ = overlap.check([phrase_only], [report], max_run=8, max_share=0.30)
check('a short shared phrase passes under the default limits', not failures_phrase)

identifier = record('ex-key-0001', input={'failingCriteria': [{'key': 'criterion:q-p1-text-contrast', 'wording': ['No shared words here at all.']}]})
strings = overlap.exemplar_strings([identifier])
check('question keys are not compared', all(not text.startswith('criterion:') for _, _, text in strings))

rejected = record('ex-rejected-0001', rejected=[{'output': {'description': same_run}, 'defect': 'invented-fact', 'reason': 'x'}])
# A whole WCAG criterion title is W3C's wording, quoted by every report, and
# is the one kind of string left out. Anything longer or different is compared.
titles = overlap.load_criterion_titles()
check('the criterion titles are read from the Workbench\'s own list',
      '1.1.1 Non-text Content' in titles and '4.1.2 Name, Role, Value' in titles and len(titles) >= 50, str(len(titles)))
quoting = overlap.build_index(overlap.tokenise(
    'The page fails 1.4.3 Contrast (Minimum) and 1.4.3 Contrast (Minimum) again in the footer, and 4.1.2 Name, Role, Value.'))
titled = record('ex-title-0001', input={'issueCriteria': ['1.4.3 Contrast (Minimum)', '4.1.2 Name, Role, Value']})
check('a criterion title fails the comparison when the titles are not known', len(overlap.check([titled], [quoting])[0]) >= 1)
check('a string that is exactly a criterion title is not compared', not overlap.check([titled], [quoting], titles=titles)[0])
padded = record('ex-title-0002', input={'issueCriteria': ['The page fails 1.4.3 Contrast (Minimum) and 1.4.3 Contrast (Minimum) again in the footer']})
check('a longer string that only contains a title is still compared', len(overlap.check([padded], [quoting], titles=titles)[0]) == 1)
check('a title read from a file that does not exist exempts nothing', overlap.load_criterion_titles(os.path.join(ROOT, 'no-such-module.js')) == frozenset())

failures_rejected, _ = overlap.check([rejected], [report])
check('a rejected output is compared too', len(failures_rejected) == 1)
noted = record('ex-note-0001', notes=same_run)
failures_note, _ = overlap.check([noted], [report])
check('notes are compared too', len(failures_note) == 1)

# ---- the command ----------------------------------------------------------
with tempfile.TemporaryDirectory() as tmp:
    missing = os.path.join(tmp, 'absent')
    code, out, err = run_main(['--dir', missing])
    check('a missing report directory is skipped with exit 0', code == 0 and out.startswith('skipped') and missing in out)

    empty = os.path.join(tmp, 'empty')
    os.mkdir(empty)
    code, out, err = run_main(['--dir', empty])
    check('an empty report directory is skipped with exit 0', code == 0 and out.startswith('skipped'))

    reports_dir = os.path.join(tmp, 'reports')
    os.mkdir(reports_dir)
    with open(os.path.join(reports_dir, 'first_note'), 'w', encoding='utf-8') as handle:
        handle.write(REPORT_TEXT)
    with open(os.path.join(reports_dir, 'second_note.txt'), 'w', encoding='utf-8') as handle:
        handle.write('Another unrelated paragraph about kites, tides and a very patient heron.')

    clean_file = os.path.join(tmp, 'clean.json')
    with open(clean_file, 'w', encoding='utf-8') as handle:
        json.dump(records_clean, handle)
    code, out, err = run_main(['--dir', reports_dir, '--json', clean_file])
    check('a clean set passes with exit 0', code == 0 and 'PASS' in out, out)

    bad_file = os.path.join(tmp, 'bad.json')
    with open(bad_file, 'w', encoding='utf-8') as handle:
        json.dump([copied], handle)
    code, out, err = run_main(['--dir', reports_dir, '--json', bad_file])
    check('a copied run fails with exit 1', code == 1 and 'FAIL' in out, out)
    check('the failure names the record, the field and the report number', 'ex-copy-0001' in out and 'output.description' in out and 'report 1' in out)
    leaked = [word for word in ('lighthouse', 'quokkas', 'ferry', 'hatch', 'heron', 'kites') if word in (out + err).lower()]
    check('no word from a report or an exemplar is printed', not leaked, ','.join(leaked))

    broken = os.path.join(tmp, 'broken.json')
    with open(broken, 'w', encoding='utf-8') as handle:
        handle.write('{not json')
    code, out, err = run_main(['--dir', reports_dir, '--json', broken])
    check('an unreadable exemplar file exits 2', code == 2)

# The committed set is clean against its own repository text, which holds no reports.
code, out, err = run_main(['--dir', os.path.join(ROOT, 'tests', 'python', '__no_such_reports__')])
check('the default module path is skipped, not failed, when no reports exist', code == 0 and out.startswith('skipped'))

# ---- AI writing style documents are scanned as well -------------------------
with tempfile.TemporaryDirectory() as scratch:
    reports_dir = os.path.join(scratch, 'reports')
    styles_dir = os.path.join(scratch, 'styles')
    os.makedirs(reports_dir)
    os.makedirs(styles_dir)
    with open(os.path.join(reports_dir, 'one.txt'), 'w', encoding='utf-8') as handle:
        handle.write(REPORT_TEXT)
    clean_module = os.path.join(scratch, 'clean.js')
    with open(clean_module, 'w', encoding='utf-8') as handle:
        handle.write("module.exports = { EXEMPLARS: [{ id: 'ex-clean-0001', output: { text: 'A wholly unrelated sentence about garden sheds and winter paint.' } }] };\n")
    copied = ' '.join(REPORT_TEXT.split()[:12])
    style_path = os.path.join(styles_dir, 'style.json')

    def write_style(exemplar_text, guidance_text):
        with open(style_path, 'w', encoding='utf-8') as handle:
            json.dump({'schema': 'fettle-ai-style', 'id': 'smoke-style', 'description': 'A plain description.',
                       'guidance': {'finding': [guidance_text]},
                       'exemplars': [{'id': 'hs-smoke-0001', 'output': {'description': exemplar_text}}]}, handle)

    write_style('Nothing here resembles the report at all, only orchard ladders.', 'Keep sentences short and plain.')
    code, out, _ = run_main(['--dir', reports_dir, '--exemplars', clean_module, '--styles-dir', styles_dir])
    check('a style document with wording of its own passes', code == 0 and 'PASS' in out, out)
    write_style(copied, 'Keep sentences short and plain.')
    code, out, _ = run_main(['--dir', reports_dir, '--exemplars', clean_module, '--styles-dir', styles_dir])
    check('an example record in a style document that copies a report fails, named by its id',
          code == 1 and 'hs-smoke-0001' in out, out)
    check('the failure prints none of the copied words', copied.split()[3] not in out and copied.split()[7] not in out, out)
    write_style('Nothing here resembles the report at all, only orchard ladders.', copied)
    code, out, _ = run_main(['--dir', reports_dir, '--exemplars', clean_module, '--styles-dir', styles_dir])
    check('a guidance line that copies a report fails, named after the document', code == 1 and 'smoke-style:guidance' in out, out)
    code, out, _ = run_main(['--dir', reports_dir, '--exemplars', clean_module, '--styles-dir', os.path.join(scratch, 'absent')])
    check('a styles directory that does not exist adds nothing and fails nothing', code == 0, out)
    code, out, _ = run_main(['--dir', reports_dir, '--exemplars', clean_module,
                             '--styles-dir', os.path.join(scratch, 'absent'), '--styles-dir', styles_dir])
    check('--styles-dir may be repeated, and every folder it names is scanned', code == 1 and 'smoke-style:guidance' in out, out)

    # An organisation AI settings document in the same folder is read too:
    # its override task texts and override example records.
    os.remove(style_path)
    organisation_path = os.path.join(styles_dir, 'organisation.json')

    def write_organisation(task_text, exemplar_text):
        with open(organisation_path, 'w', encoding='utf-8') as handle:
            json.dump({'format': 'fettle-ai-organisation', 'version': 1, 'id': 'example-organisation', 'revision': 1,
                       'service': {'baseUrl': 'https://ai.example.org/v1'}, 'offeredFeatures': ['action-point-phrasing'],
                       'promptOverrides': [{'id': 'example-actions', 'version': 1, 'feature': 'action-point-phrasing', 'task': task_text,
                                            'exemplars': [{'id': 'org-smoke-0001', 'output': {'rewritten': exemplar_text}}]}]}, handle)

    write_organisation('Rewrite the action point as one short instruction.', 'Add a label to each field on the orchard form.')
    code, out, _ = run_main(['--dir', reports_dir, '--exemplars', clean_module, '--styles-dir', styles_dir])
    check('an organisation document with wording of its own passes', code == 0 and 'PASS' in out, out)
    write_organisation('Rewrite the action point as one short instruction.', copied)
    code, out, _ = run_main(['--dir', reports_dir, '--exemplars', clean_module, '--styles-dir', styles_dir])
    check('an override example record that copies a report fails, named by its id', code == 1 and 'org-smoke-0001' in out, out)
    write_organisation(copied, 'Add a label to each field on the orchard form.')
    code, out, _ = run_main(['--dir', reports_dir, '--exemplars', clean_module, '--styles-dir', styles_dir])
    check('an override task text that copies a report fails, named after the override', code == 1 and 'example-organisation:example-actions:task' in out, out)
    check('and prints none of the copied words', copied.split()[3] not in out and copied.split()[7] not in out, out)
    os.remove(organisation_path)
    write_style('Nothing here resembles the report at all, only orchard ladders.', copied)

    # By default the style documents are read from docs/ai-styles in the
    # repository and in the private overlay, wherever that is.
    fake_root = os.path.join(scratch, 'checkout', 'fettle')
    fake_overlay = os.path.join(scratch, 'checkout', 'overlay')
    os.makedirs(os.path.join(fake_overlay, 'docs', 'ai-styles'))
    check('the default style folders are the repository\'s and the overlay\'s docs/ai-styles',
          overlap.default_styles_dirs({'FETTLE_OVERLAY': fake_overlay}, fake_root)
          == [os.path.join(fake_root, 'docs', 'ai-styles'), os.path.join(os.path.abspath(fake_overlay), 'docs', 'ai-styles')])
    check('without an overlay the default is the repository\'s folder alone',
          overlap.default_styles_dirs({'FETTLE_OVERLAY': ''}, fake_root) == [os.path.join(fake_root, 'docs', 'ai-styles')])

    # A module that throws on load holds a string that copies the report, so
    # any fallback comparison that skipped it would print a false PASS.
    throwing_module = os.path.join(scratch, 'throwing.js')
    with open(throwing_module, 'w', encoding='utf-8') as handle:
        handle.write('module.exports = { EXEMPLARS: [{ id: "ex-throw-0001", output: { text: "%s" } }] };\n'
                     "throw new Error('module load refused');\n" % copied)
    empty_styles = os.path.join(scratch, 'no-styles')
    code, out, err = run_main(['--dir', reports_dir, '--exemplars', throwing_module, '--styles-dir', empty_styles])
    check('a module Node cannot load exits 2 and never passes', code == 2 and 'PASS' not in out, out + err)
    check('the load error names the file and Node\'s error line',
          'throwing.js' in err and 'module load refused' in err, err)
    empty_module = os.path.join(scratch, 'empty.js')
    with open(empty_module, 'w', encoding='utf-8') as handle:
        handle.write('module.exports = { EXEMPLARS: [] };\n')
    code, out, err = run_main(['--dir', reports_dir, '--exemplars', empty_module, '--styles-dir', empty_styles])
    check('a set with no string to compare exits 2, not PASS', code == 2 and 'PASS' not in out, out + err)
    missing_export = os.path.join(scratch, 'no-export.js')
    with open(missing_export, 'w', encoding='utf-8') as handle:
        handle.write('module.exports = {};\n')
    code, out, err = run_main(['--dir', reports_dir, '--exemplars', missing_export, '--styles-dir', empty_styles])
    check('a module without an EXEMPLARS list exits 2', code == 2 and 'EXEMPLARS' in err, out + err)

# The organisation's own style document is not published, so an invented
# one stands in for it in a styles directory of the same shape.
check('the committed style documents are scanned by default',
      overlap.DEFAULT_STYLES_DIR == os.path.join(ROOT, 'docs', 'ai-styles'))
with tempfile.TemporaryDirectory() as styles_scratch:
    shutil.copyfile(os.path.join(ROOT, 'tests', 'fixtures', 'org-style-invented.json'),
                    os.path.join(styles_scratch, 'org-style-invented.json'))
    invented_records = overlap.load_records_from_styles(styles_scratch)
check('every example record of a style document in the directory is read',
      any(str(record.get('id', '')).startswith('eo-') for record in invented_records), str(len(invented_records)))

print('\n%s' % ('%d check(s) failed' % failures if failures else 'All checks passed'))
sys.exit(1 if failures else 0)
