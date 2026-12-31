"""Create the tracked docxtpl template from the canonical master DOCX.

Usage: python make_tagged_template.py [input.docx] [output.docx]
"""

import io
import os
from pathlib import Path
import sys
import tempfile
import zipfile
import xml.etree.ElementTree as ET
from copy import deepcopy

from docx import Document
from docx.opc.exceptions import PackageNotFoundError
from docx.oxml.ns import qn
from docx.shared import Pt


ROOT = Path(__file__).resolve().parent
DEFAULT_INPUT = ROOT / 'report_template_master.docx'
DEFAULT_OUTPUT = ROOT / 'report_template_tagged.docx'
TEMPLATE_CONTENT_TYPE = b'wordprocessingml.template.main+xml'
DOCUMENT_CONTENT_TYPE = b'wordprocessingml.document.main+xml'
FIXED_ZIP_TIMESTAMP = (1980, 1, 1, 0, 0, 0)
RELATIONSHIPS_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/relationships'
CONTENT_TYPES_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/content-types'


def _temporary_path(parent, name):
    parent.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(
        prefix=f'.{name}.',
        suffix='.tmp',
        dir=parent,
        delete=False,
    )
    path = Path(handle.name)
    handle.close()
    return path


def _document_source(input_path):
    """Return an in-memory DOCX package, converting a DOTX content type if needed."""
    package = io.BytesIO()
    with zipfile.ZipFile(input_path) as source, zipfile.ZipFile(
        package,
        'w',
        compression=zipfile.ZIP_DEFLATED,
    ) as converted:
        for item in source.infolist():
            data = source.read(item)
            if item.filename == '[Content_Types].xml':
                data = data.replace(TEMPLATE_CONTENT_TYPE, DOCUMENT_CONTENT_TYPE)
            converted.writestr(item, data)
    package.seek(0)
    return package


def _serialise_package_xml(root, namespace):
    """Serialise a relationships or content-types part in its default namespace.

    LibreOffice rejects a package whose relationships or content types carry
    a namespace prefix such as ``ns0:``. ElementTree keeps one global map in
    which only one namespace can hold the empty prefix, so the part's own
    namespace is registered immediately before each serialisation.
    ElementTree's ``default_namespace`` option cannot be used instead: it
    rejects the unqualified attributes these parts carry.
    """
    ET.register_namespace('', namespace)
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def _clean_package_parts(path):
    """Return package parts with Word comment parts and relationships removed."""
    parts = {}

    with zipfile.ZipFile(path) as package:
        for item in package.infolist():
            name = item.filename
            lower_name = name.lower()
            if lower_name.startswith('word/comments') and lower_name.endswith('.xml'):
                continue

            data = package.read(item)
            if name == 'word/_rels/document.xml.rels':
                root = ET.fromstring(data)
                for relationship in list(root):
                    relationship_type = relationship.get('Type', '').lower()
                    target = relationship.get('Target', '').lower()
                    if 'comments' in relationship_type or target.startswith('comments'):
                        root.remove(relationship)
                data = _serialise_package_xml(root, RELATIONSHIPS_NAMESPACE)
            elif name == '[Content_Types].xml':
                root = ET.fromstring(data)
                for override in list(root):
                    part_name = override.get('PartName', '').lower()
                    if part_name.startswith('/word/comments') and part_name.endswith('.xml'):
                        root.remove(override)
                data = _serialise_package_xml(root, CONTENT_TYPES_NAMESPACE)

            if name in parts:
                raise ValueError(f'Duplicate OOXML package part: {name}')
            parts[name] = data

    return parts


