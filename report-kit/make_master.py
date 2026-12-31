"""Compose the tracked report master from scratch, then neutralise it.

The master is authored here rather than derived from any organisation's own
report document. Every heading, guiding prompt and placeholder in this file is
written for Auditpad against WCAG 2.2 and the Auditpad question bank, so the
tracked ``report_template_master.docx`` descends from no third-party file.

Composition uses python-docx, whose bundled ``default.docx`` is a generic
library asset, released under the MIT License, that ships with the package
and carries no document content of its own. The few residue parts it
contributes - the package thumbnail, the legacy ``stylesWithEffects`` part
and the empty custom XML store - are dropped here, and its numbering
definitions are replaced with the minimal bullet scheme below. python-docx writes no ``w14:paraId`` or
``w14:textId`` attributes, so no Word-minted identifiers survive either.

The composed package is finished by running it through
``make_neutral_template.generate_neutral_template``. That makes the tracked
master a fixed point of the neutraliser by construction, which is what
``tests/python/smoke_neutral_template.py`` asserts byte for byte.

Usage: python make_master.py [output.docx]
"""

from pathlib import Path
import posixpath
import sys
import xml.etree.ElementTree as ET
import zipfile

from docx import Document
from docx.enum.text import WD_COLOR_INDEX
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor

from make_tagged_template import (
    _temporary_path,
    _write_deterministic_package,
)
from make_neutral_template import generate_neutral_template


ROOT = Path(__file__).resolve().parent
DEFAULT_OUTPUT = ROOT / 'report_template_master.docx'

# The language every report is written in, declared in the template.
DOCUMENT_LANGUAGE = 'en-GB'

FETTLE_BLUE = '1D4ED8'
FETTLE_INK = '16202E'

WORD_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
RELATIONSHIPS_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/relationships'
CONTENT_TYPES_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/content-types'

# python-docx package residue that carries no template content.
LIBRARY_RESIDUE_PARTS = {
    'docprops/thumbnail.jpeg',
    'word/styleswitheffects.xml',
}
LIBRARY_RESIDUE_PREFIXES = ('customxml/',)

BODY_STYLES = ('Normal', 'No Spacing', 'List Paragraph')
BLUE_STYLES = ('Title', 'Heading 1', 'Heading 2')
INK_STYLES = ('Heading 3', 'Heading 4', 'Heading 5')
# Each heading level reads larger than the 12 pt body text and than the
# level below it, down to Heading 4. Heading 5 – a label under a finding
# title, such as each browser under a customisation check – sits at body
# size and reads as a heading by its weight.
HEADING_SIZES = {'Heading 1': 20, 'Heading 2': 16, 'Heading 3': 14, 'Heading 4': 13, 'Heading 5': 12}
BOLD_STYLES = ('Heading 5',)

BULLET_CHARACTERS = (
    ('', 'Symbol'),
    ('o', 'Courier New'),
    ('', 'Wingdings'),
)

NUMBERING_XML = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    f'<w:numbering xmlns:w="{WORD_NAMESPACE}">'
    '<w:abstractNum w:abstractNumId="0">'
    '<w:multiLevelType w:val="hybridMultilevel"/>'
    + ''.join(
        f'<w:lvl w:ilvl="{level}">'
        '<w:start w:val="1"/>'
        '<w:numFmt w:val="bullet"/>'
        f'<w:lvlText w:val="{character}"/>'
        '<w:lvlJc w:val="left"/>'
        f'<w:pPr><w:ind w:left="{720 + 720 * level}" w:hanging="360"/></w:pPr>'
        f'<w:rPr><w:rFonts w:ascii="{font}" w:hAnsi="{font}" w:hint="default"/></w:rPr>'
        '</w:lvl>'
        for level, (character, font) in enumerate(BULLET_CHARACTERS)
    )
    + '</w:abstractNum>'
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'
    '</w:numbering>'
)


# ---------------------------------------------------------------------------
# Authored template copy
# ---------------------------------------------------------------------------

TITLE_TEXT = 'Accessibility Evaluation'

DOCUMENT_CONTROL_BULLETS = (
    'Report status: draft or final',
    'Version number and date of issue',
    'Dates on which the testing was carried out',
    'Author, and who to contact about this report',
)

