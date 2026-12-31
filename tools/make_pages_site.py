#!/usr/bin/env python3
"""Assemble the static site the GitHub Pages workflow publishes.

The deployed site is the hosted Workbench plus the pages only a public
origin can provide, such as the privacy policy the Chrome Web Store
listing links to. The contents are derived, never hand-kept:

- ``index.html`` plus every local script and stylesheet it loads, read
  from the markup exactly as ``make_share_package.py`` reads it, the
  bundled fonts directory with their licence texts, under the
  SIL Open Font License, the icon licence text, and the licence texts of the Word libraries the
  page writes documents with. The Word
  template the report starts from is embedded in one of those scripts,
  so the site serves no report-kit file;
- ``schemas/`` — the published JSON Schemas that profile and
  question-pack documents cite, so a deployment can validate its
  configuration against a stable public URL;
- ``privacy/index.html`` — the privacy policy,
  kept in step with ``docs/STORE_LISTING.md`` by
  ``tests/python/smoke_pages_site.py``;
- ``accessibility/index.html`` — the accessibility statement for the
  pages this site serves, pinned by
  ``tests/python/smoke_pages_site.py``;
- ``whats-new/index.html`` — the release notes page generated from
  ``distribution/releases.json``; the build refuses a page that is out of
  date with its data;
- ``team/`` — the passphrase gate page and the encrypted question pack
  it decrypts in the browser. Only the ciphertext travels; the plaintext
  pack under ``docs/question-packs/`` stays out of the site, which
  ``tests/python/smoke_pages_site.py`` checks against the served tree;
- ``ai/`` — the passphrase gate page and the encrypted AI configuration
  it decrypts in the browser;
- ``practice/`` — the Workbench tutorial's practice site, a fictional
  library service with accessibility failures planted on purpose, and
  ``practice/answers.json``, the answer key that lists each one;
- ``pages/theme.js`` — the script every hosted page loads to apply the
  Workbench's stored theme before first paint;
- ``pages/reading.css`` — the rules that make every hosted page follow the
  Workbench's reading settings, which ``reading-settings.js`` applies;
- ``LICENSE`` — the text of the MIT License; the fonts' licence texts,
  under the SIL Open Font License, travel inside ``fonts/``.

Each gate ships only with its encrypted blob. A tree that carries no
committed ``team/pack.enc.json`` or ``ai/config.enc.json`` builds the site
without that gate page, and the build prints one line saying so: a gate
page with nothing to decrypt would only ever refuse the passphrase. A
committed blob listed in ``PLACEHOLDER_CIPHERTEXTS`` opens with a
passphrase printed in the repository, so its gate is left out the same
way, with a line naming the command that encrypts the real file.

Nothing else ships. Tests, docs, the extension, developer markdown,
local exports and generated reports stay out, and the build refuses to
continue if an excluded path or an untracked file reaches the file
list — an ignored local artefact must never ride into the public site
on a name collision.

When an organisation overlay with a string list is present (see
``tools/organisation_leak_scan.py``), the assembled site is scanned for
that organisation's material, Office documents opened, and the build
fails on any finding.

The same tree assembles to the same bytes: files are copied verbatim
and the output directory is rebuilt from scratch on every run.

Usage:
    python tools/make_pages_site.py [output-directory]

The default output directory is ``dist/pages-site``.
"""
import hashlib
import json
import shutil
import sys
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import make_share_package as shared  # noqa: E402
import organisation_leak_scan  # noqa: E402

DEFAULT_OUT = ROOT / "dist" / "pages-site"

# Directories that must never contribute a file to the public site.
EXCLUDED_TOP_LEVEL = {
    "tests", "docs", "extension", "tools", "node_modules", "dist",
    "distribution", "compatibility", "generated-reports", "__pycache__",
    "private",
}

# Each passphrase gate page and the encrypted blob it decrypts. The pair
# ships together or not at all.
GATES = (
    ("team/index.html", "team/pack.enc.json", "team question pack"),
    ("ai/index.html", "ai/config.enc.json", "AI configuration"),
)

# The command that encrypts each gate's blob.
GATE_TOOLS = {
    "team/pack.enc.json": "tools/encrypt-team-pack.js",
    "ai/config.enc.json": "tools/encrypt-ai-config.js",
}

# Blobs that open with a passphrase printed in the repository, by the
# SHA-256 of their ciphertext field, so reformatting the file does not hide
# one. Publishing such a blob would hand its contents to anyone, so its gate
# stays out of the site. tests/js/smoke_ai_gate.js fails when the committed
# AI blob opens with the printed passphrase and is missing from this list.
PLACEHOLDER_CIPHERTEXTS = {
    "ai/config.enc.json": {
        "24fe162f77d8d0e5e5dd0589b13665446fc9e687ceeb0b32e598c98949883d50",
    },
}


