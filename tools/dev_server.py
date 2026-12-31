#!/usr/bin/env python3
"""Serve the Workbench locally with the current team documents and AI.

For development on one machine. The repository root is served over http
on 127.0.0.1 only. Every request for ``index.html`` (or ``/``) gets a
script tag placed immediately before the ``script.js`` tag, naming
``/__fettle-dev-config.js``: a same-origin script this server builds on
each request, so the page's Content Security Policy, which runs no inline
script it does not know by hash, admits it. The script sets:

- ``window.FettleQuestionPackDocuments``,
  ``window.FettleProfileLayerDocuments`` and
  ``window.FettleAiStyleDocuments`` from the plaintext documents a bundle
  input list names, read from disk on every request so an edit or a pull
  shows on the next reload. The list is ``team/bundle-inputs.json`` in
  this repository, else the same path in the private overlay
  (``report-kit/fettle_overlay.py`` finds it), else the one ``--manifest``
  names; its paths are read relative to its own folder. An input recorded
  there as an
  overlay is merged over the profile document it names, as
  ``tools/encrypt-team-pack.js`` merges it, when the overlay file exists,
  and refused under the same rules that tool applies.
  ``--neutral`` sets every list empty instead, so the Workbench starts on
  its neutral defaults whatever a gate left in the tab's session storage.
  A tree with no bundle input list, or one whose list names a team
  document that is not there, starts the same way, and the startup lines
  say so in one line; a list named with ``--manifest`` must exist;
- ``window.FettleAiConfig`` when ``local/ai-config.json`` exists and an
  API key is available. The file takes the input format
  ``tools/encrypt-ai-config.js`` reads (``format``, ``version``,
  ``baseUrl``, ``model``, ``visionModel``, ``models``, ``features``,
  ``contextOptions``). The key comes from the ``FETTLE_AI_KEY``
  environment variable, the one the other AI tools read, then
  ``FETTLE_DEV_AI_KEY``, then ``OPENROUTER_API_KEY``, then the file's own
  ``apiKey`` field. A file carrying ``apiKey`` is refused by the encrypt
  tool, so keep the key in the environment when the same file feeds both.
  With AI configured, the ``a11yAiSettings`` preference is seeded with the
  master switch on, only when the browser holds no such preference yet.

With AI configured, the page's ``baseUrl`` is this server's own forwarding
route, ``/__fettle-ai`` on the address the page was loaded from, and the
server passes each request under it on to the configured ``baseUrl``. The
page is given a stand-in in place of the key, and the server puts its own
key on each request that carries the stand-in or no key. The page then
talks to its own origin, so a service whose cross-origin headers a browser
rejects still answers. The route forwards GET and POST to paths
under the configured ``baseUrl`` only, answers OPTIONS itself, and passes
back the status, the body, ``Content-Type`` and ``Retry-After``; an event
stream is passed on as it arrives. ``--no-ai-proxy`` serves the configured
``baseUrl`` unchanged instead.

``index.html`` on disk is never written, and nothing is placed inline.
Every response carries ``Cache-Control: no-store`` so a reload always
fetches the current files.

The key is never printed, logged or written to disk by this server, and
the configuration script carries it only under ``--no-ai-proxy``. Any
account on this computer can connect to the port, so while the server
holds a key the page, the configuration script and the forwarding route
answer only the browser that opened the
address the server printed: that address carries a one-time launch code,
whose first use sets an HttpOnly, SameSite=Strict cookie and is then
spent (``local_service.LaunchSession``). A request to the route from
another origin is refused. The server answers only requests addressed to
a loopback host name, and it never serves ``local/`` or a dot-directory
such as ``.git``.

Usage:
    python tools/dev_server.py [--port 8000] [--neutral] [--no-ai-proxy]
        [--ai-config local/ai-config.json]
        [--manifest team/bundle-inputs.json]

``--bundle-inputs`` is the earlier name of ``--manifest`` and still works.

``--port 0`` picks a free port; the startup line names it, with the
launch code.
"""
import argparse
import http.client
import http.server
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))

import local_service  # noqa: E402