EXECUTIVE_SUMMARY_GUIDANCE = (
    'Open with the overall outcome, the barriers that matter most, and what '
    'to do first. Keep it to a page or two, readable on its own.'
)

TITLE_BLOCK_PLACEHOLDERS = (
    'Evaluator name',
    'Evaluator team or organisation',
    'Month and year of issue',
)
ALTERNATIVE_FORMAT_PLACEHOLDER = (
    'Alternative formats of this report, such as large print or Braille, are '
    'available from [name] by [two contact methods].'
)
CONTACT_PLACEHOLDER = 'Questions about this report go to [name] at [email].'

SCOPE_INTRO = (
    'This report sets out the accessibility evaluation of the website or '
    'application at [web address].'
)
SCOPE_STANDARD = (
    'The evaluation was carried out against the Web Content Accessibility '
    'Guidelines (WCAG) 2.2 at conformance level AA.'
)
SCOPE_BULLETS = (
    'Parts of the service in scope, and anything excluded',
    'Technologies the service relies on to work (HTML, CSS, JavaScript, '
    'WAI-ARIA, embedded media, downloadable documents)',
    'Any conforming alternate version relied on',
)

BASELINE_INTRO = (
    'Findings are reported against the assistive technology, browsers and '
    'devices listed here. Record the version of each one.'
)
BASELINE_BULLETS = (
    'Assistive technology used in this audit',
    'iOS (mobile device)',
    'Android (mobile device)',
)

METHODOLOGY_BROWSER_SENTENCE = (
    'Record the browsers used for testing, with the version of each.'
)
METHODOLOGY_GUIDANCE = (
    'Test the browsers and assistive technologies agreed for the audit, and '
    'record their versions and configurations.'
)
METHODOLOGY_BULLETS = (
    'Automated tools run, with their versions',
    'Manual methods used, including keyboard-only and screen-reader passes',
    'Who carried out the testing, and any support they had',
)

SAMPLE_INTRO = (
    'List the pages and processes tested, and say how each one was chosen.'
)
SAMPLE_BULLETS = (
    'Structured sample: the pages chosen to represent the service, with the '
    'reason each one is in the list',
    'Random sample: further pages chosen at random, with the method used to '
    'pick them',
    'Complete processes tested end to end, with the steps followed',
)

CONFORMANCE_INTRO = (
    'Every WCAG 2.2 success criterion at level A and AA, with the outcome '
    'recorded for this service.'
)
CONFORMANCE_VOCABULARY = (
    'Pass \u2013 no failure was found in the sample.',
    'Fail \u2013 at least one failure was found.',
    'Not applicable \u2013 the criterion does not apply to the content tested.',
    'Not tested \u2013 the criterion applies but could not be tested; the '
    'reason is given in the table.',
    'Not covered \u2013 no check in this audit covers the criterion.',
    '[to be completed] \u2013 a check covers the criterion but has no answer '
    'yet.',
)
CONFORMANCE_TABLE_PLACEHOLDER = '[Per-criterion conformance table]'

# Everything between the two findings headings is replaced at generation time,
# so it stays short and generic.
AUTOMATED_INTRO = 'Record which automated tools were run, and on which pages.'
AUTOMATED_BULLETS = (
    'Page title:',
    'Recorded error, with its WCAG success criterion',
)
AUTOMATED_CLOSING = (
    'Automated testing reaches only part of the picture, so manual testing '
    'follows.'
)

MANUAL_INTRO = (
    'Each finding says what was found. It also gives the criterion it fails, '
    'where it was found and what to change, where the audit records them.'
)

