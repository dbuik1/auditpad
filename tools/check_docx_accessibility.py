#!/usr/bin/env python3
"""Accessibility release gate for a generated Word document.

Reads a .docx as a zip of XML parts, so it judges the output of any report
engine the same way. It fails the document when:

- no paragraph is a level 1 heading, or a heading skips a level;
- an image has no alternative text and is not marked decorative;
- a table of two or more rows does not repeat its first row as a header;
- neither the default run properties nor the settings name a language;
- the core properties carry no title;
- a hyperlink has no visible text;
- the document carries a footer or a page number field that the template
  it was generated from did not already carry. With no template given,
  any footer or page number fails.

Usage:
    python tools/check_docx_accessibility.py REPORT.docx [--template TEMPLATE.docx]

Exit status is 0 when every check passes and 1 otherwise; each failure is
printed on its own line.
"""
import argparse
import posixpath
import re
import sys
import zipfile
from collections import Counter
from xml.etree import ElementTree as ET

NS = {
    'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'wp': 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    'v': 'urn:schemas-microsoft-com:vml',
    'cp': 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties',
    'dc': 'http://purl.org/dc/elements/1.1/',
    'rel': 'http://schemas.openxmlformats.org/package/2006/relationships',
}
W = '{%s}' % NS['w']
R = '{%s}' % NS['r']
OFFICE_DOCUMENT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument'
FOOTER_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer'
HEADER_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header'
STYLES_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles'
SETTINGS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings'
CORE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties'
PAGE_FIELDS = ('PAGE', 'NUMPAGES', 'SECTIONPAGES')
FALSE_VALUES = ('0', 'false', 'off')


class Package:
    def __init__(self, path):
        with zipfile.ZipFile(path) as archive:
            self.parts = {name: archive.read(name) for name in archive.namelist()}
        self.main = self._main_part()
        self.main_rels = self.relationships(self.main)

    def xml(self, name):
        data = self.parts.get(name)
        return ET.fromstring(data) if data is not None else None

    def relationships(self, part):
        folder, base = posixpath.split(part)
        rels = self.xml(posixpath.join(folder, '_rels', base + '.rels'))
        out = {}
        if rels is None:
            return out
        for rel in rels.findall('rel:Relationship', NS):
            target = rel.get('Target') or ''
            if rel.get('TargetMode') != 'External':
                target = posixpath.normpath(posixpath.join(folder, target)).lstrip('/')
            out[rel.get('Id')] = (rel.get('Type'), target)
        return out

    def _main_part(self):
        root = self.xml('_rels/.rels')
        if root is not None:
            for rel in root.findall('rel:Relationship', NS):
                if rel.get('Type') == OFFICE_DOCUMENT:
                    return rel.get('Target').lstrip('/')
        return 'word/document.xml'

    def package_part(self, rel_type):
        root = self.xml('_rels/.rels')
        if root is not None:
            for rel in root.findall('rel:Relationship', NS):
                if rel.get('Type') == rel_type:
                    return rel.get('Target').lstrip('/')
        return None

    def story_parts(self):
        """The main document and every header, footer and note part it uses."""
        names = [self.main]
        for rel_type, target in self.main_rels.values():
            if rel_type.rsplit('/', 1)[-1] in ('header', 'footer', 'footnotes', 'endnotes', 'comments'):
                names.append(target)
        return [name for name in names if name in self.parts]


def text_of(element):
    return ''.join(node.text or '' for node in element.iter(W + 't'))


def is_off(element, attribute='val'):
    value = element.get(W + attribute)
    return value is not None and value.lower() in FALSE_VALUES


def field_names(root):
    """Every field code in a part, from simple and complex fields alike."""
    names = []
    for simple in root.iter(W + 'fldSimple'):
        names.append((simple.get(W + 'instr') or '').strip().split(' ')[0].upper())
    for instr in root.iter(W + 'instrText'):
        code = (instr.text or '').strip()
        if code:
            names.append(code.split()[0].upper())
    return names


def _heading_level_from_outline(outline):
    if outline is None:
        return None
    try:
        value = int(outline.get(W + 'val'))
    except (TypeError, ValueError):
        return None
    return value + 1 if 0 <= value < 9 else None


