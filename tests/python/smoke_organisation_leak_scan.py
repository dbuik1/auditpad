#!/usr/bin/env python3
"""Focused smoke for tools/organisation_leak_scan.py, the check that an
organisation's own material never reaches a public output.

Everything here is invented: an overlay folder built in a temporary
directory with its own string list and files. What this pins:

- the overlay folder it reads, the one report-kit/fettle_overlay.py finds:
  ``$FETTLE_OVERLAY``, else a ``fettle-private`` folder beside the
  repository, else the repository's ``private/`` folder;
- a malformed string list is refused, naming the problem;
- a listed string is found in plain text whatever its case and wrapping,
  inside a Word document whose heading Word split across runs, in the
  ``docProps/core.xml`` and ``docProps/app.xml`` properties, and inside an
  archive nested in another archive;
- a byte-for-byte copy of an overlay file is found by its digest, loose or
  inside an archive, and a small common file is not treated as material;
- a finding names the string's id and never its text;
- text that only resembles a listed string is not flagged, and a damaged
  archive is still read as bytes rather than stopping the scan;
- an Office document whose author, last editor, company or manager names
  anyone but Auditpad, and an image whose EXIF or PNG text fields name an
  author or copyright holder, are findings that name the field and never
  its value; without Pillow an image is listed as not checked instead;
- the command line refuses to report a clean result when it has no string
  list to scan with.

Run: python tests/python/smoke_organisation_leak_scan.py
"""
import io
import json
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

import organisation_leak_scan as scan  # noqa: E402

failures = []


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


HEADING = "Invented Findings Chapter Heading"
SENTENCE = "This invented sentence must never be published anywhere"
AUTHOR = "Invented Example Authoring Team"
COMPANY = "Invented Example Company Name"
STRINGS = {
    "invented-heading": HEADING,
    "invented-sentence": SENTENCE,
    "invented-author": AUTHOR,
    "invented-company": COMPANY,
}
OVERLAY_FILE_BYTES = b"Invented overlay template bytes that stand in for a private report format.\n" * 4


def write_overlay(root):
    (root / "leak-scan").mkdir(parents=True)
    (root / "leak-scan" / "organisation-strings.json").write_text(json.dumps({
        "format": scan.STRINGS_FORMAT,
        "version": 1,
        "strings": [{"id": key, "text": text} for key, text in STRINGS.items()],
    }), encoding="utf-8")
    kit = root / "report-kit" / "kits" / "invented"
    kit.mkdir(parents=True)
    (kit / "template.bin").write_bytes(OVERLAY_FILE_BYTES)
    (kit / "tiny.txt").write_bytes(b"x\n")
    (root / "team").mkdir()
    (root / "team" / "pack.enc.json").write_bytes(b'{"format": "invented encrypted blob", "ciphertext": "' + b"A" * 80 + b'"}')
    cache = kit / "__pycache__"
    cache.mkdir()
    (cache / "module.pyc").write_bytes(b"cached bytes that are not material" * 4)


def zip_bytes(members):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in members.items():
            archive.writestr(name, data)
    return buffer.getvalue()


def word_document(body_xml, core_xml="", app_xml=""):
    """A minimal .docx: the parts the scan reads, deflated as Word stores them."""
    return zip_bytes({
        "[Content_Types].xml": '<?xml version="1.0"?><Types/>',
        "word/document.xml": f'<?xml version="1.0"?><w:document><w:body>{body_xml}</w:body></w:document>',
        "docProps/core.xml": f'<?xml version="1.0"?><cp:coreProperties>{core_xml}</cp:coreProperties>',
        "docProps/app.xml": f'<?xml version="1.0"?><Properties>{app_xml}</Properties>',
    })


def kinds(findings):
    return {(path, kind, detail.split(" in ")[0].replace("organisation string ", "")) for path, kind, detail in findings}