# (number, area heading, guiding prompts)
AREAS = (
    (
        1,
        'Images and non-text content',
        (
            'Does every image have a text alternative that serves the same purpose as the image itself?',
            'Are purely decorative images marked so that assistive technology passes over them?',
            'Do charts, diagrams and infographics have a full text equivalent of the information they present?',
            'Is any text delivered as part of an image where real text would do?',
        ),
    ),
    (
        2,
        'Colour and contrast',
        (
            'Is any meaning carried by colour alone, with no second cue such as text, shape or an underline?',
            'Does text meet 4.5:1 against its background, or 3:1 for large text, in every state?',
            'Do control boundaries, state indicators and meaningful graphics reach 3:1?',
            'Do error messages meet the same contrast ratio as any other text?',
        ),
    ),
    (
        3,
        'Text, resize, reflow and spacing',
        (
            'Does the page stay complete and usable when the text is enlarged to 200%?',
            'Does the content survive the WCAG text-spacing values applied together?',
            'Can the page be used at 400% browser zoom with nothing lost and nothing broken?',
            'Does the content re-arrange into a single column, with no scrolling in two directions?',
            'Does the site stay workable under the screen magnifier built into the operating system?',
            'Can every page be enlarged with pinch-to-zoom and with the mobile magnification features?',
            'Does the site work in both portrait and landscape?',
        ),
    ),
    (
        4,
        'Structure and relationships',
        (
            'Is every visual heading marked up as a heading, at a level that matches where it sits?',
            'Are lists built as list markup rather than as typed bullet characters?',
            'Does every data table have real header cells, tied to the rows and columns they head?',
            'Do landmark regions mark out the main areas of each page, with all content inside one?',
            'Do any instructions rely on shape, size, colour, sound or position alone?',
        ),
    ),
    (
        5,
        'Keyboard access and focus',
        (
            'Can every control be reached and operated with the keyboard by itself?',
            'Can focus always be moved away again, with nothing trapping it?',
            'Does focus move through the page in an order that preserves its meaning?',
            'Is the focus indicator always visible, and never covered by a sticky header, footer or banner?',
            'Does anything change context merely because a control received focus?',
            'Does the page act on single-character shortcuts that cannot be turned off or remapped?',
            'Does hover-revealed content also appear on focus, stay up, and dismiss with Escape?',
        ),
    ),
    (
        6,
        'Links, buttons and navigation',
        (
            'Does every link describe its destination in its own words?',
            'Are links distinguishable without relying on hover or focus, and do new tabs announce themselves?',
            'Does every page have a title of its own that says what the page is for?',
            'Is there a way past the repeated navigation \u2013 a skip link, a main landmark, or a heading?',
            'Do the headings and field labels describe what they introduce?',
            'Are there at least two routes to any given page, and do repeated elements keep their order and naming?',
            'Is help reachable from the same place on every page?',
        ),
    ),
    (
        7,
        'Forms, labels and errors',
        (
            'Does every field carry a visible label, with any format or requirement stated where the user meets it?',
            'Are input errors named and described in text, and tied to the field at fault?',
            'Is a correction suggested wherever one is known?',
            'Can a submission that commits the user be reversed, checked or confirmed first?',
            'Are status messages announced without focus moving to them?',
            'Does changing a field change context by itself, with no warning beforehand?',
            'Does each process ask for a piece of information only once, and declare each field\u2019s purpose?',
            'Can a user sign in without passing a memory or puzzle test?',
        ),
    ),
    (
        8,
        'Assistive technology and semantics',
        (
            'Can the screen reader speak the whole page, with nothing missing?',
            'Is the content delivered in an order that makes sense of the page?',
            'Is each control announced with its proper role and name?',
            'Do the headings and links lists give a usable outline of the page?',
            'Does the accessible name of each control contain the words shown on it?',
            'Do the mobile screen readers work through the page as well?',
            'Do voice control and reading support tools work with the page, where the audit tests them?',
        ),
    ),
    (
        9,
        'Pointer, touch and motion',
        (
            'Can everything worked by a multi-point or path-based gesture also be done with a single tap or click?',
            'Can a pointer action started by mistake be abandoned before it takes effect?',
            'Is every pointer target at least 24 by 24 CSS pixels, or spaced far enough from its neighbours?',
            'Can everything that works by dragging also be done without a drag?',
            'If moving the device triggers anything, is there an on-screen alternative and an off switch?',
        ),
    ),
    (
        10,
        'Time, movement and flashing',
        (
            'If any part of the service is timed, can the limit be switched off, lengthened or extended?',
            'Is there a way to pause, stop or hide anything that moves, blinks, scrolls or auto-advances?',
            'Does anything flash more than three times in any one second?',
            'If sound starts by itself and runs past three seconds, can it be paused, stopped or turned down?',
        ),
    ),
    (
        11,
        'Media and documents',
        (
            'Does every pre-recorded video carry captions that are accurate and in time with the speech?',
            'Do live audio and video carry captions while they are playing?',
            'Is audio description available wherever a video shows something its soundtrack never says?',
            'Is a text transcript published alongside each audio and video item?',
            'Are linked documents built to be read by assistive technology, with a title, a declared language, a tagged structure, tagged tables and identifiable fields?',
        ),
    ),
    (
        12,
        'Language',
        (
            'Is the main language of each page declared in the markup?',
            'Is every passage in another language marked with its own language?',
        ),
    ),
)