sys.path.insert(0, str(ROOT / "report-kit"))
import fettle_overlay  # noqa: E402
DEFAULT_PORT = 8000
BUNDLE_INPUTS_PATH = ("team", "bundle-inputs.json")
DEFAULT_BUNDLE_INPUTS = ROOT.joinpath(*BUNDLE_INPUTS_PATH)
DEFAULT_AI_CONFIG = ROOT / "local" / "ai-config.json"
BUNDLE_KEY = "pack.enc.json"
KEY_VARIABLES = ("FETTLE_AI_KEY", "FETTLE_DEV_AI_KEY", "OPENROUTER_API_KEY")
# What the page holds in place of the key while the forwarding route is on.
# The client needs a key to make a request at all; the server swaps this
# for its own key on the way out.
PROXY_KEY_STAND_IN = "held-by-the-dev-server"

PACK_SCHEMA = "fettle-question-pack"
PROFILE_SCHEMA = "fettle-profile"
STYLE_SCHEMA = "fettle-ai-style"
OVERLAY_SCHEMA = "fettle-profile-overlay"
# The overlay rules tools/encrypt-team-pack.js applies; a file one refuses,
# the other refuses too.
OVERLAY_SCHEMA_VERSION = 1
OVERLAY_KEYS = ("schema", "schemaVersion", "layer", "id", "values")
AI_CONFIG_FORMAT = "fettle-ai-config"
AI_CONFIG_VERSION = 1
AI_SETTINGS_KEY = "a11yAiSettings"

# The literal tag outside any comment: the commented optional includes
# above it never name script.js.
SCRIPT_TAG = re.compile(r'^([ \t]*)<script\s+src="app/script\.js"\s*>\s*</script>', re.MULTILINE)

AI_ROUTE = "/__fettle-ai"
# The development configuration, served as a script of its own so the page
# needs no inline script.
CONFIG_ROUTE = "/__fettle-dev-config.js"
# Longer than the client's own completion limit, so the page, not this
# server, decides when a slow answer is abandoned.
AI_UPSTREAM_TIMEOUT_S = 300
# Request headers the service needs. Everything else, including Origin,
# Referer, Cookie and the hop-by-hop headers, stays on this machine.
AI_FORWARDED_REQUEST_HEADERS = ("Authorization", "Content-Type", "Accept", "User-Agent")
# Response headers the client reads. Every Access-Control-* header is left
# behind: the page and the route share an origin.
AI_RETURNED_RESPONSE_HEADERS = ("Content-Type", "Retry-After")
AI_STREAM_CHUNK = 8192
PAGE_TITLE = "the Workbench"
PAGE_REFUSED = (
    "The Workbench opens once from the address the dev server printed, and that address has been used. "
    "If the Workbench is open in another tab, use that tab. Otherwise stop the server with Ctrl+C "
    "and start it again to get a new address.\n"
)
PAGE_NEEDS_LAUNCH = "Open the whole address the dev server printed, including the launch code after the question mark.\n"
ROUTE_REFUSED = "The dev server answers AI requests only from the Workbench it opened. Reload the Workbench, or open the address the dev server printed."


class DevServerError(Exception):
    """A local input the page cannot be built from, named with its remedy."""


def read_json(path, label):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError as error:
        raise DevServerError(f"{label} {path} is missing.") from error
    except json.JSONDecodeError as error:
        raise DevServerError(f"{label} {path} is not valid JSON: {error}") from error


def resolve_input(recorded, manifest_path):
    """A recorded input path, read relative to the folder of the list that records it."""
    candidate = Path(recorded)
    return candidate if candidate.is_absolute() else Path(manifest_path).resolve().parent / candidate


def default_bundle_inputs(environ=None, root=ROOT):
    """The repository's bundle input list, else the overlay's, else the
    repository path, which is then reported as absent."""
    in_repository = Path(root).joinpath(*BUNDLE_INPUTS_PATH)
    if in_repository.is_file():
        return in_repository
    overlay = fettle_overlay.overlay_root(environ, root)
    in_overlay = Path(overlay).joinpath(*BUNDLE_INPUTS_PATH) if overlay else None
    return in_overlay if in_overlay is not None and in_overlay.is_file() else in_repository


