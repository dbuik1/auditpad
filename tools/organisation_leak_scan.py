#!/usr/bin/env python3
"""Find organisation material in a tree that is about to be published.

An organisation keeps its own report formats and wording in an overlay
folder that never ships. This scan is the check that nothing from that
overlay reached either the public repository snapshot or the GitHub Pages
site (``tools/make_pages_site.py``).

What it looks for, read from the overlay folder:

- the strings an organisation lists in
  ``<overlay>/leak-scan/organisation-strings.json``::

      {"format": "fettle-organisation-strings", "version": 1,
       "strings": [{"id": "short-name", "text": "Text that must not ship"}]}

  Matching ignores case and runs of white space, so re-wrapped prose
  still matches;
- a byte-for-byte copy of any file in the overlay, by sha256.

Every file is read as text, and every zip archive is opened and each member
read in turn, nested archives included. Office documents are zip archives
of XML, so a heading inside a .docx, .xlsx or .pptx, or a name in its
``docProps/core.xml`` or ``docProps/app.xml``, is found once its markup is
removed. A finding names the string's id and never its text, so the scan
report can be shared without repeating what it protects.

Two checks need no string list. An Office document whose author, last
editor, company or manager property holds anything but Auditpad is a
finding, and so is an image whose EXIF Artist, Copyright or XPAuthor field,
or PNG Author, Artist, Copyright or Creator text, is set. Images are read
with Pillow; without it each image is listed as not checked, and is not a
finding. These findings name the property, never its value.

The overlay is the one ``report-kit/fettle_overlay.py`` finds:
``$FETTLE_OVERLAY``, else a ``fettle-private`` folder beside the
repository, else this repository's ``private/`` stand-in.

Usage:
    python tools/organisation_leak_scan.py <directory> [<directory> ...]

Exit status is 0 when nothing was found, 1 when something was, and 2 when
no organisation string list exists to scan with.
"""
import hashlib
import html
import io
import json
import os
import re
import sys
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "report-kit"))

import fettle_overlay  # noqa: E402

OVERLAY_ENV = fettle_overlay.OVERLAY_ENV
STRINGS_PATH = ("leak-scan", "organisation-strings.json")
STRINGS_FORMAT = "fettle-organisation-strings"

# Files this small are too common to identify an organisation by their
# bytes alone (an empty __init__.py, a one-line licence pointer).
MIN_DIGEST_BYTES = 64
# Folders inside an overlay that hold build by-products, not material.
SKIPPED_OVERLAY_PARTS = {"__pycache__", ".git"}
# Encrypted blobs are publishable: the passphrase is their protection, and
# the owner may commit the same blob to the public repository so its site
# serves the gated editions. They are not fingerprinted.
PUBLISHABLE_OVERLAY_SUFFIXES = (".enc.json",)
# How deep archives inside archives are opened.
MAX_ZIP_DEPTH = 3

ZIP_MAGIC = b"PK\x03\x04"
# Markup that ends a paragraph, a cell or a line in Word, Excel,
# PowerPoint and OpenDocument XML. Each becomes a space, so text from two
# paragraphs never runs together into a false match; every other tag is
# removed outright, so a heading Word split across runs reads whole again.
BOUNDARY_TAGS = re.compile(
    rb"</(?:w:p|a:p|text:p|text:h|si|c|row|w:tc)>|<(?:w:br|w:tab|w:cr|a:br|text:line-break|text:tab)\b[^>]*/?>"
)
ANY_TAG = re.compile(rb"<[^>]*>")
WHITE_SPACE = re.compile(r"\s+")


class MaterialError(Exception):
    """An overlay's string list cannot be read."""


def normalise(text):
    """Case and white space folded, so wrapping and capitals never hide a match."""
    return WHITE_SPACE.sub(" ", text).strip().casefold()


def overlay_roots(environ=None, root=ROOT):
    """The overlay folder as a one-item list, or an empty list when there is none."""
    found = fettle_overlay.overlay_root(environ, root)
    return [Path(found).resolve()] if found else []


class Material:
    """What the scan looks for: listed strings and overlay file digests."""

    def __init__(self, strings=(), digests=None, sources=()):
        # (id, normalised text) pairs, the text never printed.
        self.strings = list(strings)
        # sha256 hex -> overlay-relative path.
        self.digests = dict(digests or {})
        # The string-list files the strings came from.
        self.sources = list(sources)

    def __bool__(self):
        return bool(self.strings)