SEVERITY_INTRO = (
    'A finding with a severity uses the following scale. Severity '
    'describes the effect on the user, not the effort needed to fix it.'
)
SEVERITY_DEFINITIONS = (
    'Critical \u2013 the barrier stops affected users completing the task at '
    'all, and no other route is available.',
    'Serious \u2013 the barrier makes the task very difficult, or forces a '
    'workaround most users would not find.',
    'Moderate \u2013 the barrier slows the task down or causes confusion, but '
    'the task can still be completed.',
    'Minor \u2013 the barrier is an inconvenience, with little effect on '
    'whether the task can be completed.',
)

STATEMENT_INPUTS_INTRO = (
    'The material an accessibility statement needs, taken from this '
    'evaluation.'
)
STATEMENT_INPUTS_BULLETS = (
    'Non-accessible content, listed with the criterion each item fails',
    'Anything claimed as a disproportionate burden, with the assessment behind it',
    'Content outside the scope of the accessibility regulations',
    'How to request an alternative format, and how to report a problem',
    'The date the statement was prepared, and the date it is next due for review',
)

APPENDICES_INTRO = 'Supporting material for this evaluation.'
APPENDICES_BULLETS = (
    'Evaluation specifics: the tools, versions and settings used',
    'The retest policy, and when the next test is due',
    'Any raw output kept alongside this report',
)


# ---------------------------------------------------------------------------
# Composition helpers
# ---------------------------------------------------------------------------

def _apply_style_identity(document):
    for style_name in BODY_STYLES + BLUE_STYLES + INK_STYLES:
        style = document.styles[style_name]
        style.font.name = 'Arial'
        if style_name in BODY_STYLES:
            style.font.size = Pt(12)
            style.font.color.rgb = RGBColor.from_string(FETTLE_INK)
        elif style_name in BLUE_STYLES:
            style.font.color.rgb = RGBColor.from_string(FETTLE_BLUE)
        else:
            style.font.color.rgb = RGBColor.from_string(FETTLE_INK)
        if style_name in HEADING_SIZES:
            style.font.size = Pt(HEADING_SIZES[style_name])
        if style_name in BOLD_STYLES:
            style.font.bold = True


def _paragraph(document, text, style='Normal', highlight=False):
    paragraph = document.add_paragraph(style=style)
    if text:
        run = paragraph.add_run(text)
        run.font.name = 'Arial'
        if highlight:
            run.font.highlight_color = WD_COLOR_INDEX.YELLOW
    return paragraph


def _bullet(document, text, level=0, highlight=False):
    """Add a List Paragraph bullet with a numPr and no explicit indent.

    The report generator copies this paragraph's properties when it writes its
    own bullets, and derives the sub-bullet indent from the numbering
    definition when no explicit ``w:ind`` is present.
    """
    paragraph = _paragraph(document, text, style='List Paragraph', highlight=highlight)
    properties = paragraph._p.get_or_add_pPr()
    numbering = OxmlElement('w:numPr')
    level_element = OxmlElement('w:ilvl')
    level_element.set(qn('w:val'), str(level))
    numbering.append(level_element)
    number_id = OxmlElement('w:numId')
    number_id.set(qn('w:val'), '1')
    numbering.append(number_id)
    properties.append(numbering)
    return paragraph


