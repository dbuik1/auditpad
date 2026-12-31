#!/usr/bin/env python3
"""Focused smoke for the report redaction command, tools/redact_report.py.

The command turns a client's audit report into text that can be kept as a
writing example. What this pins, with invented text and a local stand-in
service on port 0:

- web addresses, bare domains, email addresses and telephone numbers are
  replaced by pattern, and criterion numbers and dates are left alone;
- the terms file is applied whole-word, without regard to case, longest
  first, and --no-ai makes no request at all;
- the model step sends only the pattern step's output, as a plain chat
  completion at temperature 0 with no tools; a returned string is applied
  only where it stands in the text, a string that is not there is
  dropped, and every character outside a replaced span is unchanged;
- by default the model is asked for plain lines and no response_format is
  sent; the list is still read through bullets, numbering, quotes, a code
  fence and a think block, a line with an unknown category is passed
  over, NONE means nothing, and a question mark marks a span unsure;
- the request to skip the thinking step is sent by default, dropped for
  the run when the service refuses it, and not sent with --thinking;
- one original gets one placeholder across chunks, and across two runs
  through the saved mapping;
- with --reply-format json_schema, a service that refuses response_format
  is asked again with json_object and then with no reply format, and a
  reply wrapped in a think block and a code fence is still read;
- --serve answers one self-contained page that names no outside address
  and never holds the key; the page and its endpoints answer only the
  browser that spent the one-time launch code the command printed, by its
  HttpOnly, SameSite=Strict cookie, and the browser is opened on a
  launcher file only this account can read; a request with another Host,
  another Origin, without that cookie or without the page's token is
  refused; the key goes only to the --base-url address the
  command started with, and a page that names another is refused; each
  Merge button's accessible name begins with its visible words; a paste
  is redacted end to end through the page's endpoints, keeps its placeholders in the next paste until a new
  mapping is started, sends nothing with the AI option off, and can be
  stopped; nothing is written to disk by any of that;
- several documents in one paste are told apart by a separator line, or
  by a title that recurs, and one document with repeated sub-headings is
  left whole; they are redacted as one job with one mapping, each with
  its own result; Save all writes them as numbered files under
  local/exemplars only, never replaces a file, and refuses a name that
  climbs out or holds a path separator; the mapping is never written;
- a refused test request stops the run before any document text is sent,
  and a timeout is retried once;
- nothing is written before the prompt is answered, under --dry-run, or
  outside local/, and the mapping file never leaves local/;
- a string on the keep list, from the terms file or --keep, is left as
  written by the model step and by the saved mapping and is reported as
  kept, while patterns still apply; answering e at the prompt names the
  terms file and writes nothing;
- plain http is refused for any host but a loopback one;
- the residual check fails the run when an original survives;
- the key is refused on the command line and never reaches the output;
- a .docx is read with its headings and tables, a Workbench export by its
  string fields, and standard input as text; the input is never modified;
- the command ships in no package and not on the public site.

The command is always run with --root pointing at a temporary directory,
so this smoke never reads or writes the checkout's own local/.

Run: python tests/python/smoke_redact_report.py
"""
import hashlib
import http.client
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT / "tools" / "redact_report.py"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

failures = []

# A failure's detail quotes the command's output, which carries arrows a
# piped Windows stream cannot encode.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(errors="backslashreplace")


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


# A synthetic value only: no real credential is ever written by a smoke.
SENTINEL_KEY = "smoke-redact-report-key-7c2e"
MODEL = "example/smoke-model"
ABSENT_SPAN = "Zebra Holdings"


def lines_reply(spans, decorated):
    """The spans as the plain list the command asks for by default.

    Decorated, the same list arrives the way a talkative model writes it:
    reasoning first, a sentence either side, a code fence, bullets,
    numbering, quotes and capitals. The think block and the two extra
    lines name words that do stand in the invented text, so reading any
    of them as an item would change the output.
    """
    lines = []
    for index, span in enumerate(spans):
        category, text = span["category"], span["text"]
        if not decorated:
            line = f"{category}: {text}"
        elif index % 4 == 0:
            line = f'- {category.upper()}: "{text}"'
        elif index % 4 == 1:
            line = f"{index + 1}. {category}: {text}"
        elif index % 4 == 2:
            line = f"* **{category}:** {text}"
        else:
            line = f"{category.capitalize()}:   '{text}'"
        if category == "page" and span["page_type"]:
            line += f" => {span['page_type']}"
        if span["confidence"] != "sure":
            line += " ?"
        lines.append(line)
    if not decorated:
        return "\n".join(lines)
    listed = "\n".join(lines)
    return (
        "<think>\nperson: keyboard\nThe names come first.\n</think>\n"
        f"Here are the names I found:\n\n```text\n{listed}\ntool: Firefox\nNote that focus matters here.\n```\n"
        "That is everything."
    )


class StubUpstream:
    """A local stand-in for an OpenAI-compatible service, on port 0.

    It answers the test request with OK and every other completion with
    the configured spans whose text stands in the message it was sent,
    plus one span that never does. The spans go out as plain lines, or as
    JSON when ``reply_style`` says so; ``raw_reply`` replaces the reply
    outright.
    """

    def __init__(self):
        self.requests = []
        self.reset()
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def _reply(self, status, payload):
                body = json.dumps(payload).encode("utf-8")
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except OSError:
                    # The command gave up waiting; that is the case under test.
                    pass

            def do_GET(self):
                stub.requests.append({"method": "GET", "path": self.path, "headers": dict(self.headers), "body": {}})
                if self.path == "/v1/models":
                    self._reply(200, {"data": [{"id": MODEL}, {"id": "example/other-model"}]})
                else:
                    self._reply(404, {"error": {"message": "no route"}})

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                stub.requests.append({"method": "POST", "path": self.path, "headers": dict(self.headers), "body": body})
                if self.path != "/v1/chat/completions":
                    self._reply(404, {"error": {"message": "no route"}})
                    return
                if stub.missing_model:
                    self._reply(404, {"error": {"message": f"The model does not exist for key {SENTINEL_KEY}.", "code": "model_not_found"}})
                    return
                if stub.refuse_thinking_switch and "chat_template_kwargs" in body:
                    self._reply(400, {"error": {"message": "chat_template_kwargs is not permitted", "code": "extra_forbidden"}})
                    return
                kind = (body.get("response_format") or {}).get("type")
                if kind in stub.refused_formats:
                    self._reply(400, {"error": {"message": "response_format is not supported", "code": "unsupported_parameter"}})
                    return
                messages = body.get("messages") or []
                if len(messages) == 1:
                    self._reply(200, {"choices": [{"message": {"content": "OK"}, "finish_reason": "stop"}]})
                    return
                if stub.stall_next_chunk:
                    delay, stub.stall_next_chunk = stub.stall_next_chunk, 0.0
                    time.sleep(delay)
                sent = messages[-1]["content"]
                spans = [span for span in stub.spans if span["text"] in sent and span["text"] not in stub.listed_already]
                stub.listed_already.update(span["text"] for span in spans if span["text"] in stub.list_once)
                spans.append({"text": ABSENT_SPAN, "category": "organisation", "confidence": "sure", "page_type": ""})
                if stub.raw_reply is not None:
                    content = stub.raw_reply
                elif stub.reply_style == "lines":
                    content = lines_reply(spans, stub.wrapped)
                else:
                    content = json.dumps({"spans": spans})
                    if stub.wrapped:
                        content = f"<think>Looking for names.</think>\nHere it is:\n```json\n{content}\n```"
                self._reply(200, {"choices": [{"message": {"content": content}, "finish_reason": "stop"}]})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}/v1"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def reset(self):
        self.requests.clear()
        self.spans = []
        # Spans the stand-in lists the first time it sees them and never again.
        self.list_once = set()
        self.listed_already = set()
        self.reply_style = "lines"
        self.raw_reply = None
        self.refused_formats = set()
        self.refuse_thinking_switch = False
        self.wrapped = False
        self.missing_model = False
        self.stall_next_chunk = 0.0

    def completions(self):
        return [request for request in self.requests if request["method"] == "POST"]

    def chunk_requests(self):
        return [request for request in self.completions() if len(request["body"].get("messages") or []) > 1]

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


def clean_env(**extra):
    env = {key: value for key, value in os.environ.items() if key != "FETTLE_AI_KEY"}
    # The summary carries arrows and en dashes; a piped stdout on Windows
    # otherwise encodes them in the ANSI code page, which is not UTF-8.
    env["PYTHONIOENCODING"] = "utf-8"
    env.update(extra)
    return env


all_output = []


def run_tool(root, *arguments, key=True, stdin=""):
    result = subprocess.run(
        [sys.executable, str(TOOL), *arguments, "--root", str(root)],
        cwd=str(root), env=clean_env(FETTLE_AI_KEY=SENTINEL_KEY) if key else clean_env(),
        input=stdin, capture_output=True, text=True, encoding="utf-8", timeout=120,
    )
    all_output.append(result.stdout + result.stderr)
    return result.returncode, result.stdout, result.stderr


def written_files(root):
    local = Path(root) / "local"
    return sorted(path.relative_to(root).as_posix() for path in local.rglob("*") if path.is_file()) if local.exists() else []


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def ai_arguments(stub):
    return ["--base-url", stub.base_url, "--model", MODEL]


