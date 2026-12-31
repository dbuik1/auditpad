#!/usr/bin/env python3
"""Focused smoke for the Word report accessibility release gate.

First proves tools/check_docx_accessibility.py itself: a clean document
passes, and each defect it exists to catch – a skipped heading level, no
level 1 heading, an image with no alternative text, a table with no
repeating header row, no document language, no title, an empty hyperlink,
and a footer or page number the template did not carry – fails it on its
own. Then generates the default report format from every audit fixture the
suite keeps, plus an invented audit that reaches the conformance table, and
holds each report to the gate.

Run: python tests/python/smoke_report_accessibility.py
"""
import base64
import copy
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
FIXTURES = ROOT / 'tests' / 'fixtures'
CHECKER = ROOT / 'tools' / 'check_docx_accessibility.py'
TEMPLATE = KIT / 'report_template_tagged.docx'
sys.path.insert(0, str(ROOT / 'tools'))
from check_docx_accessibility import check_docx  # noqa: E402

PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
PNG_BYTES = base64.b64decode(PNG_1PX.split(',', 1)[1])

failures = 0


def check(condition, message, detail=''):
    global failures
    if condition:
        print(f'  OK {message}')
    else:
        failures += 1
        print(f'  FAIL {message}' + (f'\n       {detail}' if detail else ''))


