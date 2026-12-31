# why-test: A carried answer must never print as current evidence in the Word report.
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))
from generate_report import REPORT_COPY  # noqa: E402
from generate_statement import statement_audit_check  # noqa: E402
from report_accessibility_gate import report_accessibility_failures  # noqa: E402

passed = 'q-p2-error-identification'
failed = 'q-p2-error-contrast'
prior_pass = 'Invented earlier pass evidence.'
prior_failure = 'Invented earlier failure evidence.'
audit = {
    'projectDetails': {'project-title': 'Invented annual retest'},
    'checklist': {
        passed: {'answer': 'yes', 'passResult': prior_pass},
        failed: {'answer': 'no', 'reportText': prior_failure},
    },
    'retest': {'copiedAnswers': [passed, failed]},
    'statement': {'organisationName': 'Invented service'},
}
with tempfile.TemporaryDirectory() as temp:
    source = Path(temp) / 'audit.json'

    def render(case, program):
        destination = Path(temp) / f'{case}-{Path(program[-1]).suffix[1:]}.docx'
        subprocess.run([*program, str(source), str(destination)], cwd=ROOT,
                       check=True, stdout=subprocess.PIPE, text=True)
        document = Document(destination)
        assert not report_accessibility_failures([destination])
        paragraphs = '\n'.join(p.text for p in document.paragraphs)
        outcomes = {cells[0].text.split()[0]: cells[-1].text for table in document.tables for row in table.rows
                    if (cells := row.cells) and len(cells) in (2, 3) and cells[0].text
                    and cells[0].text.split()[0] in ('1.4.3', '3.3.1')}
        return paragraphs, outcomes

    for case in ('copied', 'confirmed'):
        if case == 'confirmed':
            audit['retest']['recheckedIssues'] = {'checks': [passed, failed]}
        stamped = subprocess.run(['node', '-e', """
            const fs = require('node:fs');
            const S = require('./statement-data');
            const audit = JSON.parse(fs.readFileSync(0, 'utf8'));
            audit.criterionCoverage = S.deriveCoverage(audit);
            audit.statementData = S.deriveStatementData(audit);
            process.stdout.write(JSON.stringify(audit));
        """], cwd=ROOT, input=json.dumps(audit), text=True, check=True, stdout=subprocess.PIPE).stdout
        source.write_text(stamped, encoding='utf-8')
        exported = json.loads(stamped)
        assert exported['statementData']['auditCheck'] == statement_audit_check(exported['statementData'], exported)

        word = render(case, ['node', 'tools/generate-report.js'])
        python = render(case, [sys.executable, str(KIT / 'generate_report.py')])
        assert word[1] == python[1] and len(word[1]) == 2, (word[1], python[1])
        warning = REPORT_COPY['not_checked_again']
        for paragraphs, outcomes in (word, python):
            assert prior_failure in paragraphs and outcomes['1.4.3'].startswith('Fail')
            if case == 'copied':
                assert paragraphs.count(warning) == 2, 'Both copied checks must print the retest status'
                assert prior_pass not in paragraphs and all(warning in outcome for outcome in outcomes.values())
            else:
                assert warning not in paragraphs and prior_pass in paragraphs and outcomes['3.3.1'] == 'Pass'
print('Copied and confirmed results agree in both Word generators')
