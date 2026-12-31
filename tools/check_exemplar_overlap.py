#!/usr/bin/env python3
"""Check that the committed AI exemplars share no wording with real reports.

Every input and output string in ai-exemplars.js, and every example record and
guidance line in each AI writing style document under docs/ai-styles, and
the writing style, prompt override task texts and override example records of
each organisation AI settings document there, is
compared with each file in a directory of reports (default local/exemplars) by
word 5-gram overlap and by the longest run of consecutive words they have in
common. The check fails when any committed string shares a run of MAX_RUN
words or more with any report, or when it shares more than MAX_SHARE of its
5-grams (and at least two of them).

A string that is, whole, the published title of one WCAG success criterion
("1.1.1 Non-text Content") is W3C's wording and every report quotes it, so it
is not compared. The titles are read from workbench-utils.js; without Node
none is known and every string is compared.

The reports are confidential. This tool therefore prints only record ids, field
paths, report numbers (the position in sorted file order) and scores. It never
prints a word from a report or from an exemplar.

Usage:
    python tools/check_exemplar_overlap.py [--dir local/exemplars]
        [--exemplars ai-exemplars.js | --json exemplars.json]
        [--styles-dir docs/ai-styles]
        [--max-run 8] [--max-share 0.10]

Reading ai-exemplars.js needs Node; --json needs no Node.

Exit codes: 0 pass or skipped, 1 overlap found, 2 usage or load error,
including a module Node cannot load and a set with no string to compare.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
sys.path.insert(0, os.path.join(ROOT, 'report-kit'))

import fettle_overlay  # noqa: E402

DEFAULT_DIR = os.path.join(ROOT, 'local', 'exemplars')
DEFAULT_EXEMPLARS = os.path.join(ROOT, 'app', 'ai-exemplars.js')
DEFAULT_STYLES_DIR = os.path.join(ROOT, 'docs', 'ai-styles')
STYLES_PATH = ('docs', 'ai-styles')
DEFAULT_UTILS = os.path.join(ROOT, 'app', 'workbench-utils.js')
STYLE_SCHEMA = 'fettle-ai-style'
ORGANISATION_FORMAT = 'fettle-ai-organisation'
MAX_RUN = 8
MAX_SHARE = 0.10
GRAM = 5
TRIGRAM = 3
IDENTIFIER = re.compile(r'^(criterion|automated):[\w-]+$')
TOKEN = re.compile(r"[a-z0-9]+(?:'[a-z]+)?")


def tokenise(text):
    return TOKEN.findall(str(text).lower().replace('’', "'"))


def grams(tokens, size=GRAM):
    return {tuple(tokens[i:i + size]) for i in range(len(tokens) - size + 1)}


def build_index(tokens):
    """Report-side structures: the 5-gram set and a trigram position index."""
    index = {}
    for i in range(len(tokens) - TRIGRAM + 1):
        index.setdefault(tuple(tokens[i:i + TRIGRAM]), []).append(i)
    return {'tokens': tokens, 'grams': grams(tokens), 'tri': index}


def longest_run(tokens, report):
    """The longest stretch of consecutive words shared with the report."""
    best = 0
    rtokens = report['tokens']
    for i in range(len(tokens) - TRIGRAM + 1):
        for j in report['tri'].get(tuple(tokens[i:i + TRIGRAM]), ()):
            length = TRIGRAM
            while i + length < len(tokens) and j + length < len(rtokens) and tokens[i + length] == rtokens[j + length]:
                length += 1
            # A run that begins earlier is found from its own start.
            if length > best:
                best = length
    return best


def score(tokens, report):
    own = grams(tokens)
    shared = len(own & report['grams']) if own else 0
    share = (shared / len(own)) if own else 0.0
    return {'run': longest_run(tokens, report), 'shared': shared, 'share': share}


def walk_strings(value, path):
    if isinstance(value, str):
        yield path, value
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from walk_strings(item, '%s[%d]' % (path, index))
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from walk_strings(item, '%s.%s' % (path, key) if path else key)


def load_criterion_titles(path=None):
    """The WCAG success-criterion titles the Workbench lists, as a set.

    Only a string equal to one of them is left out of the comparison, so
    nothing a report worded can pass as one.
    """
    node = shutil.which('node')
    if not node:
        return frozenset()
    code = "const m=require(process.argv[1]);process.stdout.write(JSON.stringify(m.wcagCriteria.map(c=>c.text)));"
    try:
        done = subprocess.run([node, '-e', code, path or DEFAULT_UTILS], capture_output=True, text=True, timeout=60)
        titles = json.loads(done.stdout) if done.returncode == 0 else []
    except (OSError, ValueError, subprocess.SubprocessError):
        titles = []
    return frozenset(title for title in titles if isinstance(title, str) and re.match(r'^\d\.\d\.\d{1,2} \S', title))


def exemplar_strings(records, fields=('input', 'output', 'rejected', 'notes'), titles=frozenset()):
    out = []
    for record in records:
        rid = str(record.get('id', '?'))
        for field in fields:
            if field not in record:
                continue
            for path, text in walk_strings(record[field], field):
                if IDENTIFIER.match(text) or text in titles or not tokenise(text):
                    continue
                out.append((rid, path, text))
    return out


def load_reports(directory):
    reports = []
    if not os.path.isdir(directory):
        return None
    for name in sorted(os.listdir(directory)):
        path = os.path.join(directory, name)
        if not os.path.isfile(path):
            continue
        with open(path, 'rb') as handle:
            raw = handle.read()
        text = raw.decode('utf-8', errors='replace')
        tokens = tokenise(text)
        if len(tokens) >= GRAM:
            reports.append(build_index(tokens))
    return reports


class LoadError(Exception):
    """An exemplar module that could not be read, with the reason to print."""


def load_records_from_js(path):
    """The EXEMPLARS list of a module, read by Node.

    A module Node cannot load is an error, never a weaker comparison: without
    the records nothing is compared, and nothing compared cannot pass.
    """
    node = shutil.which('node')
    if not node:
        raise LoadError('Node is needed to read %s. Install Node, or pass the records as --json' % path)
    code = "const m=require(process.argv[1]);process.stdout.write(JSON.stringify(m.EXEMPLARS===undefined?null:m.EXEMPLARS));"
    done = subprocess.run([node, '-e', code, os.path.abspath(path)], capture_output=True, text=True, timeout=60)
    if done.returncode != 0:
        lines = [line.strip() for line in done.stderr.splitlines() if line.strip()]
        reason = next((line for line in lines if re.match(r'^\w*Error\b', line)), lines[0] if lines else 'no message')
        raise LoadError('Node could not load %s: %s' % (path, reason))
    records = json.loads(done.stdout or 'null')
    if not isinstance(records, list):
        raise LoadError('%s exports no EXEMPLARS list' % path)
    return records


def default_styles_dirs(environ=None, root=ROOT):
    """The style document folders scanned by default: this repository's
    docs/ai-styles, and the private overlay's when it has one."""
    folders = [os.path.join(root, *STYLES_PATH)]
    overlay = fettle_overlay.overlay_root(environ, root)
    if overlay and os.path.isdir(os.path.join(overlay, *STYLES_PATH)):
        folders.append(os.path.join(overlay, *STYLES_PATH))
    return folders


