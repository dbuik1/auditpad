#!/usr/bin/env python3
"""Focused smoke: a report format's template saved as Strict Open XML.

Word can save a document or template as a Strict Open XML Document, the
ISO/IEC 29500 Strict conformance class: its package relationships use the
strict relationship types, and its main document's root element is in the
strict WordprocessingML namespace and carries w:conformance="strict".
python-docx and the Node writer read the transitional vocabulary only.
report-kit/generate_report.py finds a strict template before python-docx
opens it and refuses it as the Node generator (tools/generate-report.js
over report-docx-writer.js) does: in the same words, with exit code 1 and
before anything is written. Either sign of the strict class is enough. The
transitional template each strict one is built from gives a report from
both generators.

Each case rewrites the invented overlay format's template
(tests/python/invented_overlay.py) into the strict vocabulary.

Run: python tests/python/smoke_template_strict_format.py
"""
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "python"))
sys.path.insert(0, str(ROOT / "report-kit"))

import generate_report  # noqa: E402
from invented_overlay import INVENTED_KIT_ID, build_invented_overlay, overlay_environment  # noqa: E402

AUDIT = ROOT / "tests" / "fixtures" / "sample-interface-audit.json"
GENERATION_DATE = "2026-03-14"
STRICT_FORMAT = generate_report.REPORT_COPY["strict_format"]
REFUSAL = generate_report.REPORT_COPY["error_prefix"].format(message=STRICT_FORMAT) + "\n" + generate_report.REPORT_COPY["report_not_written"] + "\n"

failures = 0


def check(label, condition, detail=""):
    global failures
    if condition:
        print(f"  OK {label}")
        return
    failures += 1
    print(f"  FAIL {label}" + (f"\n       {detail}" if detail else ""))


# ---- strict templates, built from transitional ones ----

# Each transitional namespace and relationship type the template uses, and
# its strict counterpart. The package's own vocabulary (relationships,
# content types, core properties) and markup compatibility are the same in
# both, so they are left as they are.
TRANSITIONAL_ROOT = "http://schemas.openxmlformats.org/"
STRICT_ROOT = "http://purl.oclc.org/ooxml/"
STRICT_VOCABULARY = (
    (re.compile(re.escape(TRANSITIONAL_ROOT + "officeDocument/2006/relationships/extended-properties")),
     STRICT_ROOT + "officeDocument/relationships/extendedProperties"),
    (re.compile(re.escape(TRANSITIONAL_ROOT + "officeDocument/2006/extended-properties")),
     STRICT_ROOT + "officeDocument/extendedProperties"),
    (re.compile(re.escape(TRANSITIONAL_ROOT) + r"(officeDocument|wordprocessingml|drawingml|schemaLibrary)/2006/"),
     STRICT_ROOT + r"\1/"),
)
STRICT_MAIN_TYPE = STRICT_ROOT + "officeDocument/relationships/officeDocument"
STRICT_W = STRICT_ROOT + "wordprocessingml/main"


def to_strict_vocabulary(text):
    for pattern, replacement in STRICT_VOCABULARY:
        text = pattern.sub(replacement, text)
    return text


def marked_strict(text):
    return re.sub(r"<w:document\b", '<w:document w:conformance="strict"', to_strict_vocabulary(text), count=1)


def strict_changes(path):
    """Every XML part of the package in the strict vocabulary and the main
    document marked strict, as Word saves a Strict Open XML Document."""
    with zipfile.ZipFile(path) as package:
        names = [name for name in package.namelist() if re.search(r"\.(xml|rels)$", name, re.IGNORECASE)]
    return {name: marked_strict if name == "word/document.xml" else to_strict_vocabulary for name in names}


def rewrite(path, changes):
    """Rewrite the named parts of the package at path."""
    with zipfile.ZipFile(path) as package:
        entries = [(info, package.read(info.filename)) for info in package.infolist()]
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as package:
        for info, data in entries:
            if info.filename in changes:
                data = changes[info.filename](data.decode("utf-8")).encode("utf-8")
            package.writestr(info, data)


def package_text(path):
    with zipfile.ZipFile(path) as package:
        return {name: package.read(name).decode("utf-8") for name in package.namelist()
                if re.search(r"\.(xml|rels)$", name, re.IGNORECASE)}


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
        [shutil.which("node"), "-e", "process.stdout.write(require('./tools/docx-runtime.js').loadWriter().COPY.strictFormat)"],
        cwd=ROOT, capture_output=True, text=True, timeout=120)
    check("the Python generator refuses a strict template in the Node writer's words",
          node_copy.returncode == 0 and STRICT_FORMAT == node_copy.stdout,
          f"{STRICT_FORMAT!r} != {node_copy.stdout!r} {node_copy.stderr}")

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        overlay = build_invented_overlay(tmp)
        env = overlay_environment(overlay)
        template = overlay / "report-kit" / "kits" / INVENTED_KIT_ID / "report_template_tagged.docx"
        pristine = template.read_bytes()

        def use_template(changes):
            template.write_bytes(pristine)
            if changes:
                rewrite(template, changes)

        def generate(case):
            outcomes = []
            for engine, run in GENERATORS:
                output = tmp / f"{case}-{engine.lower()}.docx"
                outcomes.append((engine, run(env, output), output))
            return outcomes

        # ---- the transitional template: a report from both ----
        use_template(None)
        check("the transitional template is not strict to the Python generator",
              not generate_report.template_is_strict(str(template)))
        for engine, run, output in generate("transitional"):
            check(f"the {engine} generator writes a report from the transitional template",
                  run.returncode == 0 and output.is_file(), run.stderr[-1200:])

        # ---- strict templates: refused by both ----
        use_template(strict_changes(template))
        parts = package_text(template)
        check("the strict template is in the strict vocabulary throughout, with its main document marked strict",
              STRICT_MAIN_TYPE in parts["_rels/.rels"]
              and f'xmlns:w="{STRICT_W}"' in parts["word/document.xml"]
              and re.search(r'<w:document\b[^>]*\sw:conformance="strict"', parts["word/document.xml"]) is not None
              and not any(re.search(re.escape(TRANSITIONAL_ROOT) + r"(officeDocument|wordprocessingml|drawingml)/", text)
                          for text in parts.values()))
        cases = (
            ("strict", strict_changes(template), "a template saved as Strict Open XML"),
            ("relationships", {"_rels/.rels": to_strict_vocabulary}, "a template whose package relationships alone are strict"),
            ("document", {"word/document.xml": marked_strict}, "a template whose main document alone is in the strict namespace"),
        )
        for case, changes, label in cases:
            use_template(changes)
            check(f"{label} is strict to the Python generator", generate_report.template_is_strict(str(template)))
            for engine, run, output in generate(case):
                check(f"the {engine} generator refuses {label}, with exit code 1 and the change to make, and nothing else",
                      run.returncode == 1 and run.stderr == REFUSAL,
                      f"exit {run.returncode}: {run.stderr[-1200:]}")
                check(f"and writes neither a report nor a manifest ({engine}, {case})",
                      not output.exists() and not manifest_path(output).exists())

        not_a_package = tmp / "not-a-package.docx"
        not_a_package.write_text("This is not a Word package.", encoding="utf-8")
        check("a file that is not a Word package is left for python-docx to report",
              not generate_report.template_is_strict(str(not_a_package)))

    print()
    if failures:
        print(f"{failures} Strict Open XML template check(s) failed.")
        return 1
    print("All Strict Open XML template checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
