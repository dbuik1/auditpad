"""T2 Harbour: an invented council template in the shape LibreOffice Writer saves.

The parts follow what Writer writes, so the generator needs no office suite:
- no style is marked w:default, so Normal must be named on every paragraph;
- headings carry outline numbering through a w:numPr in their style;
- List Bullet and List Number each point at a multi-level definition, so
  nested lists go down by w:ilvl;
- a Hyperlink style but no table style at all;
- a header holding a field, and no footer;
- the body anchor is a block-level content control tagged auditpad:body;
- fields report_title, client_name, report_date, auditor, wcag_version.

Usage: python3 make_t2_harbour.py <output.docx>"""
import sys
import zipfile

W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
ACCENT = '7A1F5C'

CONTENT_TYPES = DECL + (
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="png" ContentType="image/png"/>'
    '<Default Extension="jpeg" ContentType="image/jpeg"/>'
    '<Override PartName="/_rels/.rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
    '<Override PartName="/word/_rels/document.xml.rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>'
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>'
    '</Types>')

ROOT_RELS = DECL + (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    '</Relationships>')

DOCUMENT_RELS = DECL + (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>'
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
    '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>'
    '</Relationships>')

CORE = DECL + (
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
    'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    '<dc:creator></dc:creator><dc:description></dc:description><dc:language>en-US</dc:language>'
    '<cp:lastModifiedBy></cp:lastModifiedBy><cp:revision>0</cp:revision><dc:subject></dc:subject>'
    '<dc:title>Harbour Council report template</dc:title></cp:coreProperties>')

APP = DECL + (
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" '
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
    '<Template></Template><TotalTime>0</TotalTime><Application>LibreOffice</Application></Properties>')

SETTINGS = DECL + (
    f'<w:settings xmlns:w="{W_NS}"><w:zoom w:percent="100"/><w:defaultTabStop w:val="709"/>'
    '<w:autoHyphenation w:val="true"/><w:compat><w:compatSetting w:name="compatibilityMode" '
    'w:uri="http://schemas.microsoft.com/office/word" w:val="12"/></w:compat></w:settings>')

FONTS = ('<w:rFonts w:ascii="Liberation Serif" w:hAnsi="Liberation Serif" '
         'w:eastAsia="WenQuanYi Zen Hei" w:cs="FreeSans"/>')
LANG = '<w:lang w:val="en-GB" w:eastAsia="zh-CN" w:bidi="hi-IN"/>'


def heading_style(level, size):
    return (f'<w:style w:type="paragraph" w:styleId="Heading{level}"><w:name w:val="Heading {level}"/>'
            '<w:basedOn w:val="Heading"/><w:qFormat/><w:pPr><w:numPr>'
            f'<w:ilvl w:val="{level - 1}"/><w:numId w:val="1"/></w:numPr><w:outlineLvl w:val="{level - 1}"/>'
            f'</w:pPr><w:rPr><w:sz w:val="{size}"/></w:rPr></w:style>')