def read_strings(path):
    """(id, normalised text) pairs from one organisation string list."""
    try:
        document = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise MaterialError(f"{path} cannot be read as JSON: {error}") from error
    if not isinstance(document, dict) or document.get("format") != STRINGS_FORMAT or document.get("version") != 1:
        raise MaterialError(f"{path} is not a {STRINGS_FORMAT} version 1 document.")
    entries = document.get("strings")
    if not isinstance(entries, list) or not entries:
        raise MaterialError(f"{path} lists no strings.")
    pairs = []
    seen = set()
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str) or not entry["id"].strip():
            raise MaterialError(f"{path}: strings[{index}] needs an id.")
        text = entry.get("text")
        if not isinstance(text, str) or len(normalise(text)) < 4:
            raise MaterialError(f"{path}: strings[{index}] ({entry['id']}) needs a text of at least four characters.")
        if entry["id"] in seen:
            raise MaterialError(f"{path}: the id {entry['id']} is listed twice.")
        seen.add(entry["id"])
        pairs.append((entry["id"], normalise(text)))
    return pairs


def overlay_files(overlay):
    """Every material file in one overlay folder."""
    overlay = Path(overlay)
    for path in sorted(overlay.rglob("*")):
        rel = path.relative_to(overlay)
        if path.is_file() and not SKIPPED_OVERLAY_PARTS.intersection(rel.parts):
            yield rel.as_posix(), path


def load_material(roots=None):
    """The material every overlay folder holds."""
    roots = overlay_roots() if roots is None else [Path(r) for r in roots]
    strings = []
    digests = {}
    sources = []
    seen_ids = set()
    for overlay in roots:
        strings_file = overlay.joinpath(*STRINGS_PATH)
        if strings_file.is_file():
            sources.append(strings_file)
            for string_id, text in read_strings(strings_file):
                if string_id not in seen_ids:
                    seen_ids.add(string_id)
                    strings.append((string_id, text))
        for rel, path in overlay_files(overlay):
            if rel.endswith(PUBLISHABLE_OVERLAY_SUFFIXES):
                continue
            data = path.read_bytes()
            if len(data) >= MIN_DIGEST_BYTES:
                digests.setdefault(hashlib.sha256(data).hexdigest(), rel)
    return Material(strings, digests, sources)


def is_zip(data):
    return data[:4] == ZIP_MAGIC


def zip_members(data, depth=0):
    """(member path, bytes) for every member of a zip, nested ones
    included with ``!`` between the archive levels. A damaged archive
    yields nothing rather than stopping the scan; its raw bytes are still
    scanned by the caller."""
    if depth >= MAX_ZIP_DEPTH:
        return
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        names = [info.filename for info in archive.infolist() if not info.is_dir()]
    except (zipfile.BadZipFile, OSError, ValueError):
        return
    for name in names:
        try:
            member = archive.read(name)
        except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError, RuntimeError):
            continue
        yield name, member
        if is_zip(member):
            for inner, inner_data in zip_members(member, depth + 1):
                yield f"{name}!{inner}", inner_data


def readable_text(name, data):
    """The text a reader sees in one file or archive member, normalised."""
    if name.lower().endswith((".xml", ".rels", ".vml")) or data.lstrip()[:5] == b"<?xml":
        data = ANY_TAG.sub(b"", BOUNDARY_TAGS.sub(b" ", data))
        text = html.unescape(data.decode("utf-8", "replace"))
    else:
        text = data.decode("utf-8", "replace")
    return normalise(text)


def file_parts(rel, data):
    """(label, bytes) for a file and, when it is an archive, every member."""
    yield rel, data
    if is_zip(data):
        for member, member_data in zip_members(data):
            yield f"{rel}!{member}", member_data


def scan_bytes(rel, data, material):
    """Findings for one file, as (path, kind, detail) tuples."""
    findings = []
    digest = hashlib.sha256(data).hexdigest()
    if digest in material.digests:
        findings.append((rel, "organisation-file", f"a copy of overlay file {material.digests[digest]}"))
    if not material.strings:
        return findings
    found = set()
    for label, part in file_parts(rel, data):
        if label != rel and hashlib.sha256(part).hexdigest() in material.digests:
            findings.append((rel, "organisation-file",
                             f"{label[len(rel) + 1:]} is a copy of overlay file {material.digests[hashlib.sha256(part).hexdigest()]}"))
        text = readable_text(label, part)
        for string_id, needle in material.strings:
            if string_id not in found and needle in text:
                found.add(string_id)
                where = "" if label == rel else f" in {label[len(rel) + 1:]}"
                findings.append((rel, "organisation-string", f"organisation string {string_id}{where}"))
    return findings