with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)

    # ---- which overlay folders are read ----
    repo = tmp / "checkout" / "repo"
    (repo / "private").mkdir(parents=True)
    sibling = tmp / "checkout" / "fettle-private"
    sibling.mkdir()
    configured = tmp / "elsewhere"
    configured.mkdir()
    roots = scan.overlay_roots({"FETTLE_OVERLAY": str(configured)}, root=repo)
    check("the scan reads the configured overlay alone when FETTLE_OVERLAY is set",
          roots == [configured.resolve()], str(roots))
    check("with FETTLE_OVERLAY unset the scan reads the sibling checkout, ahead of the in-repository folder",
          scan.overlay_roots({}, root=repo) == [sibling.resolve()], str(scan.overlay_roots({}, root=repo)))
    sibling.rmdir()
    check("without a sibling checkout the scan reads the in-repository folder",
          scan.overlay_roots({}, root=repo) == [(repo / "private").resolve()], str(scan.overlay_roots({}, root=repo)))
    check("an empty or missing overlay setting reads no overlay",
          scan.overlay_roots({"FETTLE_OVERLAY": ""}, root=repo) == []
          and scan.overlay_roots({"FETTLE_OVERLAY": str(tmp / "absent")}, root=repo) == [])

    # ---- the string list ----
    def refusal(document):
        path = tmp / "list.json"
        path.write_text(document if isinstance(document, str) else json.dumps(document), encoding="utf-8")
        try:
            scan.read_strings(path)
        except scan.MaterialError as error:
            return str(error)
        return ""

    good = {"format": scan.STRINGS_FORMAT, "version": 1, "strings": [{"id": "a", "text": "abcd"}]}
    check("a well-formed string list is read", refusal(good) == "")
    refusals = {
        "not JSON": refusal("{"),
        "another format": refusal(dict(good, format="other")),
        "empty": refusal(dict(good, strings=[])),
        "no id": refusal(dict(good, strings=[{"text": "abcd"}])),
        "too short": refusal(dict(good, strings=[{"id": "a", "text": " ab "}])),
        "listed twice": refusal(dict(good, strings=[{"id": "a", "text": "abcd"}, {"id": "a", "text": "efgh"}])),
    }
    check("a list that is not JSON is refused", refusals["not JSON"] != "")
    check("a list of another format is refused", scan.STRINGS_FORMAT in refusals["another format"])
    check("an empty list is refused", refusals["empty"] != "")
    check("a string without an id is refused", "strings[0]" in refusals["no id"])
    check("a string too short to match safely is refused", "strings[0]" in refusals["too short"] and "(a)" in refusals["too short"])
    check("an id listed twice is refused", refusals["listed twice"] != "")
    check("each refusal gives its own reason", len(set(refusals.values())) == len(refusals), str(refusals))

    # ---- the material ----
    overlay = tmp / "overlay"
    write_overlay(overlay)
    material = scan.load_material([overlay])
    check("the overlay's strings are loaded, normalised, by id",
          [key for key, _ in material.strings] == list(STRINGS) and dict(material.strings)["invented-heading"] == HEADING.casefold())
    check("the overlay's files are fingerprinted, apart from small files, build by-products and encrypted blobs",
          set(material.digests.values()) == {"leak-scan/organisation-strings.json", "report-kit/kits/invented/template.bin"},
          str(sorted(material.digests.values())))
    check("an overlay without a string list yields no material to scan with", not scan.load_material([tmp / "checkout"]))

    # ---- planted findings ----
    tree = tmp / "public"
    tree.mkdir()
    (tree / "notes.md").write_text("Some text.\n" + SENTENCE.upper().replace(" ", "\n   ") + "\n", encoding="utf-8")
    split_heading = "".join(f"<w:r><w:t>{part}</w:t></w:r>" for part in ("Invented Find", "ings Chapter ", "Heading"))
    (tree / "report.docx").write_bytes(word_document(f"<w:p>{split_heading}</w:p><w:p><w:r><w:t>Body</w:t></w:r></w:p>"))
    (tree / "properties.docx").write_bytes(word_document(
        "<w:p><w:r><w:t>Nothing listed</w:t></w:r></w:p>",
        core_xml=f"<dc:creator>{AUTHOR}</dc:creator>",
        app_xml=f"<Company>{COMPANY.replace(' ', '  ')}</Company>",
    ))
    (tree / "bundle.zip").write_bytes(zip_bytes({"inner/package.docx": word_document(f"<w:p><w:r><w:t>{SENTENCE}</w:t></w:r></w:p>")}))
    (tree / "copied.bin").write_bytes(OVERLAY_FILE_BYTES)
    (tree / "copied.zip").write_bytes(zip_bytes({"kit/template.bin": OVERLAY_FILE_BYTES}))
    (tree / "tiny.txt").write_bytes(b"x\n")
    (tree / "near-miss.txt").write_text("An Invented Findings Chapter title, and invented sentence fragments.\n", encoding="utf-8")
    (tree / "paragraphs.docx").write_bytes(word_document(
        "<w:p><w:r><w:t>Invented Findings</w:t></w:r></w:p><w:p><w:r><w:t>Chapter notes</w:t></w:r></w:p>"))
    (tree / "damaged.zip").write_bytes(b"PK\x03\x04" + b"\x00" * 10 + HEADING.encode())
    (tree / "neutral.docx").write_bytes(word_document(
        "<w:p><w:r><w:t>Nothing listed</w:t></w:r></w:p>",
        core_xml="<dc:creator>Auditpad</dc:creator><cp:lastModifiedBy></cp:lastModifiedBy>",
    ))

    findings = scan.scan_tree(tree, material)
    found = kinds(findings)
    check("a listed string is found in plain text whatever its case and wrapping",
          ("notes.md", "organisation-string", "invented-sentence") in found)
    check("a heading Word split across runs is found inside the document",
          ("report.docx", "organisation-string", "invented-heading") in found
          and any(path == "report.docx" and "word/document.xml" in detail for path, _, detail in findings))
    check("an author or company property naming anyone but Auditpad is a finding that names the property",
          any(path == "properties.docx" and kind == "document-metadata" and "dc:creator" in detail for path, kind, detail in findings)
          and any(path == "properties.docx" and kind == "document-metadata" and "Company" in detail for path, kind, detail in findings))
    check("an Office document whose properties are empty or Auditpad is not a metadata finding",
          not any(kind == "document-metadata" and path != "properties.docx" for path, kind, _ in findings),
          str([f for f in findings if f[1] == "document-metadata"]))
    check("the document properties in docProps/core.xml and docProps/app.xml are read",
          ("properties.docx", "organisation-string", "invented-author") in found
          and ("properties.docx", "organisation-string", "invented-company") in found
          and any("docProps/core.xml" in detail for path, _, detail in findings if path == "properties.docx")
          and any("docProps/app.xml" in detail for path, _, detail in findings if path == "properties.docx"))
    check("an archive inside an archive is opened",
          any(path == "bundle.zip" and "inner/package.docx!word/document.xml" in detail for path, _, detail in findings))
    check("a copy of an overlay file is found by its digest, loose or inside an archive",
          any(path == "copied.bin" and kind == "organisation-file" and "report-kit/kits/invented/template.bin" in detail
              for path, kind, detail in findings)
          and any(path == "copied.zip" and kind == "organisation-file" and "kit/template.bin" in detail for path, kind, detail in findings))
    check("a small common file is not treated as organisation material",
          not any(path == "tiny.txt" for path, _, _ in findings))
    check("text that only resembles a listed string is not flagged",
          not any(path in ("near-miss.txt", "paragraphs.docx") for path, _, _ in findings),
          str([f for f in findings if f[0] in ("near-miss.txt", "paragraphs.docx")]))
    check("a damaged archive is still read as bytes",
          ("damaged.zip", "organisation-string", "invented-heading") in found)
    report = scan.describe(findings)
    check("a finding names the string's id and never its text",
          all(text.casefold() not in report.casefold() for text in STRINGS.values()), report)

    # ---- image metadata ----
    images = tmp / "images"
    images.mkdir()
    photographer = "Invented Example Photographer"
    if scan.image_library() is not None:
        from PIL import Image, PngImagePlugin
        plain = Image.new("RGB", (4, 4), "white")
        plain.save(images / "plain.png")
        plain.save(images / "plain.jpg")
        exif = Image.Exif()
        exif[0x013B] = photographer
        plain.save(images / "artist.jpg", exif=exif)
        text = PngImagePlugin.PngInfo()
        text.add_text("Author", photographer)
        plain.save(images / "author.png", pnginfo=text)
        notes = []
        image_findings = scan.scan_tree(images, scan.Material(), notes)
        flagged = {(path, kind) for path, kind, _ in image_findings}
        check("an image whose EXIF Artist field is set is a finding",
              ("artist.jpg", "image-metadata") in flagged, str(image_findings))
        check("an image whose PNG Author text is set is a finding",
              ("author.png", "image-metadata") in flagged, str(image_findings))
        check("an image with no name in its metadata is not a finding",
              not any(path.startswith("plain.") for path, _ in flagged), str(image_findings))
        check("an image metadata finding names the field and never its value",
              photographer not in scan.describe(image_findings) and not notes, scan.describe(image_findings))
    else:
        (images / "photo.jpg").write_bytes(b"\xff\xd8\xff\xe0 not a real image")
        notes = []
        image_findings = scan.scan_tree(images, scan.Material(), notes)
        check("without Pillow an image is listed as not checked, and is not a finding",
              not image_findings and any("photo.jpg" in note for note in notes), str(notes))

    # ---- the command line ----
    env = dict(os.environ, FETTLE_OVERLAY=str(overlay))
    run = subprocess.run([sys.executable, str(ROOT / "tools" / "organisation_leak_scan.py"), str(tree)],
                         capture_output=True, text=True, env=env, cwd=tmp)
    check("the command fails on findings and prints ids only",
          run.returncode == 1 and "invented-heading" in run.stdout and HEADING not in run.stdout, run.stdout + run.stderr)
    clean = tmp / "clean"
    clean.mkdir()
    (clean / "index.html").write_text("<p>Nothing</p>\n", encoding="utf-8")
    clean_material = scan.load_material([overlay])
    check("a clean tree has no findings", scan.scan_tree(clean, clean_material) == [])
    # The repository's own private/ folder and a sibling checkout would
    # otherwise be read too, so the command runs from a copy of the tool.
    lonely = tmp / "lonely" / "tools"
    lonely.mkdir(parents=True)
    (lonely / "organisation_leak_scan.py").write_bytes((ROOT / "tools" / "organisation_leak_scan.py").read_bytes())
    (lonely.parent / "report-kit").mkdir()
    (lonely.parent / "report-kit" / "fettle_overlay.py").write_bytes((ROOT / "report-kit" / "fettle_overlay.py").read_bytes())
    bare = subprocess.run([sys.executable, str(lonely / "organisation_leak_scan.py"), str(clean)],
                          capture_output=True, text=True, env=dict(os.environ, FETTLE_OVERLAY=""), cwd=tmp)
    check("without a string list the command says so and does not report a clean result",
          bare.returncode == 2 and bare.stderr.strip() != "" and "no organisation material found" not in bare.stdout,
          bare.stdout + bare.stderr)

print()
if failures:
    print(f"{len(failures)} check(s) failed:")
    for label in failures:
        print(f"  - {label}")
    sys.exit(1)
print("All organisation leak scan checks passed.")
sys.exit(0)
