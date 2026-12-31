"""Privacy-safe OOXML inventory for report templates and generated reports.

The inventory deliberately hashes visible strings, relationship targets and
metadata values, so two packages can be compared – or a content property
asserted – without copying document content into logs or fixtures.

Usage: python report_template_inventory.py [package.docx ...]
With no paths, it reads the report master and the tagged template.
"""

from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile


WORD_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
RELATIONSHIPS_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/relationships'
OFFICE_RELATIONSHIPS_NAMESPACE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
RELATIONSHIP_ID = f'{{{OFFICE_RELATIONSHIPS_NAMESPACE}}}id'

METADATA_FIELDS = {
    'category',
    'company',
    'contentstatus',
    'created',
    'creator',
    'description',
    'keywords',
    'lastmodifiedby',
    'manager',
    'modified',
    'subject',
    'template',
    'title',
}
COMMENT_PART_RE = re.compile(r'^word/comments.*\.xml$', re.IGNORECASE)
RAW_URL_RE = re.compile(r'(?i)\b(?:https?://|www\.)\S+')
EMAIL_RE = re.compile(r'(?i)\b[^\s@]+@[^\s@]+\.[^\s@]+\b')


def fingerprint(value):
    normalised = ' '.join(str(value).split()).casefold()
    return hashlib.sha256(normalised.encode('utf-8')).hexdigest()[:16]


def _xml(package, name):
    try:
        return ET.fromstring(package.read(name))
    except (KeyError, ET.ParseError):
        return None


def _relationship_records(package):
    records = []
    by_part = {}
    for item in package.infolist():
        if not item.filename.endswith('.rels'):
            continue
        root = _xml(package, item.filename)
        if root is None:
            continue
        rels = {}
        for relationship in root:
            rel_id = relationship.get('Id', '')
            relationship_type = relationship.get('Type', '').rsplit('/', 1)[-1]
            target = relationship.get('Target', '')
            external = relationship.get('TargetMode') == 'External'
            record = {
                'part': item.filename,
                'id': rel_id,
                'type': relationship_type,
                'external': external,
                'targetFingerprint': fingerprint(target),
            }
            records.append(record)
            rels[rel_id] = record
        by_part[item.filename] = rels
    return records, by_part


def _visible_records(package, relationships_by_part):
    records = []
    hyperlink_records = []
    part_counts = Counter()
    for item in package.infolist():
        if not item.filename.endswith('.xml'):
            continue
        root = _xml(package, item.filename)
        if root is None:
            continue
        for paragraph in root.iter(f'{{{WORD_NAMESPACE}}}p'):
            text = ''.join(
                node.text or ''
                for node in paragraph.iter(f'{{{WORD_NAMESPACE}}}t')
            ).strip()
            if not text:
                continue
            record = {
                'part': item.filename,
                'fingerprint': fingerprint(text),
                'hasEmail': bool(EMAIL_RE.search(text)),
                'hasRawUrl': bool(RAW_URL_RE.search(text)),
            }
            records.append(record)
            part_counts[item.filename] += 1

        if item.filename != 'word/document.xml':
            continue
        rels = relationships_by_part.get('word/_rels/document.xml.rels', {})
        for hyperlink in root.iter(f'{{{WORD_NAMESPACE}}}hyperlink'):
            text = ''.join(
                node.text or ''
                for node in hyperlink.iter(f'{{{WORD_NAMESPACE}}}t')
            ).strip()
            if not text:
                continue
            relationship = rels.get(hyperlink.get(RELATIONSHIP_ID, ''), {})
            hyperlink_records.append({
                'textFingerprint': fingerprint(text),
                'textLength': len(text),
                'targetFingerprint': relationship.get('targetFingerprint'),
                'external': bool(relationship.get('external')),
            })
    return records, hyperlink_records, part_counts


def _metadata_records(package):
    records = []
    for name in ('docProps/core.xml', 'docProps/app.xml', 'docProps/custom.xml'):
        root = _xml(package, name)
        if root is None:
            continue
        for node in root.iter():
            field = node.tag.rsplit('}', 1)[-1]
            value = (node.text or '').strip()
            if value and field.casefold() in METADATA_FIELDS:
                records.append({
                    'part': name,
                    'field': field,
                    'valueFingerprint': fingerprint(value),
                })
    return records


