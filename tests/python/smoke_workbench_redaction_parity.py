#!/usr/bin/env python3
"""Parity of the browser redaction module with tools/redact_report.py.

why-test: security – the page's redaction must replace exactly what the Python tool replaces, with the same placeholders and mapping, or a mapping carried between them leaks or misnumbers names.

What this pins, on invented text only:

- the command run with --no-ai and the module's pattern step, given the
  same text, the same terms file and the same saved mapping, write the
  same redacted text and the same mapping file, entry for entry;
- spans applied by the module's name step give the same text and mapping
  as the same spans returned by the command's model step;
- the survivor check reports the same lines and labels in both;
- each reads the other's mapping, and the command carries on from a
  mapping the module made with the next free number.

Run: python tests/python/smoke_workbench_redaction_parity.py
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT / "tools" / "redact_report.py"
MODULE = ROOT / "app" / "workbench-redaction.js"
sys.path.insert(0, str(ROOT / "tools"))

import redact_report  # noqa: E402  kit-allow: the tools folder joins sys.path just above, so the import must follow it

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(errors="backslashreplace")

failures = []


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


# Invented throughout: example.test hosts, Ofcom drama numbers.
TEXT = (
    "Accessibility audit of MyBrindle for Brindlecombe Housing Group\n\n"
    "The service at https://portal.brindlecombe.example.test/apply?step=2 was tested on 03-12-2025, "
    "and www.brindlecombe.example.test redirects to apply.example.test/start.\n"
    "Contact Tessa Marlow (tessa.marlow@example.test, 01632 960123) or BRINDLECOMBE HOUSING GROUP\n"
    "on +44 (0)1632 960456. Tessa Marlow's team also answers on (01632) 960789.\n"
    "The Report a repair page fails 1.4.3 and 2.4.7; see Report a repair again.\n"
    "Priya Nair approved the plan for Brindlecombe   Housing\nGroup, and Priya Nair signed it.\n"
    "Hosted with Quillmere Digital, who keep MyBrindle running; see index.html and 1.4.3.\n"
    "Older notes name Owen Cartwright, who has left, and the Garden Room.\n"
    "Ms Nair met Owen at Brindlecombe.\n"
    "SIÂN WEISSTRASSE and Siân Weißstraße signed; Zoë's café is not Siân's.\n"
)
TERMS = (
    "# invented terms\n"
    "Brindlecombe Housing Group = Organisation\n"
    "MyBrindle = Product\n"
    "Tessa Marlow = person\n"
    "Report a repair = page: repair request form\n"
    "Quillmere Digital = client\n"
    "Garden Room = location\n"
    "Siân Weißstraße = person\n"
    "Brindlecombe\n"
    "Priya Nair = keep\n"
)
SAVED = {
    "format": "fettle-redaction-map", "version": 1, "warning": "invented",
    "entries": [
        {"original": "Owen Cartwright", "category": "person", "placeholder": "[Person 1]", "source": "model"},
        {"original": "Ferncastle", "category": "place", "placeholder": "[Place 1]", "source": "terms"},
        {"original": "not a placeholder", "category": "detail", "placeholder": "Detail", "source": "terms"},
    ],
}

NODE_DRIVER = r"""
const R = require(process.argv[1]);
let input = '';
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
    const job = JSON.parse(input);
    const parsed = R.parseTerms(job.terms);
    const keeps = R.keepSet(parsed.keeps.concat(job.keep || []));
    const registry = R.createRegistry(R.readMap(job.map));
    const tally = R.newTally();
    let text = job.text;
    if (job.step === 'pattern') text = R.patternPass(text, parsed.terms, registry, tally, keeps);
    if (job.step === 'spans') text = R.applySpans(text, job.spans, registry, tally, keeps);
    const out = {
        text,
        map: R.mapDocument(registry),
        residual: R.residualFindings(job.residualText === undefined ? text : job.residualText, registry, keeps),
        counts: tally.counts,
        used: tally.used,
        kept: tally.kept,
    };
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
});
"""


def run_module(**job):
    result = subprocess.run(
        ["node", "-e", NODE_DRIVER, str(MODULE)], input=json.dumps(job), capture_output=True,
        text=True, encoding="utf-8", timeout=60,
    )
    if result.returncode != 0:
        raise SystemExit(f"the module driver failed: {result.stderr}")
    return json.loads(result.stdout)


def run_tool(root, *arguments):
    env = {key: value for key, value in os.environ.items() if key != "FETTLE_AI_KEY"}
    env["PYTHONIOENCODING"] = "utf-8"
    return subprocess.run(
        [sys.executable, str(TOOL), *arguments, "--root", str(root)], cwd=str(root), env=env,
        capture_output=True, text=True, encoding="utf-8", timeout=120,
    )


with tempfile.TemporaryDirectory() as scratch:
    root = Path(scratch)
    local = root / "local"
    local.mkdir()
    (root / "report.txt").write_text(TEXT, encoding="utf-8", newline="")
    terms_path = local / "redaction-terms.txt"
    terms_path.write_text(TERMS, encoding="utf-8")
    map_path = local / "redaction-map.json"
    map_path.write_text(json.dumps(SAVED), encoding="utf-8")

    print("Pattern step")
    run = run_tool(root, str(root / "report.txt"), "--no-ai", "--yes", "--name", "parity", "--keep", "Owen")
    check("the command finishes the pattern step", run.returncode == 0, run.stdout + run.stderr)
    python_text = (local / "exemplars" / "parity.redacted.md").read_text(encoding="utf-8")
    python_map = json.loads(map_path.read_text(encoding="utf-8"))
    browser = run_module(step="pattern", text=TEXT, terms=TERMS, map=SAVED, keep=["Owen"])
    check("the redacted text is the same", browser["text"] == python_text,
          f"python:\n{python_text}\nbrowser:\n{browser['text']}")
    check("the mapping is the same, entry for entry", browser["map"]["entries"] == python_map["entries"],
          json.dumps({"python": python_map["entries"], "browser": browser["map"]["entries"]}, ensure_ascii=False, indent=1))
    check("the mapping declares the same format, version and warning",
          {key: browser["map"][key] for key in ("format", "version", "warning")}
          == {key: python_map[key] for key in ("format", "version", "warning")})
    placeholders = {entry["placeholder"] for entry in python_map["entries"]}
    check("the run used every placeholder family the text holds",
          {"[Organisation]", "[Service]", "[Person 1]", "[Person 2]", "[Place 1]", "[Place 2]",
           "[Page: repair request form]", "[Detail]", "[URL]", "[Email]", "[Phone]"} <= placeholders, sorted(placeholders))
    check("a string on the keep list stands in both", "Priya Nair" in python_text and "Priya Nair" in browser["text"])

    print("Model step and name step")
    spans = [
        {"text": "Priya Nair", "category": "person", "page_type": "", "pageType": "", "unsure": False},
        {"text": "Nair", "category": "person", "page_type": "", "pageType": "", "unsure": True},
        {"text": "Quillmere", "category": "organisation", "page_type": "", "pageType": "", "unsure": False},
        {"text": "Garden", "category": "place", "page_type": "", "pageType": "", "unsure": False},
        {"text": "Owen", "category": "person", "page_type": "", "pageType": "", "unsure": False},
        {"text": "Zebra Holdings", "category": "organisation", "page_type": "", "pageType": "", "unsure": False},
    ]
    registry = redact_report.Registry(redact_report.load_map(map_path))

    class Stub:
        timeout = 1

        def report(self, _message):
            return None

        def spans_for(self, chunk, _number):
            return [dict(span) for span in spans if span["text"] in chunk], True

    tally = redact_report.new_tally()
    model_text = redact_report.model_pass(python_text, Stub(), 400, registry, tally, frozenset({"owen"}))
    browser = run_module(step="spans", text=python_text, terms="", map=python_map, keep=["Owen"], spans=spans)
    check("the same spans give the same text", browser["text"] == model_text,
          f"python:\n{model_text}\nbrowser:\n{browser['text']}")
    check("the same spans give the same mapping", browser["map"]["entries"] == registry.entries,
          json.dumps({"python": registry.entries, "browser": browser["map"]["entries"]}, ensure_ascii=False, indent=1))
    check("the same spans are counted the same way",
          browser["counts"] == tally["counts"] and browser["used"] == tally["used"] and list(browser["kept"]) == list(tally["kept"]),
          json.dumps({"python": [tally["counts"], tally["kept"]], "browser": [browser["counts"], browser["kept"]]}))

    print("Survivor check")
    leaky = model_text + "Mail tessa.marlow@example.test or visit brindlecombe.example.test/help, 01632 960321.\nPriya Nairs and Quillmere's\n"
    python_findings = [list(item) for item in redact_report.residual_findings(leaky, registry, frozenset({"owen"}))]
    browser = run_module(step="none", text=model_text, residualText=leaky, terms="", map={"format": "fettle-redaction-map", "entries": registry.entries}, keep=["Owen"])
    check("the survivor check reports the same lines and labels", browser["residual"] == python_findings,
          json.dumps({"python": python_findings, "browser": browser["residual"]}))
    check("the survivor check finds the planted survivors", len(python_findings) >= 4, json.dumps(python_findings))

    print("Carrying a mapping across")
    module_map = local / "from-module.json"
    module_map.write_text(json.dumps(browser["map"], ensure_ascii=False), encoding="utf-8")
    check("the command reads the module's mapping whole",
          redact_report.load_map(module_map) == browser["map"]["entries"])
    (root / "later.txt").write_text("Later, Ines Okoro wrote to Tessa Marlow about MyBrindle.\n", encoding="utf-8")
    (local / "later-terms.txt").write_text("Ines Okoro = person\n", encoding="utf-8")
    run = run_tool(root, str(root / "later.txt"), "--no-ai", "--yes", "--name", "later", "--map", str(module_map),
                   "--terms", str(local / "later-terms.txt"))
    later = (local / "exemplars" / "later.redacted.md").read_text(encoding="utf-8")
    # Saved: Owen Cartwright is [Person 1]. The pattern step adds Tessa
    # Marlow and Siân Weißstraße as [Person 2] and [Person 3]; the spans
    # add Priya Nair and Nair as 4 and 5.
    check("the command carries on from the module's mapping with the next free number",
          run.returncode == 0 and later == "Later, [Person 6] wrote to [Person 2] about [Service].\n", later)
    carried = run_module(step="none", text="", terms="", map=json.loads(module_map.read_text(encoding="utf-8")))
    check("the module reads the command's mapping whole",
          carried["map"]["entries"] == json.loads(module_map.read_text(encoding="utf-8"))["entries"])

if failures:
    print(f"\n{len(failures)} parity check(s) failed.")
    sys.exit(1)
print("\nParity checks passed.")
sys.exit(0)
