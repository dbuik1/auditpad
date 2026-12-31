"""Create a neutral report master from an adopting organisation's report DOCX.

Point this at whichever master template an organisation already uses. The
source is read and never modified. The generated master strips that template's
links, review markup and package residue and applies the Auditpad report
identity, so the result can be tracked, distributed and tagged as a neutral
asset. It then becomes the input to ``make_tagged_template.py``.

The input path is required rather than defaulted: this runs against a template
supplied per organisation, not against anything tracked here. The tracked
``report_template_master.docx`` is the neutral master itself.

Usage: python make_neutral_template.py <input.docx> [output.docx]
"""

from copy import deepcopy
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

from docx import Document
from docx.opc.exceptions import PackageNotFoundError
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor

from make_tagged_template import (
    _clean_package_parts,
    _document_source,
    _serialise_package_xml,
    _temporary_path,
    _write_deterministic_package,
)


ROOT = Path(__file__).resolve().parent
DEFAULT_OUTPUT = ROOT / 'report_template_master.docx'

FETTLE_BLUE = '1D4ED8'
FETTLE_YELLOW = 'B58900'
FETTLE_INK = '16202E'

RELATIONSHIPS_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/relationships'
CONTENT_TYPES_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/content-types'
WORD_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
CORE_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties'
DC_NAMESPACE = 'http://purl.org/dc/elements/1.1/'
DCTERMS_NAMESPACE = 'http://purl.org/dc/terms/'
EXTENDED_PROPERTIES_NAMESPACE = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties'

REMOVED_PART_PREFIXES = (
    'customxml/',
    'word/comments',
)
REMOVED_PARTS = {
    'word/people.xml',
}
REMOVED_RELATIONSHIP_TYPES = {
    'comments',
    'commentsextended',
    'commentsextensible',
    'commentsids',
    'customxml',
    'people',
}
RAW_URL_RE = re.compile(r'(?i)\b(?:https?://|www\.)\S+')
EMAIL_RE = re.compile(r'(?i)\b[^\s@]+@[^\s@]+\.[^\s@]+\b')
PROFILE_WORKFLOW_RE = re.compile(
    r'(?i)\b(?:university|public access pc|software centre)\b'
)


def _set_paragraph_text(paragraph, text, *, colour=None):
    first_run = next((run for run in paragraph.runs if run.text), None)
    run_properties = (
        deepcopy(first_run._r.rPr)
        if first_run is not None and first_run._r.rPr is not None
        else None
    )
    for run in list(paragraph.runs):
        run._element.getparent().remove(run._element)
    run = paragraph.add_run(text)
    if run_properties is not None:
        run._r.insert(0, run_properties)
    run.font.name = 'Arial'
    if colour:
        run.font.color.rgb = RGBColor.from_string(colour)


def _title_rule(paragraph):
    properties = paragraph._p.get_or_add_pPr()
    borders = properties.find(qn('w:pBdr'))
    if borders is None:
        borders = OxmlElement('w:pBdr')
        properties.append(borders)
    bottom = borders.find(qn('w:bottom'))
    if bottom is None:
        bottom = OxmlElement('w:bottom')
        borders.append(bottom)
    bottom.set(qn('w:val'), 'single')
    bottom.set(qn('w:sz'), '18')
    bottom.set(qn('w:space'), '5')
    bottom.set(qn('w:color'), FETTLE_YELLOW)


def _remove_external_hyperlinks(document):
    external_ids = {
        rel_id
        for rel_id, relationship in document.part.rels.items()
        if relationship.is_external
    }
    removed = 0
    removed_paragraphs = 0
    for paragraph in list(document.paragraphs):
        before = ''.join(node.text or '' for node in paragraph._p.xpath('.//w:t')).strip()
        paragraph_hyperlinks = [
            hyperlink
            for hyperlink in paragraph._p.xpath('./w:hyperlink')
            if hyperlink.get(qn('r:id')) in external_ids
        ]
        if not paragraph_hyperlinks:
            continue
        for hyperlink in paragraph_hyperlinks:
            hyperlink.getparent().remove(hyperlink)
            removed += 1
        after = ''.join(node.text or '' for node in paragraph._p.xpath('.//w:t')).strip()
        if before and not after and paragraph.style.name == 'List Paragraph':
            paragraph._element.getparent().remove(paragraph._element)
            removed_paragraphs += 1
    return removed, removed_paragraphs


