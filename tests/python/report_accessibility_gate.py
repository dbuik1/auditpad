"""Shared accessibility release gate for the reports the smokes generate.

Each report-generating smoke passes its default-format outputs here, so
every report the suite produces is held to tools/check_docx_accessibility.py
against the template it was generated from.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_TEMPLATE = ROOT / 'report-kit' / 'report_template_tagged.docx'
sys.path.insert(0, str(ROOT / 'tools'))
from check_docx_accessibility import check_docx  # noqa: E402


def report_accessibility_failures(paths, template=DEFAULT_TEMPLATE):
    """Every gate failure across the given reports, each prefixed with its file name."""
    failures = []
    for path in paths:
        failures += [f'{Path(path).name}: {failure}' for failure in check_docx(str(path), str(template))]
    return failures