W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def build_docx(path):
    """The smallest Word document that has a heading, a paragraph, a list item and a table."""

    def paragraph(text, style=None, listed=False):
        properties = ""
        if style:
            properties += f'<w:pStyle w:val="{style}"/>'
        if listed:
            properties += '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'
        properties = f"<w:pPr>{properties}</w:pPr>" if properties else ""
        # Two runs, as Word splits a sentence wherever its formatting changes.
        middle = len(text) // 2
        return (f"<w:p>{properties}<w:r><w:t xml:space=\"preserve\">{text[:middle]}</w:t></w:r>"
                f"<w:r><w:t xml:space=\"preserve\">{text[middle:]}</w:t></w:r></w:p>")

    def cell(text):
        return f"<w:tc>{paragraph(text)}</w:tc>"

    document = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="{W_NS}"><w:body>'
        + paragraph("Audit of the Fernbank portal", style="Heading1")
        + paragraph("Prepared for Fernbank Borough by Idris Calloway.")
        + paragraph("Findings", style="CustomSection")
        + paragraph("Write to help@fernbank.example.test for a copy.", listed=True)
        + "<w:tbl><w:tr>" + cell("Page") + cell("Result") + "</w:tr><w:tr>"
        + cell("Fernbank Borough home") + cell("Fails 2.4.7 Focus Visible") + "</w:tr></w:tbl>"
        + "<w:sectPr/></w:body></w:document>"
    )
    styles = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="{W_NS}">'
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="CustomSection"><w:name w:val="Section title"/><w:basedOn w:val="Heading2"/></w:style>'
        "</w:styles>"
    )
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("word/document.xml", document)
        archive.writestr("word/styles.xml", styles)


PATTERN_TEXT = (
    "# Audit summary\n"
    "\n"
    "The service at https://portal.example.test/apply?step=2 was tested on 03-12-2025.\n"
    "Staff pages sit on intranet.example.test/home, and www.example.test redirects there.\n"
    "Contact Tessa Marlow (tessa.marlow@example.test, 01632 960123) at NORTHGATE COUNCIL.\n"
    "Northgate Council's Bluebell form fails 1.4.3 Contrast (Minimum); see index.html.\n"
    "Ash tested it near Ashford, and the northgate team agreed.\n"
)
PATTERN_TERMS = (
    "# invented terms\n"
    "Northgate = Organisation\n"
    "Northgate Council = Organisation\n"
    "Tessa Marlow = Person\n"
    "Ash = person\n"
    "Bluebell\n"
)
PATTERN_EXPECTED = (
    "# Audit summary\n"
    "\n"
    "The service at [URL] was tested on 03-12-2025.\n"
    "Staff pages sit on [URL], and [URL] redirects there.\n"
    "Contact [Person 1] ([Email], [Phone]) at [Organisation].\n"
    "[Organisation]'s [Detail] form fails 1.4.3 Contrast (Minimum); see index.html.\n"
    "[Person 2] tested it near Ashford, and the [Organisation] team agreed.\n"
)

MODEL_PARAGRAPHS = [
    "Orchard Housing asked for an audit of MyOrchard. Priya Nair led the testing with NVDA and Firefox. "
    "The findings below cover the pages sampled and the barriers each one presents to keyboard users.",
    "The Rent statement page fails 2.4.7 Focus Visible. Devi Shah reported that the focus ring vanishes "
    "on the payment buttons, which leaves a keyboard user without any sign of where they are on the page.",
    "A follow-up was agreed at the Millbrook office. Priya Nair will retest the Rent statement page, "
    "and questions go to orchard-team@example.test before the next release of MyOrchard is published.",
]
MODEL_TEXT = "\r\n\r\n".join(MODEL_PARAGRAPHS) + "\r\n"
MODEL_SPANS = [
    {"text": "Orchard Housing", "category": "organisation", "confidence": "sure", "page_type": ""},
    {"text": "MyOrchard", "category": "product", "confidence": "sure", "page_type": ""},
    {"text": "Priya Nair", "category": "person", "confidence": "sure", "page_type": ""},
    {"text": "Rent statement", "category": "page", "confidence": "sure", "page_type": "Account Statement!"},
    {"text": "Devi Shah", "category": "person", "confidence": "unsure", "page_type": ""},
    {"text": "Millbrook", "category": "place", "confidence": "sure", "page_type": ""},
]
MODEL_REPLACEMENTS = [
    ("orchard-team@example.test", "[Email]"),
    ("Orchard Housing", "[Organisation]"),
    ("MyOrchard", "[Service]"),
    ("Priya Nair", "[Person 1]"),
    ("Rent statement", "[Page: account statement]"),
    ("Devi Shah", "[Person 2]"),
    ("Millbrook", "[Place 1]"),
]


MANY_DOCUMENTS = [
    "Accessibility statement for MyOrchard\n\nOrchard Housing runs this service. Priya Nair led the testing with NVDA "
    "and Firefox, and the findings cover keyboard use on every page sampled.\n",
    "Accessibility statement for the tenant portal\n\nPriya Nair retested the Rent statement page for Orchard Housing. "
    "Questions go to orchard-team@example.test before the next release of the portal is published.\n",
    "Accessibility statement for the repairs form\n\nDevi Shah found that MyOrchard hides the focus ring on the payment "
    "buttons, which leaves a keyboard user without any sign of where they are.\n",
]
MANY_REDACTED = [
    "Accessibility statement for [Service]\n\n[Organisation] runs this service. [Person 1] led the testing with NVDA "
    "and Firefox, and the findings cover keyboard use on every page sampled.\n",
    "Accessibility statement for the tenant portal\n\n[Person 1] retested the [Page: account statement] page for [Organisation]. "
    "Questions go to [Email] before the next release of the portal is published.\n",
    "Accessibility statement for the repairs form\n\n[Person 2] found that [Service] hides the focus ring on the payment "
    "buttons, which leaves a keyboard user without any sign of where they are.\n",
]


def expected_model_text(blank_pages=False):
    text = MODEL_TEXT
    for original, placeholder in MODEL_REPLACEMENTS:
        text = text.replace(original, "[Page]" if blank_pages and placeholder.startswith("[Page") else placeholder)
    return text


all_responses = []


MERGE_RENDER = r"""
const { JSDOM } = require('jsdom');
let html = '';
process.stdin.on('data', chunk => { html += chunk; });
process.stdin.on('end', () => {
  const documents = [1, 2, 3].map(number => ({ number, title: 'Statement ' + number, words: 10, line: number * 4, boundary: 'separator' }));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    beforeParse(window) {
      window.fetch = path => Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve(/documents/.test(path) ? { documents } : { models: [] })
      });
    }
  });
  const { window } = dom;
  const source = window.document.getElementById('source');
  source.value = 'A\n---\nB\n---\nC';
  source.dispatchEvent(new window.Event('input', { bubbles: true }));
  setTimeout(() => {
    // jsdom computes no accessible name: aria-label wins over the content,
    // which is the rule for a button with no aria-labelledby.
    const buttons = [...window.document.querySelectorAll('#documents-list button')].map(button => ({
      text: button.textContent.trim(),
      name: (button.getAttribute('aria-label') || button.textContent).trim()
    }));
    process.stdout.write(JSON.stringify(buttons));
    process.exit(0);
  }, 900);
});
"""


def rendered_merge_buttons(page_html):
    """The Merge buttons the page draws for three pasted documents, as shown text and accessible name."""
    done = subprocess.run(["node", "-e", MERGE_RENDER], input=page_html, capture_output=True, text=True,
                          cwd=str(ROOT), timeout=60)
    try:
        return json.loads(done.stdout)
    except ValueError:
        return [{"error": done.stderr[-400:]}]


