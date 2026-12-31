#!/usr/bin/env python3
"""Focused smoke: the Word files the Node generators write are packages
Word and LibreOffice can open.

Representative outputs are generated: the default report kit for the full
sample and for the enriched sample the parity smoke builds, the full sample
on each invented organisation template, the same on a template whose
relationship parts carry an ns0: prefix, and an accessibility statement.
The committed report templates under report-kit/ are checked as they are,
so a builder that writes a prefixed package part is caught before the
writer's own normalisation hides it.

Each output gets a structural check that needs no office suite: every XML
part parses; the relationship and content type parts are written without
namespace prefixes, which LibreOffice needs to load the package; every part
has a content type and every override names a part; relationship IDs are
unique and internal targets exist; every relationship reference in a part
resolves; drawing and bookmark IDs are unique; every list number refers to
a numbering instance; and python-docx opens the file.

When LibreOffice is installed (soffice on PATH), every output is also
converted to PDF, and each must produce a non-empty PDF. Without it the
render check is skipped and says so; the structural check still runs.

Run: python tests/python/smoke_docx_render.py
"""
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from docx import Document

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "python"))

from smoke_js_report_parity import enriched_audit  # noqa: E402
from smoke_js_statement_parity import variants as statement_variants  # noqa: E402

AUDIT = ROOT / "tests" / "fixtures" / "sample-full-functionality-audit.json"
COMMITTED_TEMPLATES = sorted((ROOT / "report-kit").glob("*.docx"))
TEMPLATE_MAKERS = ROOT / "tests" / "fixtures" / "docx-templates"
TEMPLATES = ["make_t1_northwind.py", "make_t2_harbour.py", "make_t3_stadtwerke.py", "make_t4_bare.py"]
GENERATION_DATE = "2026-03-14"
RENDER_TIMEOUT = 600

PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"

failures = 0


def check(label, condition, detail=""):
    global failures
    if condition:
        print(f"  OK {label}")
        return
    failures += 1
    print(f"  FAIL {label}" + (f"\n       {detail}" if detail else ""))


def rels_path(part):
    folder, _, name = part.rpartition("/")
    return f"{folder}/_rels/{name}.rels" if folder else f"_rels/{name}.rels"


def resolve(part, target):
    if target.startswith("/"):
        return target[1:]
    out = []
    for segment in (part.rpartition("/")[0] + "/" + target).split("/"):
        if segment == "..":
            if out:
                out.pop()
        elif segment and segment != ".":
            out.append(segment)
    return "/".join(out)


