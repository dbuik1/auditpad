#!/usr/bin/env python3
"""Focused checks for the neutral report master and tagged template."""

import json
import re
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ElementTree
import zipfile

from docx import Document


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))

from make_neutral_template import (  # noqa: E402
    DEFAULT_OUTPUT,
    FETTLE_BLUE,
    FETTLE_YELLOW,
    generate_neutral_template,
)
from make_tagged_template import (  # noqa: E402
    DEFAULT_INPUT,
    generate_tagged_template,
    normalised_ooxml_parts,
)
from report_template_inventory import inventory  # noqa: E402
sys.path.insert(0, str(ROOT / 'tests' / 'python'))
from report_accessibility_gate import report_accessibility_failures  # noqa: E402


# The neutral master is tracked as source, so there is no upstream template
# here to regenerate it from. Neutralisation is idempotent, which lets the
# master stand as its own evidence: re-neutralising it must reproduce it byte
# for byte. That is the stronger statement anyway, because it says the tracked
# master is a fixed point of the neutraliser - there is no residue left that a
# further pass would strip.
#
# Residue is asserted absolutely - no external relationship outside a named
# allow-list, no visible email or raw URL, no company or manager metadata -
# rather than by comparing fingerprints against some reference set.
# Fingerprints are truncated SHA-256, so recording such a set would make the
# check a reversible oracle for the values it is meant to exclude.

# Hosts a neutral artefact or a generated report may legitimately reference.
ALLOWED_RELATIONSHIP_HOSTS = (
    'example.com', 'example.org', 'example.net', 'example.test',
    'www.w3.org', 'w3.org',
    'dequeuniversity.com', 'deque.com',
    'webaim.org',
    'schemas.openxmlformats.org', 'schemas.microsoft.com', 'purl.org',
)


def assert_ok(condition, message):
    if not condition:
        raise AssertionError(message)
    print('PASS:', message)


def style_colour(document, style_name):
    colour = document.styles[style_name].font.color.rgb
    return str(colour) if colour is not None else ''


def title_bottom_colour(document):
    for paragraph in document.paragraphs:
        if paragraph.style.name != 'Title':
            continue
        nodes = paragraph._p.xpath('./w:pPr/w:pBdr/w:bottom')
        if nodes:
            return nodes[0].get('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}color', '')
    return ''


def document_text(document):
    return '\n'.join(paragraph.text for paragraph in document.paragraphs).casefold()


def relationship_host(target):
    without_scheme = target.split('://', 1)[-1]
    return without_scheme.split('/', 1)[0].split('@')[-1].split(':')[0].casefold()


def foreign_relationship_hosts(path):
    """External relationship hosts outside the neutral allow-list.

    Read from the package rather than the inventory: the inventory records
    only fingerprints, so that building it never writes an identity anywhere.
    """
    namespace = '{http://schemas.openxmlformats.org/package/2006/relationships}'
    hosts = set()
    with zipfile.ZipFile(path) as package:
        for item in package.infolist():
            if not item.filename.endswith('.rels'):
                continue
            try:
                root = ElementTree.fromstring(package.read(item))
            except ElementTree.ParseError:
                continue
            for relationship in root.iter(f'{namespace}Relationship'):
                if relationship.get('TargetMode') != 'External':
                    continue
                # relationship_host also reduces a mailto: target to its domain.
                host = relationship_host(relationship.get('Target', ''))
                if host:
                    hosts.add(host)
    return sorted(host for host in hosts if host not in ALLOWED_RELATIONSHIP_HOSTS)


