#!/usr/bin/env python3
"""Refetch the Workbench's bundled webfonts from Google Fonts.

Run only when a typeface is being changed deliberately. The result is
committed, so an ordinary checkout never needs the network.

Keeps Latin and Latin Extended only, deduplicates files that are byte
identical (JetBrains Mono is variable, so two weights share one file), and
rewrites fonts/fonts.css to point at the local copies.

Every download, and the stylesheet rendered from it, lands in a scratch
directory and is checked against fonts/fonts.sha256. Without --refresh
nothing in fonts/ is written at all: a digest that is not the pinned one
stops the run, and a matching one still leaves the reviewed files alone.
Pass --refresh to accept whatever the network serves, write it into fonts/
and rewrite the manifest from it, then review the diff of the manifest as
carefully as the fonts.

Standard library only, and every file is written as LF-terminated UTF-8
bytes, so the digests are the same on Windows, macOS and Linux.

  python tools/fetch_fonts.py            verify the upstream files against the pin
  python tools/fetch_fonts.py --refresh  take new files and re-pin
"""
import hashlib
import re
import shutil
import sys
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FONT_DIR = ROOT / "fonts"
MANIFEST = FONT_DIR / "fonts.sha256"

# Roman only: the suite sets no italics, so the italic faces are not fetched.
QUERY = "family=Atkinson+Hyperlegible+Next:wght@200..800&family=DM+Sans:opsz,wght@9..40,300..700&family=JetBrains+Mono:wght@400;500&display=swap"
STYLESHEET_URL = f"https://fonts.googleapis.com/css2?{QUERY}"
LICENCES = {
    "OFL-atkinsonhyperlegiblenext.txt": "https://raw.githubusercontent.com/google/fonts/main/ofl/atkinsonhyperlegiblenext/OFL.txt",
    "OFL-dmsans.txt": "https://raw.githubusercontent.com/google/fonts/main/ofl/dmsans/OFL.txt",
    "OFL-jetbrainsmono.txt": "https://raw.githubusercontent.com/google/fonts/main/ofl/jetbrainsmono/OFL.txt",
}
# Google serves woff2 only to a browser-shaped user agent; without this it
# returns far larger truetype files.
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
TIMEOUT_SECONDS = 60


def fetch(url, user_agent=None):
    headers = {"User-Agent": user_agent} if user_agent else {}
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return response.read()


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def parse_blocks(css):
    blocks = []
    for block in re.split(r"(?=/\*)", css):
        header = re.match(r"/\*\s*([a-z-]+)\s*\*/", block.strip())
        if not header:
            continue
        subset = header.group(1)
        if subset not in ("latin", "latin-ext"):
            continue
        family = re.search(r"font-family:\s*'([^']+)'", block).group(1)
        style = re.search(r"font-style:\s*(\w+)", block).group(1)
        weight = re.search(r"font-weight:\s*([\d ]+)", block).group(1).strip().replace(" ", "-")
        url = re.search(r"url\((https://[^)]+)\)", block).group(1)
        name = f"{family.lower().replace(' ', '-')}-{style}-{weight}-{subset}.woff2"
        blocks.append({"name": name, "url": url, "css": block.strip()})
    return blocks


def render_stylesheet(blocks):
    # fonts.css is generated from the upstream stylesheet, so unicode-range,
    # font-display and block order are upstream content too. It is rendered
    # and digested with the font files, and pinned beside them, so a verify
    # run compares it rather than overwriting the reviewed copy.
    rendered = [re.sub(r"url\(https://[^)]+\)", f"url({entry['name']})", entry["css"]) for entry in blocks]
    return (
        "/* Auditpad Workbench bundled webfonts.\n"
        "   Atkinson Hyperlegible Next, DM Sans and JetBrains Mono, under the SIL Open\n"
        "   Font License 1.1; the licence texts are OFL-atkinsonhyperlegiblenext.txt,\n"
        "   OFL-dmsans.txt and OFL-jetbrainsmono.txt.\n"
        "   Latin and Latin Extended subsets only; other scripts are weight this\n"
        "   product cannot justify. Bundled so the Workbench renders identically\n"
        "   offline, and so opening it does not announce the auditor to a third\n"
        "   party on every load. Roman only: the suite sets no italics anywhere, so\n"
        "   the italic faces are not carried. Regenerate with tools/fetch_fonts.py. */\n"
        "\n"
        + "\n\n".join(rendered) + "\n"
    )


