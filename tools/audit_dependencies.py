#!/usr/bin/env python3
"""Audit pinned dependencies against published advisories.

The command-line report pipeline is pinned in report-kit/requirements.txt.
This tool derives a requirements list from it and runs pip-audit over it.

The browser libraries are vendored by hand and pinned on the `package` lines
of vendor/docx-libraries.txt and the `axe-version` line of
extension/vendor/axe-core.txt. With --vendored, the tool asks the npm
registry's bulk advisory endpoint about each of those packages at its pinned
version instead.

No advisory is allow-listed: any finding fails the audit.

Usage:
    python tools/audit_dependencies.py                   audit the closure
    python tools/audit_dependencies.py --vendored        audit the vendored libraries
    python tools/audit_dependencies.py --print-closures  show the derived lists

Exit status is 0 when the audit is clean and 1 otherwise. With --vendored it
is 2 when the registry cannot be reached, so the result is unknown rather
than clean. pip-audit must be on PATH, installed from its own hash-pinned
closure in tools/requirements-audit.txt; the smoke that wraps this tool
skips the network run when it is not.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI_REQUIREMENTS = ROOT / "report-kit" / "requirements.txt"
DOCX_MANIFEST = ROOT / "vendor" / "docx-libraries.txt"
AXE_MANIFEST = ROOT / "extension" / "vendor" / "axe-core.txt"
# The endpoint answers only with advisories whose vulnerable range covers a
# version in the request, so every advisory in the response applies to a pin.
ADVISORY_ENDPOINT = "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk"
EXIT_UNREACHABLE = 2
EXACT_VERSION = re.compile(r"^\d+\.\d+\.\d+$")


class RegistryUnreachable(Exception):
    """The advisory endpoint could not be asked, so the result is unknown."""


def normalise_name(name):
    """PEP 503 project-name normalisation, so requirement names compare."""
    return re.sub(r"[-_.]+", "-", name).lower()


def cli_closure(requirements_path=CLI_REQUIREMENTS):
    """The (name, version) pairs report-kit/requirements.txt pins."""
    closure = []
    for line in requirements_path.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^\s*([A-Za-z0-9_.-]+)==([0-9][^\s\\]*)", line)
        if match:
            closure.append((normalise_name(match.group(1)), match.group(2)))
    return closure


def vendored_packages(docx_manifest=DOCX_MANIFEST, axe_manifest=AXE_MANIFEST):
    """The (name, version) pairs the two vendored-library manifests pin.

    A malformed pin raises ValueError: a line the parser skipped would leave
    that library out of the audit without anyone seeing it.
    """
    packages = []
    for line in Path(docx_manifest).read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if parts[:1] != ["package"]:
            continue
        if len(parts) < 3 or not EXACT_VERSION.match(parts[2]):
            raise ValueError(f"{docx_manifest}: malformed package line: {line.strip()}")
        packages.append((parts[1], parts[2]))
    if not packages:
        raise ValueError(f"{docx_manifest}: no package line")

    axe_versions = []
    for line in Path(axe_manifest).read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if parts[:1] != ["axe-version"]:
            continue
        if len(parts) < 2 or not EXACT_VERSION.match(parts[1]):
            raise ValueError(f"{axe_manifest}: malformed axe-version line: {line.strip()}")
        axe_versions.append(parts[1])
    if len(axe_versions) != 1:
        raise ValueError(f"{axe_manifest}: expected one axe-version line, found {len(axe_versions)}")
    packages.append(("axe-core", axe_versions[0]))
    return packages


def advisory_request_body(packages):
    """The bulk endpoint's request: each package name mapped to its versions."""
    body = {}
    for name, version in packages:
        body.setdefault(name, []).append(version)
    return body


def post_bulk_advisories(packages, timeout=30):
    """POST the pins to the npm bulk advisory endpoint and return its JSON."""
    request = urllib.request.Request(
        ADVISORY_ENDPOINT,
        data=json.dumps(advisory_request_body(packages)).encode("utf-8"),
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        # A proxy refusing the host by policy, a rate limit or a registry
        # outage says nothing about the pins; any other status means the
        # request itself is wrong, which fails the audit.
        if error.code in (403, 407, 429) or error.code >= 500:
            raise RegistryUnreachable(f"HTTP {error.code}") from error
        raise
    except (urllib.error.URLError, OSError) as error:
        raise RegistryUnreachable(str(getattr(error, "reason", error))) from error
    except ValueError as error:
        # A proxy or sign-in page can answer 200 with HTML in the registry's
        # place, which says nothing about the pins either.
        raise RegistryUnreachable("the answer was not JSON") from error


def advisory_findings(packages, response):
    """One line per advisory the response holds for a pinned package."""
    if not isinstance(response, dict):
        raise ValueError("the advisory endpoint returned something other than a JSON object")
    findings = []
    for name, version in packages:
        for advisory in response.get(name) or []:
            findings.append(
                f"{name} {version}: {advisory.get('severity', 'unknown')} – "
                f"{advisory.get('title', 'untitled advisory')} ({advisory.get('url', 'no address')})"
            )
    return findings


def vendored_audit(post=post_bulk_advisories, docx_manifest=DOCX_MANIFEST, axe_manifest=AXE_MANIFEST):
    """Audit the vendored libraries and return the exit status."""
    packages = vendored_packages(docx_manifest, axe_manifest)
    print("vendored libraries: " + " ".join(f"{name}@{version}" for name, version in packages))
    try:
        response = post(packages)
    except RegistryUnreachable as error:
        print(f"Skipped: the npm registry could not be reached ({error}). "
              "Run the audit again where registry.npmjs.org is reachable.", file=sys.stderr)
        return EXIT_UNREACHABLE
    except urllib.error.HTTPError as error:
        print(f"The advisory endpoint refused the request with HTTP {error.code}. "
              "Check the request body against the registry's bulk advisory format.", file=sys.stderr)
        return 1
    findings = advisory_findings(packages, response)
    for finding in findings:
        print(finding)
    if findings:
        print("A vendored library has a published advisory. Move its pin to a fixed release "
              "as docs/DEPENDENCIES.md describes.", file=sys.stderr)
        return 1
    print("No published advisory names a vendored library at its pinned version.")
    return 0


def run_pip_audit(label, closure):
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as handle:
        handle.write("".join(f"{name}=={version}\n" for name, version in closure))
        requirements = handle.name
    try:
        command = ["pip-audit", "--no-deps", "--progress-spinner", "off", "-r", requirements]
        print(f"{label}: {' '.join(f'{name}=={version}' for name, version in closure)}")
        result = subprocess.run(command, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        print(result.stdout.rstrip())
        return result.returncode == 0
    finally:
        os.unlink(requirements)


def main(argv):
    cli = cli_closure()
    if "--print-closures" in argv:
        print("command line: " + " ".join(f"{name}=={version}" for name, version in cli))
        print("vendored: " + " ".join(f"{name}@{version}" for name, version in vendored_packages()))
        return 0

    if "--vendored" in argv:
        return vendored_audit()

    if shutil.which("pip-audit") is None:
        print("pip-audit is not installed; install it with: "
              "pip install --require-hashes -r tools/requirements-audit.txt", file=sys.stderr)
        return 1

    if run_pip_audit("command-line closure (report-kit/requirements.txt)", cli):
        print("The closure is clean.")
        return 0
    print("The advisory audit found a problem; see above.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
