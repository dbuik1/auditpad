#!/usr/bin/env python3
"""Focused smoke test for the dependency advisory audit.

Holds tools/audit_dependencies.py, report-kit/requirements.txt and the
dependency inventory to each other, and runs the audit itself wherever pip-audit is
installed.

Run: python tests/python/smoke_dependency_audit.py
"""
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import audit_dependencies  # noqa: E402

failures = 0


def check(condition, message, detail=""):
    global failures
    if condition:
        print("  OK " + message)
    else:
        print("  FAIL " + message + (f" ({detail})" if detail else ""))
        failures += 1


cli = audit_dependencies.cli_closure()
cli_names = {name for name, _ in cli}

check(
    {"pillow", "lxml", "markupsafe", "docxtpl", "python-docx", "jinja2", "typing-extensions"} == cli_names,
    "the command-line closure is derived from every requirements.txt pin",
    ", ".join(sorted(cli_names)),
)
check(
    all(re.match(r"^\d+\.\d+", version) for _, version in cli),
    "every derived pin carries a version",
)

inventory = (ROOT / "docs" / "DEPENDENCIES.md").read_text(encoding="utf-8")
check("tools/audit_dependencies.py" in inventory, "the inventory documents the audit")
check(
    not (ROOT / "vendor" / "pyodide-advisories.txt").exists(),
    "no advisory allow-list remains: the browser carries no Python closure to defer advisories for",
)

# The auditor shares an interpreter with the hash-checked report pipeline, so
# it is installed the same way: an unhashed install would resolve its whole
# transitive tree from PyPI at run time, inside the environment that then
# generates the reports.
audit_requirements = (ROOT / "tools" / "requirements-audit.txt").read_text(encoding="utf-8")
check("pip-audit==2.10.1" in audit_requirements, "the auditor requirements pin the audited pip-audit version")
pinned_audit = [
    block for block in re.split(r"\n(?=[A-Za-z0-9])", audit_requirements)
    if "==" in block and not block.lstrip().startswith("#")
]
check(len(pinned_audit) > 1, "the auditor requirements pin the transitive closure, not just pip-audit")
check(
    all("--hash=sha256:" in block for block in pinned_audit),
    "every pin in the auditor requirements carries a digest",
    ", ".join(block.split()[0] for block in pinned_audit if "--hash=sha256:" not in block),
)

listing = subprocess.run(
    [sys.executable, str(ROOT / "tools" / "audit_dependencies.py"), "--print-closures"],
    cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
)
check(
    listing.returncode == 0 and all(f"{name}=={version}" in listing.stdout for name, version in cli),
    "the tool prints the derived closure without touching the network",
)

if shutil.which("pip-audit"):
    run = subprocess.run(
        [sys.executable, str(ROOT / "tools" / "audit_dependencies.py")],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    tail = "\n".join(run.stdout.strip().splitlines()[-6:])
    check(run.returncode == 0, "pip-audit finds nothing in the command-line closure", tail.replace("\n", " | "))
    print(tail)
else:
    print("  SKIP pip-audit is not installed here; the network audit runs where it is")

if failures:
    print(f"\n{failures} dependency-audit check(s) failed")
    sys.exit(1)
print("\nAll dependency-audit checks passed")
sys.exit(0)