def structural_problems(path):
    """Every way the package breaks the rules above, as readable lines."""
    problems = []
    with zipfile.ZipFile(path) as package:
        bad = package.testzip()
        if bad:
            return [f"{bad} fails its zip checksum"]
        names = [name for name in package.namelist() if not name.endswith("/")]
        if len(names) != len(set(names)):
            problems.append("the archive holds a part twice")
        raw = {name: package.read(name) for name in names}
    trees = {}
    for name, data in raw.items():
        if name.endswith((".xml", ".rels")):
            try:
                trees[name] = ET.fromstring(data)
            except ET.ParseError as error:
                problems.append(f"{name} is not well-formed XML: {error}")
    if problems:
        return problems

    # LibreOffice reads these two kinds of part by literal element name.
    for name, data in raw.items():
        if name.endswith(".rels") or name == "[Content_Types].xml":
            prefixed = sorted(set(re.findall(rb"<\s*/?\s*([A-Za-z_][\w.-]*):", data)))
            if prefixed:
                problems.append(f"{name} uses namespace prefixes {[p.decode() for p in prefixed]}")

    types = trees.get("[Content_Types].xml")
    if types is None:
        return problems + ["the package has no [Content_Types].xml"]
    defaults = {el.get("Extension", "").lower() for el in types.iter(f"{{{CT}}}Default")}
    overrides = {el.get("PartName", "").lstrip("/") for el in types.iter(f"{{{CT}}}Override")}
    for name in names:
        if name == "[Content_Types].xml":
            continue
        if name not in overrides and name.rpartition(".")[2].lower() not in defaults:
            problems.append(f"{name} has no content type")
    for name in sorted(overrides - set(names)):
        problems.append(f"the content types override {name}, which is not in the package")

    for name, tree in trees.items():
        if not name.endswith(".rels"):
            continue
        source = name.replace("_rels/", "")[: -len(".rels")]
        ids = [rel.get("Id") for rel in tree.iter(f"{{{PKG_REL}}}Relationship")]
        if len(ids) != len(set(ids)):
            problems.append(f"{name} repeats a relationship ID")
        for rel in tree.iter(f"{{{PKG_REL}}}Relationship"):
            if rel.get("TargetMode") == "External":
                continue
            target = resolve(source, rel.get("Target", ""))
            if target not in raw:
                problems.append(f"{name} {rel.get('Id')} points at {target}, which is not in the package")

    for name, tree in trees.items():
        if name.endswith(".rels"):
            continue
        rels = trees.get(rels_path(name))
        known = {rel.get("Id") for rel in rels.iter(f"{{{PKG_REL}}}Relationship")} if rels is not None else set()
        for el in tree.iter():
            for attribute, value in el.attrib.items():
                if attribute.startswith(f"{{{R}}}") and value not in known:
                    problems.append(f"{name} refers to relationship {value}, which {rels_path(name)} does not define")

    document = trees.get("word/document.xml")
    if document is not None:
        drawings = [el.get("id") for el in document.iter(f"{{{WP}}}docPr")]
        if len(drawings) != len(set(drawings)):
            problems.append("word/document.xml repeats a drawing ID")
        bookmarks = [el.get(f"{{{W}}}id") for el in document.iter(f"{{{W}}}bookmarkStart")]
        if len(bookmarks) != len(set(bookmarks)):
            problems.append("word/document.xml repeats a bookmark ID")
        numbering = trees.get("word/numbering.xml")
        instances = {el.get(f"{{{W}}}numId") for el in numbering.iter(f"{{{W}}}num")} if numbering is not None else set()
        used = {el.get(f"{{{W}}}val") for el in document.iter(f"{{{W}}}numId")} - {"0"}
        for missing in sorted(used - instances):
            problems.append(f"word/document.xml uses list number {missing}, which word/numbering.xml does not define")

    try:
        Document(str(path))
    except Exception as error:  # python-docx raises several types for a broken package
        problems.append(f"python-docx cannot open it: {error}")
    return problems


def prefix_relationships(source, destination):
    """The template with its relationship parts rewritten to use ns0:, as
    ElementTree writes them when another default namespace is registered."""
    with zipfile.ZipFile(source) as package, zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as out:
        for item in package.infolist():
            data = package.read(item)
            if item.filename.endswith(".rels"):
                data = data.replace(b"<Relationships xmlns=", b"<ns0:Relationships xmlns:ns0=")
                data = data.replace(b"<Relationship ", b"<ns0:Relationship ").replace(b"</Relationships>", b"</ns0:Relationships>")
            out.writestr(item, data)


def soffice_path():
    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found
    return None


def render(soffice, files, outdir, profile):
    """Converts the files to PDF in one LibreOffice run with its own profile.
    On a timeout only the process group this run started is stopped."""
    command = [soffice, f"-env:UserInstallation={profile.as_uri()}", "--headless", "--norestore",
               "--convert-to", "pdf", "--outdir", str(outdir)] + [str(file) for file in files]
    posix = os.name == "posix"
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                               start_new_session=posix)
    try:
        output, _ = process.communicate(timeout=RENDER_TIMEOUT)
    except subprocess.TimeoutExpired:
        if posix:
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
        output, _ = process.communicate()
        return False, output
    return True, output


def run(command):
    return subprocess.run(command, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=600)