def heading_levels(package):
    """Outline level (1-based) for each paragraph style that carries one."""
    styles = package.xml(_main_rel_target(package, STYLES_REL, 'word/styles.xml'))
    by_id = {}
    if styles is not None:
        for style in styles.findall('w:style', NS):
            if style.get(W + 'type') == 'paragraph':
                by_id[style.get(W + 'styleId')] = style

    def level(style_id, seen=()):
        style = by_id.get(style_id)
        if style is None or style_id in seen:
            match = re.fullmatch(r'Heading([1-9])', style_id or '')
            return int(match.group(1)) if match else None
        outline = _heading_level_from_outline(style.find('w:pPr/w:outlineLvl', NS))
        if outline is not None:
            return outline
        name = style.find('w:name', NS)
        match = re.fullmatch(r'heading ([1-9])', (name.get(W + 'val') if name is not None else '').lower())
        if match:
            return int(match.group(1))
        based = style.find('w:basedOn', NS)
        return level(based.get(W + 'val'), seen + (style_id,)) if based is not None else None

    return {style_id: level(style_id) for style_id in by_id}, level


def check_headings(package, document):
    style_levels, resolve = heading_levels(package)
    failures = []
    previous = 0
    seen_first = False
    for paragraph in document.iter(W + 'p'):
        outline = _heading_level_from_outline(paragraph.find('w:pPr/w:outlineLvl', NS))
        style = paragraph.find('w:pPr/w:pStyle', NS)
        if outline is not None:
            current = outline
        elif style is not None:
            style_id = style.get(W + 'val')
            current = style_levels[style_id] if style_id in style_levels else resolve(style_id)
        else:
            current = None
        if not current:
            continue
        text = ' '.join(text_of(paragraph).split())
        if current == 1:
            seen_first = True
        if current > previous + 1:
            failures.append(
                f'Heading level {current} "{text[:60]}" follows level {previous or "none"}: a heading level is skipped.')
        previous = current
    if not seen_first:
        failures.insert(0, 'The document has no level 1 heading.')
    return failures


def is_decorative(doc_pr):
    for element in doc_pr.iter():
        if element.tag.endswith('}decorative') and (element.get('val') or '1').lower() not in FALSE_VALUES:
            return True
    return False


def check_images(package):
    failures = []
    for name in package.story_parts():
        root = package.xml(name)
        for doc_pr in root.iter('{%s}docPr' % NS['wp']):
            if doc_pr.get('hidden') in ('1', 'true'):
                continue
            if not (doc_pr.get('descr') or '').strip() and not is_decorative(doc_pr):
                failures.append(f'{name}: image "{doc_pr.get("name") or doc_pr.get("id")}" has no alternative text and is not marked decorative.')
        for shape in root.iter('{%s}shape' % NS['v']):
            if shape.find('v:imagedata', NS) is not None and not (shape.get('alt') or '').strip():
                failures.append(f'{name}: legacy image "{shape.get("id") or ""}" has no alternative text.')
    return failures


def check_tables(document):
    failures = []
    for number, table in enumerate(document.iter(W + 'tbl'), start=1):
        rows = table.findall('w:tr', NS)
        if len(rows) < 2:
            continue
        header = rows[0].find('w:trPr/w:tblHeader', NS)
        if header is None or is_off(header):
            first = ' | '.join(' '.join(text_of(cell).split()) for cell in rows[0].findall('w:tc', NS))
            failures.append(f'Table {number} ("{first[:60]}") does not repeat its first row as a header row.')
    return failures


def _main_rel_target(package, rel_type, fallback):
    for kind, target in package.main_rels.values():
        if kind == rel_type:
            return target
    return fallback


def check_language(package):
    styles = package.xml(_main_rel_target(package, STYLES_REL, 'word/styles.xml'))
    if styles is not None:
        lang = styles.find('w:docDefaults/w:rPrDefault/w:rPr/w:lang', NS)
        if lang is not None and (lang.get(W + 'val') or '').strip():
            return []
    settings = package.xml(_main_rel_target(package, SETTINGS_REL, 'word/settings.xml'))
    if settings is not None:
        lang = settings.find('w:themeFontLang', NS)
        if lang is not None and (lang.get(W + 'val') or '').strip():
            return []
    return ['The document names no language in its default run properties or settings.']


