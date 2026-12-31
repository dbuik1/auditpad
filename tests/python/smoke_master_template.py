#!/usr/bin/env python3
"""Focused checks for the composed report master.

The master is composed from scratch by ``report-kit/make_master.py`` rather
than derived from any organisation's report document. These checks pin the
three things that composition owns: it is deterministic and reproduces the
tracked file, it leaves none of python-docx's own package residue behind, and
it carries the anchors the tagger and the template validator match on.

Run: python tests/python/smoke_master_template.py
"""

import importlib
from pathlib import Path
import re
import sys
import tempfile
import xml.etree.ElementTree as ElementTree
import zipfile

from docx import Document


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))

from make_master import DEFAULT_OUTPUT, generate_master_template  # noqa: E402

CONFORMANCE_VOCABULARY = importlib.import_module('make_master').CONFORMANCE_VOCABULARY
REPORT_COPY = importlib.import_module('generate_report').REPORT_COPY

WORD_NAMESPACE = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'

REQUIRED_PARAGRAPHS = (
    'Title of the website you are testing',
    'Evaluator name',
    'Evaluator team or organisation',
    'Month and year of issue',
    'Assistive technology used in this audit',
    'iOS (mobile device)',
    'Android (mobile device)',
    '[Per-criterion conformance table]',
    'This report sets out the accessibility evaluation of the website or application at [web address].',
)
TAGGED_SENTENCES = (
    'To ask for this report in another format, such as large print or Braille, contact {{ alt_format_contacts }}',
    'This report sets out the accessibility evaluation of the {{ audit_target_label }} at this address: {{r project_url }}',
    'For questions about this report, contact {{ contact_line }}',
    'Automated testing findings',
)
# Fragments of organisation wording the tagged template must not carry,
# short enough that the organisation leak scan's own list stays the only
# full copy.
RETIRED_TAGGED_FRAGMENTS = (
    'request this document in an alternative format',
    'summary of accessibility testing',
    'to ask any questions',
    'Testing Accessibility Findings',
)
REQUIRED_HEADING_2 = (
    'Document control',
    'Executive summary',
    'Scope and conformance target',
    'Methodology',
    'Sample',
    'Conformance summary',
    'Automated testing findings',
    'Detailed findings',
    'Severity definitions',
    'Areas to follow up',
    'Accessibility statement inputs',
    'Appendices',
)
REQUIRED_HEADING_3 = (
    'Accessibility support baseline',
    '1. Images and non-text content',
    '2. Colour and contrast',
    '3. Text, resize, reflow and spacing',
    '4. Structure and relationships',
    '5. Keyboard access and focus',
    '6. Links, buttons and navigation',
    '7. Forms, labels and errors',
    '8. Assistive technology and semantics',
    '9. Pointer, touch and motion',
    '10. Time, movement and flashing',
    '11. Media and documents',
    '12. Language',
)
# The printed definitions and the term a finding records come from one
# place: the four levels the shared report-content contract declares.
from report_content_contract import REPORT_CONTENT_CONTRACT  # noqa: E402

SEVERITY_LEVELS = tuple(level['label'] for level in REPORT_CONTENT_CONTRACT['severity']['levels'])
REQUIRED_PREFIXES = (
    'Include a brief summary',
    'Record the browsers used for testing',
    '[Paragraph text summarising',
    '[Bulleted list of accessibility errors',
    'Questions about this report go to',
)

failures = []


def check(label, condition, detail=''):
    if condition:
        print(f'PASS: {label}')
        return
    failures.append(label)
    print(f'FAIL: {label}' + (f'\n  {detail}' if detail else ''))


def records(document):
    return [
        (paragraph.style.name, paragraph.text.strip(), paragraph)
        for paragraph in document.paragraphs
    ]


handles = [
    tempfile.NamedTemporaryFile(
        prefix='.master-template-smoke-', suffix='.docx', dir=ROOT, delete=False,
    )
    for _ in range(2)
]
first, second = (Path(handle.name) for handle in handles)
for handle in handles:
    handle.close()

