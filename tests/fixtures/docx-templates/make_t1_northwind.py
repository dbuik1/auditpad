"""T1 Northwind: Word-built-in style set (python-docx default, which is Word-derived),
custom fonts/colours, a custom table style, header + footer with PAGE/NUMPAGES fields,
different first page, single-level 'List Bullet'/'List Bullet 2' numbering (Word classic)."""
import sys
from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn

d = Document()
st = d.styles
st['Normal'].font.name = 'Georgia'; st['Normal'].font.size = Pt(11); st['Normal'].font.color.rgb = RGBColor(0x33,0x33,0x33)
for h in ('Heading 1','Heading 2','Heading 3','Title'):
    st[h].font.name = 'Trebuchet MS'; st[h].font.color.rgb = RGBColor(0x00,0x6D,0x77)
# Custom table style, defined the way Word writes one
st.element.append(parse_xml(f'''<w:style {nsdecls("w")} w:type="table" w:customStyle="1" w:styleId="NorthwindFindings">
 <w:name w:val="Northwind Findings"/><w:basedOn w:val="TableNormal"/><w:uiPriority w:val="99"/>
 <w:pPr><w:spacing w:after="0"/></w:pPr>
 <w:rPr><w:sz w:val="20"/></w:rPr>
 <w:tblPr><w:tblBorders><w:top w:val="single" w:sz="8" w:space="0" w:color="006D77"/><w:bottom w:val="single" w:sz="8" w:space="0" w:color="006D77"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="9FC5C8"/></w:tblBorders>
 <w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>
 <w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="006D77"/></w:tcPr></w:tblStylePr>
 <w:tblStylePr w:type="band1Horz"><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="EAF4F4"/></w:tcPr></w:tblStylePr>
</w:style>'''))
sec = d.sections[0]
sec.page_width = Cm(21); sec.page_height = Cm(29.7); sec.left_margin = sec.right_margin = Cm(2.2)
sec.different_first_page_header_footer = True
hp = sec.header.paragraphs[0]; hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
hp.add_run('Northwind Consulting | {{report_title}}')
fp = sec.footer.paragraphs[0]; fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
fp.add_run('Commercial in confidence. Page ')
fp._p.append(parse_xml(f'<w:fldSimple {nsdecls("w")} w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>'))
fp.add_run(' of ')
fp._p.append(parse_xml(f'<w:fldSimple {nsdecls("w")} w:instr=" NUMPAGES "><w:r><w:t>1</w:t></w:r></w:fldSimple>'))
sec.first_page_header.paragraphs[0].text = ''
# Cover page
d.add_paragraph('{{report_title}}', style='Title')
p = d.add_paragraph(); r = p.add_run('Prepared for {{client'); r.bold = True; p.add_run('_name}} on {{report_date}}.')
t = d.add_table(rows=3, cols=2); t.style = 'Light List Accent 1'
for i,(k,v) in enumerate([('Auditor','{{auditor}}'),('Standard','{{wcag_version}}'),('Reference','NW-{{client_name}}-A11Y')]):
    t.cell(i,0).text = k; t.cell(i,1).text = v
d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
d.add_heading('About this report', 1)
d.add_paragraph('Northwind reports follow our house style. The sections below are generated.')
d.add_paragraph('Our method covers:')
d.add_paragraph('Manual testing against the standard', style='List Bullet')
d.add_paragraph('Automated checks', style='List Bullet')
d.add_paragraph('{{@body}}')
d.add_heading('Disclaimer', 1)
d.add_paragraph('This boilerplate closes every Northwind report and must stay after the generated sections.')
d.save(sys.argv[1])