def _document_language(document):
    """Declare British English as the document's language.

    Screen readers choose their pronunciation from the declared language,
    and Word's proofing follows it too, so the report declares the language
    it is written in rather than the library template's default.
    """
    defaults = document.styles.element.find(qn('w:docDefaults'))
    run_defaults = defaults.find(qn('w:rPrDefault')) if defaults is not None else None
    run_properties = run_defaults.find(qn('w:rPr')) if run_defaults is not None else None
    if run_properties is None:
        raise ValueError('The base template declares no default run properties to set the language on.')
    language = run_properties.find(qn('w:lang'))
    if language is None:
        language = OxmlElement('w:lang')
        run_properties.append(language)
    language.set(qn('w:val'), DOCUMENT_LANGUAGE)
    language.set(qn('w:eastAsia'), DOCUMENT_LANGUAGE)
    theme_language = document.settings.element.find(qn('w:themeFontLang'))
    if theme_language is None:
        theme_language = OxmlElement('w:themeFontLang')
        document.settings.element.append(theme_language)
    for attribute in list(theme_language.attrib):
        del theme_language.attrib[attribute]
    theme_language.set(qn('w:val'), DOCUMENT_LANGUAGE)


def _page_setup(document):
    for section in document.sections:
        section.page_width = Mm(210)
        section.page_height = Mm(297)
        for margin in ('top_margin', 'bottom_margin', 'left_margin', 'right_margin'):
            setattr(section, margin, Mm(25))


def _footer(document):
    for section in document.sections:
        footer = section.footer
        footer.is_linked_to_previous = False
        paragraph = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
        for run in list(paragraph.runs):
            run._element.getparent().remove(run._element)
        run = paragraph.add_run('Auditpad accessibility report')
        run.font.name = 'Arial'
        run.font.color.rgb = RGBColor.from_string(FETTLE_BLUE)


def compose(document):
    _apply_style_identity(document)
    _document_language(document)
    _page_setup(document)

    _paragraph(document, 'Title of the website you are testing', 'Heading 1', highlight=True)
    _paragraph(document, TITLE_TEXT, 'Title')
    _paragraph(document, '')
    for text in TITLE_BLOCK_PLACEHOLDERS:
        _paragraph(document, text, highlight=True)
        _paragraph(document, '')
    _paragraph(document, ALTERNATIVE_FORMAT_PLACEHOLDER, highlight=True)

    _paragraph(document, 'Document control', 'Heading 2')
    for text in DOCUMENT_CONTROL_BULLETS:
        _bullet(document, text, highlight=True)
    _paragraph(document, CONTACT_PLACEHOLDER, highlight=True)
    _paragraph(document, '')

    _paragraph(document, 'Executive summary', 'Heading 2')
    _paragraph(document, EXECUTIVE_SUMMARY_GUIDANCE)
    _paragraph(
        document,
        '[Paragraph text summarising the accessibility testing results]',
        highlight=True,
    )
    _paragraph(document, '')

    _paragraph(document, 'Scope and conformance target', 'Heading 2')
    _paragraph(document, SCOPE_INTRO)
    _paragraph(document, '')
    _paragraph(
        document,
        'Include a brief summary of what the service does, who uses it, and '
        'which parts of it were in scope for this audit.',
        highlight=True,
    )
    _paragraph(document, SCOPE_STANDARD)
    for text in SCOPE_BULLETS:
        _bullet(document, text, highlight=True)
    _paragraph(document, 'Accessibility support baseline', 'Heading 3')
    _paragraph(document, BASELINE_INTRO)
    for text in BASELINE_BULLETS:
        _bullet(document, text, highlight=True)
    _paragraph(document, '')

    _paragraph(document, 'Methodology', 'Heading 2')
    _paragraph(document, METHODOLOGY_BROWSER_SENTENCE, 'No Spacing', highlight=True)
    _paragraph(document, '')
    _paragraph(document, METHODOLOGY_GUIDANCE)
    for text in METHODOLOGY_BULLETS:
        _bullet(document, text, highlight=True)
    _paragraph(document, '')

    _paragraph(document, 'Sample', 'Heading 2')
    _paragraph(document, SAMPLE_INTRO)
    for text in SAMPLE_BULLETS:
        _bullet(document, text, highlight=True)
    _paragraph(document, '')

    _paragraph(document, 'Conformance summary', 'Heading 2')
    _paragraph(document, CONFORMANCE_INTRO)
    for text in CONFORMANCE_VOCABULARY:
        _bullet(document, text)
    _paragraph(document, CONFORMANCE_TABLE_PLACEHOLDER, highlight=True)
    _paragraph(document, '')

    _paragraph(document, 'Automated testing findings', 'Heading 2')
    _paragraph(document, AUTOMATED_INTRO)
    for text in AUTOMATED_BULLETS:
        _bullet(document, text, highlight=True)
    _paragraph(document, AUTOMATED_CLOSING)
    _paragraph(document, '')

    _paragraph(document, 'Detailed findings', 'Heading 2')
    _paragraph(document, '')
    _paragraph(document, MANUAL_INTRO)
    _paragraph(document, '')

    for number, heading, prompts in AREAS:
        _paragraph(document, f'{number}. {heading}', 'Heading 3')
        for text in prompts:
            _bullet(document, text)
        _paragraph(document, '')

    _paragraph(document, 'Severity definitions', 'Heading 2')
    _paragraph(document, SEVERITY_INTRO)
    for text in SEVERITY_DEFINITIONS:
        _bullet(document, text)
    _paragraph(document, '')

    _paragraph(document, 'Areas to follow up', 'Heading 2')
    _bullet(
        document,
        '[Bulleted list of accessibility errors that need to be resolved]',
        highlight=True,
    )
    _paragraph(document, '')

    _paragraph(document, 'Accessibility statement inputs', 'Heading 2')
    _paragraph(document, STATEMENT_INPUTS_INTRO)
    for text in STATEMENT_INPUTS_BULLETS:
        _bullet(document, text, highlight=True)
    _paragraph(document, '')

    _paragraph(document, 'Appendices', 'Heading 2')
    _paragraph(document, APPENDICES_INTRO)
    for text in APPENDICES_BULLETS:
        _bullet(document, text, highlight=True)
    _paragraph(document, '')

    _footer(document)
    return document


