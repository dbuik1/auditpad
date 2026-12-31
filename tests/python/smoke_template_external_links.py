#!/usr/bin/env python3
"""Focused smoke: what a report format's template links to outside the file.

A template attached to another template outside the file carries a link
Word follows whenever a document made from it opens. Neither generator
writes it into a report: report-kit/generate_report.py and the Node
generator (tools/generate-report.js over report-docx-writer.js) both leave
out the relationship, the attachedTemplate element and the setting that
updates styles from that template, and the template file stays as it was.
A template that links to a picture or a frame outside the file is refused
by both, in the same words and with exit code 1, before anything is
written. An external hyperlink keeps its target, and a template with none
of these is unaffected.

Each report written is also held to the package rules
tests/python/smoke_docx_render.py checks, so whatever is left out leaves
no reference behind. Each case rewrites the invented overlay format's
template (tests/python/invented_overlay.py); every address outside the
file is under .invalid.

Run: python tests/python/smoke_template_external_links.py
"""
import io
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from docx import Document

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "python"))
sys.path.insert(0, str(ROOT / "report-kit"))

import generate_report  # noqa: E402
from invented_overlay import INVENTED_KIT_ID, build_invented_overlay, overlay_environment  # noqa: E402
from smoke_docx_render import structural_problems  # noqa: E402

AUDIT = ROOT / "tests" / "fixtures" / "sample-interface-audit.json"
GENERATION_DATE = "2026-03-14"
R_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
# Any relationships part, at any depth and in any case.
RELS_PART = re.compile(r"(^|/)_rels/[^/]*\.rels$", re.IGNORECASE)
ATTACHED_HOST = "templates.example.invalid"
ATTACHED_TARGET = "file:///\\\\templates.example.invalid\\house\\house-report.dotm"
HOUSE_SITE = "https://www.example.invalid/house-style"
LINKED_CONTENT = generate_report.REPORT_COPY["linked_content"]

failures = 0


def check(label, condition, detail=""):
    global failures
    if condition:
        print(f"  OK {label}")
        return
    failures += 1
    print(f"  FAIL {label}" + (f"\n       {detail}" if detail else ""))


# ---- invented templates ----

def external(rid, kind, target):
    return f'<Relationship Id="{rid}" Type="{R_TYPE}/{kind}" Target="{target}" TargetMode="External"/>'


def with_relationship(relationship):
    def change(text):
        if text is None:
            return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                    f'<Relationships xmlns="{RELS_NS}">{relationship}</Relationships>')
        return text.replace("</Relationships>", relationship + "</Relationships>")
    return change


def before_last_section(markup):
    def change(text):
        at = text.rindex("<w:sectPr")
        return text[:at] + markup + text[at:]
    return change


def rewrite(path, changes):
    """Rewrite the named parts of the package at path, adding any it lacks."""
    with zipfile.ZipFile(path) as package:
        entries = [(info, package.read(info.filename)) for info in package.infolist()]
    present = {info.filename for info, _ in entries}
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as package:
        for info, data in entries:
            if info.filename in changes:
                data = changes[info.filename](data.decode("utf-8")).encode("utf-8")
            package.writestr(info, data)
        for name, change in changes.items():
            if name not in present:
                package.writestr(name, change(None))


# Word's own form: the settings part names the template through a
# relationship, with "Automatically update document styles" on.
ATTACHED = {
    "word/settings.xml": lambda text: text.replace(
        "<w:defaultTabStop", '<w:attachedTemplate r:id="rIdHouseTemplate"/><w:linkStyles/><w:defaultTabStop', 1),
    "word/_rels/settings.xml.rels": with_relationship(external("rIdHouseTemplate", "attachedTemplate", ATTACHED_TARGET)),
}

LINKED_PICTURE_PARAGRAPH = (
    '<w:p><w:r><w:drawing>'
    '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">'
    '<wp:extent cx="914400" cy="914400"/><wp:docPr id="901" name="House logo"/>'
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    '<pic:nvPicPr><pic:cNvPr id="901" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>'
    '<pic:blipFill><a:blip r:link="rIdHouseLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm>'
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
)

# A picture inserted with Insert > Pictures > Link to File.
LINKED_PICTURE = {
    "word/document.xml": before_last_section(LINKED_PICTURE_PARAGRAPH),
    "word/_rels/document.xml.rels": with_relationship(
        external("rIdHouseLogo", "image", "file:///\\\\pictures.example.invalid\\house\\logo.png")),
}