def load_records_from_styles(directory):
    """The example records of every AI writing style document in a directory.

    A document's description and guidance lines are compared as well, as one
    record named after the document. An organisation AI settings document
    contributes its writing style the same way, and each prompt override's
    task text and example records. A directory that does not exist holds no
    documents.
    """
    records = []
    if not os.path.isdir(directory):
        return records
    for name in sorted(os.listdir(directory)):
        if not name.endswith('.json'):
            continue
        with open(os.path.join(directory, name), encoding='utf-8') as handle:
            parsed = json.load(handle)
        for document in parsed if isinstance(parsed, list) else [parsed]:
            if not isinstance(document, dict):
                continue
            if document.get('format') == ORGANISATION_FORMAT:
                records.extend(organisation_records(document, name))
            elif document.get('schema') == STYLE_SCHEMA:
                records.extend(style_records(document, name))
    return records


def style_records(document, name):
    """The example records and the guidance record of one style document."""
    records = [item for item in document.get('exemplars', []) if isinstance(item, dict)]
    records.append({'id': '%s:guidance' % document.get('id', name),
                    'notes': [document.get('description', ''), document.get('guidance', {})]})
    return records


def organisation_records(document, name):
    """The writing style, override task texts and override example records
    of one organisation AI settings document."""
    records = []
    style = document.get('writingStyle')
    if isinstance(style, dict) and style.get('schema') == STYLE_SCHEMA:
        records.extend(style_records(style, name))
    for override in document.get('promptOverrides', []) or []:
        if not isinstance(override, dict):
            continue
        records.extend(item for item in override.get('exemplars', []) or [] if isinstance(item, dict))
        records.append({'id': '%s:%s:task' % (document.get('id', name), override.get('id', 'override')),
                        'notes': [override.get('task', '')]})
    return records