# ---------------------------------------------------------------------------
# Package assembly
# ---------------------------------------------------------------------------

def _is_residue(name):
    lower_name = name.lower()
    return lower_name in LIBRARY_RESIDUE_PARTS or any(
        lower_name.startswith(prefix) for prefix in LIBRARY_RESIDUE_PREFIXES
    )


def _resolved_target(rels_name, target):
    base = posixpath.dirname(posixpath.dirname(rels_name))
    return posixpath.normpath(posixpath.join(base, target.replace('\\', '/')))


def _clean_relationships(name, data):
    ET.register_namespace('', RELATIONSHIPS_NAMESPACE)
    root = ET.fromstring(data)
    for relationship in list(root):
        if relationship.get('TargetMode') == 'External':
            continue
        if _is_residue(_resolved_target(name, relationship.get('Target', ''))):
            root.remove(relationship)
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def _clean_content_types(data):
    ET.register_namespace('', CONTENT_TYPES_NAMESPACE)
    root = ET.fromstring(data)
    for child in list(root):
        part_name = child.get('PartName', '').lstrip('/')
        if part_name and _is_residue(part_name):
            root.remove(child)
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def _composed_package_parts(path):
    """Return the saved package with library residue and numbering replaced."""
    parts = {}
    with zipfile.ZipFile(path) as package:
        for item in package.infolist():
            name = item.filename
            if _is_residue(name):
                continue
            data = package.read(item)
            if name == 'word/numbering.xml':
                data = NUMBERING_XML.encode('utf-8')
            elif name.endswith('.rels'):
                data = _clean_relationships(name, data)
            elif name == '[Content_Types].xml':
                data = _clean_content_types(data)
            if name in parts:
                raise ValueError(f'Duplicate OOXML package part: {name}')
            parts[name] = data
    return parts


def generate_master_template(output_path=DEFAULT_OUTPUT):
    output_path = Path(output_path).resolve()
    document = compose(Document())
    saved_document = _temporary_path(output_path.parent, output_path.name)
    composed_document = _temporary_path(output_path.parent, output_path.name)
    try:
        document.save(saved_document)
        _write_deterministic_package(_composed_package_parts(saved_document), composed_document)
        changes = generate_neutral_template(composed_document, output_path)
    finally:
        saved_document.unlink(missing_ok=True)
        composed_document.unlink(missing_ok=True)
    return changes


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if any(argument in ('-h', '--help') for argument in arguments):
        print(__doc__)
        return 0
    output_path = Path(arguments[0]) if arguments else DEFAULT_OUTPUT
    generate_master_template(output_path)
    print(f'Composed master written to {Path(output_path).resolve()}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