class ServePage:
    """The command running with --serve, and a plain HTTP client for its page."""

    def __init__(self, root, *arguments, key=True, launch=True):
        self.lines = []
        self.token = ""
        self.cookie = ""
        self.launch_path = ""
        self.port = 0
        self.process = subprocess.Popen(
            [sys.executable, str(TOOL), "--serve", "--no-open", *arguments, "--root", str(root)],
            cwd=str(root), env=clean_env(FETTLE_AI_KEY=SENTINEL_KEY) if key else clean_env(),
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
            # Its own group on Windows, so the stop signal reaches the command and not this smoke.
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0,
        )
        threading.Thread(target=self._read, daemon=True).start()
        deadline = time.monotonic() + 30
        while not self.port and time.monotonic() < deadline and self.process.poll() is None:
            for line in list(self.lines):
                if line.startswith("Redaction page: "):
                    address = urlsplit(line.split(": ", 1)[1].strip())
                    if address.hostname == "127.0.0.1":
                        self.port = address.port or 0
                        self.launch_path = f"{address.path}?{address.query}"
            time.sleep(0.05)
        if launch and self.port:
            self.launch()

    def launch(self):
        """Spend the launch code as the browser would, and hold the cookie it sets."""
        status, _, text, header_text = self.request("GET", self.launch_path, token="", cookie="")
        set_cookie = re.search(r"^Set-Cookie: ([^\n]*)$", header_text, re.MULTILINE | re.IGNORECASE)
        self.cookie = set_cookie.group(1).split(";", 1)[0] if set_cookie else ""
        return status, text, header_text

    def _read(self):
        for line in self.process.stdout:
            self.lines.append(line)

    def request(self, method, path, body=None, token=None, host=None, cookie=None, origin=None):
        """Status, parsed JSON, body text and header text of one request."""
        headers = {}
        token = self.token if token is None else token
        cookie = self.cookie if cookie is None else cookie
        if token:
            headers["X-Auditpad-Token"] = token
        if cookie:
            headers["Cookie"] = cookie
        if origin:
            headers["Origin"] = origin
        if host:
            headers["Host"] = host
        payload = None
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        try:
            connection.request(method, path, body=payload, headers=headers)
            response = connection.getresponse()
            text = response.read().decode("utf-8")
            header_text = "\n".join(f"{name}: {value}" for name, value in response.getheaders())
        finally:
            connection.close()
        all_responses.append(header_text + "\n" + text)
        try:
            parsed = json.loads(text)
        except ValueError:
            parsed = {}
        return response.status, parsed if isinstance(parsed, dict) else {}, text, header_text

    def redact(self, **body):
        status, data, _, _ = self.request("POST", "/api/redact", body)
        return status, data

    def wait(self, job, until=lambda seen: seen.get("state") != "running", seconds=30):
        """Poll a job the way the page does, until it settles or reaches a step."""
        seen = {}
        deadline = time.monotonic() + seconds
        while job and time.monotonic() < deadline:
            seen = self.request("GET", f"/api/job/{job}")[1]
            if until(seen):
                break
            time.sleep(0.1)
        return seen

    def stop(self):
        """Interrupt the command as its terminal would; its exit code and all it printed."""
        try:
            self.process.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGINT)
            code = self.process.wait(timeout=20)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            self.process.kill()
            self.process.wait(timeout=20)
            code = None
        time.sleep(0.2)
        printed = "".join(self.lines)
        all_output.append(printed)
        return code, printed


import redact_report  # noqa: E402
import local_service  # noqa: E402


def summary_text(used_ai=False, **fields):
    """The lines the tool's summary formatter adds for these tally fields, blank lines left out."""
    plain = redact_report.summary_lines(redact_report.new_tally(), used_ai)
    return [line for line in redact_report.summary_lines(dict(redact_report.new_tally(), **fields), used_ai)
            if line and line not in plain]


def summary_section(out, heading):
    """The lines under one summary heading, up to the next blank line."""
    return out.split(heading, 1)[-1].split("\n\n", 1)[0] if heading in out else ""


UNSURE_HEADING = summary_text(True, unsure={"x": "y"})[0]
KEPT_HEADING = summary_text(kept={"x": "y"})[0]

print("The shared loopback rule")
check("the Host check and the plain-http address check are the shared ones",
      redact_report.host_header_is_loopback is local_service.host_header_is_loopback
      and redact_report.is_loopback_name is local_service.is_loopback_name
      and not hasattr(redact_report, "LOOPBACK_HOSTS"))
check("plain http to the IPv6 loopback is accepted, written as a URL writes it",
      redact_report.check_base_url("http://[::1]:8080/v1", "--base-url") is None)

upstream = StubUpstream()

