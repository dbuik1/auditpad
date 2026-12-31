#!/usr/bin/env python3
"""Focused smoke for the local development server, tools/dev_server.py.

The server runs the Workbench on this machine with the current team
documents and a local AI configuration, without a passphrase. What this
pins:

- the served index.html names a same-origin configuration script
  immediately before the script.js tag and carries no inline script beyond
  the ones index.html on disk carries, so its Content Security Policy
  admits it; that script carries the team documents the bundle input list
  names, read from disk, with an overlay merged over its profile document;
- injected JSON cannot end or comment out that script;
- index.html on disk is unchanged, and every response carries
  Cache-Control: no-store;
- --neutral serves empty document lists instead of the team documents,
  and a tree without the default bundle input list, or without a document
  it names, starts the same way with a one-line notice, while a list named
  with --manifest (or its earlier name --bundle-inputs) that is missing is
  still refused;
- a bundle input list's paths are read relative to its own folder, and
  without one in the repository the private overlay's is used;
- the AI configuration reaches the page, the master switch is seeded only
  when no preference exists, and the key never reaches the server's
  output; the key is read from FETTLE_AI_KEY first, with FETTLE_DEV_AI_KEY
  and OPENROUTER_API_KEY accepted after it;
- an overlay the team pack build refuses (wrong schemaVersion, a stray
  field, no layer or id, no values) is refused at startup, naming the file
  and the rule;
- the server answers loopback host names only and never serves local/ or
  a dot-directory;
- with AI configured, the page's service address is the server's own
  forwarding route, the page holds a stand-in and never the key, and the
  route passes the method and body on, with the server's key in place of
  the stand-in, to paths under the configured address only, returns the
  reply without any Access-Control-* header, passes an event stream on as
  it arrives, answers an unreachable service with a 502 carrying a JSON
  error, and refuses a path outside the address and an absolute-form
  target; --no-ai-proxy serves the configured address and key unchanged;
- the startup line carries a one-time launch code; its first use sets an
  HttpOnly, SameSite=Strict cookie for the port and is spent; while the
  server holds a key, the page and the forwarding route answer only that
  cookie, and so does the configuration script, and the route refuses
  another origin; without a key the page answers anyone on this computer;
- the server ships in no package and not on the public site.

Run: python tests/python/smoke_dev_server.py
"""
import hashlib
import http.client
import json
import os
import re
import subprocess
import sys
import socket
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SERVER = ROOT / "tools" / "dev_server.py"
INDEX = ROOT / "index.html"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

import dev_server  # noqa: E402
import local_service  # noqa: E402

failures = []


def check(label, condition, detail=""):
    if condition:
        print(f"PASS: {label}")
        return
    failures.append(label)
    print(f"FAIL: {label}" + (f"\n  {detail}" if detail else ""))


# A synthetic value only: no real credential is ever written by a smoke.
SENTINEL_KEY = "smoke-dev-server-key-5d1c"
# Written beside an offered model and at the top of the AI configuration: a
# field the server does not know must stay in the file.
STRAY_MODEL_SECRET = "smoke-dev-server-stray-7a2e"
HOSTILE_VALUE = "ends </script> opens <!--- then   and   & done"