def _neutralise_visible_content(document):
    changed = 0
    for paragraph in document.paragraphs:
        text = paragraph.text.strip()
        lower_text = text.casefold()
        replacement = None
        if lower_text.startswith('the following is a summary of accessibility testing'):
            replacement = (
                'This report sets out the accessibility evaluation of the website '
                'or application at [web address].'
            )
        elif lower_text.startswith('a recent worldwide usage levels survey'):
            replacement = (
                'Test the browsers and assistive technologies agreed for the audit, '
                'and record their versions and configurations.'
            )
        elif lower_text.startswith('read&write software supports'):
            replacement = (
                'Read&Write supports spelling and grammar checking, word prediction, '
                'text to speech and screen masking. If it is included in the agreed '
                'test scope, test the configured version on the available device.'
            )
        if replacement is not None:
            _set_paragraph_text(paragraph, replacement)
            changed += 1
    return changed


def _remove_empty_list_placeholders(document):
    removed = 0
    for paragraph in list(document.paragraphs):
        if paragraph.text.strip() not in {'', ':'}:
            continue
        properties = paragraph._p.pPr
        numbered = properties is not None and properties.find(qn('w:numPr')) is not None
        if paragraph.style.name != 'List Paragraph' and not numbered:
            continue
        paragraph._element.getparent().remove(paragraph._element)
        removed += 1
    return removed


def _apply_fettle_identity(document):
    body_styles = ('Normal', 'No Spacing', 'List Paragraph')
    blue_styles = ('Title', 'Heading 1', 'Heading 2')
    ink_styles = ('Heading 3', 'Heading 4', 'Heading 5')

    for style_name in body_styles + blue_styles + ink_styles:
        try:
            style = document.styles[style_name]
        except KeyError:
            continue
        style.font.name = 'Arial'
        if style_name in body_styles:
            style.font.size = Pt(12)
            style.font.color.rgb = RGBColor.from_string(FETTLE_INK)
        elif style_name in blue_styles:
            style.font.color.rgb = RGBColor.from_string(FETTLE_BLUE)
        else:
            style.font.color.rgb = RGBColor.from_string(FETTLE_INK)

    for paragraph in document.paragraphs:
        style_name = paragraph.style.name
        colour = None
        if style_name in blue_styles:
            colour = RGBColor.from_string(FETTLE_BLUE)
        elif style_name in ink_styles:
            colour = RGBColor.from_string(FETTLE_INK)
        for run in paragraph.runs:
            run.font.name = 'Arial'
            if colour:
                run.font.color.rgb = colour
        if style_name == 'Title':
            _title_rule(paragraph)

    for section in document.sections:
        for paragraph in section.footer.paragraphs:
            _set_paragraph_text(paragraph, 'Auditpad accessibility report', colour=FETTLE_BLUE)


def _remove_comment_markup(document):
    removed = 0
    for tag in ('w:commentRangeStart', 'w:commentRangeEnd'):
        for element in list(document.element.iter(qn(tag))):
            element.getparent().remove(element)
            removed += 1
    for comment_reference in list(document.element.iter(qn('w:commentReference'))):
        run = comment_reference.getparent()
        if run is not None and run.getparent() is not None:
            run.getparent().remove(run)
            removed += 1
    return removed