def _write_deterministic_package(parts, output_path):
    """Write fixed-order package members with stable ZIP metadata."""
    temporary_output = _temporary_path(output_path.parent, output_path.name)
    try:
        with zipfile.ZipFile(
            temporary_output,
            'w',
            compression=zipfile.ZIP_DEFLATED,
            compresslevel=9,
        ) as package:
            for name in sorted(parts):
                item = zipfile.ZipInfo(name, date_time=FIXED_ZIP_TIMESTAMP)
                item.compress_type = zipfile.ZIP_DEFLATED
                item.create_system = 0
                item.external_attr = 0
                package.writestr(
                    item,
                    parts[name],
                    compress_type=zipfile.ZIP_DEFLATED,
                    compresslevel=9,
                )
        os.replace(temporary_output, output_path)
    finally:
        temporary_output.unlink(missing_ok=True)


def _normalise_xml(data):
    return ET.canonicalize(data.decode('utf-8')).encode('utf-8')


def normalised_ooxml_parts(path):
    """Return canonical package content, excluding ZIP order and metadata."""
    parts = {}
    with zipfile.ZipFile(path) as package:
        for item in package.infolist():
            name = item.filename
            if name in parts:
                raise ValueError(f'Duplicate OOXML package part: {name}')
            data = package.read(item)
            if name.endswith(('.xml', '.rels')):
                data = _normalise_xml(data)
            parts[name] = data
    return tuple(sorted(parts.items()))


def set_text(paragraph, text):
    first_run = next((run for run in paragraph.runs if run.text), None)
    run_properties = (
        deepcopy(first_run._r.rPr)
        if first_run is not None and first_run._r.rPr is not None
        else None
    )
    for run in list(paragraph.runs):
        run._element.getparent().remove(run._element)
    new_run = paragraph.add_run(text)
    if run_properties is not None:
        new_run._r.insert(0, run_properties)