class RunningServer:
    def __init__(self, *arguments, env=None, launch=True):
        self.cookie = ""
        self.launch_path = ""
        self.process = subprocess.Popen(
            [sys.executable, str(SERVER), "--port", "0", *arguments],
            cwd=str(ROOT), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8",
        )
        self.stdout_lines = []
        self.stderr_text = ""
        self.port = None
        ready = threading.Event()

        def read_stdout():
            for line in self.process.stdout:
                self.stdout_lines.append(line)
                match = re.search(r"Serving \S+:(\d+)(/\S*)", line)
                if match:
                    self.port = int(match.group(1))
                    self.launch_path = match.group(2)
                    ready.set()
            ready.set()

        self.reader = threading.Thread(target=read_stdout, daemon=True)
        self.reader.start()
        ready.wait(30)
        if launch and self.port:
            self.launch()

    def launch(self):
        """Spend the launch code as the browser would, and hold the cookie it sets."""
        status, headers, body = self.request("GET", self.launch_path, cookie="")
        set_cookie = header_values(headers, "Set-Cookie")
        self.cookie = set_cookie[0].split(";", 1)[0] if set_cookie else ""
        return status, headers, body

    def request(self, method, path, body=None, headers=None, cookie=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        headers = dict(headers or {})
        cookie = self.cookie if cookie is None else cookie
        if cookie and "Cookie" not in headers:
            headers["Cookie"] = cookie
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        payload = response.read().decode("utf-8", errors="replace")
        result = (response.status, response.getheaders(), payload)
        connection.close()
        return result

    def get(self, path, host=None, cookie=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        headers = {"Host": host} if host else {}
        cookie = self.cookie if cookie is None else cookie
        if cookie:
            headers["Cookie"] = cookie
        connection.request("GET", path, headers=headers)
        response = connection.getresponse()
        body = response.read().decode("utf-8", errors="replace")
        result = (response.status, dict(response.getheaders()), body)
        connection.close()
        return result

    def stop(self):
        self.process.terminate()
        try:
            _, self.stderr_text = self.process.communicate(timeout=15)
        except subprocess.TimeoutExpired:
            self.process.kill()
            _, self.stderr_text = self.process.communicate()
        self.reader.join(5)
        return "".join(self.stdout_lines) + (self.stderr_text or "")


INLINE_SCRIPT = re.compile(r"<script>")


def configuration(server, page, host=None):
    """The configuration script the page names immediately before the
    script.js tag, as the server serves it on the page's host, or None."""
    if not re.search(r'<script src="' + re.escape(dev_server.CONFIG_ROUTE) + r'"></script>\s*<script\s+src="app/script\.js"', page):
        return None
    status, headers, body = server.get(dev_server.CONFIG_ROUTE, host=host)
    if status != 200 or not headers.get("Content-Type", "").startswith("text/javascript"):
        return None
    return body


def assigned(block, name):
    match = re.search(rf"window\.{name} = (.*);$", block, re.MULTILINE)
    return json.loads(match.group(1)) if match else None


class StubUpstream:
    """A local stand-in for an AI service, on port 0.

    Every reply carries Access-Control-Allow-Origin twice, the reflected
    origin and "*", as the service that prompted the forwarding route does.
    A streaming reply sends its first frame, then waits until the smoke has
    read that frame through the dev server before it sends the rest.
    """

    def __init__(self):
        self.requests = []
        self.first_frame_read = threading.Event()
        self.waited_for_reader = False
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def _reply(self, status, payload, content_type="application/json"):
                body = payload.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin") or "http://page.example.test")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Credentials", "true")
                self.send_header("Retry-After", "7")
                self.send_header("Set-Cookie", "upstream=1")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _record(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length).decode("utf-8") if length else ""
                stub.requests.append({"method": self.command, "path": self.path, "headers": dict(self.headers), "body": body})
                return body

            def do_GET(self):
                self._record()
                if self.path == "/v1/models":
                    self._reply(200, json.dumps({"data": [{"id": "example/smoke-model"}]}))
                else:
                    self._reply(404, json.dumps({"error": {"message": "no route"}}))

            def do_POST(self):
                body = self._record()
                if self.path != "/v1/chat/completions":
                    self._reply(404, json.dumps({"error": {"message": "no route"}}))
                    return
                if json.loads(body or "{}").get("stream") is True:
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.end_headers()
                    self.wfile.write(b'data: {"choices":[{"delta":{"content":"first"}}]}\n\n')
                    self.wfile.flush()
                    stub.waited_for_reader = stub.first_frame_read.wait(10)
                    self.wfile.write(b'data: {"choices":[{"delta":{"content":" second"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
                    self.wfile.flush()
                    self.close_connection = True
                    return
                self._reply(200, json.dumps({"choices": [{"message": {"content": "OK"}, "finish_reason": "stop"}], "echo": body}))

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


def closed_port():
    probe = socket.socket()
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    return port


def header_values(headers, name):
    return [value for key, value in headers if key.lower() == name.lower()]


def clean_env(**extra):
    env = {key: value for key, value in os.environ.items() if key not in ("FETTLE_AI_KEY", "FETTLE_DEV_AI_KEY", "OPENROUTER_API_KEY")}
    # The server's startup lines carry en dashes; a piped stdout on Windows
    # otherwise encodes them in the ANSI code page, which is not UTF-8.
    env["PYTHONIOENCODING"] = "utf-8"
    env.update(extra)
    return env


index_digest = hashlib.sha256(INDEX.read_bytes()).hexdigest()
# An invented organisation's documents stand in for a team's own: the server
# reads whatever the bundle input list names.
manifest = {"format": "fettle-bundle-inputs", "version": 1, "bundles": {"pack.enc.json": {"inputs": [
    {"path": "docs/question-packs/example-organisation.json", "kind": "document"},
    {"path": "docs/profiles/example-organisation.json", "kind": "document"},
    {"path": "tests/fixtures/org-style-invented.json", "kind": "document"},
]}}}
documents = [json.loads((ROOT / entry["path"]).read_text(encoding="utf-8"))
             for entry in manifest["bundles"]["pack.enc.json"]["inputs"] if entry.get("kind", "document") == "document"]
packs_on_disk = [doc for doc in documents if doc.get("schema") == "fettle-question-pack"]
profiles_on_disk = [doc for doc in documents if doc.get("schema") == "fettle-profile"]
styles_on_disk = [doc for doc in documents if doc.get("schema") == "fettle-ai-style"]
check("the bundle input list names an AI writing style document", bool(styles_on_disk))
check("the bundle input list names a question pack and a profile", bool(packs_on_disk) and bool(profiles_on_disk))

with tempfile.TemporaryDirectory() as scratch:
    scratch = Path(scratch)
    target_profile = profiles_on_disk[0]
    overlay_key = sorted(target_profile.get("values", {}))[0] if target_profile.get("values") else "statementContactNote"
    overlay = scratch / "overlay.json"
    overlay.write_text(json.dumps({
        "schema": "fettle-profile-overlay", "schemaVersion": 1,
        "layer": target_profile["layer"], "id": target_profile["id"],
        "values": {overlay_key: HOSTILE_VALUE},
    }), encoding="utf-8")
    bundle_inputs = scratch / "bundle-inputs.json"
    inputs = [dict(entry, path=str(ROOT / entry["path"])) for entry in manifest["bundles"]["pack.enc.json"]["inputs"]]
    inputs.append({"path": str(overlay), "kind": "overlay"})
    bundle_inputs.write_text(json.dumps({"format": "fettle-bundle-inputs", "version": 1, "bundles": {"pack.enc.json": {"inputs": inputs}}}), encoding="utf-8")
    ai_config = scratch / "ai-config.json"
    ai_config.write_text(json.dumps({
        "format": "fettle-ai-config", "version": 1,
        "baseUrl": "https://ai.example.test/v1", "model": "example/smoke-model",
        "features": {"summary-draft": True},
        "models": [
            {"id": "example/large-model", "label": "Example Large", "note": "largest, slowest", "vision": True,
             "apiKey": STRAY_MODEL_SECRET, "price": 3},
            {"id": " example/smoke-model "},
            {"label": "No id"},
            "example/bare-string",
        ],
        "somethingElse": STRAY_MODEL_SECRET,
    }), encoding="utf-8")

    print("Team documents and AI")
    server = RunningServer("--manifest", str(bundle_inputs), "--ai-config", str(ai_config),
                           env=clean_env(FETTLE_DEV_AI_KEY=SENTINEL_KEY))
    check("the server reports the port it listens on", server.port is not None, "".join(server.stdout_lines))
    if server.port:
        status, headers, page = server.get("/")
        block = configuration(server, page) or ""
        check("/ serves the page", status == 200)
        check("responses carry Cache-Control: no-store", headers.get("Cache-Control") == "no-store", str(headers))
        check("the configuration script is named immediately before the script.js tag and served as a script", bool(block))
        check("the page carries no inline script beyond index.html's own",
              len(INLINE_SCRIPT.findall(page)) == len(INLINE_SCRIPT.findall(INDEX.read_text(encoding="utf-8"))))
        served_packs = assigned(block, "FettleQuestionPackDocuments")
        served_profiles = assigned(block, "FettleProfileLayerDocuments")
        check("the question packs are the documents on disk", served_packs == packs_on_disk)
        check("the page is built with an AI writing style document in the bundle input list",
              status == 200 and "could not be built" not in page)
        check("the AI writing style documents are the documents on disk",
              assigned(block, "FettleAiStyleDocuments") == styles_on_disk)
        served_target = next((doc for doc in served_profiles or [] if doc.get("id") == target_profile["id"]), {})
        check("the overlay is merged over the profile it names",
              served_target.get("values", {}).get(overlay_key) == HOSTILE_VALUE)
        check("injected JSON cannot close the script or open a comment",
              "</script" not in block and "<!--" not in block and " " not in block and " " not in block)
        ai = assigned(block, "FettleAiConfig") or {}
        check("the AI configuration carries the forwarding route, model, features and a stand-in for the key",
              ai.get("baseUrl") == f"http://127.0.0.1:{server.port}/__fettle-ai" and ai.get("model") == "example/smoke-model"
              and ai.get("features") == {"summary-draft": True} and ai.get("apiKey") == dev_server.PROXY_KEY_STAND_IN)
        check("the key is nowhere in the page or the configuration the forwarding route serves",
              SENTINEL_KEY not in page and SENTINEL_KEY not in block)
        check("the offered models are passed through, each cut to its id, label, note and image marking",
              ai.get("models") == [
                  {"id": "example/large-model", "label": "Example Large", "note": "largest, slowest", "vision": True},
                  {"id": "example/smoke-model"},
              ], str(ai.get("models")))
        check("nothing else in the configuration file reaches the page",
              sorted(ai) == ["apiKey", "baseUrl", "contextOptions", "features", "keyOrigin", "model", "models", "visionModel"]
              and STRAY_MODEL_SECRET not in page and STRAY_MODEL_SECRET not in block, str(sorted(ai)))
        check("the master switch is seeded only when no preference is stored",
              re.search(r'localStorage\.getItem\("a11yAiSettings"\) === null\) localStorage\.setItem\("a11yAiSettings"', block) is not None)
        _, _, index_page = server.get("/index.html?reload=1")
        check("/index.html serves the same configuration", configuration(server, index_page) == block)
        status, headers, _ = server.get("/style.css")
        check("other files are served with no-store", status == 200 and headers.get("Cache-Control") == "no-store")
        check("a dot-directory is not served", server.get("/.git/HEAD")[0] == 404)
        check("local/ is not served", server.get("/local/ai-config.json")[0] == 404)
        check("a leading double slash cannot bypass the local/ or dotfile gate",
              server.get("//local/ai-config.json")[0] == 404 and server.get("//.git/HEAD")[0] == 404)
        check("a non-loopback host name is refused", server.get("/", host="attacker.example.test")[0] == 404)
    output = server.stop()
    check("startup names the pack version and the model",
          any(f"v{pack.get('version')}" in output for pack in packs_on_disk) and "example/smoke-model" in output, output)
    check("the key never reaches the server's output", SENTINEL_KEY not in output)
    check("index.html on disk is unchanged", hashlib.sha256(INDEX.read_bytes()).hexdigest() == index_digest)

    print("Neutral, without AI")
    neutral = RunningServer("--neutral", "--ai-config", str(scratch / "absent.json"), env=clean_env())
    if neutral.port:
        _, _, page = neutral.get("/")
        block = configuration(neutral, page) or ""
        check("--neutral serves empty document lists",
              assigned(block, "FettleQuestionPackDocuments") == [] and assigned(block, "FettleProfileLayerDocuments") == []
              and assigned(block, "FettleAiStyleDocuments") == [])
        check("with no AI configuration nothing AI is injected", "FettleAiConfig" not in block and "a11yAiSettings" not in block)
    else:
        check("the neutral server started", False, "".join(neutral.stdout_lines))
    output = neutral.stop()
    check("startup says the team pack and AI are off", "--neutral" in output and "absent.json" in output, output)

    print("A tree without the team documents")
    absent_inputs = scratch / "no-bundle-inputs.json"
    options = dev_server.parse_args(["--ai-config", str(scratch / "absent.json")])
    notice = dev_server.apply_neutral_fallback(options, absent_inputs)
    check("without the default bundle input list the server starts on the neutral defaults",
          options.neutral is True and notice is not None and "no-bundle-inputs.json" in notice, str(notice))
    summary = dev_server.startup_summary(options)
    _, ai_line = dev_server.load_ai_config(options.ai_config)
    check("startup says so in one line", [line for line in summary if line != ai_line] == [notice], "\n".join(summary))
    fallback_block = "\n".join(dev_server.injected_script(options))
    check("the page it serves carries empty document lists",
          assigned(fallback_block, "FettleQuestionPackDocuments") == [] and assigned(fallback_block, "FettleProfileLayerDocuments") == []
          and assigned(fallback_block, "FettleAiStyleDocuments") == [])

    # The list's paths are read relative to its own folder: the first
    # document is beside it under ../docs, the second is not there.
    partial_checkout = scratch / "partial-checkout"
    (partial_checkout / "docs" / "question-packs").mkdir(parents=True)
    (partial_checkout / "team").mkdir()
    (partial_checkout / "docs" / "question-packs" / "example-organisation.json").write_bytes(
        (ROOT / "docs" / "question-packs" / "example-organisation.json").read_bytes())
    partial_inputs = partial_checkout / "team" / "bundle-inputs.json"
    partial_inputs.write_text(json.dumps({"format": "fettle-bundle-inputs", "version": 1, "bundles": {"pack.enc.json": {"inputs": [
        {"path": "../docs/question-packs/example-organisation.json", "kind": "document"},
        {"path": "../docs/profiles/not-in-this-tree.json", "kind": "document"},
        {"path": str(scratch / "absent-overlay.json"), "kind": "overlay"},
    ]}}}), encoding="utf-8")
    options = dev_server.parse_args(["--ai-config", str(scratch / "absent.json")])
    notice = dev_server.apply_neutral_fallback(options, partial_inputs)
    check("a default list naming a document the tree does not hold starts on the neutral defaults, naming it",
          options.neutral is True and notice is not None and "../docs/profiles/not-in-this-tree.json" in notice,
          str(notice))
    (partial_checkout / "docs" / "profiles").mkdir()
    (partial_checkout / "docs" / "profiles" / "not-in-this-tree.json").write_bytes(
        (ROOT / "docs" / "profiles" / "example-organisation.json").read_bytes())
    relative_team = dev_server.load_team_documents(partial_inputs)
    check("a list's relative paths are read from its own folder, whatever folder the server runs from",
          len(relative_team["packs"]) == 1 and len(relative_team["profiles"]) == 1, str(relative_team))

    print("Where the default bundle input list is")
    lone_repo = scratch / "lone" / "fettle"
    lone_repo.mkdir(parents=True)
    lone_overlay = scratch / "lone" / "overlay"
    (lone_overlay / "team").mkdir(parents=True)
    overlay_list = lone_overlay / "team" / "bundle-inputs.json"
    overlay_list.write_text("{}", encoding="utf-8")
    environ = {"FETTLE_OVERLAY": str(lone_overlay)}
    check("without a list in the repository the overlay's team/bundle-inputs.json is the default",
          dev_server.default_bundle_inputs(environ, lone_repo) == overlay_list,
          str(dev_server.default_bundle_inputs(environ, lone_repo)))
    check("without either, the default is the repository path, reported as absent",
          dev_server.default_bundle_inputs({"FETTLE_OVERLAY": ""}, lone_repo) == lone_repo / "team" / "bundle-inputs.json")
    (lone_repo / "team").mkdir()
    (lone_repo / "team" / "bundle-inputs.json").write_text("{}", encoding="utf-8")
    check("a list in the repository comes first",
          dev_server.default_bundle_inputs(environ, lone_repo) == lone_repo / "team" / "bundle-inputs.json")

    options = dev_server.parse_args(["--ai-config", str(scratch / "absent.json")])
    check("a default list whose documents are all present is served as it stands",
          dev_server.apply_neutral_fallback(options, bundle_inputs) is None and options.neutral is False
          and options.bundle_inputs == str(bundle_inputs))

    options = dev_server.parse_args(["--neutral", "--ai-config", str(scratch / "absent.json")])
    check("--neutral keeps its own startup line",
          dev_server.apply_neutral_fallback(options, absent_inputs) is None
          and "Team pack: off (--neutral) – neutral defaults" in dev_server.startup_summary(options))

    named_run = subprocess.run([sys.executable, str(SERVER), "--port", "0", "--bundle-inputs", str(absent_inputs),
                                "--ai-config", str(scratch / "absent.json")],
                               cwd=str(ROOT), env=clean_env(), capture_output=True, text=True, encoding="utf-8", timeout=30)
    check("a bundle input list named on the command line and missing is refused at startup",
          named_run.returncode == 1 and "no-bundle-inputs.json is missing" in named_run.stderr
          and "Serving" not in named_run.stdout, named_run.stdout + named_run.stderr)

    print("A configuration with no key")
    keyless = RunningServer("--neutral", "--ai-config", str(ai_config), env=clean_env())
    if keyless.port:
        block = configuration(keyless, keyless.get("/")[2]) or ""
        check("a configuration without a key injects no AI", "FettleAiConfig" not in block)
    output = keyless.stop()
    check("startup names the missing key's remedy", "FETTLE_AI_KEY" in output, output)

    print("Where the key is read from")
    for variable in ("FETTLE_AI_KEY", "FETTLE_DEV_AI_KEY", "OPENROUTER_API_KEY"):
        os.environ.pop("FETTLE_AI_KEY", None)
        os.environ.pop("FETTLE_DEV_AI_KEY", None)
        os.environ.pop("OPENROUTER_API_KEY", None)
        os.environ[variable] = SENTINEL_KEY
        found, _ = dev_server.load_ai_config(ai_config)
        check(f"the key is read from {variable}", (found or {}).get("apiKey") == SENTINEL_KEY)
    os.environ["FETTLE_AI_KEY"] = "smoke-first-variable"
    found, _ = dev_server.load_ai_config(ai_config)
    check("FETTLE_AI_KEY is read before the other two", (found or {}).get("apiKey") == "smoke-first-variable")
    for variable in ("FETTLE_AI_KEY", "FETTLE_DEV_AI_KEY", "OPENROUTER_API_KEY"):
        os.environ.pop(variable, None)

    print("Overlays the team pack build refuses")
    good_overlay = {"schema": "fettle-profile-overlay", "schemaVersion": 1,
                    "layer": target_profile["layer"], "id": target_profile["id"], "values": {overlay_key: "x"}}
    refused_overlays = [
        ("a wrong schemaVersion", dict(good_overlay, schemaVersion=2), "schemaVersion 1"),
        ("a stray field", dict(good_overlay, note="extra"), "unknown document field: note"),
        ("an empty layer", dict(good_overlay, layer=" "), "must name the layer"),
        ("an empty id", dict(good_overlay, id=""), "must name the id"),
        ("empty values", dict(good_overlay, values={}), "at least one value"),
    ]
    for label, document, rule in refused_overlays:
        bad_overlay = scratch / "bad-overlay.json"
        bad_overlay.write_text(json.dumps(document), encoding="utf-8")
        bad_inputs = scratch / "bad-inputs.json"
        bad_inputs.write_text(json.dumps({"format": "fettle-bundle-inputs", "version": 1, "bundles": {"pack.enc.json": {
            "inputs": [dict(entry, path=str(ROOT / entry["path"])) for entry in manifest["bundles"]["pack.enc.json"]["inputs"]] + [{"path": str(bad_overlay), "kind": "overlay"}]}}}),
            encoding="utf-8")
        refused_run = subprocess.run([sys.executable, str(SERVER), "--port", "0", "--bundle-inputs", str(bad_inputs),
                                      "--ai-config", str(scratch / "absent.json")],
                                     cwd=str(ROOT), env=clean_env(), capture_output=True, text=True, encoding="utf-8", timeout=30)
        check(f"an overlay with {label} is refused at startup, naming the file and the rule",
              refused_run.returncode == 1 and "bad-overlay.json" in refused_run.stderr and rule in refused_run.stderr
              and "Serving" not in refused_run.stdout, refused_run.stdout + refused_run.stderr)

    print("The AI forwarding route")
    upstream = StubUpstream()
    stub_config = scratch / "ai-config-stub.json"
    stub_config.write_text(json.dumps({
        "format": "fettle-ai-config", "version": 1,
        "baseUrl": f"http://127.0.0.1:{upstream.port}/v1", "model": "example/smoke-model",
        "features": {"summary-draft": True},
    }), encoding="utf-8")
    forwarding = RunningServer("--neutral", "--ai-config", str(stub_config), env=clean_env(FETTLE_DEV_AI_KEY=SENTINEL_KEY))
    if forwarding.port:
        block = configuration(forwarding, forwarding.get("/")[2]) or ""
        served = assigned(block, "FettleAiConfig") or {}
        check("the page's service address is the server's own forwarding route",
              served.get("baseUrl") == f"http://127.0.0.1:{forwarding.port}/__fettle-ai", served.get("baseUrl"))
        check("a configuration that offers no models serves no models field", "models" not in served, str(sorted(served)))
        _, _, localhost_page = forwarding.get("/", host=f"localhost:{forwarding.port}")
        check("the route is served on the origin the page was loaded from",
              (assigned(configuration(forwarding, localhost_page, host=f"localhost:{forwarding.port}") or "", "FettleAiConfig") or {}).get("baseUrl")
              == f"http://localhost:{forwarding.port}/__fettle-ai")

        check("the page served with the forwarding route holds a stand-in, not the key",
              served.get("apiKey") == dev_server.PROXY_KEY_STAND_IN and SENTINEL_KEY not in forwarding.get("/")[2] and SENTINEL_KEY not in block)
        sent_body = json.dumps({"model": "example/smoke-model", "messages": [{"role": "user", "content": "Reply with OK."}], "max_tokens": 1})
        status, headers, reply = forwarding.request("POST", "/__fettle-ai/chat/completions", body=sent_body, headers={
            "Authorization": f"Bearer {served.get('apiKey')}", "Content-Type": "application/json", "Accept": "application/json",
            "Origin": f"http://127.0.0.1:{forwarding.port}", "Referer": f"http://127.0.0.1:{forwarding.port}/", "Cookie": f"page=1; {forwarding.cookie}",
        })
        forwarded = upstream.requests[-1] if upstream.requests else {}
        forwarded_headers = {key.lower(): value for key, value in (forwarded.get("headers") or {}).items()}
        check("a POST reaches the service at the same path under its address, with the same body",
              forwarded.get("method") == "POST" and forwarded.get("path") == "/v1/chat/completions" and forwarded.get("body") == sent_body, str(forwarded))
        check("the server's key replaces the page's stand-in, and the content type is passed on",
              forwarded_headers.get("authorization") == f"Bearer {SENTINEL_KEY}" and forwarded_headers.get("content-type") == "application/json")
        check("Origin, Referer and Cookie stay on this machine",
              not any(name in forwarded_headers for name in ("origin", "referer", "cookie")), str(sorted(forwarded_headers)))
        check("the reply comes back with its status, body and content type",
              status == 200 and json.loads(reply).get("choices") and header_values(headers, "Content-Type") == ["application/json"], reply)
        check("every Access-Control-* header the service sent is left behind",
              not any(key.lower().startswith("access-control-") for key, _ in headers), str(headers))
        check("the service's cookie is left behind", not header_values(headers, "Set-Cookie"))
        check("Retry-After is passed on", header_values(headers, "Retry-After") == ["7"])
        check("the forwarded reply carries Cache-Control: no-store", header_values(headers, "Cache-Control") == ["no-store"])

        status, headers, reply = forwarding.request("GET", "/__fettle-ai/models", headers={"Authorization": f"Bearer {SENTINEL_KEY}"})
        check("a GET is forwarded too, and its reply carries no Access-Control-* header",
              status == 200 and "example/smoke-model" in reply and not any(key.lower().startswith("access-control-") for key, _ in headers))
        status, headers, _ = forwarding.request("OPTIONS", "/__fettle-ai/chat/completions")
        check("OPTIONS is answered locally", status == 204 and upstream.requests[-1].get("path") == "/v1/models")

        connection = http.client.HTTPConnection("127.0.0.1", forwarding.port, timeout=15)
        connection.request("POST", "/__fettle-ai/chat/completions", body=json.dumps({"stream": True}),
                           headers={"Authorization": f"Bearer {SENTINEL_KEY}", "Content-Type": "application/json", "Accept": "text/event-stream",
                                    "Cookie": forwarding.cookie})
        stream = connection.getresponse()
        first = stream.read1(65536).decode("utf-8")
        upstream.first_frame_read.set()
        rest = stream.read().decode("utf-8")
        connection.close()
        check("an event stream is passed on frame by frame, before the service has finished",
              '"first"' in first and '" second"' not in first and upstream.waited_for_reader, first)
        check("the whole stream arrives, with its content type and no Access-Control-* header",
              '" second"' in rest and "[DONE]" in rest and stream.getheader("Content-Type") == "text/event-stream"
              and not any(key.lower().startswith("access-control-") for key, _ in stream.getheaders()))

        before = len(upstream.requests)
        refused = [
            ("POST", "/__fettle-ai/../../index.html"),
            ("POST", "/__fettle-ai/%2e%2e/admin"),
            ("GET", f"/__fettle-ai/http://127.0.0.1:{upstream.port}/v1/models"),
            ("GET", f"/__fettle-ai//127.0.0.1:{upstream.port}/v1/models"),
        ]
        outcomes = [forwarding.request(method, path, headers={"Authorization": f"Bearer {SENTINEL_KEY}"})[0] for method, path in refused]
        check("a path that climbs out of the service address or names another is refused",
              all(code in (400, 404) for code in outcomes), str(outcomes))
        absolute = forwarding.request("POST", f"http://127.0.0.1:{upstream.port}/v1/chat/completions", body="{}", headers={"Host": f"127.0.0.1:{forwarding.port}"})[0]
        check("an absolute-form request target is refused", absolute == 400, str(absolute))
        check("a POST outside the forwarding route is refused", forwarding.request("POST", "/index.html", body="{}")[0] == 404)
        check("no refused request reached the service", len(upstream.requests) == before, str(upstream.requests[before:]))
    else:
        check("the forwarding server started", False, "".join(forwarding.stdout_lines))
    output = forwarding.stop()

    # The route carries the page's own Authorization header, so a server
    # started without a key still forwards for a key typed into the page.
    page_keyed = RunningServer("--neutral", "--ai-config", str(stub_config), env=clean_env(), launch=False)
    if page_keyed.port:
        status, _, _ = page_keyed.request("GET", "/__fettle-ai/models", headers={"Authorization": f"Bearer {SENTINEL_KEY}"})
        check("a server without a key still forwards a request that carries the page's key", status == 200, status)
        check("a server without a key serves the page without the launch code", page_keyed.get("/")[0] == 200)
    check("the keyless forwarding server's output carries no key", SENTINEL_KEY not in page_keyed.stop())
    startup = "".join(forwarding.stdout_lines)
    check("startup says AI calls go through the forwarding route", dev_server.AI_ROUTE in startup, startup)
    check("startup names no service address", f"127.0.0.1:{upstream.port}" not in startup, startup)
    check("the key never reaches the forwarding server's output", SENTINEL_KEY not in output)
    print("Opening the page once while the server holds a key")
    gated = RunningServer("--neutral", "--ai-config", str(stub_config), env=clean_env(FETTLE_DEV_AI_KEY=SENTINEL_KEY), launch=False)
    if gated.port:
        check("the startup line carries a launch code", re.fullmatch(r"/\?launch=[\w-]{32,}", gated.launch_path or "") is not None, gated.launch_path)
        status, _, page = gated.get("/")
        check("without the launch code the page is refused and says to open the whole printed address",
              status == 403 and dev_server.PAGE_NEEDS_LAUNCH.strip() in page and "FettleAiConfig" not in page, f"{status} {page[:200]}")
        check("/index.html is refused the same way", gated.get("/index.html")[0] == 403)
        status, _, body = gated.get(dev_server.CONFIG_ROUTE)
        check("the configuration script is refused the same way", status == 403 and "FettleAiConfig" not in body, f"{status} {body[:200]}")
        before = len(upstream.requests)
        status, _, reply = gated.request("POST", "/__fettle-ai/chat/completions", body="{}", headers={"Content-Type": "application/json"})
        check("the forwarding route refuses a request without the session cookie, and nothing reaches the service",
              status == 403 and dev_server.ROUTE_REFUSED in reply and len(upstream.requests) == before, f"{status} {reply}")
        check("a wrong launch code sets no cookie", not header_values(gated.request("GET", "/?launch=not-the-code")[1], "Set-Cookie"))
        status, headers, handoff = gated.launch()
        cookie_line = (header_values(headers, "Set-Cookie") or [""])[0]
        check("the launch code sets an HttpOnly, SameSite=Strict cookie for this port and opens the page at /",
              status == 200 and gated.cookie.startswith(f"fettle-dev-{gated.port}=") and "HttpOnly" in cookie_line
              and "SameSite=Strict" in cookie_line and 'location.replace("/")' in handoff and "FettleAiConfig" not in handoff, f"{status} {headers}")
        status, headers, again = gated.request("GET", gated.launch_path, cookie="")
        check("the launch code works once: a second use is refused, sets no cookie and says to start the server again",
              status == 403 and not header_values(headers, "Set-Cookie") and dev_server.PAGE_REFUSED.strip() in again, f"{status} {again}")
        status, _, page = gated.get("/")
        check("the browser holding the cookie gets the page and its configuration",
              status == 200 and "FettleAiConfig" in (configuration(gated, page) or ""), str(status))
        status, _, _ = gated.request("GET", "/__fettle-ai/models")
        check("the forwarding route answers the browser holding the cookie", status == 200, str(status))
        before = len(upstream.requests)
        status, _, _ = gated.request("POST", "/__fettle-ai/chat/completions", body="{}",
                                     headers={"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{gated.port + 1}"})
        check("the forwarding route refuses another origin, even with the cookie", status == 403 and len(upstream.requests) == before, str(status))
        check("files that hold no key are served without the cookie", gated.get("/style.css", cookie="")[0] == 200)
    else:
        check("the gated server started", False, "".join(gated.stdout_lines))
    output = gated.stop()
    # Only the one successful launch prints after the startup lines; the
    # wrong launch code and the refused requests print nothing.
    serving = next((index for index, line in enumerate(gated.stdout_lines) if line.startswith("Serving ")), len(gated.stdout_lines))
    check("the terminal says when the Workbench was opened, and never prints the session value",
          len(gated.stdout_lines[serving + 1:]) == 1 and (gated.cookie.split("=", 1) + [""])[1] not in output, output)

    upstream.stop()

    print("The forwarding route switched off")
    direct = RunningServer("--neutral", "--no-ai-proxy", "--ai-config", str(ai_config), env=clean_env(FETTLE_DEV_AI_KEY=SENTINEL_KEY))
    if direct.port:
        served = assigned(configuration(direct, direct.get("/")[2]) or "", "FettleAiConfig") or {}
        check("--no-ai-proxy serves the configured service address", served.get("baseUrl") == "https://ai.example.test/v1", served.get("baseUrl"))
        check("--no-ai-proxy gives the page the key itself, since the page calls the service directly", served.get("apiKey") == SENTINEL_KEY)
        check("--no-ai-proxy forwards nothing", direct.request("GET", "/__fettle-ai/models")[0] == 404)
        check("--no-ai-proxy refuses the page and its configuration, and so the key, without the session cookie",
              direct.get("/", cookie="")[0] == 403 and SENTINEL_KEY not in direct.get("/", cookie="")[2]
              and direct.get(dev_server.CONFIG_ROUTE, cookie="")[0] == 403 and SENTINEL_KEY not in direct.get(dev_server.CONFIG_ROUTE, cookie="")[2])
    else:
        check("the server started with --no-ai-proxy", False, "".join(direct.stdout_lines))
    output = direct.stop()
    startup = "".join(direct.stdout_lines)
    check("startup says AI calls go straight to the service",
          "--no-ai-proxy" in startup and dev_server.AI_ROUTE not in startup, startup)

    print("An unreachable service")
    down_config = scratch / "ai-config-down.json"
    down_config.write_text(json.dumps({
        "format": "fettle-ai-config", "version": 1,
        "baseUrl": f"http://127.0.0.1:{closed_port()}/v1", "model": "example/smoke-model", "features": {},
    }), encoding="utf-8")
    down = RunningServer("--neutral", "--ai-config", str(down_config), env=clean_env(FETTLE_DEV_AI_KEY=SENTINEL_KEY))
    if down.port:
        status, headers, reply = down.request("POST", "/__fettle-ai/chat/completions", body="{}",
                                              headers={"Authorization": f"Bearer {SENTINEL_KEY}", "Content-Type": "application/json"})
        try:
            message = json.loads(reply)["error"]["message"]
        except (ValueError, KeyError, TypeError):
            message = ""
        check("an unreachable service is a 502 whose JSON error names the dev server",
              status == 502 and header_values(headers, "Content-Type") == ["application/json"]
              and bool(message.strip()), reply)
        check("the 502 carries no key", SENTINEL_KEY not in reply)
    else:
        check("the server started for the unreachable service", False, "".join(down.stdout_lines))
    output = down.stop()
    check("the key never reaches the output when the service is unreachable", SENTINEL_KEY not in output)

print("The shared loopback rule")
check("the IPv6 loopback counts with and without brackets",
      local_service.is_loopback_name("::1") and local_service.is_loopback_name("[::1]"))
check("a Host header names this computer by any loopback name, with or without a port",
      all(local_service.host_header_is_loopback(value) for value in ("127.0.0.1", "127.0.0.1:8000", "localhost:1", "[::1]", "[::1]:8000", "::1", "LOCALHOST")))
check("a Host header naming another machine, or a lookalike, is refused",
      not any(local_service.host_header_is_loopback(value) for value in (
          "attacker.example.test", "localhost.example.test:80", "127.0.0.1.example.test", "", "[::2]:80",
          "[::1]other.example.test", "localhost:80/evil", "127.0.0.1:notaport", "127.0.0.1:0", "127.0.0.1:99999")))
proxied = dev_server.served_ai_config({"baseUrl": "https://ai.example.test/v1", "apiKey": SENTINEL_KEY},
                                      type("Options", (), {"ai_proxy": True})(), "")
check("with the forwarding route on, the served configuration never holds the key, even without a page host",
      proxied.get("apiKey") == dev_server.PROXY_KEY_STAND_IN)
check("both servers use the shared rule",
      not hasattr(dev_server, "LOOPBACK_HOSTS") and dev_server.local_service is local_service)

print("Packaging")
import make_share_package  # noqa: E402
import make_pages_site  # noqa: E402
workbench_files = [*make_share_package.app_script_files(), *make_share_package.app_stylesheet_files()]
check("the Workbench package file list carries nothing from tools/", not any(name.startswith("tools/") for name in workbench_files))
check("the public site excludes tools/", "tools" in make_pages_site.EXCLUDED_TOP_LEVEL)

if failures:
    print(f"\n{len(failures)} dev-server check(s) failed.")
    sys.exit(1)
print("\nDev-server checks passed.")
sys.exit(0)
