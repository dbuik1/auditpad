# why-test: data-loss – explicit scope and the audit-only note have separate output contracts.
"""Generate both Word reports and the Report Kit's statement on an invented audit."""
import json
import subprocess
import sys
import tempfile
from importlib import import_module
from pathlib import Path
from zipfile import ZipFile

from docx import Document

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'report-kit'))
REPORT_COPY = import_module('generate_report').REPORT_COPY

NOTE = 'Internal-only coral lantern 79'
SCOPE_NOTE = 'The help link is visible only on focus.'
PAGE_NOTE = 'The search label is hard to read.'
AUDIT = {
    'projectDetails': {'project-title': 'Example Library', 'project-url': 'https://example.invalid/'},
    'samplePages': [{'id': 'home', 'name': 'Home'}, {'id': 'search', 'name': 'Search'}],
    'checklist': {},
    'findings': [
        {'id': 1, 'section': 'manual', 'description': SCOPE_NOTE, 'wcag': '2.4.7',
         'siteWide': True, 'pages': ['home'], 'internalNote': NOTE},
        {'id': 2, 'section': 'manual', 'description': PAGE_NOTE, 'wcag': '1.4.3',
         'siteWide': False, 'pages': ['home', 'search']},
        {'id': 3, 'section': 'p1-automated', 'tool': 'axe', 'description': 'A form has no name.',
         'wcag': '4.1.2', 'siteWide': True, 'pages': ['search'], 'internalNote': NOTE},
    ],
}


def run(command, *args, **kwargs):
    return subprocess.run([*command, *map(str, args)], cwd=ROOT, check=True,
                          text=True, capture_output=True, **kwargs).stdout


def check_private_fields(path):
    with ZipFile(path) as file:
        for member in file.namelist():
            if member.endswith(('.xml', '.rels')):
                content = file.read(member)
                assert NOTE.encode() not in content and b'internalNote' not in content, (path.name, member)


def main():
    with tempfile.TemporaryDirectory(prefix='fettle-finding-note-') as folder:
        tmp = Path(folder)
        source = tmp / 'audit.json'
        source.write_text(json.dumps(AUDIT), encoding='utf-8')
        assert NOTE in source.read_text(encoding='utf-8')
        for command, output in (
            (['node', ROOT / 'tools/generate-report.js'], tmp / 'browser-engine.docx'),
            ([sys.executable, ROOT / 'report-kit/generate_report.py'], tmp / 'report-kit.docx'),
        ):
            run(command, source, output, '--report-kit', 'twelve-area', '--generation-date', '2026-03-14')
            paragraphs = [paragraph.text for paragraph in Document(output).paragraphs]
            assert any(SCOPE_NOTE.rstrip('.') in line for line in paragraphs), output.name
            assert any(PAGE_NOTE.rstrip('.') in line for line in paragraphs), output.name
            assert REPORT_COPY['finding_found_sitewide'] in paragraphs, output.name
            assert REPORT_COPY['finding_found_on'].format(count=2, total=2, pages='Home and Search') in paragraphs, output.name
            check_private_fields(output)
            print(f'{output.name}: explicit site-wide and selected-page scopes print, internal note absent')

        statement_input = json.loads(run(['node', '-e', """
            const fs = require('node:fs');
            const { deriveStatementData } = require('./statement-data.js');
            const audit = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
            console.log(JSON.stringify({ ...audit, statementData: deriveStatementData(audit) }));
        """], source))
        source.write_text(json.dumps(statement_input), encoding='utf-8')
        statement = tmp / 'statement.docx'
        run([sys.executable, ROOT / 'report-kit/generate_statement.py'], source, statement)
        check_private_fields(statement)
        print('statement.docx: internal note absent')


if __name__ == '__main__':
    main()