def add_hyperlink(paragraph, text, url):
    r_id = paragraph.part.relate_to(url, 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', is_external=True)
    link = OxmlElement('w:hyperlink')
    link.set(qn('r:id'), r_id)
    run = OxmlElement('w:r')
    t = OxmlElement('w:t')
    t.text = text
    run.append(t)
    link.append(run)
    paragraph._p.append(link)


def add_page_field(paragraph):
    field = OxmlElement('w:fldSimple')
    field.set(qn('w:instr'), ' PAGE ')
    paragraph._p.append(field)


def build(path, tmp, *, headings=(1, 2, 3), alt='A chart of results.', decorative=False,
          header_row=True, language=True, title='Synthetic report', link_text='Example link',
          footer=None, body_page_field=False):
    """A small document that passes the gate unless a keyword introduces a defect."""
    document = Document()
    for level in headings:
        document.add_heading(f'Heading at level {level}', level)
    image = Path(tmp) / 'pixel.png'
    image.write_bytes(PNG_BYTES)
    picture = document.add_paragraph().add_run().add_picture(str(image))
    doc_pr = picture._inline.docPr
    doc_pr.set('descr', alt)
    if decorative:
        ext_list = OxmlElement('a:extLst')
        ext = OxmlElement('a:ext')
        ext.set('uri', '{C183D7F6-B498-43B3-948B-1728B52AA6E4}')
        mark = ext.makeelement('{http://schemas.microsoft.com/office/drawing/2017/decorative}decorative', {'val': '1'})
        ext.append(mark)
        ext_list.append(ext)
        doc_pr.append(ext_list)
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text, table.cell(0, 1).text = 'Criterion', 'Outcome'
    table.cell(1, 0).text, table.cell(1, 1).text = '1.1.1', 'Passed'
    if header_row:
        table.rows[0]._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
    add_hyperlink(document.add_paragraph('See '), link_text, 'https://example.test')
    if body_page_field:
        add_page_field(document.add_paragraph('Page '))
    if footer is not None:
        section = document.sections[0]
        section.footer.is_linked_to_previous = False
        paragraph = section.footer.paragraphs[0]
        paragraph.text = footer
        add_page_field(paragraph)
    styles = document.styles.element
    lang = styles.find(qn('w:docDefaults') + '/' + qn('w:rPrDefault') + '/' + qn('w:rPr') + '/' + qn('w:lang'))
    if not language and lang is not None:
        lang.getparent().remove(lang)
    elif language and lang is None:
        rpr = styles.find(qn('w:docDefaults') + '/' + qn('w:rPrDefault') + '/' + qn('w:rPr'))
        lang = OxmlElement('w:lang')
        lang.set(qn('w:val'), 'en-GB')
        rpr.append(lang)
    if not language:
        theme_lang = document.settings.element.find(qn('w:themeFontLang'))
        if theme_lang is not None:
            theme_lang.getparent().remove(theme_lang)
    document.core_properties.title = title
    document.save(path)
    return path


def failures_matching(path, needle, template=None):
    return [failure for failure in check_docx(str(path), template and str(template)) if needle in failure]


def generate(tmp, name, audit):
    source = Path(tmp) / f'{name}.json'
    output = Path(tmp) / f'{name}.docx'
    source.write_text(json.dumps(audit), encoding='utf-8')
    run = subprocess.run([sys.executable, str(KIT / 'generate_report.py'), str(source), str(output)],
                         cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    check(run.returncode == 0 and output.is_file(), f'the {name} report generates', run.stderr[-600:])
    return output


def main():
    with tempfile.TemporaryDirectory() as tmp:
        print('The checker')
        clean = build(Path(tmp) / 'clean.docx', tmp)
        check(check_docx(str(clean)) == [], 'a clean document passes', '; '.join(check_docx(str(clean))))
        check(failures_matching(build(Path(tmp) / 'skip.docx', tmp, headings=(1, 3)), 'skipped'),
              'a heading that skips a level fails')
        check(failures_matching(build(Path(tmp) / 'no-h1.docx', tmp, headings=(2, 3)), 'no level 1 heading'),
              'a document with no level 1 heading fails')
        check(failures_matching(build(Path(tmp) / 'no-alt.docx', tmp, alt=''), 'no alternative text'),
              'an image with no alternative text fails')
        decorative = build(Path(tmp) / 'decorative.docx', tmp, alt='', decorative=True)
        check(check_docx(str(decorative)) == [], 'an image marked decorative needs no alternative text',
              '; '.join(check_docx(str(decorative))))
        check(failures_matching(build(Path(tmp) / 'no-header.docx', tmp, header_row=False), 'header row'),
              'a data table with no repeating header row fails')
        check(failures_matching(build(Path(tmp) / 'no-lang.docx', tmp, language=False), 'language'),
              'a document that names no language fails')
        check(failures_matching(build(Path(tmp) / 'no-title.docx', tmp, title=''), 'title'),
              'a document with no core title fails')
        check(failures_matching(build(Path(tmp) / 'empty-link.docx', tmp, link_text='  '), 'no visible text'),
              'a hyperlink with no visible text fails')

        footed = build(Path(tmp) / 'footed.docx', tmp, footer='Synthetic footer')
        check(failures_matching(footed, 'footer') and failures_matching(footed, 'PAGE'),
              'a footer and page number fail when no template carries them')
        check(failures_matching(footed, 'footer', template=clean),
              'a footer the template does not carry fails')
        template_with_footer = build(Path(tmp) / 'template-footed.docx', tmp, footer='Synthetic footer')
        check(check_docx(str(footed), str(template_with_footer)) == [],
              'a footer the template already carries passes',
              '; '.join(check_docx(str(footed), str(template_with_footer))))
        changed_footer = build(Path(tmp) / 'changed-footer.docx', tmp, footer='Added by the engine')
        check(failures_matching(changed_footer, 'footer', template=template_with_footer),
              'a footer whose content differs from the template footer fails')
        body_page = build(Path(tmp) / 'body-page.docx', tmp, body_page_field=True)
        check(failures_matching(body_page, 'PAGE', template=clean),
              'a page number field outside any footer fails')

        passing = subprocess.run([sys.executable, str(CHECKER), str(clean)], cwd=ROOT,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        failing = subprocess.run([sys.executable, str(CHECKER), str(footed), '--template', str(clean)], cwd=ROOT,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        check(passing.returncode == 0 and failing.returncode == 1 and 'footer' in failing.stdout,
              'the command line exits 0 for a pass and 1 with the failure printed',
              f'{passing.returncode} {failing.returncode} {failing.stdout[-300:]}')

        print('Generated reports')
        audits = {path.stem: json.loads(path.read_text(encoding='utf-8'))
                  for path in sorted(FIXTURES.glob('sample-*.json'))}
        audits['converted-report-example'] = json.loads((FIXTURES / 'converted-report-example.json').read_text(encoding='utf-8'))
        audits['report-content-golden'] = json.loads((FIXTURES / 'report-content-golden.json').read_text(encoding='utf-8'))['audit']
        invented = copy.deepcopy(audits['sample-full-functionality-audit'])
        invented['criterionCoverage'] = {'criteria': [
            {'criterion': '1.1.1', 'name': '1.1.1 Non-text Content', 'status': 'failing', 'questionIds': ['q-p1-alttext-exists']},
            {'criterion': '3.3.1', 'name': '3.3.1 Error Identification', 'status': 'untested', 'questionIds': [],
             'untestedReasons': ['No test environment was available.']},
        ]}
        invented['findings'].append({'id': 1, 'section': 'p1-automated', 'tool': 'WAVE', 'wcag': '1.1.1',
                                     'description': '', 'page': 'search', 'image': PNG_1PX})
        audits['invented-conformance-and-images'] = invented

        check(not check_docx(str(TEMPLATE)), 'the default tagged template itself carries no footer or page number',
              '; '.join(check_docx(str(TEMPLATE))))
        for name, audit in audits.items():
            report = generate(tmp, name, audit)
            if not report.is_file():
                continue
            against_template = check_docx(str(report), str(TEMPLATE))
            check(not against_template, f'the {name} report passes the gate', '; '.join(against_template))
            check(not failures_matching(report, 'footer') and not failures_matching(report, 'page number'),
                  f'the {name} report carries no footer or page number at all')
            if name == 'invented-conformance-and-images':
                document = Document(str(report))
                check(len(document.tables) == 1 and len(document.inline_shapes) > 0,
                      'the invented report reaches the conformance table and evidence images')

    if failures:
        print(f'{failures} accessibility gate check(s) failed.')
        sys.exit(1)
    print('All report accessibility gate checks passed.')
    sys.exit(0)


if __name__ == '__main__':
    main()