# A frames page whose frame shows a page outside the file.
FRAME = {
    "word/webSettings.xml": lambda text: text.replace(
        "<w:allowPNG/>",
        '<w:frameset><w:frame><w:name w:val="Contents"/><w:sourceFileName r:id="rIdHouseFrame"/></w:frame></w:frameset><w:allowPNG/>', 1),
    "word/_rels/webSettings.xml.rels": with_relationship(
        external("rIdHouseFrame", "frame", "https://intranet.example.invalid/contents.htm")),
}

HEADER = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    f'xmlns:r="{R_TYPE}">'
    '<w:p><w:hyperlink r:id="rIdHouseSite" w:history="1"><w:r><w:t>House style guide</w:t></w:r></w:hyperlink></w:p>'
    '</w:hdr>'
)


def with_header_reference(text):
    opening = list(re.finditer(r"<w:sectPr\b[^>]*>", text))[-1]
    return text[:opening.end()] + '<w:headerReference w:type="default" r:id="rIdHouseHeader"/>' + text[opening.end():]


# A page header linking to the organisation's style guide, which a report
# made from a format's template keeps.
HEADER_HYPERLINK = {
    "word/header1.xml": lambda text: HEADER,
    "word/_rels/header1.xml.rels": with_relationship(external("rIdHouseSite", "hyperlink", HOUSE_SITE)),
    "[Content_Types].xml": lambda text: text.replace(
        "</Types>",
        '<Override PartName="/word/header1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>', 1),
    "word/_rels/document.xml.rels": with_relationship(
        f'<Relationship Id="rIdHouseHeader" Type="{R_TYPE}/header" Target="header1.xml"/>'),
    "word/document.xml": with_header_reference,
}


# ---- reading a package back ----

def package_parts(source):
    with zipfile.ZipFile(source) as package:
        return {name: package.read(name) for name in package.namelist() if not name.endswith("/")}


def relationships(parts):
    found = []
    for name, data in sorted(parts.items()):
        if not RELS_PART.search(name):
            continue
        for rel in ElementTree.fromstring(data).iter():
            if rel.tag.rsplit("}", 1)[-1] == "Relationship":
                found.append({
                    "part": name,
                    "id": rel.get("Id"),
                    "type": rel.get("Type"),
                    "target": rel.get("Target"),
                    "mode": rel.get("TargetMode") or "",
                })
    return found


def attached_traces(parts):
    """Whatever a package still carries of an attached template."""
    traces = [f"{rel['part']}: {rel['id']}" for rel in relationships(parts)
              if re.search(r"/attachedTemplate$", rel["type"] or "", re.IGNORECASE)]
    settings = parts.get("word/settings.xml", b"").decode("utf-8")
    if "attachedTemplate" in settings:
        traces.append("word/settings.xml: attachedTemplate")
    if "linkStyles" in settings:
        traces.append("word/settings.xml: linkStyles")
    traces.extend(f"{name}: the attached template's address" for name, data in parts.items()
                  if ATTACHED_HOST.encode("utf-8") in data)
    return traces


def manifest_path(output):
    return output.with_name(output.stem + ".generation-manifest.json")


# ---- the two generators ----

def run_python(env, output):
    return subprocess.run(
        [sys.executable, "report-kit/generate_report.py", str(AUDIT), str(output),
         "--generation-date", GENERATION_DATE, "--report-kit", INVENTED_KIT_ID],
        cwd=ROOT, env=env, capture_output=True, text=True, timeout=600)


def run_node(env, output):
    return subprocess.run(
        [shutil.which("node"), "tools/generate-report.js", str(AUDIT), str(output),
         "--generation-date", GENERATION_DATE, "--kit", INVENTED_KIT_ID],
        cwd=ROOT, env=env, capture_output=True, text=True, timeout=600)


GENERATORS = (("Python", run_python), ("Node", run_node))


