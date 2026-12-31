"""What the local tools that serve a page on this computer share.

``tools/dev_server.py`` and ``tools/redact_report.py`` both serve a page on
127.0.0.1 and make requests to an AI service on the page's behalf. The rule
for which host names count as this computer, the Host header check that
keeps a page from another site out, the way a path is shown and the way a
connection to the service is opened are defined here once, so the two
cannot drift apart.

Every account on this computer can reach a loopback port, so a page that
holds a secret, or a route that spends one, is opened by a launch code
rather than by its address alone. LaunchSession holds that rule once.
"""
import hmac
import html
import http.client
import os
import re
import secrets
import shutil
import ssl
import tempfile
import threading
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

# Bare names. A Host header or a URL may write the IPv6 loopback in
# brackets; is_loopback_name removes them before looking a name up.
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
_LOOPBACK_HOST_HEADER = re.compile(r"^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$")


def is_loopback_name(name):
    """Whether a host name, with or without IPv6 brackets, names this computer."""
    value = str(name or "").strip().lower()
    if value.startswith("[") and value.endswith("]"):
        value = value[1:-1]
    return value in LOOPBACK_HOSTS


def host_header_is_loopback(header):
    """Whether a Host header names this computer.

    A page on another site that points its own name at 127.0.0.1 arrives
    with that name here, so the name, not the address connected to, decides.
    """
    value = str(header or "").strip().lower()
    if value == "::1":
        return True
    match = _LOOPBACK_HOST_HEADER.fullmatch(value)
    if not match:
        return False
    port = match.group(1)
    return port is None or 1 <= int(port) <= 65535


def display_path(path, root):
    """A path relative to root, with forward slashes, or as given when it lies outside root."""
    try:
        return Path(path).resolve().relative_to(Path(root).resolve()).as_posix()
    except ValueError:
        return str(path)


def connection_for(scheme, netloc, timeout):
    """A connection to netloc that follows no redirect and uses no proxy,
    so a request reaches the named host and nowhere else. https verifies
    the certificate with the system's trust store."""
    if scheme == "https":
        return http.client.HTTPSConnection(netloc, timeout=timeout, context=ssl.create_default_context())
    return http.client.HTTPConnection(netloc, timeout=timeout)


LAUNCH_PARAMETER = "launch"


class LaunchSession:
    """The one browser session a page on 127.0.0.1 answers.

    Any account on this computer can connect to the port, and can see a
    browser's command line, so neither the address nor anything in it may
    open the page twice. The address carries a one-time launch code. Its
    first use sets an HttpOnly, SameSite=Strict cookie holding the session
    value, and the code is spent; from then on only a request carrying that
    cookie is answered. The browser is opened on a launcher file in a
    folder only this account can read, so the code itself never appears on
    a command line, and the file is removed once the code is spent.
    """

    def __init__(self, name):
        self.name = name
        self.code = secrets.token_urlsafe(32)
        self.value = secrets.token_urlsafe(32)
        self.spent = False
        self.lock = threading.Lock()
        self.launcher = None
        self.cookie_name = f"fettle-{name}"

    def bind(self, port):
        """Name the cookie after the port: cookies are shared by every port on a host."""
        self.cookie_name = f"fettle-{self.name}-{port}"

    def launch_address(self, port):
        return f"http://127.0.0.1:{port}/?{LAUNCH_PARAMETER}={self.code}"

    def offered_code(self, path):
        """The launch code a request path carries, or an empty string."""
        values = parse_qs(urlsplit(path or "").query).get(LAUNCH_PARAMETER) or [""]
        return str(values[0] or "")

    def exchange(self, offered):
        """Spend the launch code: True once, for the right code, and never again."""
        if not offered:
            return False
        with self.lock:
            if self.spent or not hmac.compare_digest(offered.encode("utf-8"), self.code.encode("utf-8")):
                return False
            self.spent = True
        self.discard_launcher()
        return True

    def cookie(self):
        """The Set-Cookie value that admits this browser for as long as it stays open."""
        return f"{self.cookie_name}={self.value}; Path=/; HttpOnly; SameSite=Strict"

    def admits(self, cookie_header):
        """Whether a Cookie header carries this session's value."""
        # Read pair by pair: another tool on this host may have set a cookie
        # a strict parser would stop at.
        for pair in str(cookie_header or "").split(";"):
            name, _, value = pair.strip().partition("=")
            if name == self.cookie_name and hmac.compare_digest(value.strip().encode("utf-8"), self.value.encode("utf-8")):
                return True
        return False

    def handoff_page(self, title):
        """What the launch address answers: the cookie is set, then the page opens at /.

        The page moves on itself rather than by a redirect. A browser opened
        on the launcher file arrives from another site, and a redirect keeps
        that origin, so a SameSite=Strict cookie would not travel with it.
        """
        name = html.escape(title)
        return (
            "<!doctype html><html lang=\"en-GB\"><head><meta charset=\"utf-8\">"
            "<meta name=\"referrer\" content=\"no-referrer\">"
            f"<title>{name}</title></head><body>"
            f"<p><a href=\"/\">Open {name}</a></p>"
            "<script>location.replace(\"/\");</script>"
            "</body></html>"
        ).encode("utf-8")

    def write_launcher(self, port, title):
        """A file that opens the launch address, readable by this account only."""
        folder = Path(tempfile.mkdtemp(prefix=f"fettle-{self.name}-"))
        os.chmod(folder, 0o700)
        path = folder / "open.html"
        address = html.escape(self.launch_address(port))
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(
                "<!doctype html><html lang=\"en-GB\"><head><meta charset=\"utf-8\">"
                "<meta name=\"referrer\" content=\"no-referrer\">"
                f"<meta http-equiv=\"refresh\" content=\"0; url={address}\">"
                f"<title>{html.escape(title)}</title></head><body>"
                f"<p><a href=\"{address}\">Open {html.escape(title)}</a></p>"
                "</body></html>")
        self.launcher = path
        return path

    def discard_launcher(self):
        path, self.launcher = self.launcher, None
        if path:
            shutil.rmtree(path.parent, ignore_errors=True)


def origin_is_own(origin, host):
    """Whether an Origin header, when there is one, names the page's own address.

    A page on another port of this computer counts as the same site, so a
    SameSite cookie alone does not keep its requests out.
    """
    if origin is None:
        return True
    return str(origin).strip().lower() == f"http://{str(host or '').strip().lower()}"