with tempfile.TemporaryDirectory() as scratch:
    scratch = Path(scratch)

    print("Patterns and the terms file, without AI")
    root = scratch / "patterns"
    (root / "local").mkdir(parents=True)
    (root / "local" / "redaction-terms.txt").write_text(PATTERN_TERMS, encoding="utf-8")
    source = root / "report.md"
    source.write_bytes(PATTERN_TEXT.encode("utf-8"))
    source_digest = digest(source)

    code, out, err = run_tool(root, str(source), "--dry-run", "--no-ai")
    check("--dry-run exits cleanly", code == 0, out + err)
    check("--dry-run writes nothing", written_files(root) == ["local/redaction-terms.txt"], str(written_files(root)))
    check("the summary counts each category and lists each original beside its placeholder",
          summary_text(counts={"organisation": 3})[0] in out and summary_text(counts={"url": 3})[0] in out
          and summary_text(used={"Tessa Marlow": "[Person 1]"})[-1] in out, out)
    check("the diff shows the changed lines", "-Contact Tessa Marlow" in out and "+Contact [Person 1] ([Email], [Phone]) at [Organisation]." in out, out)

    code, out, err = run_tool(root, str(source), "--no-ai", stdin="")
    check("without an answer at the prompt nothing is written",
          code == 0 and written_files(root) == ["local/redaction-terms.txt"], out + err)
    code, out, err = run_tool(root, str(source), "--no-ai", stdin="n\n")
    check("answering no at the prompt writes nothing", code == 0 and written_files(root) == ["local/redaction-terms.txt"], out + err)

    upstream.reset()
    code, out, err = run_tool(root, str(source), "--no-ai", *ai_arguments(upstream), stdin="y\n")
    output = root / "local" / "exemplars" / "report.redacted.md"
    check("answering yes writes the redacted file under local/exemplars", code == 0 and output.is_file(), out + err)
    redacted = output.read_bytes().decode("utf-8") if output.is_file() else ""
    check("addresses, emails and telephone numbers are replaced by pattern, and terms whole-word without regard to case",
          redacted == PATTERN_EXPECTED, redacted)
    check("the longest term wins where two overlap", "[Organisation] Council" not in redacted and "[Organisation]'s" in redacted)
    check("a term is not replaced inside a longer word", "Ashford" in redacted)
    check("a criterion number, a date and a file name are left alone",
          "1.4.3 Contrast (Minimum)" in redacted and "03-12-2025" in redacted and "index.html" in redacted)
    check("--no-ai makes no request, even with a service named", upstream.requests == [], str(upstream.requests))
    check("the input file is unchanged", digest(source) == source_digest)
    mapping_path = root / "local" / "redaction-map.json"
    mapping = json.loads(mapping_path.read_text(encoding="utf-8")) if mapping_path.is_file() else {}
    originals = {entry["original"]: entry["placeholder"] for entry in mapping.get("entries", [])}
    check("the mapping file holds each original beside its placeholder",
          originals.get("Tessa Marlow") == "[Person 1]" and originals.get("tessa.marlow@example.test") == "[Email]"
          and originals.get("01632 960123") == "[Phone]", str(sorted(originals)))
    check("writing the mapping says it is the key to undoing the redaction",
          "local/redaction-map.json" in out and mapping.get("warning") == redact_report.MAP_WARNING, out)
    check("the residual check passes on a clean output", code == redact_report.EXIT_OK, out)

    print("The model step")
    root = scratch / "model"
    (root / "local").mkdir(parents=True)
    source = root / "client report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    upstream.reset()
    upstream.spans = MODEL_SPANS
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--chunk-chars", "320", "--yes")
    output = root / "local" / "exemplars" / "client report.redacted.md"
    check("the run with a model succeeds", code == 0 and output.is_file(), out + err)
    redacted = output.read_bytes().decode("utf-8") if output.is_file() else ""
    check("model spans are applied by exact match and every other character is unchanged, line endings included",
          redacted == expected_model_text(), repr(redacted))
    check("one original gets one placeholder in every chunk", redacted.count("[Person 1]") == 2 and "[Person 3]" not in redacted, redacted)
    check("the model's page type is tidied into the page placeholder", "[Page: account statement]" in redacted)
    check("a returned string that is not in the text is dropped",
          ABSENT_SPAN not in out and summary_text(True, dropped=3)[0] in out, out)
    check("the unsure span is flagged in the summary",
          summary_text(True, unsure={"Devi Shah": "[Person 2]"})[-1] in summary_section(out, UNSURE_HEADING), out)
    chunks = upstream.chunk_requests()
    completions = upstream.completions()
    check("the text is sent in several chunks split between paragraphs", len(chunks) == 3, str(len(chunks)))
    check("one test request is sent before any document text",
          len(completions) == 4 and len(completions[0]["body"]["messages"]) == 1
          and not any(name in json.dumps(completions[0]["body"]) for name in ("Orchard", "Priya")))
    check("each request is a plain chat completion at temperature 0 with no tools",
          all(request["path"] == "/v1/chat/completions" and request["body"].get("temperature") == 0
              and request["body"].get("model") == MODEL and request["body"].get("stream") is False
              and "tools" not in request["body"] and "tool_choice" not in request["body"] for request in completions))
    check("by default no reply format is sent: the model is asked for plain lines",
          bool(chunks) and not any("response_format" in request["body"] for request in completions)
          and "category: exact text" in chunks[0]["body"]["messages"][0]["content"])
    check("by default every request asks the model to answer without its thinking step",
          all(request["body"].get("chat_template_kwargs") == {"enable_thinking": False} for request in completions))
    check("the reply length limit is still sent with each chunk",
          all(request["body"].get("max_tokens") == redact_report.DEFAULT_MAX_TOKENS for request in chunks))
    sent_text = "".join(request["body"]["messages"][-1]["content"] for request in chunks)
    check("only the pattern step's output is sent: the email address never leaves the machine",
          "orchard-team@example.test" not in json.dumps([request["body"] for request in completions]) and "[Email]" in sent_text)
    check("the key travels in the Authorization header only",
          all(request["headers"].get("Authorization") == f"Bearer {SENTINEL_KEY}" for request in completions)
          and SENTINEL_KEY not in json.dumps([request["body"] for request in completions]))
    check("the run names the host and model the text goes to", "127.0.0.1" in err and MODEL in err, err)
    check("progress names each chunk by number out of the total",
          re.search(r"^\s*\S+ 1 \S+ 3\b", err, re.MULTILINE) and re.search(r"^\s*\S+ 3 \S+ 3\b", err, re.MULTILINE), err)
    check("progress and errors carry no document text", "Orchard" not in err and "Priya" not in err, err)

    print("A second file, through the saved mapping")
    second = root / "follow-up.md"
    second.write_text("Priya Nair and Devi Shah met Lowri Penhale about MyOrchard.\n", encoding="utf-8")
    terms = root / "terms.txt"
    terms.write_text("Lowri Penhale = Person\n", encoding="utf-8")
    upstream.reset()
    code, out, err = run_tool(root, str(second), "--no-ai", "--terms", str(terms), "--yes")
    output = root / "local" / "exemplars" / "follow-up.redacted.md"
    redacted = output.read_text(encoding="utf-8") if output.is_file() else ""
    check("a later file gets the same placeholders from the saved mapping, and a new person the next number",
          code == 0 and redacted == "[Person 1] and [Person 2] met [Person 3] about [Service].\n", redacted + out + err)
    check("the second run made no request", upstream.requests == [])

    code, out, err = run_tool(root, str(second), "--no-ai", "--terms", str(terms), "--fresh-map", "--name", "fresh", "--yes")
    output = root / "local" / "exemplars" / "fresh.redacted.md"
    redacted = output.read_text(encoding="utf-8") if output.is_file() else ""
    check("--fresh-map ignores the saved mapping",
          code == 0 and redacted == "Priya Nair and Devi Shah met [Person 1] about MyOrchard.\n", redacted + out + err)
    kept = [name for name in written_files(root) if ".previous." in name]
    check("the mapping --fresh-map replaces is kept under another name",
          len(kept) == 1 and "Priya Nair" in (root / kept[0]).read_text(encoding="utf-8") and Path(kept[0]).name in out,
          str(written_files(root)) + out)

    print("The keep list")
    root = scratch / "keep"
    (root / "local").mkdir(parents=True)
    (root / "local" / "redaction-terms.txt").write_text("Rent statement = keep\n", encoding="utf-8")
    source = root / "report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    upstream.reset()
    upstream.spans = MODEL_SPANS
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--keep", "millbrook", "--yes")
    output = root / "local" / "exemplars" / "report.redacted.md"
    kept_expected = MODEL_TEXT
    for original, placeholder in MODEL_REPLACEMENTS:
        if original not in ("Rent statement", "Millbrook"):
            kept_expected = kept_expected.replace(original, placeholder)
    check("a model span on the keep list, from the terms file or --keep, is left untouched",
          code == 0 and output.is_file() and output.read_bytes().decode("utf-8") == kept_expected, out + err)
    kept_section = summary_section(out, KEPT_HEADING)
    check("the summary reports what was kept", "Rent statement" in kept_section and "Millbrook" in kept_section, out)
    check("a kept string does not fail the residual check", code == redact_report.EXIT_OK, out)
    kept_map = json.loads((root / "local" / "redaction-map.json").read_text(encoding="utf-8"))
    check("a kept string gets no mapping entry",
          not any(entry["original"] in ("Rent statement", "Millbrook") for entry in kept_map["entries"]))

    second = root / "later.txt"
    second.write_text("Priya Nair wrote to MyOrchard users at later@example.test.\n", encoding="utf-8")
    code, out, err = run_tool(root, str(second), "--no-ai", "--keep", "MyOrchard", "--yes")
    output = root / "local" / "exemplars" / "later.redacted.md"
    redacted = output.read_text(encoding="utf-8") if output.is_file() else ""
    check("a saved-mapping original on the keep list is not re-applied, and patterns still apply",
          code == 0 and redacted == "[Person 1] wrote to MyOrchard users at [Email].\n", redacted + out + err)
    check("the kept mapping original is reported and passes the residual check",
          "MyOrchard" in summary_section(out, KEPT_HEADING) and code == redact_report.EXIT_OK, out)

    before = written_files(root)
    third = root / "third.txt"
    third.write_text("Priya Nair signed it off.\n", encoding="utf-8")
    code, out, err = run_tool(root, str(third), "--no-ai", stdin="e\n")
    check("answering e at the prompt names the terms file and the keep line, and writes nothing",
          code == 0 and "local/redaction-terms.txt" in out and "= keep" in out and "--keep" in out
          and written_files(root) == before, out + err)

    print("Page placeholders without a type")
    root = scratch / "blank"
    root.mkdir()
    source = root / "report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    upstream.reset()
    upstream.spans = MODEL_SPANS
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--blank-pages", "--yes")
    output = root / "local" / "exemplars" / "report.redacted.md"
    check("--blank-pages writes [Page] with no type",
          code == 0 and output.is_file() and output.read_bytes().decode("utf-8") == expected_model_text(blank_pages=True), out + err)
    check("a text within the chunk size goes in one request", len(upstream.chunk_requests()) == 1)

    print("A plain-lines reply with decoration round the list")
    root = scratch / "decorated"
    root.mkdir()
    source = root / "report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    upstream.reset()
    upstream.spans = MODEL_SPANS
    upstream.wrapped = True
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--chunk-chars", "320", "--yes")
    output = root / "local" / "exemplars" / "report.redacted.md"
    redacted = output.read_bytes().decode("utf-8") if output.is_file() else ""
    check("a list with a think block, sentences, a code fence, bullets, numbering, quotes and capitals round it is still read, "
          "and every other character is unchanged", code == 0 and redacted == expected_model_text(), repr(redacted) + err)
    check("a line with an unknown category, and a line inside the think block, are passed over",
          "Firefox" in redacted and "keyboard users" in redacted and "keyboard user " in redacted, redacted)
    unsure_section = summary_section(out, UNSURE_HEADING)
    check("a trailing question mark marks the span unsure, and the page type after the arrow is tidied",
          summary_text(True, unsure={"Devi Shah": "[Person 2]"})[-1] in unsure_section and "Priya Nair" not in unsure_section
          and "[Page: account statement]" in redacted, out)

    spans, understood = redact_report.spans_from_lines(lines_reply(MODEL_SPANS, True))
    check("each line yields its text, category, unsure marker and page type",
          understood and [(span["text"], span["category"], span["unsure"], span["page_type"]) for span in spans] == [
              ("Orchard Housing", "organisation", False, ""), ("MyOrchard", "service", False, ""),
              ("Priya Nair", "person", False, ""), ("Rent statement", "page", False, "Account Statement!"),
              ("Devi Shah", "person", True, ""), ("Millbrook", "place", False, "")], str(spans))
    check("NONE, in any case and with a bullet, is read as nothing to replace",
          redact_report.spans_from_lines("NONE") == ([], True) and redact_report.spans_from_lines("- none.\n") == ([], True))
    check("a reply with no item and no NONE is reported as unread rather than as nothing found",
          redact_report.spans_from_lines("I am not able to help with that.") == ([], False)
          and redact_report.spans_from_lines("") == ([], False))

    print("A reply of NONE, and a reply that is not a list")
    root = scratch / "none"
    root.mkdir()
    source = root / "report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    pattern_only = MODEL_TEXT.replace("orchard-team@example.test", "[Email]")
    upstream.reset()
    upstream.raw_reply = "NONE"
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--yes")
    output = root / "local" / "exemplars" / "report.redacted.md"
    check("a reply of NONE replaces nothing beyond the pattern step",
          code == 0 and output.is_file() and output.read_bytes().decode("utf-8") == pattern_only and "held no list" not in out, out + err)
    upstream.reset()
    upstream.raw_reply = "I am not able to help with that."
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--name", "unread", "--yes")
    output = root / "local" / "exemplars" / "unread.redacted.md"
    check("a reply that is not a list completes the run and is counted in the summary",
          code == 0 and output.is_file() and output.read_bytes().decode("utf-8") == pattern_only and summary_text(True, unread=1)[0] in out, out + err)

    print("The request to skip the thinking step")
    root = scratch / "thinking"
    root.mkdir()
    source = root / "report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    upstream.reset()
    upstream.spans = MODEL_SPANS
    upstream.refuse_thinking_switch = True
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--chunk-chars", "320", "--yes")
    output = root / "local" / "exemplars" / "report.redacted.md"
    carried = ["chat_template_kwargs" in request["body"] for request in upstream.completions()]
    check("a service that refuses the thinking switch is asked once more without it, and the rest of the run leaves it out",
          carried == [True, False, False, False, False], str(carried))
    check("the run completes after that refusal",
          code == 0 and output.is_file() and output.read_bytes().decode("utf-8") == expected_model_text(), out + err)
    upstream.reset()
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--thinking", "--dry-run")
    check("--thinking sends no thinking switch",
          code == 0 and upstream.completions() and not any("chat_template_kwargs" in request["body"] for request in upstream.completions()),
          out + err)
    upstream.reset()
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--no-thinking", "--dry-run")
    check("--no-thinking is still accepted and sends the switch",
          code == 0 and upstream.completions() and all("chat_template_kwargs" in request["body"] for request in upstream.completions()),
          out + err)

    print("A service that refuses response_format")
    root = scratch / "ladder"
    root.mkdir()
    source = root / "report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    upstream.reset()
    upstream.spans = MODEL_SPANS
    upstream.reply_style = "json"
    upstream.refused_formats = {"json_schema", "json_object"}
    upstream.wrapped = True
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--chunk-chars", "320", "--reply-format", "json_schema", "--yes")
    output = root / "local" / "exemplars" / "report.redacted.md"
    kinds = [(request["body"].get("response_format") or {}).get("type") for request in upstream.chunk_requests()]
    first = upstream.chunk_requests()[0]["body"] if upstream.chunk_requests() else {}
    check("--reply-format json_schema asks for a strict schema first",
          first.get("response_format", {}).get("type") == "json_schema"
          and first["response_format"]["json_schema"].get("strict") is True
          and '"spans"' in first["messages"][0]["content"])
    check("a refused reply format steps down to json_object, then to none, and later chunks keep the accepted one",
          kinds == ["json_schema", "json_object", None, None, None], str(kinds))
    check("a reply wrapped in a think block and a code fence is still read",
          code == 0 and output.is_file() and output.read_bytes().decode("utf-8") == expected_model_text(), out + err)

    print("A model the service does not have")
    root = scratch / "missing"
    root.mkdir()
    source = root / "report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    upstream.reset()
    upstream.missing_model = True
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--yes")
    check("a 404 to the test request stops the run and prints what the service said",
          code != 0 and "404" in err and "The model does not exist" in err, err)
    check("the key in a service message is not printed", SENTINEL_KEY not in err and "[key]" in err, err)
    check("no document text was sent and nothing was written", len(upstream.completions()) == 1 and written_files(root) == [], str(written_files(root)))

    print("A slow answer")
    root = scratch / "slow"
    root.mkdir()
    source = root / "report.txt"
    source.write_bytes(MODEL_TEXT.encode("utf-8"))
    upstream.reset()
    upstream.spans = MODEL_SPANS
    upstream.stall_next_chunk = 3.0
    code, out, err = run_tool(root, str(source), *ai_arguments(upstream), "--timeout", "1", "--yes")
    check("a timeout is retried once and the run completes",
          code == 0 and len(upstream.chunk_requests()) == 2, out + err)

    print("Model listing and missing settings")
    upstream.reset()
    code, out, err = run_tool(scratch, "--list-models", "--base-url", upstream.base_url)
    check("--list-models lists the ids the key can reach",
          code == 0 and MODEL in out and "example/other-model" in out and upstream.requests[0]["path"] == "/v1/models", out + err)
    upstream.reset()
    code, out, err = run_tool(scratch, "--list-models", "--base-url", f"http://localhost:{upstream.port}/v1")
    check("plain http to a loopback name is allowed", code == 0 and MODEL in out, out + err)
    for refused_address in ("http://ai.example.test/v1", "http://models.example.test:8080/v1"):
        code, out, err = run_tool(scratch / "missing", str(source), "--base-url", refused_address, "--model", MODEL, "--yes")
        check(f"plain http to {urlsplit(refused_address).hostname} is refused with the remedy, and nothing is written",
              code != 0 and "https" in err and "127.0.0.1" in err and written_files(scratch / "missing") == [], err)
    code, out, err = run_tool(scratch, "--list-models", "--base-url", "http://ai.example.test/v1")
    check("plain http to another machine is refused for the model list too", code != 0 and "127.0.0.1" in err, err)
    code, out, err = run_tool(scratch / "missing", str(source), "--yes")
    check("without --no-ai the service address and model are required", code != 0 and "--base-url" in err, err)
    upstream.reset()
    code, out, err = run_tool(scratch / "missing", str(source), *ai_arguments(upstream), "--yes", key=False)
    check("without a key the run stops and names FETTLE_AI_KEY", code != 0 and "FETTLE_AI_KEY" in err and upstream.requests == [], err)
    code, out, err = run_tool(scratch / "missing", str(source), "--no-ai", "--api-key", SENTINEL_KEY, "--yes")
    check("a key on the command line is refused", code != 0 and "FETTLE_AI_KEY" in err and written_files(scratch / "missing") == [], err)

    print("Writing only under local/")
    root = scratch / "bounds"
    root.mkdir()
    source = root / "report.txt"
    source.write_text("Contact the team on 01632 960456.\n", encoding="utf-8")
    outside = scratch / "outside"
    outside.mkdir()
    refusals = {
        "--out-dir outside local/": ["--out-dir", str(outside)],
        "--out-dir climbing out of local/": ["--out-dir", str(root / "local" / ".." / "elsewhere")],
        "--map outside local/": ["--map", str(outside / "map.json")],
        "--diff-file outside local/": ["--diff-file", str(outside / "diff.md")],
    }
    for label, arguments in refusals.items():
        code, out, err = run_tool(root, str(source), "--no-ai", "--yes", *arguments)
        check(f"{label} is refused and nothing is written",
              code != 0 and arguments[0] in err and written_files(root) == [] and list(outside.iterdir()) == []
              and not (root / "elsewhere").exists(), out + err)
    code, out, err = run_tool(root, str(source), "--no-ai", "--yes", "--out-dir", str(root / "local" / "exemplars" / "client-a"),
                              "--map", str(root / "local" / "client-a-map.json"), "--diff-file", str(root / "local" / "review" / "diff.html"))
    check("an output directory, mapping and diff file inside local/ are accepted",
          code == 0 and written_files(root) == ["local/client-a-map.json", "local/exemplars/client-a/report.redacted.md", "local/review/diff.html"],
          str(written_files(root)) + err)
    check("with --diff-file the diff goes to the file, not to the output",
          "+Contact the team on [Phone]." not in out and "[Phone]" in (root / "local" / "review" / "diff.html").read_text(encoding="utf-8"), out)
    code, out, err = run_tool(root, str(source), "--no-ai", "--dry-run", "--diff-file", str(root / "local" / "review" / "other.md"))
    check("--dry-run refuses --diff-file rather than write it", code != 0 and not (root / "local" / "review" / "other.md").exists(), err)

    print("The residual check")
    root = scratch / "residue"
    (root / "local").mkdir(parents=True)
    (root / "local" / "redaction-terms.txt").write_text("Northgate = Organisation\n", encoding="utf-8")
    source = root / "report.txt"
    source.write_text("Northgate runs the site.\nAll Northgates staff use it.\n", encoding="utf-8")
    code, out, err = run_tool(root, str(source), "--no-ai", "--yes")
    check("the residual check fails the run when an original survives in the output",
          code == redact_report.EXIT_RESIDUE and "line 2" in err and "Residual check passed" not in out, out + err)
    check("the failure names the placeholder, not the surviving text", "[Organisation]" in err and "Northgates" not in err, err)

    print("Word, Workbench export and standard input")
    root = scratch / "formats"
    (root / "local").mkdir(parents=True)
    (root / "local" / "redaction-terms.txt").write_text(
        "Fernbank Borough = Organisation\nFernbank = Service\nIdris Calloway = Person\n", encoding="utf-8")
    document = root / "report.docx"
    build_docx(document)
    document_digest = digest(document)
    code, out, err = run_tool(root, str(document), "--no-ai", "--yes")
    output = root / "local" / "exemplars" / "report.redacted.md"
    redacted = output.read_text(encoding="utf-8") if output.is_file() else ""
    check("a .docx is read in order with heading levels, list items and table cells, and redacted", redacted == (
        "# Audit of the [Service] portal\n\n"
        "Prepared for [Organisation] by [Person 1].\n\n"
        "## Findings\n\n"
        "- Write to [Email] for a copy.\n\n"
        "| Page | Result |\n| --- | --- |\n| [Organisation] home | Fails 2.4.7 Focus Visible |\n"
    ), redacted + out + err)
    check("the .docx is unchanged", digest(document) == document_digest)

    export = root / "export.json"
    export.write_text(json.dumps({
        "projectDetails": {"client": "Fernbank Borough", "site": "https://www.fernbank.example.test/"},
        "findings": [{"description": "Idris Calloway found the menu unreachable.", "count": 2, "image": "data:image/png;base64,AAAA"}],
    }), encoding="utf-8")
    code, out, err = run_tool(root, str(export), "--no-ai", "--yes")
    output = root / "local" / "exemplars" / "export.redacted.md"
    redacted = output.read_text(encoding="utf-8") if output.is_file() else ""
    check("a Workbench export is read by its string fields, without embedded images", redacted == (
        "## projectDetails / client\n\n[Organisation]\n\n"
        "## projectDetails / site\n\n[URL]\n\n"
        "## findings[0] / description\n\n[Person 1] found the menu unreachable.\n"
    ), redacted + out + err)

    code, out, err = run_tool(root, "-", "--no-ai", stdin="Idris Calloway signed it off.\n")
    check("standard input needs --yes or --dry-run", code != 0 and "--yes" in err, err)
    code, out, err = run_tool(root, "-", "--no-ai", "--yes", "--name", "pasted", stdin="Idris Calloway signed it off.\n")
    output = root / "local" / "exemplars" / "pasted.redacted.md"
    check("standard input is read as text",
          code == 0 and output.is_file() and output.read_text(encoding="utf-8") == "[Person 1] signed it off.\n", out + err)

    print("Opening the page once")
    root = scratch / "serve-launch"
    root.mkdir()
    upstream.reset()
    page = ServePage(root, "--base-url", upstream.base_url, "--model", MODEL, launch=False)
    printed_address = urlsplit(next((line.split(": ", 1)[1].strip() for line in page.lines if line.startswith("Redaction page: ")), ""))
    code = (parse_qs(printed_address.query).get("launch") or [""])[0]
    check("the printed address carries a launch code", len(code) >= 32, printed_address.geturl())
    status, _, text, _ = page.request("GET", "/", token="", cookie="")
    check("the page is refused without the launch code, and says to open the whole printed address",
          status == 403 and redact_report.PAGE_NEEDS_LAUNCH.strip() in text and "token" not in text, f"{status} {text}")
    status, _, text, headers = page.request("GET", "/?launch=not-the-code", token="", cookie="")
    check("a wrong launch code is refused and sets no cookie",
          status == 403 and "set-cookie" not in headers.lower(), f"{status} {headers}")
    status, text, headers = page.launch()
    cookie_line = next((line for line in headers.splitlines() if line.lower().startswith("set-cookie:")), "")
    check("the launch code sets an HttpOnly, SameSite=Strict cookie for this port and opens the page at /",
          status == 200 and page.cookie.startswith(f"fettle-redact-{page.port}=") and "HttpOnly" in cookie_line
          and "SameSite=Strict" in cookie_line and "Path=/" in cookie_line and 'location.replace("/")' in text, f"{status} {headers}")
    check("the launch answer holds no token and no settings", "tokenHeader" not in text and '"token"' not in text, text)
    status, _, text, headers = page.request("GET", page.launch_path, token="", cookie="")
    check("the launch code works once: a second use is refused, sets no cookie and says to start the command again",
          status == 403 and "set-cookie" not in headers.lower() and redact_report.PAGE_REFUSED.strip() in text and "tokenHeader" not in text,
          f"{status} {text}")
    status, _, text, _ = page.request("GET", "/", token="")
    launched = re.search(r'<script type="application/json" id="config">(.*?)</script>', text, re.DOTALL)
    page.token = (json.loads(launched.group(1)) if launched else {}).get("token", "")
    check("the browser holding the cookie gets the page with its token", status == 200 and bool(page.token), str(status))
    refused = [
        page.request("POST", "/api/documents", {"text": "One."}, cookie="")[0],
        page.request("POST", "/api/documents", {"text": "One."}, cookie=page.cookie.split("=", 1)[0] + "=not-the-value")[0],
        page.request("POST", "/api/documents", {"text": "One."}, origin=f"http://127.0.0.1:{page.port + 1}")[0],
        page.request("GET", "/", token="", origin="http://attacker.example.test")[0],
    ]
    check("the token alone is not enough: a request without the cookie, with another value or from another origin is refused",
          refused == [403, 403, 403, 403], str(refused))
    accepted = page.request("POST", "/api/documents", {"text": "One."}, origin=f"http://127.0.0.1:{page.port}")[0]
    check("a request from the page's own origin with the cookie and the token is answered", accepted == 200, str(accepted))
    code_printed, printed = page.stop()
    check("the terminal never prints the session value", page.cookie.split("=", 1)[1] not in printed, printed)

    print("The launcher file")
    session = local_service.LaunchSession("smoke")
    launcher = session.write_launcher(4321, "Smoke & page")
    written = launcher.read_text(encoding="utf-8")
    check("the launcher file opens the launch address and escapes the title",
          f"http://127.0.0.1:4321/?launch={session.code}" in written and "Smoke &amp; page" in written, written)
    if os.name != "nt":
        check("the launcher file and its folder are readable by this account only",
              (launcher.stat().st_mode & 0o777) == 0o600 and (launcher.parent.stat().st_mode & 0o777) == 0o700,
              f"{oct(launcher.stat().st_mode)} {oct(launcher.parent.stat().st_mode)}")
    check("spending the code removes the launcher file and its folder",
          session.exchange(session.code) and not launcher.exists() and not launcher.parent.exists())
    check("a spent code is not accepted again", not session.exchange(session.code))
    check("a Cookie header is read pair by pair, past a cookie another tool set",
          session.admits(f'other="a b"; {session.cookie_name}={session.value}') and not session.admits(f"{session.cookie_name}=x"))
    check("an Origin header must name the page's own address",
          local_service.origin_is_own(None, "127.0.0.1:80") and local_service.origin_is_own("http://127.0.0.1:80", "127.0.0.1:80")
          and not local_service.origin_is_own("http://127.0.0.1:81", "127.0.0.1:80") and not local_service.origin_is_own("null", "127.0.0.1:80"))

    print("The paste-in page")
    root = scratch / "serve"
    root.mkdir()
    upstream.reset()
    page = ServePage(root, "--base-url", upstream.base_url, "--model", MODEL, "--chunk-chars", "320")
    check("--serve prints a loopback address for the page", page.port > 0, "".join(page.lines))
    status, _, page_text, page_headers = page.request("GET", "/", token="")
    settings = re.search(r'<script type="application/json" id="config">(.*?)</script>', page_text, re.DOTALL)
    config = json.loads(settings.group(1)) if settings else {}
    page.token = config.get("token", "")
    # Read from the page's source: without a browser, the labels a person
    # would see are the only sign that each control the page needs is there.
    wanted = ("Text to redact", "Names to always replace", "Names to keep as written", "Service address",
              "Use the AI model to find names", ">Redact<", ">Stop<", "Copy redacted text", ">Replaced<",
              ">Kept as written<", "Start a new mapping", "Nothing is saved unless you select Save all", "still in the text",
              "Add another document", "Split before line containing", "Save all to local/exemplars")
    check("the page is served with its controls, its reminder and the note that nothing is saved",
          status == 200 and not [label for label in wanted if label not in page_text],
          str([label for label in wanted if label not in page_text]))
    # Read from the page's source: whether a browser would fetch anything
    # from another address cannot be watched from here.
    elsewhere = re.findall(r"(?:https?:|ftp:)?//[\w\[]", page_text.replace(upstream.base_url, ""))
    check("the page names no outside address and pulls in no outside resource",
          not elsewhere and not re.search(r"<(?:link|img|iframe|object|embed)\b|\ssrc=|@import|url\(", page_text), str(elsewhere))
    check("the page is prefilled with the service address and the model, and never holds the key",
          config.get("baseUrl") == upstream.base_url and config.get("model") == MODEL and config.get("keyPresent") is True
          and SENTINEL_KEY not in page_text and SENTINEL_KEY not in page_headers)
    check("the page may call only the address it came from, and no other site is given leave to read it",
          "connect-src 'self'" in page_headers and "default-src 'none'" in page_headers
          and "access-control" not in page_headers.lower(), page_headers)
    check("serving the page asks the service for nothing", upstream.requests == [], str(upstream.requests))
    merge_buttons = rendered_merge_buttons(page_text)
    check("each Merge button is drawn, and its accessible name begins with the words it shows",
          len(merge_buttons) == 2 and all(button["text"] and button["name"].startswith(button["text"])
                                          for button in merge_buttons), str(merge_buttons))

    print("Requests that did not come from the page")
    paste = {"text": MODEL_TEXT, "always": "", "keep": "Millbrook", "use_ai": True, "base_url": upstream.base_url, "model": MODEL}
    models_path = "/api/models?address=" + quote(upstream.base_url, safe="")
    status = page.request("GET", "/", token="", host="rebound.example.test")[0]
    check("the page is refused under a Host that is not this computer", status == 403, str(status))
    status = page.request("POST", "/api/redact", paste, host=f"rebound.example.test:{page.port}")[0]
    check("a redaction is refused under a Host that is not this computer, even with the token", status == 403, str(status))
    status = page.request("GET", "/", token="", host=f"localhost:{page.port}")[0]
    check("the page answers under the localhost name", status == 200, str(status))
    refused = [
        page.request("POST", "/api/redact", paste, token="")[0],
        page.request("POST", "/api/redact", paste, token="not-the-token")[0],
        page.request("POST", "/api/mapping/reset", {}, token="")[0],
        page.request("GET", models_path, token="")[0],
    ]
    check("a request without the page's token, or with another, is refused", refused == [403, 403, 403, 403], str(refused))
    check("no refused request reached the service", upstream.requests == [], str(upstream.requests))

    print("The model list for the page")
    status, data, _, _ = page.request("GET", models_path)
    check("the models endpoint lists what the service offers",
          status == 200 and data.get("models") == sorted([MODEL, "example/other-model"])
          and upstream.requests and upstream.requests[0]["path"] == "/v1/models"
          and upstream.requests[0]["headers"].get("Authorization") == f"Bearer {SENTINEL_KEY}", str(data))
    upstream.reset()
    status, data, _, _ = page.request("GET", "/api/models?address=" + quote("http://ai.example.test/v1", safe=""))
    check("the models endpoint refuses plain http to another machine, with the remedy",
          status == 400 and "https" in data.get("error", "") and "127.0.0.1" in data.get("error", "") and upstream.requests == [], str(data))

    print("A paste, end to end")
    upstream.reset()
    upstream.spans = MODEL_SPANS
    status, data = page.redact(**paste)
    final = page.wait(data.get("job"))
    result = final.get("result") or {}
    check("a paste is redacted through the page's endpoints, and wording outside the replaced spans is unchanged",
          status == 200 and final.get("state") == "done"
          and result.get("text") == expected_model_text().replace("[Place 1]", "Millbrook"), repr(final)[:600])
    check("the job reports which section of how many it reached", (final.get("section"), final.get("total")) == (3, 3), repr(final)[:200])
    check("a paste that is one document gives one result",
          [document.get("text") for document in result.get("documents", [])] == [result.get("text")], repr(result.get("documents"))[:300])
    listed = {item["original"]: item for item in result.get("replaced", [])}
    check("the result lists each original beside its placeholder and category, with the unsure one marked",
          listed.get("Priya Nair", {}).get("placeholder") == "[Person 1]" and listed.get("Priya Nair", {}).get("category") == "Person"
          and listed.get("Priya Nair", {}).get("unsure") is False and listed.get("Devi Shah", {}).get("unsure") is True
          and listed.get("Rent statement", {}).get("placeholder") == "[Page: account statement]", str(listed))
    check("the result lists what was kept as written",
          [item["original"] for item in result.get("kept", [])] == ["Millbrook"] and "Millbrook" not in listed, str(result.get("kept")))
    sent = json.dumps([request["body"] for request in upstream.completions()])
    check("the page's server sends the service the pattern step's output in sections, with the key in the header only",
          len(upstream.chunk_requests()) == 3 and "orchard-team@example.test" not in sent and SENTINEL_KEY not in sent
          and all(request["headers"].get("Authorization") == f"Bearer {SENTINEL_KEY}" for request in upstream.completions()))

    print("A second paste, with the AI option off")
    upstream.reset()
    later = {"text": "Priya Nair met Lowri Penhale.\n", "always": "Lowri Penhale = Person", "keep": "", "use_ai": False,
             "base_url": upstream.base_url, "model": MODEL}
    status, data = page.redact(**later)
    final = page.wait(data.get("job"))
    check("a later paste gets the same placeholders from the mapping held in memory",
          final.get("state") == "done" and (final.get("result") or {}).get("text") == "[Person 1] met [Person 3].\n", repr(final)[:400])
    check("with the AI option off nothing is sent to the service", upstream.requests == [], str(upstream.requests))

    status, data, _, _ = page.request("POST", "/api/mapping/reset", {})
    again = page.redact(**later)[1]
    final = page.wait(again.get("job"))
    check("starting a new mapping forgets the earlier names",
          status == 200 and (final.get("result") or {}).get("text") == "Priya Nair met [Person 1].\n", repr(final)[:400])

    print("Stop")
    upstream.reset()
    upstream.spans = MODEL_SPANS
    upstream.stall_next_chunk = 8.0
    status, data = page.redact(**paste)
    job = data.get("job")
    waiting = page.wait(job, until=lambda seen: seen.get("step") == "section" or seen.get("state") != "running")
    check("while a redaction runs, a second one is refused", page.redact(**later)[0] == 409)
    check("while a redaction runs, the mapping cannot be reset", page.request("POST", "/api/mapping/reset", {})[0] == 409)
    pressed = time.monotonic()
    status, data, _, _ = page.request("POST", f"/api/job/{job}/stop", {})
    final = page.wait(job)
    check("Stop ends a redaction that is waiting for the model, without a result",
          waiting.get("step") == "section" and status == 200 and final.get("state") == "stopped" and "result" not in final
          and time.monotonic() - pressed < 4, repr(final)[:300])
    after = page.redact(text="Devi Shah met Lowri Penhale.\n", always="", keep="", use_ai=False, base_url="", model="")[1]
    final = page.wait(after.get("job"))
    check("a stopped redaction leaves the mapping as it was",
          (final.get("result") or {}).get("text") == "Devi Shah met [Person 1].\n", repr(final)[:400])

    print("Failures, in the page's words")
    upstream.reset()
    upstream.missing_model = True
    status, data = page.redact(**paste)
    final = page.wait(data.get("job"))
    check("a refusal from the service is shown with its status and what the service said, key masked",
          final.get("state") == "failed" and "404" in final.get("error", "") and "The model does not exist" in final.get("error", "")
          and "[key]" in final.get("error", ""), repr(final))
    upstream.reset()
    status, data = page.redact(**dict(paste, base_url="http://ai.example.test/v1"))
    check("plain http to another machine is refused for an address typed into the page, and nothing is sent",
          status == 400 and "https" in data.get("error", "") and "127.0.0.1" in data.get("error", "") and upstream.requests == [], str(data))
    for foreign in ("https://elsewhere.example.test/v1", f"http://localhost:{upstream.port}/v2"):
        upstream.reset()
        status, data = page.redact(**dict(paste, base_url=foreign))
        check(f"a redaction naming {foreign.split('//')[1]} instead of the start-up address is refused, and nothing is sent",
              status == 400 and "--base-url" in data.get("error", "") and upstream.requests == [], str(data))
        status, data, _, _ = page.request("GET", "/api/models?address=" + quote(foreign, safe=""))
        check(f"the model list for {foreign.split('//')[1]} is refused the same way",
              status == 400 and "--base-url" in data.get("error", "") and upstream.requests == [], str(data))

    class StartedWithout:
        options = type("Options", (), {"base_url": None})()

    try:
        redact_report.service_address(StartedWithout(), upstream.base_url)
        unstarted = ""
    except redact_report.RedactionError as error:
        unstarted = str(error)
    check("without --base-url at start-up, no address from the page is used, and the remedy names --base-url",
          "--base-url" in unstarted, unstarted)
    upstream.reset()
    status, data = page.redact(**dict(paste, text="  \n"))
    check("an empty paste is refused with a message", status == 400 and bool(data.get("error")), str(data))

    code, printed = page.stop()
    check("stopping the command from its terminal ends it cleanly", code == 0, f"{code}\n{printed}")
    check("the terminal shows the method and path of each request, and no document text",
          "POST /api/redact" in printed and not any(word in printed for word in ("Orchard", "Priya", "Lowri", "Millbrook", "Devi")), printed)
    check("the page's server wrote nothing to disk", list(root.rglob("*")) == [], str(list(root.rglob("*"))))

    print("The page without a key")
    root = scratch / "serve-no-key"
    root.mkdir()
    upstream.reset()
    page = ServePage(root, "--base-url", upstream.base_url, "--model", MODEL, key=False)
    status, _, page_text, _ = page.request("GET", "/", token="")
    settings = re.search(r'<script type="application/json" id="config">(.*?)</script>', page_text, re.DOTALL)
    config = json.loads(settings.group(1)) if settings else {}
    page.token = config.get("token", "")
    check("without a key the page says so, names the variable and how to set it",
          config.get("keyPresent") is False and config.get("keyRemedy") == redact_report.KEY_REMEDY,
          str(config))
    status, data = page.redact(**paste)
    check("without a key a redaction with the AI option on is refused with the remedy, and nothing is sent",
          status == 400 and data.get("error") == redact_report.KEY_REMEDY and upstream.requests == [], str(data))
    status, data = page.redact(text="Call 01632 960456.\n", always="", keep="", use_ai=False, base_url="", model="")
    final = page.wait(data.get("job"))
    check("without a key the page still replaces by pattern",
          (final.get("result") or {}).get("text") == "Call [Phone].\n" and upstream.requests == [], repr(final)[:300])
    code, printed = page.stop()
    check("the page's server without a key also stops cleanly and writes nothing",
          code == 0 and list(root.rglob("*")) == [], f"{code}\n{printed}")

    print("Telling several documents apart")
    body = "The team tested every page sampled with a keyboard and a screen reader, and recorded each barrier found.\n"
    titled = [f"Accessibility statement for the {name} service\n\n{body}\nFeedback\n\nWrite to the team.\n" for name in ("first", "second", "third")]
    found = redact_report.split_documents("\n".join(titled))
    check("a title that recurs starts a new document each time",
          [(document["line"], document["boundary"]) for document in found] == [(1, "start"), (9, "title"), (17, "title")]
          and [document["text"] for document in found] == titled, str(found))
    check("turning title detection off leaves the paste as one document",
          [document["text"] for document in redact_report.split_documents("\n".join(titled), by_title=False)] == ["\n".join(titled)])
    single = (f"Accessibility statement for the first service\n\n{body}\nFeedback\n\n{body}\nFeedback\n\n{body}\n"
              f"Preparation of this accessibility statement\n\n{body}\nPreparation of this accessibility statement\n\n{body}")
    check("one document with repeated sub-headings is not split, and comes back as it was pasted",
          [document["text"] for document in redact_report.split_documents(single)] == [single])
    contents = f"Accessibility statement\n\nFeedback\n\nAccessibility statement\n\n{body}\nFeedback\n\n{body}"
    check("a title repeated in a contents list does not split one document",
          [document["text"] for document in redact_report.split_documents(contents)] == [contents])
    mixed = f"Audit report\n\n{body}\nAccessibility statement\n\n{body}"
    check("two different titles, each used once, do not split one document",
          [document["text"] for document in redact_report.split_documents(mixed)] == [mixed])
    separated = "First.\n\n---\n\n\n=====\nSecond.\r\n\n=== document 3 ===\nThird.\n***\n\n"
    found = redact_report.split_documents(separated)
    check("a line of dashes, equals signs or asterisks, or a document marker, separates documents, and empty parts are dropped",
          [(document["text"], document["line"], document["separator_line"]) for document in found]
          == [("First.\n", 1, 0), ("Second.\r\n", 7, 6), ("Third.\n", 10, 9)], str(found))
    check("a table rule and a short run of dashes are not separators",
          len(redact_report.split_documents("| Page | Result |\n| --- | --- |\n| Home | Pass |\n\nA -- B\n")) == 1)
    check("where separator lines are present they alone decide, and a recurring title is not used",
          [document["text"] for document in redact_report.split_documents(titled[0] + "\n" + titled[1] + "\n----------\n\n" + titled[2])]
          == [titled[0] + "\n" + titled[1].rstrip("\n") + "\n", titled[2]])

    print("Several documents through the page")
    root = scratch / "serve-many"
    root.mkdir()
    upstream.reset()
    page = ServePage(root, "--base-url", upstream.base_url, "--model", MODEL)
    page_text = page.request("GET", "/", token="")[2]
    settings = re.search(r'<script type="application/json" id="config">(.*?)</script>', page_text, re.DOTALL)
    page.token = (json.loads(settings.group(1)) if settings else {}).get("token", "")
    many = "\n".join(MANY_DOCUMENTS)
    status, data, _, _ = page.request("POST", "/api/documents", {"text": many, "by_title": True})
    listed = data.get("documents", [])
    check("the page is told how many documents a paste holds, with each one's first line, size and place",
          status == 200 and [(item["number"], item["title"], item["line"], item["boundary"]) for item in listed] == [
              (1, "Accessibility statement for MyOrchard", 1, "start"),
              (2, "Accessibility statement for the tenant portal", 5, "title"),
              (3, "Accessibility statement for the repairs form", 9, "title")]
          and all(item["words"] > 15 for item in listed), str(data))
    status, data, _, _ = page.request("POST", "/api/documents", {"text": many, "by_title": False})
    check("with title detection off the same paste is one document", status == 200 and len(data.get("documents", [])) == 1, str(data))
    refused = [
        page.request("POST", "/api/documents", {"text": many}, token="")[0],
        page.request("POST", "/api/documents", {"text": many}, host=f"rebound.example.test:{page.port}")[0],
        page.request("POST", "/api/save", {"job": "none", "folder": "statements", "prefix": "statement"}, token="")[0],
        page.request("POST", "/api/save", {"job": "none", "folder": "statements", "prefix": "statement"}, host="rebound.example.test")[0],
    ]
    check("the document and save endpoints refuse a request without the token or under another Host",
          refused == [403, 403, 403, 403], str(refused))
    check("detecting documents asks the service for nothing", upstream.requests == [], str(upstream.requests))

    upstream.spans = MODEL_SPANS
    upstream.list_once = {"Priya Nair"}
    status, data = page.redact(text=many, always="", keep="", use_ai=True, base_url=upstream.base_url, model=MODEL)
    job = data.get("job")
    final = page.wait(job)
    result = final.get("result") or {}
    texts = [document.get("text") for document in result.get("documents", [])]
    check("several documents are redacted as one job, each with its own result",
          final.get("state") == "done" and texts == MANY_REDACTED, repr(texts))
    check("an original gets the same placeholder in every document, where the model listed it for one of them only",
          len(texts) == 3 and "[Person 1] led" in texts[0] and "[Person 1] retested" in texts[1]
          and "[Service]" in texts[0] and "[Service]" in texts[2] and "Priya" not in "".join(texts), repr(texts))
    check("the job reports which document of how many it reached", (final.get("document"), final.get("documents")) == (3, 3), repr(final)[:200])
    check("the documents are also given joined, with a separator line between them",
          result.get("text") == "\n\n----------\n\n".join(text.rstrip("\n") for text in MANY_REDACTED) + "\n", repr(result.get("text")))
    check("the Replaced list is one list for all the documents",
          [item["original"] for item in result.get("replaced", [])].count("Priya Nair") == 1
          and [item["title"] for item in result.get("documents", [])][0] == "Accessibility statement for [Service]", str(result.get("replaced")))
    check("the pattern step's output of every document is what the service is sent",
          len(upstream.chunk_requests()) == 3 and "orchard-team@example.test" not in json.dumps([r["body"] for r in upstream.completions()]))
    check("redacting writes nothing to disk", list(root.rglob("*")) == [], str(list(root.rglob("*"))))

    print("Saving the documents")
    saved_folder = root / "local" / "exemplars" / "statements"
    status, data, _, _ = page.request("POST", "/api/save", {"job": job, "folder": "statements", "prefix": "statement"})
    names = [f"statement-{number:02d}.redacted.md" for number in (1, 2, 3)]
    check("Save all writes one numbered file for each document under local/exemplars, and says where",
          status == 200 and data.get("files") == names and data.get("folder") == "local/exemplars/statements"
          and written_files(root) == [f"local/exemplars/statements/{name}" for name in names], str(data) + str(written_files(root)))
    check("the saved files hold the redacted text and nothing else",
          saved_folder.is_dir() and [(saved_folder / name).read_bytes().decode("utf-8") for name in names] == MANY_REDACTED)
    (saved_folder / "statement-09.redacted.md").write_text("kept by hand\n", encoding="utf-8")
    status, data, _, _ = page.request("POST", "/api/save", {"job": job, "folder": "statements", "prefix": "statement"})
    check("saving again never replaces a file: numbering carries on after the highest one there",
          status == 200 and data.get("files") == [f"statement-{number}.redacted.md" for number in (10, 11, 12)]
          and (saved_folder / "statement-09.redacted.md").read_text(encoding="utf-8") == "kept by hand\n"
          and (saved_folder / names[0]).read_bytes().decode("utf-8") == MANY_REDACTED[0], str(data))
    before = written_files(root)
    outside = sorted(path.name for path in scratch.iterdir())
    refused = {}
    for folder, prefix in (("../outside", "statement"), ("..", "statement"), ("a/b", "statement"), ("a\\b", "statement"),
                           ("", "statement"), ("statements", "../statement"), ("statements", "a/b"), ("statements", "a\\b"),
                           ("statements", ""), (str(scratch / "outside"), "statement")):
        status, data, _, _ = page.request("POST", "/api/save", {"job": job, "folder": folder, "prefix": prefix})
        refused[(folder, prefix)] = (status, bool(data.get("error")))
    check("a subfolder or prefix that climbs out, or holds a path separator, is refused and nothing is written",
          all(outcome == (400, True) for outcome in refused.values()) and written_files(root) == before
          and sorted(path.name for path in scratch.iterdir()) == outside and sorted(path.name for path in root.iterdir()) == ["local"],
          str(refused))
    status = page.request("POST", "/api/save", {"job": "not-a-job", "folder": "statements", "prefix": "statement"})[0]
    check("saving a redaction the page's server does not hold is refused", status == 404 and written_files(root) == before, str(status))
    check("the mapping is never written by the page's server", not any("map" in name for name in written_files(root)), str(written_files(root)))

    upstream.reset()
    status, data = page.redact(text="Call 01632 960456.\n\n-----\n\nMail help@example.test.\n", always="", keep="", use_ai=False, base_url="", model="")
    final = page.wait(data.get("job"))
    check("documents set apart by a separator line are redacted separately, without the separator",
          [document.get("text") for document in (final.get("result") or {}).get("documents", [])] == ["Call [Phone].\n", "Mail [Email].\n"]
          and upstream.requests == [], repr(final)[:400])
    code, printed = page.stop()
    check("after a save the command names on stopping how many files were saved and where",
          code == 0 and re.search(r"\b6\b", printed.strip().splitlines()[-1]) and "local/exemplars" in printed.strip().splitlines()[-1]
          and not any(word in printed for word in ("Orchard", "Priya", "Devi")), f"{code}\n{printed}")