def is_placeholder_blob(blob):
    """Whether the committed blob at this repo path is a known placeholder."""
    known = PLACEHOLDER_CIPHERTEXTS.get(blob)
    if not known:
        return False
    try:
        ciphertext = json.loads((ROOT / blob).read_text(encoding="utf-8")).get("ciphertext")
    except (OSError, ValueError, AttributeError):
        return False
    if not isinstance(ciphertext, str):
        return False
    return hashlib.sha256(ciphertext.encode("utf-8")).hexdigest() in known


def omitted_gates(tracked=None):
    """The gates whose encrypted blob this tree does not commit, or commits
    only as a placeholder."""
    tracked = shared._tracked_files() if tracked is None else tracked
    return [gate for gate in GATES if gate[1] not in tracked or is_placeholder_blob(gate[1])]


def schema_files(tracked):
    names = sorted(
        str(p.relative_to(ROOT).as_posix())
        for p in (ROOT / "schemas").glob("*.json")
    )
    return [name for name in names if name in tracked]


def site_files():
    """Every file the site serves, site-relative path -> repo path."""
    tracked = shared._tracked_files()

    files = {
        "index.html": "index.html",
        "LICENSE": "LICENSE",
        "accessibility/index.html": "accessibility/index.html",
        "pages/reading.css": "pages/reading.css",
        "pages/theme.js": "pages/theme.js",
        "privacy/index.html": "privacy/index.html",
        "support/index.html": "support/index.html",
        "whats-new/index.html": "whats-new/index.html",
    }
    # The AI gate is linked from no public page: the address is shared
    # deliberately by whoever set AI assistance up.
    omitted = omitted_gates(tracked)
    for gate in GATES:
        if gate not in omitted:
            page, blob, _label = gate
            files[page] = page
            files[blob] = blob
    for rel in shared._unique([
        *shared.app_script_files(),
        *shared.app_lazy_script_files(),
        *shared.app_stylesheet_files(),
        *shared._font_directory_files(),
        *shared.WORD_LIBRARY_LICENCE_TEXTS,
        shared.ICON_LICENCE_TEXT,
    ]):
        files[rel] = rel
    for rel in schema_files(tracked):
        files[rel] = rel
    for rel in sorted(name for name in tracked if name.startswith("practice/")):
        files[rel] = rel

    untracked = sorted(repo for repo in files.values() if repo not in tracked)
    if untracked:
        raise SystemExit(
            "Untracked file(s) reached the site file list – only committed files may be published: "
            + ", ".join(untracked)
        )
    excluded = sorted(
        path
        for path in files
        if PurePosixPath(path).parts[0] in EXCLUDED_TOP_LEVEL
    )
    markdown = sorted(path for path in files if path.lower().endswith(".md"))
    if excluded or markdown:
        raise SystemExit(
            "Development file(s) reached the site file list: "
            + ", ".join(excluded + markdown)
        )
    return files


def build(out_dir=None):
    """Assemble the site tree. Returns its path."""
    out_dir = Path(out_dir) if out_dir else DEFAULT_OUT
    shared.require_current_whats_new()
    files = site_files()

    missing = sorted(repo for repo in files.values() if not (ROOT / repo).is_file())
    if missing:
        raise SystemExit("Missing file(s) the site serves: " + ", ".join(missing))

    if out_dir.exists():
        shutil.rmtree(out_dir)
    for site_path, repo_path in sorted(files.items()):
        dest = out_dir / site_path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes((ROOT / repo_path).read_bytes())
    scan_for_organisation_material(out_dir)
    return out_dir


def scan_for_organisation_material(out_dir, material=None):
    """Fail the build when the site carries an organisation's material.
    A checkout without an overlay string list has nothing to scan for."""
    try:
        material = organisation_leak_scan.load_material() if material is None else material
    except organisation_leak_scan.MaterialError as error:
        raise SystemExit(f"The organisation string list cannot be used: {error}") from error
    if not material:
        return
    findings = organisation_leak_scan.scan_tree(out_dir, material)
    if findings:
        raise SystemExit(
            f"Organisation material reached the site in {out_dir}. Do not deploy it; remove the source and rebuild:\n  "
            + organisation_leak_scan.describe(findings))


def main(argv=None):
    argv = list(argv if argv is not None else sys.argv[1:])
    if len(argv) > 1:
        raise SystemExit("Usage: python tools/make_pages_site.py [output-directory]")
    out_dir = build(argv[0] if argv else None)
    tracked = shared._tracked_files()
    for _page, blob, label in omitted_gates(tracked):
        if blob in tracked:
            print(
                f"{blob} is the placeholder, which opens with a passphrase printed in the repository: "
                f"the site is built without the {label} gate. Encrypt the real file with "
                f"node {GATE_TOOLS[blob]} to publish it."
            )
        else:
            print(f"No {blob} in this tree: the site is built without the {label} gate.")
    count = sum(1 for p in out_dir.rglob("*") if p.is_file())
    print(f"Wrote {out_dir} ({count} files)")


if __name__ == "__main__":
    main()