def _comment_records(package):
    parts = sorted(
        item.filename
        for item in package.infolist()
        if COMMENT_PART_RE.match(item.filename)
    )
    count = 0
    authors = set()
    text_nodes = 0
    for part in parts:
        root = _xml(package, part)
        if root is None:
            continue
        for node in root.iter():
            if node.tag == f'{{{WORD_NAMESPACE}}}comment':
                count += 1
                for attribute in ('author', 'initials'):
                    value = node.get(f'{{{WORD_NAMESPACE}}}{attribute}', '').strip()
                    if value:
                        authors.add(fingerprint(value))
            if node.tag == f'{{{WORD_NAMESPACE}}}t' and (node.text or '').strip():
                text_nodes += 1
    document = _xml(package, 'word/document.xml')
    anchor_count = 0
    if document is not None:
        anchor_names = {'commentRangeStart', 'commentRangeEnd', 'commentReference'}
        anchor_count = sum(
            node.tag.rsplit('}', 1)[-1] in anchor_names
            for node in document.iter()
        )
    return {
        'parts': parts,
        'count': count,
        'anchorCount': anchor_count,
        'authorFingerprints': sorted(authors),
        'textNodes': text_nodes,
    }


def inventory(path):
    path = Path(path)
    with zipfile.ZipFile(path) as package:
        names = sorted(item.filename for item in package.infolist())
        relationships, relationships_by_part = _relationship_records(package)
        visible, hyperlinks, part_counts = _visible_records(package, relationships_by_part)
        metadata = _metadata_records(package)
        comments = _comment_records(package)
    return {
        'file': path.name,
        'packageParts': names,
        'packagePartCount': len(names),
        'externalRelationships': [record for record in relationships if record['external']],
        'externalRelationshipCount': sum(record['external'] for record in relationships),
        'metadata': metadata,
        'comments': comments,
        'visibleText': {
            'fragmentCount': len(visible),
            'partCounts': dict(sorted(part_counts.items())),
            'emailCount': sum(record['hasEmail'] for record in visible),
            'rawUrlCount': sum(record['hasRawUrl'] for record in visible),
            'fingerprints': sorted({record['fingerprint'] for record in visible}),
        },
        'externalHyperlinkText': [record for record in hyperlinks if record['external']],
        'unnecessaryParts': [
            name
            for name in names
            if name.startswith('customXml/')
            or name == 'word/people.xml'
            or COMMENT_PART_RE.match(name)
        ],
    }


def retained_source_residue_fingerprints(source_inventory):
    fingerprints = {
        record['targetFingerprint']
        for record in source_inventory['externalRelationships']
    }
    fingerprints.update(
        record['textFingerprint']
        for record in source_inventory['externalHyperlinkText']
        if record['textLength'] >= 8
    )
    fingerprints.update(
        record['valueFingerprint']
        for record in source_inventory['metadata']
        if record['field'].casefold() in {'company', 'creator', 'lastmodifiedby', 'manager', 'template'}
    )
    fingerprints.update(source_inventory['comments']['authorFingerprints'])
    return {value for value in fingerprints if value}


def artefact_fingerprints(artefact_inventory):
    fingerprints = set(artefact_inventory['visibleText']['fingerprints'])
    fingerprints.update(
        record['targetFingerprint']
        for record in artefact_inventory['externalRelationships']
    )
    fingerprints.update(
        record['valueFingerprint']
        for record in artefact_inventory['metadata']
    )
    return {value for value in fingerprints if value}


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if any(argument in ('-h', '--help') for argument in arguments):
        print(__doc__)
        return 0
    paths = [Path(value) for value in arguments]
    if not paths:
        paths = [
            Path('report_template_master.docx'),
            Path('report_template_tagged.docx'),
        ]
    inventories = []
    for path in paths:
        if not path.is_file():
            print(f'Word file not found: {path}', file=sys.stderr)
            return 1
        try:
            inventories.append(inventory(path))
        except zipfile.BadZipFile:
            print(f'Not a Word file: {path}', file=sys.stderr)
            return 1
    print(json.dumps(inventories, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