def main():
    node = shutil.which("node")
    if not node:
        print("  FAIL Node is not on PATH. Install Node 22 or later, then re-run.")
        return 1
    print("Word packages open in Word and LibreOffice")
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        outputs = []

        enriched = tmp / "enriched-audit.json"
        enriched.write_text(json.dumps(enriched_audit()), encoding="utf-8")
        for label, source in (("default kit, full sample", AUDIT), ("default kit, enriched sample", enriched)):
            output = tmp / f"report-{len(outputs)}.docx"
            ran = run([node, "tools/generate-report.js", str(source), str(output), "--generation-date", GENERATION_DATE])
            check(f"{label}: Node writes the report", ran.returncode == 0 and output.is_file(), ran.stdout + ran.stderr)
            outputs.append((label, output))

        for maker in TEMPLATES:
            name = maker[len("make_"):-len(".py")]
            template = tmp / f"{name}.docx"
            built = subprocess.run([sys.executable, str(TEMPLATE_MAKERS / maker), str(template)], capture_output=True, text=True, timeout=120)
            check(f"{name}: the invented template builds", built.returncode == 0 and template.is_file(), built.stdout + built.stderr)
            if not template.is_file():
                continue
            templates = [(f"{name} template", template)]
            if maker == "make_t4_bare.py":
                prefixed = tmp / f"{name}-prefixed.docx"
                prefix_relationships(template, prefixed)
                templates.append((f"{name} template with ns0: relationships", prefixed))
            for label, used in templates:
                output = tmp / f"report-{len(outputs)}.docx"
                ran = run([node, "tools/generate-report.js", str(AUDIT), str(output), "--generation-date", GENERATION_DATE, "--template", str(used)])
                check(f"{label}: Node writes the report", ran.returncode == 0 and output.is_file(), ran.stdout + ran.stderr)
                outputs.append((label, output))

        export = tmp / "statement-export.json"
        export.write_text(json.dumps(next(iter(statement_variants().values()))), encoding="utf-8")
        statement = tmp / "statement.docx"
        ran = run([node, "tools/generate-statement.js", str(export), str(statement)])
        check("statement: Node writes the statement", ran.returncode == 0 and statement.is_file(), ran.stdout + ran.stderr)
        outputs.append(("statement", statement))

        check("the committed report templates are found", len(COMMITTED_TEMPLATES) >= 2,
              f"found {[path.name for path in COMMITTED_TEMPLATES]}")
        for committed in COMMITTED_TEMPLATES:
            # Copied so LibreOffice names each PDF after a unique file in the temporary folder.
            copy = tmp / f"committed-{committed.name}"
            shutil.copyfile(committed, copy)
            outputs.append((f"committed template {committed.name}", copy))

        outputs = [(label, path) for label, path in outputs if path.is_file()]
        for label, path in outputs:
            problems = structural_problems(path)
            check(f"{label}: the package is structurally valid", not problems, "; ".join(problems[:8]))

        soffice = soffice_path()
        if not soffice:
            print("  SKIP LibreOffice is not installed (soffice is not on PATH), so the PDF render check did not run.")
        else:
            pdfs = tmp / "pdf"
            pdfs.mkdir()
            finished, log = render(soffice, [path for _, path in outputs], pdfs, tmp / "lo-profile")
            check("LibreOffice finishes converting within the time limit", finished, log[-2000:])
            for label, path in outputs:
                pdf = pdfs / f"{path.stem}.pdf"
                rendered = pdf.is_file() and pdf.stat().st_size > 1000 and pdf.read_bytes()[:5] == b"%PDF-"
                errors = [line for line in log.splitlines() if line.startswith("Error")]
                check(f"{label}: LibreOffice renders it to PDF", rendered,
                      f"no PDF for {path.name}; LibreOffice said: {'; '.join(sorted(set(errors))) or 'nothing'}")
    print()
    if failures:
        print(f"{failures} Word package check(s) failed.")
        return 1
    print("All Word package checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