upstream.stop()

print("The key")
check("the key never appears in anything the command printed", not any(SENTINEL_KEY in text for text in all_output))
check("the key never appears in anything the page's server answered", not any(SENTINEL_KEY in text for text in all_responses))
gateway_html = "<html><head><style type=\"text/css\">body { color: red; }</style><script>alert(1)</script></head><body><h1>502 Bad Gateway</h1><p>Try again later.</p></body></html>"
gateway_summary = redact_report.service_message(gateway_html, "")
check("a gateway error page has its style and script bodies removed",
      "color: red" not in gateway_summary and "alert(1)" not in gateway_summary and "502 Bad Gateway" in gateway_summary,
      gateway_summary)

print("Packaging")
import make_share_package  # noqa: E402
import make_pages_site  # noqa: E402
import make_store_package  # noqa: E402

workbench_files = [*make_share_package.app_script_files(), *make_share_package.app_stylesheet_files()]
check("the Workbench package file list carries nothing from tools/", not any(name.startswith("tools/") for name in workbench_files))
check("the public site excludes tools/", "tools" in make_pages_site.EXCLUDED_TOP_LEVEL)
with tempfile.TemporaryDirectory() as package_scratch:
    with zipfile.ZipFile(make_store_package.build(Path(package_scratch))) as archive:
        store_names = archive.namelist()
check("the Scanner store package carries no redaction command",
      bool(store_names) and not any("redact" in name.lower() or name.startswith("tools/") for name in store_names))

if failures:
    print(f"\n{len(failures)} redaction check(s) failed.")
    sys.exit(1)
print("\nRedaction checks passed.")
sys.exit(0)
