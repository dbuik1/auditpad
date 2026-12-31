#!/usr/bin/env python3
"""Focused smoke for tools/fetch_fonts.py, with every download stubbed.

A verify run writes nothing into the fonts directory, whether the digests
match or not, and fails on a mismatch with the --refresh remedy. A refresh
run keeps only the Latin subsets, stores one copy of byte-identical faces,
writes the stylesheet and the manifest as LF-terminated UTF-8, and leaves a
state that the next verify run accepts.

Run: python tests/python/smoke_fetch_fonts.py
"""
import contextlib
import hashlib
import importlib.util
import io
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("fetch_fonts", ROOT / "tools" / "fetch_fonts.py")
fetch_fonts = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetch_fonts)

failures = 0


def check(condition, message, detail=""):
    global failures
    if condition:
        print("  OK " + message)
    else:
        print("  FAIL " + message + (f" ({detail})" if detail else ""))
        failures += 1


STYLESHEET = """/* cyrillic */
@font-face {
  font-family: 'DM Sans';
  font-style: normal;
  font-weight: 300 700;
  src: url(https://fonts.example/dm-cyrillic.woff2) format('woff2');
}
/* latin */
@font-face {
  font-family: 'DM Sans';
  font-style: normal;
  font-weight: 300 700;
  src: url(https://fonts.example/dm-latin.woff2) format('woff2');
}
/* latin */
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 400;
  src: url(https://fonts.example/mono-400.woff2) format('woff2');
}
/* latin */
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 500;
  src: url(https://fonts.example/mono-500.woff2) format('woff2');
}
"""

SERVED = {
    fetch_fonts.STYLESHEET_URL: STYLESHEET.encode("utf-8"),
    "https://fonts.example/dm-cyrillic.woff2": b"cyrillic face",
    "https://fonts.example/dm-latin.woff2": b"dm latin face",
    "https://fonts.example/mono-400.woff2": b"one variable face",
    "https://fonts.example/mono-500.woff2": b"one variable face",
}
for name, url in fetch_fonts.LICENCES.items():
    SERVED[url] = f"Licence text for {name}\r\n".encode("utf-8")

requested = []


def stub_fetch(url, user_agent=None):
    requested.append(url)
    return SERVED[url]


def run(arguments):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = fetch_fonts.main(arguments)
    return code, out.getvalue(), err.getvalue()


def snapshot(directory):
    return {path.name: path.read_bytes() for path in sorted(directory.iterdir())}


fetch_fonts.fetch = stub_fetch

with tempfile.TemporaryDirectory() as tmp:
    font_dir = Path(tmp) / "fonts"
    font_dir.mkdir()
    fetch_fonts.FONT_DIR = font_dir
    fetch_fonts.MANIFEST = font_dir / "fonts.sha256"
    stale = b"0" * 64
    fetch_fonts.MANIFEST.write_bytes(b"# reviewed\n" + stale + b"  dm-sans-normal-300-700-latin.woff2\n")
    (font_dir / "fonts.css").write_bytes(b"/* reviewed */\n")
    before = snapshot(font_dir)

    code, out, err = run([])
    check(code == 1, "a verify run against a stale pin fails", f"exit {code}")
    check("--refresh" in err, "the failure names the --refresh remedy", err[-200:])
    check(snapshot(font_dir) == before, "a failing verify run writes nothing into fonts/")
    check(
        fetch_fonts.STYLESHEET_URL in requested and "https://fonts.example/dm-cyrillic.woff2" not in requested,
        "only the Latin subsets are downloaded",
        ", ".join(requested),
    )

    code, out, err = run(["--refresh"])
    check(code == 0, "a refresh run succeeds", f"exit {code}: {err[-200:]}")
    written = snapshot(font_dir)
    woff2 = sorted(name for name in written if name.endswith(".woff2"))
    check(
        woff2 == ["dm-sans-normal-300-700-latin.woff2", "jetbrains-mono-normal-400-latin.woff2"],
        "the refresh keeps one copy of byte-identical faces and no other subset",
        ", ".join(woff2),
    )
    css = written.get("fonts.css", b"")
    check(b"\r\n" not in css and css.endswith(b"\n"), "fonts.css is written with LF line endings")
    check(b"url(jetbrains-mono-normal-400-latin.woff2)" in css and b"https://" not in css,
          "fonts.css points every face at a local file")
    check(css.count(b"url(jetbrains-mono-normal-400-latin.woff2)") == 2,
          "both weights of the variable face point at the one kept file")
    check(b"tools/fetch_fonts.py" in css, "fonts.css names the tool that regenerates it")
    manifest = written.get("fonts.sha256", b"").decode("utf-8")
    check("\r" not in manifest, "the manifest is written with LF line endings")
    pins = dict(reversed(line.split("  ", 1)) for line in manifest.splitlines() if line and not line.startswith("#"))
    check(
        all(pins.get(name) == hashlib.sha256(data).hexdigest() for name, data in written.items() if name != "fonts.sha256"),
        "the manifest pins every written file at its actual digest",
    )
    check(written.get("OFL-dmsans.txt", b"").endswith(b"\r\n"), "licence texts are kept byte for byte as served")

    after_refresh = snapshot(font_dir)
    code, out, err = run([])
    check(code == 0, "a verify run after the refresh passes", err[-200:])
    check(snapshot(font_dir) == after_refresh, "a passing verify run writes nothing into fonts/")

check(not (ROOT / "tools" / "fetch-fonts.sh").exists(), "the bash fetch script is gone, so there is one font tool")

if failures:
    print(f"\n{failures} font-fetch check(s) failed")
    sys.exit(1)
print("\nAll font-fetch checks passed")
sys.exit(0)
