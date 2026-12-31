"""T4 Bare: the least a template can be and still take a report.

- a styles part with Normal only: no headings, no Title, no list, table or
  Hyperlink style, so the writer must add each built-in style it uses;
- no numbering part at all, so lists need a definition of the writer's own;
- no header, footer, settings, core or app properties;
- two sections: a portrait cover, then a landscape section holding the
  {{@body}} anchor, whose wider text width must govern image sizes;
- the anchor's braces are split across runs, as Word often saves them;
- one field, {{organisation}}.

Usage: python3 make_t4_bare.py <output.docx>"""
import sys
import zipfile

W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

CONTENT_TYPES = DECL + (
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    '</Types>')

ROOT_RELS = DECL + (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    '</Relationships>')

DOCUMENT_RELS = DECL + (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    '</Relationships>')

STYLES = DECL + (
    f'<w:styles xmlns:w="{W_NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault>'
    '</w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>'
    '<w:qFormat/></w:style></w:styles>')

PORTRAIT = ('<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" '
            'w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>')
LANDSCAPE = ('<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1440" w:right="1440" '
             'w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>')

DOCUMENT = DECL + (
    f'<w:document xmlns:w="{W_NS}" xmlns:r="{R_NS}"><w:body>'
    '<w:p><w:r><w:t xml:space="preserve">Report prepared by {{organisation}}</w:t></w:r></w:p>'
    f'<w:p><w:pPr>{PORTRAIT}</w:pPr></w:p>'
    '<w:p><w:r><w:t>{{</w:t></w:r><w:r><w:t>@body</w:t></w:r><w:r><w:t>}}</w:t></w:r></w:p>'
    '<w:p><w:r><w:t>End of template.</w:t></w:r></w:p>'
    + LANDSCAPE + '</w:body></w:document>')


def main(path):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as package:
        for name, text in [
            ('[Content_Types].xml', CONTENT_TYPES),
            ('_rels/.rels', ROOT_RELS),
            ('word/_rels/document.xml.rels', DOCUMENT_RELS),
            ('word/document.xml', DOCUMENT),
            ('word/styles.xml', STYLES),
        ]:
            package.writestr(name, text.encode('utf-8'))


if __name__ == '__main__':
    main(sys.argv[1])