def load_team_documents(bundle_inputs_path):
    """Question packs, profile layers, AI writing styles and overlay summaries, fresh from disk."""
    manifest = read_json(bundle_inputs_path, "The bundle input list")
    bundles = manifest.get("bundles") if isinstance(manifest, dict) else None
    entry = bundles.get(BUNDLE_KEY) if isinstance(bundles, dict) else None
    inputs = entry.get("inputs") if isinstance(entry, dict) else None
    if not isinstance(inputs, list):
        raise DevServerError(f"{bundle_inputs_path} lists no inputs for {BUNDLE_KEY}.")
    packs, profiles, styles, overlays, skipped = [], [], [], [], []
    for item in inputs:
        recorded = str(item.get("path", "")) if isinstance(item, dict) else str(item or "")
        kind = item.get("kind", "document") if isinstance(item, dict) else "document"
        if not recorded:
            continue
        path = resolve_input(recorded, bundle_inputs_path)
        if kind == "overlay":
            # An overlay lives outside the repository, so a checkout without
            # it still serves the tracked documents.
            if path.is_file():
                overlays.append((recorded, read_json(path, "The overlay")))
            else:
                skipped.append(recorded)
            continue
        parsed = read_json(path, "The team document")
        for document in parsed if isinstance(parsed, list) else [parsed]:
            schema = document.get("schema") if isinstance(document, dict) else None
            if schema == PACK_SCHEMA:
                packs.append(document)
            elif schema == PROFILE_SCHEMA:
                profiles.append(document)
            elif schema == STYLE_SCHEMA:
                styles.append(document)
            else:
                raise DevServerError(f"{recorded} holds a document whose schema is not {PACK_SCHEMA}, {PROFILE_SCHEMA} or {STYLE_SCHEMA}.")
    merged = []
    for recorded, overlay in overlays:
        values = checked_overlay(recorded, overlay)
        target = next((doc for doc in profiles if doc.get("layer") == overlay.get("layer") and doc.get("id") == overlay.get("id")), None)
        if target is None:
            raise DevServerError(f"{recorded} merges into profile {overlay.get('id')}, which the bundle input list does not name.")
        if not isinstance(target.get("values"), dict):
            target["values"] = {}
        target["values"].update(values)
        merged.append({"path": recorded, "count": len(values)})
    return {"packs": packs, "profiles": profiles, "styles": styles, "overlays": merged, "skipped": skipped}


def checked_overlay(recorded, overlay):
    """The values an overlay sets, once it passes the team pack build's own rules."""
    if not isinstance(overlay, dict):
        raise DevServerError(f"{recorded} must hold one overlay document.")
    if overlay.get("schema") != OVERLAY_SCHEMA:
        raise DevServerError(f"{recorded} does not declare a schema of {OVERLAY_SCHEMA}.")
    if overlay.get("schemaVersion") != OVERLAY_SCHEMA_VERSION or isinstance(overlay.get("schemaVersion"), bool):
        raise DevServerError(f"{recorded} must declare schemaVersion {OVERLAY_SCHEMA_VERSION}.")
    unknown = [key for key in overlay if key not in OVERLAY_KEYS]
    if unknown:
        raise DevServerError(f"{recorded} carries an unknown document field: {unknown[0]}")
    if not str(overlay.get("layer") or "").strip():
        raise DevServerError(f"{recorded} must name the layer of the profile document it merges into.")
    if not str(overlay.get("id") or "").strip():
        raise DevServerError(f"{recorded} must name the id of the profile document it merges into.")
    values = overlay.get("values")
    if not isinstance(values, dict) or not values:
        raise DevServerError(f"{recorded} must set at least one value.")
    return values