def main():
    node_copy = subprocess.run(
        [shutil.which("node"), "-e", "process.stdout.write(require('./tools/docx-runtime.js').loadWriter().COPY.linkedContent)"],
        cwd=ROOT, capture_output=True, text=True, timeout=120)
    check("the Python generator refuses linked content in the Node writer's words",
          node_copy.returncode == 0 and LINKED_CONTENT == node_copy.stdout,
          f"{LINKED_CONTENT!r} != {node_copy.stdout!r} {node_copy.stderr}")

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        overlay = build_invented_overlay(tmp)
        env = overlay_environment(overlay)
        template = overlay / "report-kit" / "kits" / INVENTED_KIT_ID / "report_template_tagged.docx"
        pristine = template.read_bytes()
        check("the invented format's template has no header of its own to collide with",
              "word/header1.xml" not in package_parts(template))

        def use_template(changes):
            template.write_bytes(pristine)
            if changes:
                rewrite(template, changes)
            return template.read_bytes()

        def generate(case):
            outcomes = []
            for engine, run in GENERATORS:
                output = tmp / f"{case}-{engine.lower()}.docx"
                outcomes.append((engine, run(env, output), output))
            return outcomes

        # ---- an attached template: left out of every report ----
        kept = use_template(ATTACHED)
        template_traces = attached_traces(package_parts(template))
        check("the attached template's template carries the relationship, element and setting",
              len(template_traces) == 4, "; ".join(template_traces))
        check("an attached template is not refused as linked content",
              not generate_report.template_links_outside(str(template)))
        for engine, run, output in generate("attached"):
            written = run.returncode == 0 and output.is_file()
            check(f"the {engine} generator writes a report from a template attached to another template",
                  written, run.stderr[-1200:])
            if not written:
                continue
            parts = package_parts(output)
            traces = attached_traces(parts)
            check(f"its report carries no attached-template relationship, element, style-update setting or address ({engine})",
                  not traces, "; ".join(traces))
            check(f"and no relationships part left with nothing in it ({engine})",
                  "word/_rels/settings.xml.rels" not in parts and b"settings.xml.rels" not in parts["[Content_Types].xml"])
            problems = structural_problems(output)
            check(f"and every reference left in it resolves and every part has its content type ({engine})",
                  not problems, "; ".join(problems[:8]))
        check("the template file is left as it was", template.read_bytes() == kept)

        # ---- linked content: refused by both ----
        for case, changes, label in (("picture", LINKED_PICTURE, "a linked picture"),
                                     ("frame", FRAME, "a frame showing a page outside the file")):
            use_template(changes)
            check(f"{label} is linked content to the Python generator",
                  generate_report.template_links_outside(str(template)))
            for engine, run, output in generate(case):
                tail = run.stderr.strip().splitlines()[-2:]
                check(f"the {engine} generator refuses a template with {label}, with exit code 1 and the change to make",
                      run.returncode == 1 and tail == [f"ERROR: {LINKED_CONTENT}", "No report was written."],
                      f"exit {run.returncode}: {run.stderr[-1200:]}")
                check(f"and writes neither a report nor a manifest ({engine})",
                      not output.exists() and not manifest_path(output).exists())

        # ---- an external hyperlink: untouched ----
        use_template(HEADER_HYPERLINK)
        check("an external hyperlink is not linked content", not generate_report.template_links_outside(str(template)))
        for engine, run, output in generate("hyperlink"):
            written = run.returncode == 0 and output.is_file()
            check(f"the {engine} generator writes a report from a template with an external hyperlink",
                  written, run.stderr[-1200:])
            if not written:
                continue
            parts = package_parts(output)
            site = [rel for rel in relationships(parts) if rel["id"] == "rIdHouseSite"]
            check(f"the hyperlink keeps its relationship exactly ({engine})",
                  site == [{"part": "word/_rels/header1.xml.rels", "id": "rIdHouseSite", "type": f"{R_TYPE}/hyperlink",
                            "target": HOUSE_SITE, "mode": "External"}],
                  repr(site))
            header = parts.get("word/header1.xml", b"").decode("utf-8")
            check(f"and the header still links through it ({engine})",
                  re.search(r'<w:hyperlink\b[^>]*\br:id="rIdHouseSite"', header) is not None, header[:400])
            problems = structural_problems(output)
            check(f"and every reference in it resolves and every part has its content type ({engine})",
                  not problems, "; ".join(problems[:8]))

        # ---- a template with none of these: unaffected ----
        use_template(None)
        check("a template with none of these is not linked content",
              not generate_report.template_links_outside(str(template)))
        for engine, run, output in generate("plain"):
            check(f"the {engine} generator writes a report from a template with none of these",
                  run.returncode == 0 and output.is_file() and not attached_traces(package_parts(output)),
                  run.stderr[-1200:])
        untouched, left_out = Document(str(template)), Document(str(template))
        check("the Python generator finds nothing to leave out of it",
              generate_report.leave_out_attached_templates(left_out) == 0)
        saved = []
        for document in (untouched, left_out):
            buffer = io.BytesIO()
            document.save(buffer)
            saved.append(package_parts(buffer))
        check("and saves every part of it exactly as it would have", saved[0] == saved[1],
              ", ".join(sorted(name for name in saved[0] if saved[0][name] != saved[1].get(name))))

    print()
    if failures:
        print(f"{failures} template outside-link check(s) failed.")
        return 1
    print("All template outside-link checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
