"""Jupyter server extension: serves the kernel-only web build at ``{base_url}sclab/``.

The build (``npm run build:kernel``) is bundled in the wheel as ``sclab_web/static/``. ``index.html`` gets the
connection profile injected; every route needs Jupyter's login (an unauthenticated request is redirected to the
login page). Auto-enabled by ``jupyter-config/jupyter_server_config.d/sclab_web.json``.
"""

from __future__ import annotations

import json
from pathlib import Path

from jupyter_server.base.handlers import AuthenticatedFileHandler, JupyterHandler
from jupyter_server.utils import url_path_join
from tornado import web

STATIC = Path(__file__).resolve().parent / "static"
MOUNT = "sclab/"


def profile_tag(base_url: str) -> str:
    """The script tag the app reads (``#sclab-kernel``): a same-origin KernelProfile without a token (the cookie
    login covers it)."""
    data = json.dumps({"baseUrl": base_url, "sameOrigin": True})
    # nothing in the JSON may close the tag
    data = data.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return f'<script id="sclab-kernel" type="application/json">{data}</script>'


def inject(html: str, base_url: str) -> str:
    tag = profile_tag(base_url)
    i = html.lower().find("</head>")
    return html[:i] + tag + html[i:] if i >= 0 else tag + html


class IndexHandler(JupyterHandler):
    @web.authenticated
    async def get(self) -> None:
        index = STATIC / "index.html"
        if not index.is_file():
            raise web.HTTPError(503, "The sclab web build is missing from this install (npm run build:kernel)")
        # the app's cookie mode sends the _xsrf cookie back as X-XSRFToken on its POSTs (a kernel start, an interrupt):
        # this page is the app's only visit, so the cookie is set here (a static page doesn't touch it on its own)
        self.xsrf_token  # noqa: B018
        self.set_header("Content-Type", "text/html; charset=UTF-8")
        self.set_header("Cache-Control", "no-cache")
        self.finish(inject(index.read_text(encoding="utf-8"), self.base_url))


class StaticHandler(AuthenticatedFileHandler):
    """The build's other files, behind the same login."""


class RedirectToIndex(JupyterHandler):
    @web.authenticated
    def get(self) -> None:
        self.redirect(url_path_join(self.base_url, MOUNT))


def _jupyter_server_extension_points() -> list[dict]:
    return [{"module": "sclab_web.server"}]


def _load_jupyter_server_extension(serverapp) -> None:
    base = serverapp.web_app.settings["base_url"]
    mount = url_path_join(base, MOUNT)
    serverapp.web_app.add_handlers(
        ".*$",
        [
            (url_path_join(base, "sclab"), RedirectToIndex),
            (mount, IndexHandler),
            (mount + r"index\.html", IndexHandler),
            (mount + r"(.*)", StaticHandler, {"path": str(STATIC), "default_filename": "index.html"}),
        ],
    )
    serverapp.log.info("sclab-web: app at %s", mount)
