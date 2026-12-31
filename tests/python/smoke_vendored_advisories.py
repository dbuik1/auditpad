#!/usr/bin/env python3
"""Advisory audit of the hand-vendored browser libraries.

why-test: security – a vendored library pinned at a release with a published advisory ships until a check reads its pin and asks the registry.

Holds tools/audit_dependencies.py --vendored to the two manifests it reads
(vendor/docx-libraries.txt and extension/vendor/axe-core.txt), proves on a
fixture response that an advisory fails the audit, and runs the live audit
wherever the npm registry can be reached.

Run: python tests/python/smoke_vendored_advisories.py
"""
import contextlib
import io
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import audit_dependencies

failures = 0


def check(condition, message, detail=""):
    global failures
    if condition:
        print("  OK " + message)
    else:
        print("  FAIL " + message + (f" ({detail})" if detail else ""))
        failures += 1


def raises_value_error(call):
    try:
        call()
    except ValueError:
        return True
    return False


def run_quietly(call):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        status = call()
    return status, out.getvalue() + err.getvalue()


# ---- the committed manifests ----
pinned = audit_dependencies.vendored_packages()
names = [name for name, _ in pinned]
check(
    set(names) == {"pizzip", "docxtemplater", "@xmldom/xmldom", "pako", "axe-core"},
    "every vendored library pin is read from the two manifests",
    ", ".join(names),
)
check(len(names) == len(set(names)), "each vendored library is read once")
# The inventory is written by hand, so it is an independent record of the
# versions the manifests pin.
inventory = (ROOT / "docs" / "DEPENDENCIES.md").read_text(encoding="utf-8")
check(
    all(re.search(rf"^\|\s*{re.escape(name)}\s*\|\s*{re.escape(version)}\s*\|", inventory, re.I | re.M)
        for name, version in pinned),
    "each version read matches the inventory row for that library",
    ", ".join(f"{name}@{version}" for name, version in pinned),
)
check("audit_dependencies.py --vendored" in inventory, "the inventory documents the vendored advisory audit")

# ---- parsing, on invented manifests ----
with tempfile.TemporaryDirectory() as scratch:
    scratch = Path(scratch)
    docx = scratch / "docx-libraries.txt"
    axe = scratch / "axe-core.txt"
    docx.write_text(
        "# package <name> <version> <tarball integrity>\n"
        "package alpha 1.2.3 sha512-AAAA\n"
        "file    alpha package/a.js docx/a.js sha256:00\n"
        "package @scope/beta 0.9.12 sha512-BBBB\n",
        encoding="utf-8",
    )
    axe.write_text("# axe-version is the pin\naxe-version 4.5.6\nintegrity sha512-CCCC\n", encoding="utf-8")
    parsed = audit_dependencies.vendored_packages(docx, axe)
    check(
        parsed == [("alpha", "1.2.3"), ("@scope/beta", "0.9.12"), ("axe-core", "4.5.6")],
        "package and axe-version lines parse to exact pins; comments and file lines are ignored",
        repr(parsed),
    )
    check(
        audit_dependencies.advisory_request_body(parsed)
        == {"alpha": ["1.2.3"], "@scope/beta": ["0.9.12"], "axe-core": ["4.5.6"]},
        "the request names every pinned package at its pinned version",
    )

    for label, docx_text, axe_text in (
        ("a package line with no version", "package alpha sha512-AAAA\n", "axe-version 4.5.6\n"),
        ("a package line with a range", "package alpha ^1.2.3 sha512-AAAA\n", "axe-version 4.5.6\n"),
        ("a manifest with no package line", "# nothing pinned\n", "axe-version 4.5.6\n"),
        ("an axe manifest with no axe-version", "package alpha 1.2.3 sha512-AAAA\n", "integrity sha512-CCCC\n"),
        ("two axe-version lines", "package alpha 1.2.3 sha512-AAAA\n", "axe-version 4.5.6\naxe-version 4.5.7\n"),
    ):
        docx.write_text(docx_text, encoding="utf-8")
        axe.write_text(axe_text, encoding="utf-8")
        check(
            raises_value_error(lambda: audit_dependencies.vendored_packages(docx, axe)),
            f"{label} stops the audit instead of leaving a library out",
        )

# ---- the verdict, on a fixture response ----
scoped_version = dict(pinned)["@xmldom/xmldom"]
fixture_response = {
    "@xmldom/xmldom": [{
        "id": 1117097,
        "url": "https://github.com/advisories/GHSA-wh4c-j3r5-mjhp",
        "title": "xmldom: XML injection via unsafe CDATA serialization",
        "severity": "high",
        "vulnerable_versions": f"<={scoped_version}",
    }],
}
asked = []


def fixture_post(packages):
    asked.append(list(packages))
    return fixture_response


status, output = run_quietly(lambda: audit_dependencies.vendored_audit(post=fixture_post))
check(status == 1, "a pinned version with a published advisory fails the audit", f"exit {status}")
check(
    f"@xmldom/xmldom {scoped_version}" in output and "GHSA-wh4c-j3r5-mjhp" in output,
    "the failure names the library, its pinned version and the advisory",
    output.strip().replace("\n", " | "),
)
check(asked == [pinned], "the audit asks about exactly the pinned libraries")

status, output = run_quietly(lambda: audit_dependencies.vendored_audit(post=lambda packages: {}))
check(status == 0, "an empty response passes the audit", f"exit {status}")


def unreachable(packages):
    raise audit_dependencies.RegistryUnreachable("HTTP 403")


status, output = run_quietly(lambda: audit_dependencies.vendored_audit(post=unreachable))
check(
    status == audit_dependencies.EXIT_UNREACHABLE and "Skipped" in output,
    "an unreachable registry reports a skip, not a clean audit",
    f"exit {status}",
)

# ---- the live audit ----
live = subprocess.run(
    [sys.executable, str(ROOT / "tools" / "audit_dependencies.py"), "--vendored"],
    cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
)
tail = live.stdout.strip()
if live.returncode == audit_dependencies.EXIT_UNREACHABLE:
    print("  SKIP " + tail.splitlines()[-1])
else:
    check(live.returncode == 0, "no published advisory names a vendored library at its pinned version",
          tail.replace("\n", " | "))
    print(tail)

if failures:
    print(f"\n{failures} vendored-advisory check(s) failed")
    sys.exit(1)
print("\nAll vendored-advisory checks passed")
sys.exit(0)