def _tag_document(document):
    changed = []
    for paragraph in document.paragraphs:
        text = paragraph.text.strip()
        if not text:
            continue
        lower_text = text.lower()
        if text == 'Title of the website you are testing':
            set_text(paragraph, '{{ project_title }}')
            changed.append('title')
        elif text == 'Evaluator name':
            set_text(paragraph, '{{ tester_name }}')
            changed.append('tester_name')
        elif text == 'Evaluator team or organisation':
            set_text(paragraph, '{{ tester_department }}')
            changed.append('department')
        elif text == 'Month and year of issue':
            set_text(paragraph, '{{ report_month }}')
            changed.append('month')
        elif lower_text.startswith('alternative formats of this report'):
            set_text(
                paragraph,
                'To ask for this report in another format, such as large print or Braille, contact {{ alt_format_contacts }}',
            )
            changed.append('alt_format_contacts')
        elif lower_text.startswith('this report sets out the accessibility evaluation'):
            set_text(
                paragraph,
                'This report sets out the accessibility evaluation of the {{ audit_target_label }} at this address: {{r project_url }}',
            )
            changed.append('intro_url')
        elif lower_text.startswith('include a brief summary'):
            set_text(paragraph, '{{ project_summary }}')
            changed.append('system_summary')
        elif lower_text.startswith('record the browsers used for testing'):
            set_text(paragraph, '{{ browsers_sentence }}')
            changed.append('browsers_sentence')
        elif text.startswith('[Paragraph text summarising'):
            set_text(paragraph, '{{ summary_text }}')
            changed.append('summary_text')
        elif text.startswith('[Bulleted list of accessibility errors'):
            set_text(paragraph, '[[FOLLOWUP]]')
            changed.append('follow_up_marker')
        elif lower_text.startswith('questions about this report'):
            set_text(
                paragraph,
                'For questions about this report, contact {{ contact_line }}',
            )
            changed.append('contact_line')
        elif text == 'Assistive technology used in this audit':
            set_text(paragraph, 'Assistive technology: {{ assistive_tech }}')
            changed.append('assistive_tech')
        elif text == '[Per-criterion conformance table]':
            set_text(paragraph, '[[CONFORMANCE]]')
            changed.append('conformance_marker')
        elif text == 'iOS (mobile device)':
            set_text(paragraph, 'iOS ({{ ios_device }})')
            changed.append('ios_device')
        elif text == 'Android (mobile device)':
            set_text(paragraph, 'Android ({{ android_device }})')
            changed.append('android_device')

    instruction = next(
        (
            paragraph
            for paragraph in document.paragraphs
            if paragraph.text.strip().startswith('If the site is an application change website')
        ),
        None,
    )
    if instruction is not None:
        instruction._element.getparent().remove(instruction._element)
        changed.append('removed top instruction')

    in_automated_section = False
    automated_placeholders = []
    for paragraph in document.paragraphs:
        if paragraph.style.name == 'Heading 2':
            in_automated_section = paragraph.text.strip() == 'Automated testing findings'
        if (
            in_automated_section
            and paragraph.style.name == 'List Paragraph'
            and any(run.font.highlight_color is not None for run in paragraph.runs)
        ):
            automated_placeholders.append(paragraph)
    if automated_placeholders:
        set_text(automated_placeholders[0], '[[AUTOMATED]]')
        for paragraph in automated_placeholders[1:]:
            paragraph._element.getparent().remove(paragraph._element)
        changed.append('automated_marker')

    for tag in ('w:commentRangeStart', 'w:commentRangeEnd'):
        for element in list(document.element.iter(qn(tag))):
            element.getparent().remove(element)
    for comment_reference in list(document.element.iter(qn('w:commentReference'))):
        run = comment_reference.getparent()
        if run is not None and run.getparent() is not None:
            run.getparent().remove(run)
    changed.append('removed comments')

    # Generated reports carry no footer. Unlinking every footer makes
    # python-docx drop the footer parts, their relationships and their
    # content-type overrides from the saved package as well.
    removed_footer_references = 0
    for section in document.sections:
        for footer in (section.footer, section.even_page_footer, section.first_page_footer):
            if not footer.is_linked_to_previous:
                footer.is_linked_to_previous = True
                removed_footer_references += 1
    if removed_footer_references:
        changed.append('removed footer')

    for style_name in [
        'Normal',
        'No Spacing',
        'List Paragraph',
        'Title',
        'Heading 1',
        'Heading 2',
        'Heading 3',
        'Heading 4',
        'Heading 5',
    ]:
        try:
            style = document.styles[style_name]
            style.font.name = 'Arial'
            if style_name in ('Normal', 'No Spacing', 'List Paragraph'):
                style.font.size = Pt(12)
        except KeyError:
            pass
    for paragraph in document.paragraphs:
        for run in paragraph.runs:
            run.font.highlight_color = None
            run.font.name = 'Arial'
    for highlight in list(document.element.iter(qn('w:highlight'))):
        highlight.getparent().remove(highlight)

    return changed


def generate_tagged_template(input_path=DEFAULT_INPUT, output_path=DEFAULT_OUTPUT):
    input_path = Path(input_path).resolve()
    output_path = Path(output_path).resolve()
    document = Document(_document_source(input_path))
    changed = _tag_document(document)
    saved_document = _temporary_path(output_path.parent, output_path.name)
    try:
        document.save(saved_document)
        _write_deterministic_package(_clean_package_parts(saved_document), output_path)
    finally:
        saved_document.unlink(missing_ok=True)
    return changed


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if any(argument in ('-h', '--help') for argument in arguments):
        print(__doc__)
        return 0
    input_path = Path(arguments[0]) if arguments else DEFAULT_INPUT
    output_path = Path(arguments[1]) if len(arguments) > 1 else DEFAULT_OUTPUT
    if not input_path.is_file():
        print(f'Master template not found: {input_path}', file=sys.stderr)
        return 1
    try:
        changed = generate_tagged_template(input_path, output_path)
    except (zipfile.BadZipFile, PackageNotFoundError, OSError) as exc:
        print(f'Could not read master template {input_path}: {exc}. Supply a valid .docx file.', file=sys.stderr)
        return 1
    print(f'Tagged template written to {Path(output_path).resolve()}; tagged: {", ".join(changed)}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
