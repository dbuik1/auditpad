"""Where the private overlay is.

An organisation keeps the material that must never reach a public output -
its own report formats, its question pack and profile, its house style, the
leak-scan string list and the smokes that pin them - in an overlay folder
outside the public tree. Every tool and smoke finds it through this one
rule, so moving the overlay never needs a code change:

1. ``FETTLE_OVERLAY``, when it is set. An empty value turns the overlay
   off, and a value naming no folder finds none.
2. Otherwise a ``fettle-private`` folder beside the repository, when there
   is one.
3. Otherwise the repository's own ``private/`` folder, when there is one:
   the stand-in the overlay lives in until it moves out.

``tools/fettle-overlay.js`` applies the same rule for the JavaScript tools,
and ``tests/python/smoke_fettle_overlay.py`` checks that the two agree.

A smoke that lives in the overlay finds the product through
``FETTLE_ROOT``, which ``tests/run_all.js`` sets for every smoke it runs.
"""
import os

OVERLAY_ENV = 'FETTLE_OVERLAY'
ROOT_ENV = 'FETTLE_ROOT'
OVERLAY_SIBLING = 'fettle-private'
IN_REPOSITORY_OVERLAY = 'private'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def product_root(environ=None):
    """The product repository: FETTLE_ROOT when it is set, else this checkout."""
    environ = os.environ if environ is None else environ
    configured = (environ.get(ROOT_ENV) or '').strip()
    return os.path.abspath(configured) if configured else ROOT


def overlay_root(environ=None, root=None):
    """The overlay folder, or None when there is none to read."""
    environ = os.environ if environ is None else environ
    root = ROOT if root is None else os.fspath(root)
    if OVERLAY_ENV in environ:
        configured = (environ[OVERLAY_ENV] or '').strip()
        return os.path.abspath(configured) if configured and os.path.isdir(configured) else None
    sibling = os.path.abspath(os.path.join(root, os.pardir, OVERLAY_SIBLING))
    if os.path.isdir(sibling):
        return sibling
    in_repository = os.path.abspath(os.path.join(root, IN_REPOSITORY_OVERLAY))
    return in_repository if os.path.isdir(in_repository) else None


def private_file(relative, environ=None, root=None):
    """A private document by its repository-relative path: the overlay's
    copy when it has one, else the copy still in the repository, else None.
    The fallback lets the same smoke run before and after the move."""
    root = ROOT if root is None else os.fspath(root)
    parts = str(relative).split('/')
    overlay = overlay_root(environ, root)
    candidates = ([os.path.join(overlay, *parts)] if overlay else []) + [os.path.join(root, *parts)]
    return next((candidate for candidate in candidates if os.path.isfile(candidate)), None)