def _neutralise_document(document):
    removed_hyperlinks, removed_paragraphs = _remove_external_hyperlinks(document)
    neutralised_paragraphs = _neutralise_visible_content(document)
    removed_list_placeholders = _remove_empty_list_placeholders(document)
    removed_comment_markup = _remove_comment_markup(document)
    _apply_fettle_identity(document)
    document.core_properties.title = 'Auditpad accessibility report template'
    document.core_properties.subject = 'Accessibility evaluation report'
    document.core_properties.author = 'Auditpad'
    document.core_properties.last_modified_by = 'Auditpad'
    document.core_properties.comments = 'Neutral report master for the Auditpad Report Kit.'
    document.core_properties.keywords = ''
    return {
        'external_hyperlinks': removed_hyperlinks,
        'hyperlink_only_paragraphs': removed_paragraphs,
        'comment_markup': removed_comment_markup,
        'visible_paragraphs': neutralised_paragraphs,
        'list_placeholders': removed_list_placeholders,
    }


def _removed_part(name):
    lower_name = name.lower()
    return lower_name in REMOVED_PARTS or any(
        lower_name.startswith(prefix) for prefix in REMOVED_PART_PREFIXES
    )


def _clean_relationships(data):
    root = ET.fromstring(data)
    for relationship in list(root):
        relationship_type = relationship.get('Type', '').rsplit('/', 1)[-1].lower()
        target = relationship.get('Target', '').replace('\\', '/').lower()
        if (
            relationship.get('TargetMode') == 'External'
            or relationship_type in REMOVED_RELATIONSHIP_TYPES
            or _removed_part(target.lstrip('/'))
        ):
            root.remove(relationship)
    return _serialise_package_xml(root, RELATIONSHIPS_NAMESPACE)


def _clean_content_types(data):
    root = ET.fromstring(data)
    for child in list(root):
        part_name = child.get('PartName', '').lstrip('/')
        if part_name and _removed_part(part_name):
            root.remove(child)
    return _serialise_package_xml(root, CONTENT_TYPES_NAMESPACE)


def _clean_core_properties(data):
    ET.register_namespace('cp', CORE_NAMESPACE)
    ET.register_namespace('dc', DC_NAMESPACE)
    ET.register_namespace('dcterms', DCTERMS_NAMESPACE)
    root = ET.fromstring(data)
    approved = {
        f'{{{DC_NAMESPACE}}}title': 'Auditpad accessibility report template',
        f'{{{DC_NAMESPACE}}}subject': 'Accessibility evaluation report',
        f'{{{DC_NAMESPACE}}}creator': 'Auditpad',
        f'{{{CORE_NAMESPACE}}}lastModifiedBy': 'Auditpad',
        f'{{{DC_NAMESPACE}}}description': 'Neutral report master for the Auditpad Report Kit.',
        f'{{{CORE_NAMESPACE}}}revision': '1',
    }
    for child in list(root):
        root.remove(child)
    for tag, text in approved.items():
        child = ET.SubElement(root, tag)
        child.text = text
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def _clean_extended_properties(data):
    ET.register_namespace('', EXTENDED_PROPERTIES_NAMESPACE)
    root = ET.fromstring(data)
    for child in list(root):
        if child.tag.rsplit('}', 1)[-1] in {'Company', 'Manager', 'Template'}:
            root.remove(child)
    application = root.find(f'{{{EXTENDED_PROPERTIES_NAMESPACE}}}Application')
    if application is None:
        application = ET.SubElement(root, f'{{{EXTENDED_PROPERTIES_NAMESPACE}}}Application')
    application.text = 'Auditpad Report Kit'
    app_version = root.find(f'{{{EXTENDED_PROPERTIES_NAMESPACE}}}AppVersion')
    if app_version is not None:
        app_version.text = '1.0'
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def _remove_revision_identifiers(data):
    # Preserve Word's original namespace prefixes. docxtpl expects the
    # canonical ``w`` prefix and ElementTree may rewrite it to ``ns0``.
    data = re.sub(rb'\s+w:rsid[A-Za-z0-9]*="[^"]*"', b'', data)
    return re.sub(rb'<w:rsids\b[^>]*>.*?</w:rsids>', b'', data, flags=re.DOTALL)


