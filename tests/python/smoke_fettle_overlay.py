#!/usr/bin/env python3
"""Focused smoke for where the private overlay is found.

report-kit/fettle_overlay.py and tools/fettle-overlay.js are the one rule
every tool and smoke uses: FETTLE_OVERLAY when it is set (empty turns the
overlay off, a value naming no folder finds none), else a fettle-private
folder beside the repository, else the repository's private/ stand-in.
This smoke builds invented checkouts and proves both resolvers give the
same answer in every case, that a private document is read from the
overlay when the overlay has it and from the repository otherwise, and
that FETTLE_ROOT names the product.

Run: python tests/python/smoke_fettle_overlay.py
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'report-kit'))

import fettle_overlay  # noqa: E402

JS_RESOLVER = ROOT / 'tools' / 'fettle-overlay.js'

failures = 0


def check(condition, message, detail=''):
    global failures
    if condition:
        print('  OK ' + message)
    else:
        failures += 1
        print('  FAIL ' + message + (f'\n       {detail}' if detail else ''))


def javascript(cases):
    """The JavaScript resolver's answers for the same cases."""
    script = (
        "const Overlay = require(process.argv[1]);"
        "const cases = JSON.parse(process.argv[2]);"
        "process.stdout.write(JSON.stringify(cases.map(c => ({"
        "  overlay: Overlay.overlayRoot({ env: c.env, root: c.root }),"
        "  file: c.file ? Overlay.privateFile(c.file, { env: c.env, root: c.root }) : null,"
        "  product: Overlay.productRoot(c.env),"
        "}))));"
    )
    result = subprocess.run(['node', '-e', script, str(JS_RESOLVER), json.dumps(cases)],
                            capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise SystemExit(f'The JavaScript resolver did not run: {result.stderr}')
    return json.loads(result.stdout)


def python(case):
    return {
        'overlay': fettle_overlay.overlay_root(case['env'], case['root']),
        'file': fettle_overlay.private_file(case['file'], case['env'], case['root']) if case.get('file') else None,
        'product': fettle_overlay.product_root(case['env']),
    }


def run_stage(stage, cases, expected):
    answers = javascript(cases)
    for item, js_answer in zip(cases, answers):
        py_answer = python(item)
        check(py_answer == js_answer, f'{stage}, {item["label"]}: the Python and JavaScript resolvers agree',
              f'python {py_answer} javascript {js_answer}')
        if item['label'] in expected:
            key = 'file' if item.get('file') else 'overlay'
            check(py_answer[key] == expected[item['label']], f'{stage}, {item["label"]}: {key} is {expected[item["label"]]}',
                  repr(py_answer[key]))
        if item['label'] == 'product root named':
            check(py_answer['product'] == str(repo), 'FETTLE_ROOT names the product', repr(py_answer['product']))


print('Overlay resolver')

with tempfile.TemporaryDirectory() as scratch:
    scratch = Path(scratch).resolve()
    repo = scratch / 'fettle'
    (repo / 'docs').mkdir(parents=True)
    (repo / 'docs' / 'only-in-repository.json').write_text('{}', encoding='utf-8')
    (repo / 'docs' / 'in-both.json').write_text('{}', encoding='utf-8')
    sibling = scratch / 'fettle-private'
    named = scratch / 'named-overlay'
    named.mkdir()

    def case(label, env, file=None):
        return {'label': label, 'env': env, 'root': str(repo), 'file': file}

    run_stage('no overlay anywhere', [
        case('unset', {}),
        case('a repository file', {}, 'docs/only-in-repository.json'),
        case('a missing file', {}, 'docs/absent.json'),
    ], {'unset': None, 'a repository file': str(repo / 'docs' / 'only-in-repository.json'), 'a missing file': None})

    (repo / 'private').mkdir()
    run_stage('the in-repository stand-in', [
        case('unset', {}),
        case('empty', {'FETTLE_OVERLAY': ''}),
        case('blank', {'FETTLE_OVERLAY': '   '}),
    ], {'unset': str(repo / 'private'), 'empty': None, 'blank': None})

    (sibling / 'docs').mkdir(parents=True)
    (sibling / 'docs' / 'in-both.json').write_text('{}', encoding='utf-8')
    run_stage('a fettle-private folder beside the repository', [
        case('unset', {}),
        case('named', {'FETTLE_OVERLAY': str(named)}),
        case('naming no folder', {'FETTLE_OVERLAY': str(scratch / 'absent')}),
        case('a file in both', {}, 'docs/in-both.json'),
        case('a file in the repository only', {}, 'docs/only-in-repository.json'),
        case('a file in both, overlay off', {'FETTLE_OVERLAY': ''}, 'docs/in-both.json'),
        case('product root named', {'FETTLE_ROOT': str(repo)}),
    ], {
        'unset': str(sibling),
        'named': str(named),
        'naming no folder': None,
        'a file in both': str(sibling / 'docs' / 'in-both.json'),
        'a file in the repository only': str(repo / 'docs' / 'only-in-repository.json'),
        'a file in both, overlay off': str(repo / 'docs' / 'in-both.json'),
    })

check(fettle_overlay.product_root({}) == str(ROOT), 'without FETTLE_ROOT the product is this checkout')

print(f'\n{"FAILED" if failures else "All overlay resolver checks passed"}')
sys.exit(1 if failures else 0)