def check(records, reports, max_run=MAX_RUN, max_share=MAX_SHARE, titles=frozenset()):
    """Return (failures, summary). Each failure carries only ids and numbers."""
    failures = []
    worst = {'run': 0, 'share': 0.0, 'id': '', 'path': '', 'report': 0}
    strings = exemplar_strings(records, titles=titles)
    all_grams = set()
    for rid, path, text in strings:
        tokens = tokenise(text)
        all_grams |= grams(tokens)
        for number, report in enumerate(reports, 1):
            result = score(tokens, report)
            if result['run'] > worst['run'] or (result['run'] == worst['run'] and result['share'] > worst['share']):
                worst = {'run': result['run'], 'share': result['share'], 'id': rid, 'path': path, 'report': number}
            if result['run'] >= max_run or (result['share'] > max_share and result['shared'] >= 2):
                failures.append({'id': rid, 'path': path, 'report': number, 'run': result['run'],
                                 'shared': result['shared'], 'share': round(result['share'], 3)})
    total_shared = len(all_grams & set().union(*[r['grams'] for r in reports])) if reports else 0
    summary = {'strings': len(strings), 'reports': len(reports), 'worst': worst,
               'overall_share': round(total_shared / len(all_grams), 4) if all_grams else 0.0}
    return failures, summary


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--dir', default=DEFAULT_DIR)
    parser.add_argument('--exemplars', default=DEFAULT_EXEMPLARS)
    parser.add_argument('--json', help='a JSON file holding a list of exemplar records, instead of the module and the style documents')
    parser.add_argument('--styles-dir', action='append', default=None,
                        help='a directory of AI writing style documents to scan as well; may be repeated '
                             '(default docs/ai-styles here and in the private overlay)')
    parser.add_argument('--max-run', type=int, default=MAX_RUN)
    parser.add_argument('--max-share', type=float, default=MAX_SHARE)
    args = parser.parse_args(argv)

    reports = load_reports(args.dir)
    if reports is None:
        print('skipped: the report directory %s does not exist, so no overlap was measured' % args.dir)
        return 0
    if not reports:
        print('skipped: the report directory holds no readable report, so no overlap was measured')
        return 0
    try:
        if args.json:
            with open(args.json, encoding='utf-8') as handle:
                records = json.load(handle)
        else:
            records = load_records_from_js(args.exemplars)
            for directory in args.styles_dir or default_styles_dirs():
                records += load_records_from_styles(directory)
    except LoadError as error:
        print('error: %s' % error, file=sys.stderr)
        return 2
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print('error: could not load the exemplars (%s)' % type(error).__name__, file=sys.stderr)
        return 2

    failures, summary = check(records, reports, args.max_run, args.max_share, load_criterion_titles())
    if not summary['strings']:
        print('error: no exemplar string was compared, so no overlap was measured. Check that the exemplar file holds records', file=sys.stderr)
        return 2
    worst = summary['worst']
    print('compared %d strings with %d reports (5-gram overlap and longest shared run)' % (summary['strings'], summary['reports']))
    print('longest shared run: %d words (limit %d, fails at or above) in %s %s against report %d, 5-gram share %.3f'
          % (worst['run'], args.max_run, worst['id'], worst['path'], worst['report'], worst['share']))
    print('share of all exemplar 5-grams found in any report: %.4f (per-string limit %.2f)' % (summary['overall_share'], args.max_share))
    if failures:
        print('FAIL: %d overlap(s)' % len(failures))
        for item in failures[:40]:
            print('  %s %s report %d run=%d shared=%d share=%.3f' % (item['id'], item['path'], item['report'], item['run'], item['shared'], item['share']))
        return 1
    print('PASS: no committed string shares a long run or a notable 5-gram share with any report')
    return 0


if __name__ == '__main__':
    sys.exit(main())