def offered_models(value):
    """The models the configuration offers, each cut to its four known fields.

    Anything else written beside an id stays in the file; the page validates
    what it is given again.
    """
    models = []
    for item in value if isinstance(value, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"].strip():
            continue
        entry = {"id": item["id"].strip()}
        for field in ("label", "note"):
            if isinstance(item.get(field), str) and item[field].strip():
                entry[field] = item[field].strip()
        if item.get("vision") is True:
            entry["vision"] = True
        models.append(entry)
    return models


def load_ai_config(ai_config_path):
    """The AI configuration for the page, or None, and a line describing it."""
    path = Path(ai_config_path)
    if not path.is_file():
        return None, f"AI: off – no {display_path(path)}"
    parsed = read_json(path, "The AI configuration")
    if not isinstance(parsed, dict) or parsed.get("format") != AI_CONFIG_FORMAT or parsed.get("version") != AI_CONFIG_VERSION:
        raise DevServerError(f"{path} must declare format {AI_CONFIG_FORMAT} and version {AI_CONFIG_VERSION}.")
    base_url = str(parsed.get("baseUrl") or "").strip()
    model = str(parsed.get("model") or "").strip()
    if not base_url or not model:
        raise DevServerError(f"{path} must name baseUrl and model.")
    key = next((os.environ[name] for name in KEY_VARIABLES if os.environ.get(name)), "") or str(parsed.get("apiKey") or "")
    if not key:
        return None, f"AI: off – no key; set {KEY_VARIABLES[0]} or add apiKey to {display_path(path)}"
    features = parsed.get("features") if isinstance(parsed.get("features"), dict) else {}
    config = {
        "baseUrl": base_url,
        "model": model,
        "visionModel": str(parsed.get("visionModel") or ""),
        "features": features,
        "contextOptions": parsed.get("contextOptions") if isinstance(parsed.get("contextOptions"), dict) else {},
        "apiKey": key,
    }
    models = offered_models(parsed.get("models"))
    if models:
        config["models"] = models
    switched_on = sum(1 for value in features.values() if value is True)
    return config, f"AI: on – model {model}, {switched_on} feature{'s' if switched_on != 1 else ''} switched on"


def ai_forward_base(ai_config_path):
    """The service address the forwarding route sends to, or "" when the
    configuration names none. The route carries the page's own
    Authorization header, so it does not depend on this server holding a
    key: a key typed into the page's AI settings is enough."""
    path = Path(ai_config_path)
    if not path.is_file():
        return ""
    try:
        parsed = read_json(path, "The AI configuration")
    except DevServerError:
        return ""
    if not isinstance(parsed, dict):
        return ""
    return str(parsed.get("baseUrl") or "").strip()


def display_path(path):
    return local_service.display_path(path, ROOT)


def server_key(ai_config_path):
    """The key this server holds for the forwarding route, or ""."""
    try:
        ai_config, _ = load_ai_config(ai_config_path)
    except DevServerError:
        return ""
    return str((ai_config or {}).get("apiKey") or "")


def script_json(value):
    """JSON that cannot end or comment out a script carrying it.

    Every '<', '>' and '&' sits inside a JSON string, so the unicode escape
    reads back as the same character; U+2028 and U+2029 are escaped because
    older script parsers treat them as line terminators.
    """
    text = json.dumps(value, ensure_ascii=False)
    return (text.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
            .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"))


def ai_upstream_target(base_url, request_path):
    """The upstream address for a request under AI_ROUTE, or None when refused.

    Only a path under the configured base is ever produced: the scheme and
    host always come from the configuration, and a target that is absolute,
    climbs out with a dot segment or carries a second address is refused.
    """
    if not request_path.startswith(AI_ROUTE + "/"):
        return None
    raw_path, _, query = request_path.partition("?")
    rest = raw_path[len(AI_ROUTE):]
    decoded = unquote(rest)
    if "://" in decoded or decoded.startswith("//") or "\\" in decoded or any(ord(ch) < 32 for ch in decoded):
        return None
    if any(segment in (".", "..") for segment in decoded.split("/")):
        return None
    base = urlsplit(base_url)
    if base.scheme not in ("http", "https") or not base.netloc:
        return None
    return {
        "scheme": base.scheme,
        "netloc": base.netloc,
        "path": base.path.rstrip("/") + rest + (f"?{query}" if query else ""),
    }


def served_ai_config(ai_config, options, page_host):
    """The configuration the page receives: the forwarding route in place of
    the service address, unless the route is switched off."""
    served = dict(ai_config)
    if getattr(options, "ai_proxy", True):
        # With the route on, the key stays on the server.
        served["apiKey"] = PROXY_KEY_STAND_IN
        if page_host:
            served["baseUrl"] = f"http://{page_host}{AI_ROUTE}"
    try:
        service = urlsplit(served["baseUrl"])
        served["keyOrigin"] = f"{service.scheme}://{service.netloc}" if service.netloc else ""
    except ValueError:
        served["keyOrigin"] = ""
    return served


def injected_script(options, page_host=""):
    lines = []
    if options.neutral:
        lines.append("window.FettleQuestionPackDocuments = [];")
        lines.append("window.FettleProfileLayerDocuments = [];")
        lines.append("window.FettleAiStyleDocuments = [];")
    else:
        team = load_team_documents(options.bundle_inputs)
        lines.append(f"window.FettleQuestionPackDocuments = {script_json(team['packs'])};")
        lines.append(f"window.FettleProfileLayerDocuments = {script_json(team['profiles'])};")
        lines.append(f"window.FettleAiStyleDocuments = {script_json(team['styles'])};")
    ai_config, _ = load_ai_config(options.ai_config)
    if ai_config:
        lines.append(f"window.FettleAiConfig = {script_json(served_ai_config(ai_config, options, page_host))};")
        # The master switch is a browser preference. It is seeded only when
        # none exists, so switching AI off in the Workbench stays off.
        lines.append(
            "try { if (localStorage.getItem(" + script_json(AI_SETTINGS_KEY) + ") === null) "
            "localStorage.setItem(" + script_json(AI_SETTINGS_KEY) + ", JSON.stringify({ version: 1, enabled: true })); } "
            "catch (error) { /* storage blocked: the Workbench's own AI settings apply */ }"
        )
    return lines


def config_script(options, page_host=""):
    """The body of CONFIG_ROUTE: the development configuration's lines."""
    return "".join(f"{line}\n" for line in injected_script(options, page_host))


def render_index(options):
    markup = (ROOT / "index.html").read_text(encoding="utf-8")
    match = SCRIPT_TAG.search(markup)
    if not match:
        raise DevServerError("index.html has no script.js tag to place the development configuration before.")
    indent = match.group(1)
    block = f'{indent}<script src="{CONFIG_ROUTE}"></script>\n'
    return markup[:match.start()] + block + markup[match.start():]


def missing_team_documents(bundle_inputs_path):
    """Why this tree cannot serve the default team documents, or None.

    Only absence counts: a list that exists but is malformed, or a document
    that exists but is invalid, is still refused at startup with its remedy.
    An overlay is never required, since it lives outside the repository.
    """
    path = Path(bundle_inputs_path)
    if not path.is_file():
        return f"no {display_path(path)} in this tree"
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
        inputs = manifest["bundles"][BUNDLE_KEY]["inputs"]
    except (ValueError, KeyError, TypeError):
        return None
    if not isinstance(inputs, list):
        return None
    for item in inputs:
        recorded = str(item.get("path", "")) if isinstance(item, dict) else str(item or "")
        kind = item.get("kind", "document") if isinstance(item, dict) else "document"
        if recorded and kind != "overlay" and not resolve_input(recorded, path).is_file():
            return f"{recorded} is not in this tree"
    return None


def apply_neutral_fallback(options, default_inputs=None):
    """Start on the neutral defaults when the default team documents are absent.

    Returns the one-line notice, or None when nothing changed. A list named
    on the command line is never replaced: asking for it and not finding it
    is an error.
    """
    default_inputs = default_bundle_inputs() if default_inputs is None else Path(default_inputs)
    if options.bundle_inputs is not None:
        return None
    options.bundle_inputs = str(default_inputs)
    if options.neutral:
        return None
    reason = missing_team_documents(default_inputs)
    if reason is None:
        return None
    options.neutral = True
    options.neutral_notice = f"Team pack: off ({reason}) – neutral defaults"
    return options.neutral_notice


def startup_summary(options):
    lines = []
    if options.neutral:
        lines.append(getattr(options, "neutral_notice", None) or "Team pack: off (--neutral) – neutral defaults")
    else:
        team = load_team_documents(options.bundle_inputs)
        for pack in team["packs"]:
            lines.append(f"Question pack: {pack.get('layer')} {pack.get('id')} v{pack.get('version')}")
        for profile in team["profiles"]:
            values = profile.get("values") if isinstance(profile.get("values"), dict) else {}
            lines.append(f"Profile: {profile.get('layer')} {profile.get('id')} – {len(values)} values")
        for style in team["styles"]:
            lines.append(f"AI writing style: {style.get('layer')} {style.get('id')} v{style.get('version')}")
        for overlay in team["overlays"]:
            lines.append(f"Overlay merged: {overlay['path']} – {overlay['count']} values")
        for recorded in team["skipped"]:
            lines.append(f"Overlay not found, skipped: {recorded}")
    ai_config, ai_line = load_ai_config(options.ai_config)
    lines.append(ai_line)
    if ai_config:
        if options.ai_proxy:
            lines.append(f"AI calls go through this server's forwarding route, {AI_ROUTE} (--no-ai-proxy to call the service directly)")
        else:
            lines.append("AI calls go from the page straight to the service (--no-ai-proxy)")
    return lines


class DevRequestHandler(http.server.SimpleHTTPRequestHandler):
    options = None

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _refused(self):
        if not local_service.host_header_is_loopback(self.headers.get("Host")):
            return True
        if not self.path.startswith("/"):
            return False
        split = urlsplit(self.path)
        if self.path.startswith("//") or split.netloc or split.scheme:
            return True
        raw_path = self.path.split("#", 1)[0].split("?", 1)[0]
        parts = [part for part in unquote(raw_path).replace("\\", "/").split("/") if part]
        return bool(parts) and (parts[0].lower() == "local" or any(part.startswith(".") for part in parts))

    def _page_host(self):
        # Already checked as a loopback name by _refused, so the page and
        # the forwarding route share whatever origin the page was loaded on.
        return (self.headers.get("Host") or "").strip()

    def _serve_built(self, head_only, build, content_type):
        """A page or script this server builds, or a 500 naming the input
        it could not be built from."""
        try:
            payload = build().encode("utf-8")
        except DevServerError as error:
            message = f"The development page could not be built: {error}\n".encode("utf-8")
            self.send_response(500)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(message)))
            self.end_headers()
            if not head_only:
                self.wfile.write(message)
            sys.stderr.write(f"{error}\n")
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if not head_only:
            self.wfile.write(payload)

    def _serve_index(self, head_only):
        # The configuration is built here too, so an input it cannot be
        # built from is named on the page rather than lost in a script load.
        def build():
            config_script(self.options, self._page_host())
            return render_index(self.options)
        self._serve_built(head_only, build, "text/html; charset=utf-8")

    def _serve_config(self, head_only):
        if self._holds_key() and not self.options.session.admits(self.headers.get("Cookie")):
            self._plain(403, PAGE_REFUSED if self.options.session.spent else PAGE_NEEDS_LAUNCH, head_only)
            return
        self._serve_built(head_only, lambda: config_script(self.options, self._page_host()), "text/javascript; charset=utf-8")

    def _plain(self, status, message, head_only=False, cookie=None, content_type="text/plain; charset=utf-8"):
        payload = message if isinstance(message, bytes) else message.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        if not head_only:
            self.wfile.write(payload)

    def _holds_key(self):
        return bool(server_key(self.options.ai_config))

    def _open_index(self, head_only):
        """The launch address sets the session cookie; while a key is held,
        the page itself answers only that session."""
        session = self.options.session
        if not head_only and session.exchange(session.offered_code(self.path)):
            print("The Workbench was opened in the browser.", flush=True)
            self._plain(200, session.handoff_page(PAGE_TITLE), cookie=session.cookie(), content_type="text/html; charset=utf-8")
            return
        if self._holds_key() and not session.admits(self.headers.get("Cookie")):
            self._plain(403, PAGE_REFUSED if session.spent else PAGE_NEEDS_LAUNCH, head_only)
            return
        self._serve_index(head_only)

    def _route_admitted(self):
        """Whether a request may use the forwarding route: from the page's own
        origin, and, while the server holds a key, from the opened session."""
        if not local_service.origin_is_own(self.headers.get("Origin"), self.headers.get("Host")) or (
                self._holds_key() and not self.options.session.admits(self.headers.get("Cookie"))):
            self._ai_json(403, ROUTE_REFUSED)
            return False
        return True

    def _ai_route_requested(self):
        return self.path == AI_ROUTE or self.path.startswith(AI_ROUTE + "/") or self.path.startswith(AI_ROUTE + "?")

    def _ai_json(self, status, message):
        payload = json.dumps({"error": {"message": message}}).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _forward_ai(self, method):
        base_url = ai_forward_base(self.options.ai_config) if self.options.ai_proxy else ""
        if not base_url:
            self._ai_json(404, "The dev server has no AI service address to forward to.")
            return
        target = ai_upstream_target(base_url, self.path)
        if target is None:
            self._ai_json(400, "The dev server forwards only paths under the configured AI service address.")
            return
        length = int(self.headers.get("Content-Length") or 0) if method == "POST" else 0
        body = self.rfile.read(length) if length > 0 else None
        headers = {name: self.headers[name] for name in AI_FORWARDED_REQUEST_HEADERS if self.headers.get(name)}
        held = server_key(self.options.ai_config)
        sent = str(headers.get("Authorization") or "").partition(" ")[2].strip()
        if held and sent in ("", PROXY_KEY_STAND_IN):
            headers["Authorization"] = f"Bearer {held}"
        upstream = local_service.connection_for(target["scheme"], target["netloc"], AI_UPSTREAM_TIMEOUT_S)
        try:
            try:
                upstream.request(method, target["path"], body=body, headers=headers)
                response = upstream.getresponse()
            except (OSError, http.client.HTTPException) as error:
                reason = str(error) or type(error).__name__
                # The page's own key travels in the Authorization header,
                # and this server may hold one too; neither may be echoed.
                for key in {sent, held, *(os.environ.get(name, "") for name in KEY_VARIABLES)}:
                    if key:
                        reason = reason.replace(key, "[key]")
                sys.stderr.write(f"AI forwarding: the service could not be reached – {type(error).__name__}\n")
                self._ai_json(502, f"The dev server could not reach the AI service: {reason}")
                return
            self.send_response(response.status)
            for name in AI_RETURNED_RESPONSE_HEADERS:
                value = response.getheader(name)
                if value:
                    self.send_header(name, value)
            if "text/event-stream" in (response.getheader("Content-Type") or "").lower():
                # No length is known ahead of a stream; closing the
                # connection ends it.
                self.close_connection = True
                self.end_headers()
                self.wfile.flush()
                try:
                    while True:
                        chunk = response.read1(AI_STREAM_CHUNK)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        self.wfile.flush()
                except (OSError, http.client.HTTPException):
                    # The page stopped listening or the service broke off;
                    # either way the stream ends here.
                    pass
                return
            payload = response.read()
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        finally:
            upstream.close()

    def _handle(self, head_only):
        if self._refused():
            self.send_error(404)
            return
        if not self.path.startswith("/"):
            # An absolute-form target names another address; this server
            # serves and forwards its own paths only.
            self.send_error(400)
            return
        if self._ai_route_requested():
            if head_only:
                self.send_error(405)
            elif self._route_admitted():
                self._forward_ai("GET")
            return
        if urlsplit(self.path).path in ("/", "/index.html"):
            self._open_index(head_only)
        elif urlsplit(self.path).path == CONFIG_ROUTE:
            self._serve_config(head_only)
        elif head_only:
            super().do_HEAD()
        else:
            super().do_GET()

    def do_GET(self):
        self._handle(False)

    def do_HEAD(self):
        self._handle(True)

    def do_POST(self):
        if self._refused():
            self.send_error(404)
            return
        if not self.path.startswith("/"):
            self.send_error(400)
            return
        if not self._ai_route_requested():
            self.send_error(404)
            return
        if self._route_admitted():
            self._forward_ai("POST")

    def do_OPTIONS(self):
        # Answered here: the page and the route share an origin, so no
        # preflight needs to reach the service.
        if self._refused() or not self._ai_route_requested():
            self.send_error(404)
            return
        self.send_response(204)
        self.send_header("Allow", "GET, POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, format, *args):
        # Request lines name the path only; the page body carrying the key
        # never reaches the log.
        sys.stderr.write(f"{self.address_string()} {format % args}\n")


def parse_args(argv):
    parser = argparse.ArgumentParser(description="Serve the Workbench on 127.0.0.1 with the current team documents and local AI configuration.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"port to listen on (default {DEFAULT_PORT}; 0 picks a free port)")
    parser.add_argument("--neutral", action="store_true", help="start on the neutral defaults instead of the team documents")
    parser.add_argument("--ai-config", default=str(DEFAULT_AI_CONFIG), help="AI configuration file (default local/ai-config.json)")
    parser.add_argument("--no-ai-proxy", dest="ai_proxy", action="store_false", help=f"give the page the configured AI service address instead of this server's {AI_ROUTE} forwarding route")
    parser.add_argument("--manifest", "--bundle-inputs", dest="bundle_inputs", default=None,
                        help="bundle input list naming the team documents, its paths relative to its own folder "
                             "(default team/bundle-inputs.json here, else in the private overlay; without one, "
                             "or without a document it names, the neutral defaults)")
    return parser.parse_args(argv)


def main(argv=None):
    options = parse_args(sys.argv[1:] if argv is None else argv)
    apply_neutral_fallback(options)
    try:
        summary = startup_summary(options)
    except DevServerError as error:
        print(error, file=sys.stderr)
        return 1
    options.session = local_service.LaunchSession("dev")
    handler = type("BoundDevRequestHandler", (DevRequestHandler,), {"options": options})
    server = http.server.ThreadingHTTPServer(("127.0.0.1", options.port), handler)
    options.session.bind(server.server_address[1])
    for line in summary:
        print(line)
    print(f"Serving {options.session.launch_address(server.server_address[1])} – press Ctrl+C to stop", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