def main():
    master_inventory = inventory(DEFAULT_OUTPUT)
    tagged = KIT / 'report_template_tagged.docx'
    tagged_inventory = inventory(tagged)
    master_before = DEFAULT_OUTPUT.read_bytes()

    handles = [
        tempfile.NamedTemporaryFile(
            prefix='.neutral-template-smoke-',
            suffix='.docx',
            dir=ROOT,
            delete=False,
        )
        for _ in range(3)
    ]
    first, second, generated_tagged = (Path(handle.name) for handle in handles)
    for handle in handles:
        handle.close()

    try:
        generate_neutral_template(DEFAULT_OUTPUT, first)
        generate_neutral_template(DEFAULT_OUTPUT, second)
        generate_tagged_template(DEFAULT_OUTPUT, generated_tagged)

        assert_ok(first.read_bytes() == second.read_bytes(), 'repeated neutral-master generation is byte-identical')
        assert_ok(first.read_bytes() == master_before, 'the tracked master is a fixed point of the neutraliser')
        assert_ok(DEFAULT_OUTPUT.read_bytes() == master_before, 'neutral generation leaves its input byte-identical')
        assert_ok(DEFAULT_INPUT == DEFAULT_OUTPUT, 'tagged-template generation defaults to the neutral master')
        assert_ok(normalised_ooxml_parts(generated_tagged) == normalised_ooxml_parts(tagged), 'neutral master regenerates the tracked tagged template')

        for label, artefact, artefact_inventory in (
            ('neutral master', DEFAULT_OUTPUT, master_inventory),
            ('tagged template', tagged, tagged_inventory),
        ):
            foreign = foreign_relationship_hosts(artefact)
            assert_ok(not foreign, f'{label} references no host outside the neutral allow-list: {foreign}')
            assert_ok(artefact_inventory['externalRelationshipCount'] == 0, f'{label} has no inherited external relationships')
            assert_ok(not artefact_inventory['comments']['parts'], f'{label} has no comment parts')
            assert_ok(artefact_inventory['comments']['count'] == 0, f'{label} has no comments')
            assert_ok(artefact_inventory['comments']['anchorCount'] == 0, f'{label} has no comment anchors')
            assert_ok(not artefact_inventory['unnecessaryParts'], f'{label} has no comment, people or empty custom XML parts')
            assert_ok(artefact_inventory['visibleText']['emailCount'] == 0, f'{label} has no visible email addresses')
            assert_ok(artefact_inventory['visibleText']['rawUrlCount'] == 0, f'{label} has no visible raw URLs')

        master_document = Document(DEFAULT_OUTPUT)
        assert_ok(style_colour(master_document, 'Title') == FETTLE_BLUE, 'neutral master Title style uses Auditpad blue')
        assert_ok(style_colour(master_document, 'Heading 1') == FETTLE_BLUE, 'neutral master Heading 1 style uses Auditpad blue')
        assert_ok(title_bottom_colour(master_document) == FETTLE_YELLOW, 'neutral master title rule uses Auditpad yellow')
        neutral_text = document_text(master_document)
        assert_ok('university' not in neutral_text, 'neutral master removes university-specific workflow text')
        assert_ok('software centre' not in neutral_text, 'neutral master removes managed-desktop workflow text')
        assert_ok('worldwide usage levels survey' not in neutral_text, 'neutral master replaces the inherited external-survey sentence')
        assert_ok(
            not any(
                paragraph.text.strip() in {'', ':'}
                and (
                    paragraph.style.name == 'List Paragraph'
                    or (
                        paragraph._p.pPr is not None
                        and paragraph._p.pPr.find(
                            '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}numPr'
                        ) is not None
                    )
                )
                for paragraph in master_document.paragraphs
            ),
            'neutral master removes empty list placeholders',
        )

        core_metadata = {record['field'].casefold() for record in master_inventory['metadata']}
        assert_ok('company' not in core_metadata and 'manager' not in core_metadata, 'neutral master removes company and manager metadata')
        assert_ok({'title', 'subject', 'creator', 'lastmodifiedby'} <= core_metadata, 'neutral master rebuilds approved core metadata')

        report_handles = [
            tempfile.NamedTemporaryFile(
                prefix='.neutral-template-report-',
                suffix=suffix,
                dir=ROOT,
                delete=False,
            )
            for suffix in ('.json', '.docx')
        ]
        audit, report = (Path(handle.name) for handle in report_handles)
        for handle in report_handles:
            handle.close()
        report.unlink()
        manifest = report.with_suffix('.generation-manifest.json')
        try:
            audit.write_text(json.dumps({
                'projectDetails': {
                    'project-title': 'Synthetic service',
                    'project-url': 'https://example.test',
                    'project-summary': 'Synthetic content for neutral-template verification.',
                    'tester-name': 'Accessibility tester',
                    'tester-department': 'Accessibility',
                    'contacts': [{'name': 'Report contact', 'email': 'report@example.test', 'methods': ['email']}],
                },
                'checklist': {'s-summary-text': {'details': 'Synthetic report summary.'}},
                'findings': [],
                'followUpItems': [],
            }), encoding='utf-8')
            completed = subprocess.run(
                [sys.executable, str(KIT / 'generate_report.py'), str(audit), str(report)],
                cwd=ROOT,
                check=False,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            assert_ok(
                completed.returncode == 0,
                f'representative report generation succeeds: {completed.stderr.strip()}',
            )
            gate_failures = report_accessibility_failures([report])
            assert_ok(not gate_failures, 'representative report passes the accessibility release gate' + ''.join(f'; {failure}' for failure in gate_failures))
            report_inventory = inventory(report)
            report_foreign = foreign_relationship_hosts(report)
            assert_ok(not report_foreign, f'representative generated report references no host outside the neutral allow-list: {report_foreign}')
            assert_ok(report_inventory['externalRelationshipCount'] >= 2, 'representative report contains only report-data and tool relationships added at generation time')
            report_metadata = {
                record['field'].casefold() for record in report_inventory['metadata']
            }
            assert_ok(
                'company' not in report_metadata and 'manager' not in report_metadata,
                'representative generated report carries no company or manager metadata',
            )
        finally:
            audit.unlink(missing_ok=True)
            report.unlink(missing_ok=True)
            manifest.unlink(missing_ok=True)

        with zipfile.ZipFile(DEFAULT_OUTPUT) as package:
            assert_ok(len(package.infolist()) == len({item.filename for item in package.infolist()}), 'neutral master has no duplicate package parts')

        residue = list(ROOT.glob('.neutral-template-smoke-*.tmp'))
        assert_ok(not residue, 'neutral-master secure temporary files are removed')

        # Guard the host check itself. It reports "no foreign hosts" for an
        # artefact with no external relationships at all, which is also what a
        # helper that had stopped parsing would report.
        probe_handle = tempfile.NamedTemporaryFile(
            prefix='.neutral-template-probe-', suffix='.docx', dir=ROOT, delete=False,
        )
        probe_handle.close()
        probe = Path(probe_handle.name)
        try:
            with zipfile.ZipFile(DEFAULT_OUTPUT) as source, zipfile.ZipFile(probe, 'w') as target:
                for item in source.infolist():
                    data = source.read(item)
                    if item.filename == 'word/_rels/document.xml.rels':
                        # The closing tag may carry a namespace prefix, so match
                        # it rather than assuming the unprefixed spelling.
                        data = re.sub(
                            rb'(</(?:\w+:)?Relationships>)',
                            b'<Relationship '
                            b'xmlns="http://schemas.openxmlformats.org/package/2006/relationships" '
                            b'Id="rIdProbe" '
                            b'Type="http://schemas.openxmlformats.org/officeDocument/2006/'
                            b'relationships/hyperlink" '
                            b'Target="https://probe.invalid/x" '
                            b'TargetMode="External"/>\\1',
                            data,
                        )
                    target.writestr(item, data)
            assert_ok(
                foreign_relationship_hosts(probe) == ['probe.invalid'],
                'the relationship scan still detects a host outside the allow-list',
            )
        finally:
            probe.unlink(missing_ok=True)

        print('All neutral-template checks passed')
        return 0
    finally:
        first.unlink(missing_ok=True)
        second.unlink(missing_ok=True)
        generated_tagged.unlink(missing_ok=True)


if __name__ == '__main__':
    sys.exit(main())