try:
    tracked = DEFAULT_OUTPUT.read_bytes()
    generate_master_template(first)
    generate_master_template(second)

    check('repeated composition is byte-identical', first.read_bytes() == second.read_bytes())
    check('composition reproduces the tracked master', first.read_bytes() == tracked)

    with zipfile.ZipFile(DEFAULT_OUTPUT) as package:
        names = [item.filename for item in package.infolist()]
        numbering = package.read('word/numbering.xml')
        document_xml = package.read('word/document.xml').decode('utf-8')
    residue = [
        name for name in names
        if name.lower().startswith('customxml/')
        or name.lower() in {'docprops/thumbnail.jpeg', 'word/styleswitheffects.xml'}
    ]
    check('no python-docx package residue is carried', not residue, str(residue))
    check('the master carries no Word-minted paragraph identifiers',
          'w14:paraId' not in document_xml and 'w14:textId' not in document_xml)

    # Screen readers pick their pronunciation from the declared language,
    # and the reports are written in British English. The tagged template
    # is made from the master, so it must declare the same.
    for label, template in (('master', DEFAULT_OUTPUT), ('tagged template', DEFAULT_OUTPUT.parent / 'report_template_tagged.docx')):
        with zipfile.ZipFile(template) as package:
            styles_xml = package.read('word/styles.xml').decode('utf-8')
            settings_xml = package.read('word/settings.xml').decode('utf-8')
        languages = set(re.findall(r'<w:lang [^>]*>', styles_xml)) | set(re.findall(r'<w:themeFontLang [^>]*>', settings_xml))
        check(f'the {label} declares British English as its language',
              bool(re.search(r'<w:docDefaults>.*?<w:lang w:val="en-GB"', styles_xml, re.DOTALL))
              and '<w:themeFontLang w:val="en-GB"/>' in settings_xml
              and 'en-US' not in ''.join(languages) and 'ja-JP' not in ''.join(languages),
              str(sorted(languages)))

    numbering_root = ElementTree.fromstring(numbering)
    abstract = numbering_root.findall(f'{WORD_NAMESPACE}abstractNum')
    numbers = numbering_root.findall(f'{WORD_NAMESPACE}num')
    check('the numbering part defines one abstract list', len(abstract) == 1, str(len(abstract)))
    check('the numbering part defines one list instance', len(numbers) == 1, str(len(numbers)))
    check('the abstract list defines three bullet levels',
          len(abstract[0].findall(f'{WORD_NAMESPACE}lvl')) == 3 if abstract else False)
    check('every level is a bullet level',
          all(level.find(f'{WORD_NAMESPACE}numFmt').get(f'{WORD_NAMESPACE}val') == 'bullet'
              for level in abstract[0].findall(f'{WORD_NAMESPACE}lvl')) if abstract else False)

    document = Document(DEFAULT_OUTPUT)
    entries = records(document)
    texts = [text for _, text, _ in entries]

    for text in REQUIRED_PARAGRAPHS:
        check(f'the master carries the anchor paragraph: {text}', text in texts)
    for prefix in REQUIRED_PREFIXES:
        check(f'the master carries a paragraph starting: {prefix}',
              any(text.startswith(prefix) for text in texts))
    check('the master carries the alternative-format request paragraph',
          any(text.lower().startswith('alternative formats of this report') for text in texts))
    # The placeholders are written neutrally so the tracked master carries
    # no adopting organisation's own wording.
    for retired in ('Your name', 'Your department', 'Month Year'):
        check(f'the master no longer carries the placeholder: {retired}', retired not in texts)
    for retired_prefix in ('The following is a summary of accessibility testing',
                           'The site was tested on a PC',
                           'To request this document in an alternative format',
                           'For more information on this report'):
        check(f'the master no longer carries a paragraph starting: {retired_prefix}',
              not any(text.startswith(retired_prefix) for text in texts))

    # The tagger rewrites the master's placeholders into the sentences every
    # generated report prints, so the tagged template must carry the neutral
    # wording too, not reintroduce an organisation's.
    tagged_texts = [paragraph.text.strip() for paragraph in Document(DEFAULT_OUTPUT.parent / 'report_template_tagged.docx').paragraphs]
    for sentence in TAGGED_SENTENCES:
        check(f'the tagged template carries the sentence: {sentence}', sentence in tagged_texts)
    for retired_fragment in RETIRED_TAGGED_FRAGMENTS:
        check(f'the tagged template no longer carries: {retired_fragment}',
              not any(retired_fragment.casefold() in text.casefold() for text in tagged_texts))

    heading_1 = [text for style, text, _ in entries if style == 'Heading 1']
    check('there is exactly one Heading 1', len(heading_1) == 1, str(heading_1))
    for text in REQUIRED_HEADING_2:
        count = sum(style == 'Heading 2' and value == text for style, value, _ in entries)
        check(f'Heading 2 appears exactly once: {text}', count == 1, str(count))
    heading_2_order = [value for style, value, _ in entries if style == 'Heading 2']
    check('the Heading 2 sequence is in report order',
          heading_2_order == list(REQUIRED_HEADING_2), str(heading_2_order))

    heading_3_order = [value for style, value, _ in entries if style == 'Heading 3']
    check('the Heading 3 sequence carries the baseline and the twelve areas in order',
          heading_3_order == list(REQUIRED_HEADING_3), str(heading_3_order))

    areas = {}
    for style, text, _ in entries:
        if style == 'Heading 3':
            match = re.match(r'(\d+)\.', text)
            if match:
                areas.setdefault(int(match.group(1)), []).append(text)
    check('every test area from 1 to 12 has exactly one Heading 3',
          all(len(areas.get(number, [])) == 1 for number in range(1, 13)) and max(areas) == 12,
          str(sorted(areas)))

    severity_index = next(
        index for index, (style, text, _) in enumerate(entries)
        if style == 'Heading 2' and text == 'Severity definitions'
    )
    severity_texts = []
    for style, text, _ in entries[severity_index + 1:]:
        if style == 'Heading 2':
            break
        if text:
            severity_texts.append(text)
    for level in SEVERITY_LEVELS:
        check(f'the severity scale defines {level}',
              any(value.startswith(level + ' ') for value in severity_texts), str(severity_texts))
    defined_levels = [value.split(' ')[0] for value in severity_texts if value.split(' ')[0] in SEVERITY_LEVELS]
    check('the printed definitions are exactly the terms a finding can record',
          tuple(defined_levels) == SEVERITY_LEVELS, str(defined_levels))

    # The conformance vocabulary separates a criterion the auditor could not
    # test from one no check covers; the generator does not rewrite these
    # lines, so the master itself must carry both definitions.
    # Each definition opens with the outcome word the conformance table prints.
    def definition_of(term):
        return next((value for value in CONFORMANCE_VOCABULARY if value.startswith(term + ' ')), None)

    not_tested_definition = definition_of(REPORT_COPY['not_tested_outcome'])
    not_covered_definition = definition_of(REPORT_COPY['not_covered_outcome'])
    marker_definition = definition_of('[to be completed]')
    definition_index = texts.index(not_tested_definition) if not_tested_definition in texts else None
    check('the master defines "Not tested" as applicable but not testable, with the reason in the table',
          definition_index is not None and texts[definition_index] == not_tested_definition,
          texts[definition_index] if definition_index is not None else 'missing')
    check('the master defines "Not covered" straight after it, in the same list style',
          definition_index is not None
          and texts[definition_index + 1] == not_covered_definition
          and entries[definition_index + 1][0] == entries[definition_index][0],
          str(entries[definition_index + 1] if definition_index is not None else 'missing'))
    heading_5 = document.styles['Heading 5']
    check('Heading 5 labels under a finding title read as headings: bold, at body size',
          heading_5.font.bold is True and heading_5.font.size is not None and heading_5.font.size.pt == 12)
    check('the master explains the "[to be completed]" marker after "Not covered"',
          definition_index is not None
          and marker_definition is not None and texts[definition_index + 2] == marker_definition)
    check('the master carries no "not assessed" definition',
          not any('not assessed in this audit' in text for text in texts))

    automated_index = next(
        index for index, (style, text, _) in enumerate(entries)
        if style == 'Heading 2' and text == 'Automated testing findings'
    )
    manual_index = next(
        index for index, (style, text, _) in enumerate(entries)
        if style == 'Heading 2' and text == 'Detailed findings'
    )
    donors = [
        paragraph
        for style, _, paragraph in entries[automated_index:manual_index]
        if style == 'List Paragraph'
        and paragraph._p.pPr is not None
        and paragraph._p.pPr.find(f'{WORD_NAMESPACE}numPr') is not None
        and any(run.font.highlight_color is not None for run in paragraph.runs)
    ]
    check('the automated section carries a highlighted numbered bullet', bool(donors))

    indented = [
        text
        for style, text, paragraph in entries
        if paragraph._p.pPr is not None
        and paragraph._p.pPr.find(f'{WORD_NAMESPACE}numPr') is not None
        and paragraph._p.pPr.find(f'{WORD_NAMESPACE}ind') is not None
    ]
    check('bullets take their indent from the numbering definition', not indented, str(indented[:3]))

    footer_texts = {
        paragraph.text.strip()
        for section in document.sections
        for paragraph in section.footer.paragraphs
    }
    check('every footer paragraph names the report', footer_texts == {'Auditpad accessibility report'},
          str(footer_texts))

    residue_files = list(ROOT.glob('.master-template-smoke-*.tmp'))
    check('composition secure temporary files are removed', not residue_files, str(residue_files))
finally:
    first.unlink(missing_ok=True)
    second.unlink(missing_ok=True)

if failures:
    print(f'\n{len(failures)} composed-master check(s) failed.')
    sys.exit(1)
print('\nAll composed-master checks passed.')
sys.exit(0)
