#!/usr/bin/env python3
"""Focused smoke: the Node report generator writes an overlay report format
exactly as the Python one does.

An overlay format brings its contract, layout and tagged template in its
kit folder, and the Node generator composes it from that data alone. The
invented overlay format (tests/python/invented_overlay.py) is written for
every sample audit by both generators and compared by the same standard as
tests/python/smoke_js_report_parity.py. Asking the Node generator for a
format no overlay carries names the formats it can write instead.

Run: python tests/python/smoke_js_report_parity_overlay.py
"""
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "python"))

import smoke_js_report_parity as parity  # noqa: E402
from invented_overlay import INVENTED_KIT_ID, build_invented_overlay, overlay_environment  # noqa: E402


def main():
    with tempfile.TemporaryDirectory() as tmp:
        overlay = build_invented_overlay(tmp)
        env = overlay_environment(overlay)
        parity.run_parity(kit=INVENTED_KIT_ID, env=env, title="Node and Python report parity, invented overlay format")

        audit = Path(tmp) / "audit.json"
        audit.write_text('{"projectDetails": {"project-title": "Unknown format"}}', encoding="utf-8")
        missing = parity.run([shutil.which("node"), "tools/generate-report.js", str(audit), str(Path(tmp) / "x.docx"), "--kit", "no-such-format"], env)
        choices = parity.run([shutil.which("node"), "-p", "require('./report-document.js').REPORT_COPY.report_kit_choices"], env).stdout.strip()
        parity.check(
            "an unknown format is refused, naming the formats there are",
            missing.returncode == 2 and bool(choices)
            and choices.replace("{choices}", f"twelve-area, {INVENTED_KIT_ID}") in missing.stderr,
            missing.stderr,
        )
    print()
    if parity.failures:
        print(f"{parity.failures} overlay parity check(s) failed.")
        return 1
    print("All overlay-format Node and Python report parity checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