def read_pins():
    pinned = {}
    if MANIFEST.exists():
        for line in MANIFEST.read_bytes().decode("utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            digest, name = line.split(None, 1)
            pinned[name.strip()] = digest
    return pinned


def main(argv):
    refresh = "--refresh" in argv
    with tempfile.TemporaryDirectory(prefix="fettle-fonts-") as scratch:
        work = Path(scratch)
        print("Fetching stylesheet...")
        css = fetch(STYLESHEET_URL, USER_AGENT).decode("utf-8")
        print("Fetching licences...")
        for name, url in LICENCES.items():
            (work / name).write_bytes(fetch(url))

        blocks = parse_blocks(css)
        if not blocks:
            print("The upstream stylesheet carried no Latin font faces; nothing was changed.", file=sys.stderr)
            return 1
        for entry in blocks:
            (work / entry["name"]).write_bytes(fetch(entry["url"]))

        # Two weights of a variable font are the same bytes; keep one copy.
        canonical = {}
        for entry in blocks:
            path = work / entry["name"]
            digest = sha256(path.read_bytes())
            if digest in canonical and canonical[digest] != entry["name"]:
                path.unlink()
                entry["name"] = canonical[digest]
            else:
                canonical[digest] = entry["name"]

        kept = sorted(set(entry["name"] for entry in blocks)) + list(LICENCES)
        fetched = {name: sha256((work / name).read_bytes()) for name in kept}
        css_bytes = render_stylesheet(blocks).encode("utf-8")
        fetched["fonts.css"] = sha256(css_bytes)
        pinned = read_pins()

        if not refresh:
            problems = []
            for name, digest in fetched.items():
                if name not in pinned:
                    problems.append(f"{name}: not in fonts/fonts.sha256")
                elif pinned[name] != digest:
                    problems.append(f"{name}: fetched sha256 {digest}, pinned {pinned[name]}")
            for name in pinned:
                if name not in fetched:
                    problems.append(f"{name}: pinned but the upstream stylesheet no longer serves it")
            if problems:
                print("The upstream files differ from fonts/fonts.sha256; nothing was changed.", file=sys.stderr)
                for problem in problems:
                    print("  " + problem, file=sys.stderr)
                print("Re-run with --refresh to accept the new files and re-pin them.", file=sys.stderr)
                return 1
            print("Every fetched file matches fonts/fonts.sha256; nothing in fonts/ was written.")

        if refresh:
            FONT_DIR.mkdir(parents=True, exist_ok=True)
            for name in kept:
                shutil.copyfile(work / name, FONT_DIR / name)
            for stale in FONT_DIR.glob("*.woff2"):
                if stale.name not in kept:
                    stale.unlink()
            (FONT_DIR / "fonts.css").write_bytes(css_bytes)
            MANIFEST.write_bytes((
                "# Bundled webfonts and the stylesheet generated from them, hash-pinned.\n"
                "# tools/fetch_fonts.py verifies every download and the rendered stylesheet\n"
                "# against this list and refuses anything that differs; run it with\n"
                "# --refresh to accept new files and rewrite the list. tests/js/smoke_offline_capability.js\n"
                "# holds the committed files to these digests, and requires every font,\n"
                "# licence file and fonts.css in fonts/ to be listed.\n"
                + "".join(f"{fetched[name]}  {name}\n" for name in kept + ["fonts.css"])
            ).encode("utf-8"))
            print("fonts/ and fonts/fonts.sha256 rewritten.")
            print("Copy the changed files to extension/fonts/ (node tools/sync-mirrors.js), review the diff, then run:")
            print("  node tests/js/smoke_offline_capability.js")

        fonts = [name for name in kept if name.endswith(".woff2")]
        total = sum((work / name).stat().st_size for name in fonts)
        print(f"{len(fonts)} font files, {total // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