STYLES = DECL + (
    f'<w:styles xmlns:w="{W_NS}"><w:docDefaults><w:rPrDefault><w:rPr>{FONTS}<w:kern w:val="2"/>'
    f'<w:sz w:val="22"/><w:szCs w:val="24"/>{LANG}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>'
    '<w:suppressAutoHyphens w:val="true"/></w:pPr></w:pPrDefault></w:docDefaults>'
    '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr>'
    '<w:widowControl w:val="false"/><w:bidi w:val="0"/><w:spacing w:before="0" w:after="102"/></w:pPr>'
    f'<w:rPr>{FONTS}<w:color w:val="auto"/><w:kern w:val="2"/><w:sz w:val="22"/><w:szCs w:val="24"/>{LANG}'
    '</w:rPr></w:style>'
    + heading_style(1, 34) + heading_style(2, 28) + heading_style(3, 24) +
    f'<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="{ACCENT}"/>'
    '<w:u w:val="single"/></w:rPr></w:style>'
    '<w:style w:type="paragraph" w:styleId="Heading"><w:name w:val="Heading"/><w:basedOn w:val="Normal"/>'
    '<w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext w:val="true"/><w:spacing w:before="238" w:after="119"/>'
    f'</w:pPr><w:rPr><w:rFonts w:ascii="Liberation Sans" w:hAnsi="Liberation Sans"/><w:b/><w:color w:val="{ACCENT}"/>'
    '</w:rPr></w:style>'
    '<w:style w:type="paragraph" w:styleId="BodyText"><w:name w:val="Body Text"/><w:basedOn w:val="Normal"/><w:pPr>'
    '<w:spacing w:lineRule="auto" w:line="276" w:before="0" w:after="140"/></w:pPr><w:rPr></w:rPr></w:style>'
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Heading"/><w:qFormat/>'
    '<w:pPr><w:jc w:val="left"/></w:pPr><w:rPr><w:sz w:val="52"/></w:rPr></w:style>'
    '<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/>'
    '<w:qFormat/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:rPr></w:rPr></w:style>'
    '<w:style w:type="paragraph" w:styleId="ListNumber"><w:name w:val="List Number"/><w:basedOn w:val="Normal"/>'
    '<w:qFormat/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:rPr></w:rPr></w:style>'
    '<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="Header"/><w:basedOn w:val="Normal"/><w:pPr></w:pPr>'
    f'<w:rPr><w:color w:val="{ACCENT}"/><w:sz w:val="18"/></w:rPr></w:style>'
    '<w:style w:type="paragraph" w:styleId="TableContents"><w:name w:val="Table Contents"/><w:basedOn w:val="Normal"/>'
    '<w:qFormat/><w:pPr></w:pPr><w:rPr></w:rPr></w:style>'
    '</w:styles>')


def level(ilvl, fmt, text, left, hanging, style=None):
    pstyle = f'<w:pStyle w:val="{style}"/>' if style else ''
    suffix = '<w:suff w:val="nothing"/>' if fmt == 'none' else ''
    return (f'<w:lvl w:ilvl="{ilvl}"><w:start w:val="1"/>{pstyle}<w:numFmt w:val="{fmt}"/>{suffix}'
            f'<w:lvlText w:val="{text}"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="{left}"/>'
            f'</w:tabs><w:ind w:left="{left}" w:hanging="{hanging}"/></w:pPr></w:lvl>')


def outline():
    levels = [level(0, 'decimal', '%1.', 431, 431, 'Heading1'),
              level(1, 'decimal', '%1.%2.', 578, 578, 'Heading2'),
              level(2, 'decimal', '%1.%2.%3.', 720, 720, 'Heading3')]
    levels += [level(i, 'none', '', 0, 0) for i in range(3, 9)]
    return '<w:abstractNum w:abstractNumId="1">' + ''.join(levels) + '</w:abstractNum>'


def multi(abstract_id, first_three):
    levels = [level(i, fmt, text, left, hanging) for i, (fmt, text, left, hanging) in enumerate(first_three)]
    levels += [level(i, 'decimal', f'%{i + 1}.', 360 * (i + 2), 360) for i in range(3, 9)]
    return f'<w:abstractNum w:abstractNumId="{abstract_id}">' + ''.join(levels) + '</w:abstractNum>'


NUMBERING = DECL + (
    f'<w:numbering xmlns:w="{W_NS}">' + outline()
    + multi(2, [('bullet', '◆', 340, 283), ('bullet', '–', 680, 283), ('bullet', '·', 1020, 283)])
    + multi(3, [('decimal', '%1)', 397, 340), ('lowerLetter', '%2)', 794, 340), ('lowerRoman', '%3.', 1191, 340)])
    + '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>'
    '<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>'
    '<w:num w:numId="3"><w:abstractNumId w:val="3"/></w:num></w:numbering>')