def _neutral_package_parts(path):
    parts = {}
    with zipfile.ZipFile(path) as package:
        for item in package.infolist():
            name = item.filename
            if _removed_part(name):
                continue
            data = package.read(item)
            if name.endswith('.rels'):
                data = _clean_relationships(data)
            elif name == '[Content_Types].xml':
                data = _clean_content_types(data)
            elif name == 'docProps/core.xml':
                data = _clean_core_properties(data)
            elif name == 'docProps/app.xml':
                data = _clean_extended_properties(data)
            elif name.endswith('.xml'):
                try:
                    data = _remove_revision_identifiers(data)
                except ET.ParseError:
                    pass
            if name in parts:
                raise ValueError(f'Duplicate OOXML package part: {name}')
            parts[name] = data
    return parts


def visible_text_fragments(path):
    fragments = []
    with zipfile.ZipFile(path) as package:
        for item in package.infolist():
            if not item.filename.endswith('.xml'):
                continue
            try:
                root = ET.fromstring(package.read(item))
            except ET.ParseError:
                continue
            for paragraph in root.iter(f'{{{WORD_NAMESPACE}}}p'):
                text = ''.join(
                    node.text or ''
                    for node in paragraph.iter(f'{{{WORD_NAMESPACE}}}t')
                ).strip()
                if text:
                    fragments.append((item.filename, text))
    return fragments


def _assert_no_contact_or_url_text(path):
    for part_name, text in visible_text_fragments(path):
        if RAW_URL_RE.search(text) or EMAIL_RE.search(text) or PROFILE_WORKFLOW_RE.search(text):
            raise ValueError(f'Neutral template still contains contact, URL or profile-specific workflow text in {part_name}')


def generate_neutral_template(input_path, output_path=DEFAULT_OUTPUT):
    input_path = Path(input_path).resolve()
    output_path = Path(output_path).resolve()
    document = Document(_document_source(input_path))
    changes = _neutralise_document(document)
    saved_document = _temporary_path(output_path.parent, output_path.name)
    scrubbed_document = _temporary_path(output_path.parent, output_path.name)
    repaired_document = _temporary_path(output_path.parent, output_path.name)
    try:
        document.save(saved_document)
        # Word is stricter than python-docx about the cross-part package graph.
        # Save the scrubbed package once through python-docx, then reapply the
        # neutral scrub so the final deterministic package is both clean and
        # accepted by Word.
        _write_deterministic_package(_neutral_package_parts(saved_document), scrubbed_document)
        Document(scrubbed_document).save(repaired_document)
        _write_deterministic_package(_clean_package_parts(repaired_document), output_path)
        _assert_no_contact_or_url_text(output_path)
    finally:
        saved_document.unlink(missing_ok=True)
        scrubbed_document.unlink(missing_ok=True)
        repaired_document.unlink(missing_ok=True)
    return changes


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if any(argument in ('-h', '--help') for argument in arguments):
        print(__doc__)
        return 0
    if not arguments:
        print(
            'Usage: python make_neutral_template.py <input.docx> [output.docx]\n'
            "Supply the organisation's master report template to neutralise.",
            file=sys.stderr,
        )
        return 2
    input_path = Path(arguments[0])
    output_path = Path(arguments[1]) if len(arguments) > 1 else DEFAULT_OUTPUT
    if not input_path.is_file():
        print(f'Report template not found: {input_path}', file=sys.stderr)
        return 1
    try:
        changes = generate_neutral_template(input_path, output_path)
    except (zipfile.BadZipFile, PackageNotFoundError, OSError) as exc:
        print(f'Could not read report template {input_path}: {exc}. Supply a valid .docx file.', file=sys.stderr)
        return 1
    print(
        f'Neutral master written to {Path(output_path).resolve()}; '
        f'removed {changes["external_hyperlinks"]} external hyperlinks and '
        f'{changes["hyperlink_only_paragraphs"]} hyperlink-only paragraphs; '
        f'neutralised {changes["visible_paragraphs"]} visible paragraphs and '
        f'removed {changes["list_placeholders"]} empty list placeholders'
    )
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