# Office document properties that name a person or an organisation. The
# product's own templates set the author to Auditpad; any other value is a
# name a public file should not carry. A finding names the property, never
# its value.
OFFICE_NAME_PROPERTIES = (
    ("docProps/core.xml", "dc:creator"),
    ("docProps/core.xml", "cp:lastModifiedBy"),
    ("docProps/app.xml", "Company"),
    ("docProps/app.xml", "Manager"),
)
NEUTRAL_PROPERTY_VALUES = {"", "auditpad", "auditpad report kit"}
IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp", ".heic")
# EXIF tags that carry a person's or an organisation's name.
EXIF_NAME_TAGS = {0x013B: "Artist", 0x8298: "Copyright", 0x9C9D: "XPAuthor"}
# PNG text chunk keywords that carry one.
PNG_NAME_KEYS = ("Author", "Artist", "Copyright", "Creator")


def property_value(xml, tag):
    """The text of one property element, markup removed, or ''."""
    name = re.escape(tag.encode())
    match = re.search(rb"<" + name + rb"(?:\s[^>]*)?>(.*?)</" + name + rb">", xml, re.S)
    if not match:
        return ""
    return html.unescape(ANY_TAG.sub(b"", match.group(1)).decode("utf-8", "replace")).strip()


def office_metadata_findings(rel, data):
    """A finding for each name-carrying property an Office document sets."""
    findings = []
    if not is_zip(data):
        return findings
    for label, part in file_parts(rel, data):
        if label == rel:
            continue
        member = label[len(rel) + 1:]
        name = member.rsplit("!", 1)[-1]
        for part_name, tag in OFFICE_NAME_PROPERTIES:
            if name == part_name and property_value(part, tag).casefold() not in NEUTRAL_PROPERTY_VALUES:
                findings.append((rel, "document-metadata", f"{tag} in {member} names someone; set it to Auditpad or clear it"))
    return findings


def image_library():
    """Pillow's Image module, or None when it is not installed."""
    try:
        from PIL import Image
    except ImportError:
        return None
    return Image


def image_metadata_findings(rel, data, image_module):
    """A finding for each name-carrying field an image's metadata sets."""
    findings = []
    try:
        with image_module.open(io.BytesIO(data)) as image:
            exif = image.getexif()
            info = dict(image.info)
    except Exception:  # noqa: BLE001 - an image Pillow cannot open is still scanned as bytes
        return findings
    for tag, field in EXIF_NAME_TAGS.items():
        value = exif.get(tag)
        if isinstance(value, bytes):
            value = value.decode("utf-16-le" if field == "XPAuthor" else "utf-8", "replace")
        if value is not None and str(value).strip("\x00 \t\r\n"):
            findings.append((rel, "image-metadata", f"the EXIF {field} field names someone; strip it"))
    for key in PNG_NAME_KEYS:
        if str(info.get(key) or "").strip():
            findings.append((rel, "image-metadata", f"the {key} text field names someone; strip it"))
    return findings


def tree_files(directory):
    directory = Path(directory)
    for path in sorted(directory.rglob("*")):
        rel = path.relative_to(directory).as_posix()
        if rel == ".git" or rel.startswith(".git/"):
            continue
        if path.is_file() and not path.is_symlink():
            yield rel, path


def scan_tree(directory, material, notes=None):
    """Every finding in a tree, as (path, kind, detail) tuples.

    Without Pillow an image's metadata cannot be read; each such image is
    added to ``notes`` when a list is given, and is not a finding."""
    findings = []
    images = image_library()
    for rel, path in tree_files(directory):
        data = path.read_bytes()
        findings.extend(scan_bytes(rel, data, material))
        findings.extend(office_metadata_findings(rel, data))
        if rel.lower().endswith(IMAGE_SUFFIXES):
            if images is not None:
                findings.extend(image_metadata_findings(rel, data, images))
            elif notes is not None:
                notes.append(f"{rel}: image metadata not checked – install Pillow to check it")
    return findings


def describe(findings):
    return "\n  ".join(f"{path}: {kind} – {detail}" for path, kind, detail in findings)


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv:
        print("Usage: python tools/organisation_leak_scan.py <directory> [<directory> ...]", file=sys.stderr)
        return 2
    try:
        material = load_material()
    except MaterialError as error:
        print(f"Organisation leak scan stopped: {error}", file=sys.stderr)
        return 2
    if not material:
        print("No organisation string list was found, so nothing was scanned. Set FETTLE_OVERLAY to the overlay folder, "
              "or add " + "/".join(STRINGS_PATH) + " to it, then run the scan again.", file=sys.stderr)
        return 2
    failed = 0
    for directory in argv:
        notes = []
        findings = scan_tree(directory, material, notes)
        for note in notes:
            print(f"note: {note}")
        if findings:
            failed += 1
            print(f"{directory}: {len(findings)} finding(s). Do not publish it:\n  {describe(findings)}")
        else:
            print(f"{directory}: no organisation material found ({len(material.strings)} strings, {len(material.digests)} overlay files checked).")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