HEADER = DECL + (
    f'<w:hdr xmlns:w="{W_NS}" xmlns:r="{R_NS}"><w:p><w:pPr><w:pStyle w:val="Header"/><w:bidi w:val="0"/>'
    '<w:jc w:val="left"/><w:rPr></w:rPr></w:pPr><w:r><w:rPr></w:rPr>'
    '<w:t>Harbour Council | Digital Services | {{report_title}}</w:t></w:r></w:p></w:hdr>')


def para(text, style='Normal', extra=''):
    return (f'<w:p><w:pPr><w:pStyle w:val="{style}"/>{extra}<w:bidi w:val="0"/><w:jc w:val="left"/><w:rPr></w:rPr>'
            f'</w:pPr><w:r><w:rPr></w:rPr><w:t>{text}</w:t></w:r></w:p>')


def cell(text, width):
    return (f'<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/><w:tcBorders><w:bottom w:val="single" w:sz="4" '
            f'w:space="0" w:color="{ACCENT}"/></w:tcBorders></w:tcPr>{para(text, "TableContents")}</w:tc>')


COVER = ('<w:tbl><w:tblPr><w:tblW w:w="9071" w:type="dxa"/><w:jc w:val="left"/><w:tblInd w:w="0" w:type="dxa"/>'
         '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="57" w:type="dxa"/><w:left w:w="57" w:type="dxa"/>'
         '<w:bottom w:w="57" w:type="dxa"/><w:right w:w="57" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>'
         '<w:gridCol w:w="4535"/><w:gridCol w:w="4536"/></w:tblGrid>'
         + ''.join(f'<w:tr><w:trPr></w:trPr>{cell(a, 4535)}{cell(b, 4536)}</w:tr>'
                   for a, b in [('Date', '{{report_date}}'), ('Auditor', '{{auditor}}'), ('Standard', '{{wcag_version}}')])
         + '</w:tbl>')

NUMBERED = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr>'
BODY_CONTROL = ('<w:sdt><w:sdtPr><w:alias w:val="Auditpad: report body"/><w:tag w:val="auditpad:body"/>'
                '<w:id w:val="424242"/><w:lock w:val="sdtLocked"/></w:sdtPr><w:sdtContent>'
                + para('Auditpad inserts the generated report sections here.') + '</w:sdtContent></w:sdt>')

DOCUMENT = DECL + (
    f'<w:document xmlns:w="{W_NS}" xmlns:r="{R_NS}"><w:body>'
    + para('{{report_title}}', 'Title')
    + para('Accessibility audit for {{client_name}}')
    + COVER
    + para('Introduction', 'Heading1')
    + para('The council publishes this report under its accessibility policy. It covers:')
    + para('Public pages', 'ListNumber', NUMBERED)
    + para('Online forms', 'ListNumber', NUMBERED)
    + BODY_CONTROL
    + para('Contact', 'Heading1')
    + para('Write to the Digital Services team to request this document in another format.')
    + '<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:type w:val="nextPage"/>'
    '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:left="1417" w:right="1417" w:gutter="0" w:header="850" '
    'w:top="1284" w:footer="0" w:bottom="1134"/><w:pgNumType w:fmt="decimal"/><w:formProt w:val="false"/>'
    '<w:textDirection w:val="lrTb"/><w:docGrid w:type="default" w:linePitch="600" w:charSpace="36864"/>'
    '</w:sectPr></w:body></w:document>')


def main(path):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as package:
        for name, text in [
            ('[Content_Types].xml', CONTENT_TYPES),
            ('_rels/.rels', ROOT_RELS),
            ('word/_rels/document.xml.rels', DOCUMENT_RELS),
            ('word/document.xml', DOCUMENT),
            ('word/styles.xml', STYLES),
            ('word/numbering.xml', NUMBERING),
            ('word/header1.xml', HEADER),
            ('word/settings.xml', SETTINGS),
            ('docProps/core.xml', CORE),
            ('docProps/app.xml', APP),
        ]:
            package.writestr(name, text.encode('utf-8'))


if __name__ == '__main__':
    main(sys.argv[1])