def check_title(package):
    core_name = package.package_part(CORE_REL) or 'docProps/core.xml'
    core = package.xml(core_name)
    title = core.find('dc:title', NS) if core is not None else None
    if title is None or not (title.text or '').strip():
        return ['The core properties carry no document title.']
    return []


def check_hyperlinks(package):
    failures = []
    for name in package.story_parts():
        root = package.xml(name)
        rels = package.relationships(name)
        links = list(root.iter(W + 'hyperlink'))
        links += [field for field in root.iter(W + 'fldSimple')
                  if (field.get(W + 'instr') or '').strip().upper().startswith('HYPERLINK')]
        for link in links:
            if not text_of(link).strip():
                target = rels.get(link.get(R + 'id'), (None, link.get(W + 'anchor') or link.get(W + 'instr') or ''))[1]
                failures.append(f'{name}: hyperlink to {target or "an unnamed target"} has no visible text.')
    return failures


def footer_inventory(package):
    """What footers and page numbers a document carries, comparable across files."""
    document = package.xml(package.main)
    footers = Counter()
    for reference in document.iter(W + 'footerReference'):
        rel = package.main_rels.get(reference.get(R + 'id'))
        content = ''
        if rel and rel[1] in package.parts:
            footer = package.xml(rel[1])
            content = ' '.join(text_of(footer).split()) + ' ' + ' '.join(sorted(field_names(footer)))
        footers[(reference.get(W + 'type') or 'default', content.strip())] += 1
    footer_parts = sum(1 for rel_type, _ in package.main_rels.values() if rel_type == FOOTER_REL)
    page_fields = Counter()
    for name in package.story_parts():
        for field in field_names(package.xml(name)):
            if field in PAGE_FIELDS:
                page_fields[field] += 1
    return footers, footer_parts, page_fields


def check_footers(package, template=None):
    footers, footer_parts, page_fields = footer_inventory(package)
    if template is not None:
        allowed_footers, allowed_parts, allowed_fields = footer_inventory(template)
    else:
        allowed_footers, allowed_parts, allowed_fields = Counter(), 0, Counter()
    failures = []
    for (kind, content), count in sorted((footers - allowed_footers).items()):
        failures.append(f'A {kind} footer ("{content[:60]}") appears {count} more time(s) than in the template.')
    if footer_parts > allowed_parts:
        failures.append(f'The document has {footer_parts} footer part(s); the template has {allowed_parts}.')
    for field, count in sorted((page_fields - allowed_fields).items()):
        failures.append(f'The document has {count} {field} page number field(s) the template does not carry.')
    return failures


def check_docx(path, template_path=None):
    """Every accessibility failure in the document, as a list of sentences."""
    package = Package(path)
    template = Package(template_path) if template_path else None
    document = package.xml(package.main)
    failures = []
    failures += check_headings(package, document)
    failures += check_images(package)
    failures += check_tables(document)
    failures += check_language(package)
    failures += check_title(package)
    failures += check_hyperlinks(package)
    failures += check_footers(package, template)
    return failures


def main(argv=None):
    parser = argparse.ArgumentParser(description='Check a generated Word document against the accessibility release gate.')
    parser.add_argument('docx', help='the .docx file to check')
    parser.add_argument('--template', help='the template the document was generated from; footers and page numbers it carries are allowed')
    args = parser.parse_args(argv)
    try:
        failures = check_docx(args.docx, args.template)
    except (OSError, zipfile.BadZipFile, ET.ParseError, KeyError) as error:
        print(f'{args.docx}: cannot be read as a Word document ({error}).', file=sys.stderr)
        return 1
    for failure in failures:
        print(f'{args.docx}: {failure}')
    if not failures:
        print(f'{args.docx}: passes the accessibility release gate.')
    return 1 if failures else 0


if __name__ == '__main__':
    raise SystemExit(main())
