"""Build the invented overlay report format into a temporary folder.

Copies tests/fixtures/invented-overlay/ into the given folder and writes the
format's template beside its module: the shipped tagged template with the
twelve numbered areas renamed "N. Example section X". It also writes the
format's contract as JSON, for the Node generator. Point FETTLE_OVERLAY at
the returned folder before generate_report.py is imported or run.
"""
import importlib.util
import json
import os
import re
import shutil
import sys
from pathlib import Path

from docx import Document

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / 'tests' / 'fixtures' / 'invented-overlay'
SHIPPED_TEMPLATE = ROOT / 'report-kit' / 'report_template_tagged.docx'
INVENTED_KIT_ID = 'example-sections'
INVENTED_KIT_LABEL = 'Example sections'
INVENTED_UNMAPPED_QID = 'q-p1-text-contrast'


def invented_section_label(number):
    return f'{number}. Example section {chr(64 + number)}'


def build_invented_overlay(directory):
    overlay = Path(directory) / 'invented-overlay'
    shutil.copytree(FIXTURE, overlay, ignore=shutil.ignore_patterns('__pycache__'))
    kit_dir = overlay / 'report-kit' / 'kits' / INVENTED_KIT_ID
    document = Document(str(SHIPPED_TEMPLATE))
    for paragraph in document.paragraphs:
        if paragraph.style.name != 'Heading 3':
            continue
        match = re.match(r'(\d+)\.', paragraph.text.strip())
        if not match or not paragraph.runs:
            continue
        paragraph.runs[0].text = invented_section_label(int(match.group(1)))
        for run in paragraph.runs[1:]:
            run.text = ''
    document.save(str(kit_dir / 'report_template_tagged.docx'))
    (kit_dir / 'report-content-contract.json').write_text(
        json.dumps(invented_contract_document(), indent='\t', ensure_ascii=False) + '\n', encoding='utf-8')
    return overlay


def invented_contract_document():
    """The invented format's contract as its module builds it, which the
    Node generator reads from the kit folder."""
    sys.path.insert(0, str(ROOT / 'report-kit'))
    from report_content_contract import REPORT_CONTENT_CONTRACT
    spec = importlib.util.spec_from_file_location('invented_overlay_kit', FIXTURE / 'report-kit' / 'kits' / INVENTED_KIT_ID / 'example_sections_kit.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.invented_contract(REPORT_CONTENT_CONTRACT)


def overlay_environment(overlay):
    """A copy of the environment pointing the generator at one overlay, or
    at none when overlay is ''."""
    environment = dict(os.environ)
    environment['FETTLE_OVERLAY'] = str(overlay)
    return environment
