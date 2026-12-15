"""Jupyter server extension: serves the kernel-only web build at ``{base_url}sclab/``.

The build (``npm run build:kernel``) is bundled in the wheel as ``sclab_web/static/``. ``index.html`` gets the
connection profile injected and needs Jupyter's login (an unauthenticated request is redirected to the login page).
The build's other files (scripts, styles, the favicon) are served without a login, as Jupyter's own ``/static/``: they
are the app's public code, hold no user data, and a browser loads them as module scripts (CORS mode, no way to add an
XSRF header), which a JupyterHub single-user server refuses to authenticate by cookie. Auto-enabled by
``jupyter-config/jupyter_server_config.d/sclab_web.json``.

With JupyterLab installed (``sclab-web[lab]``) the server serves it at ``{base_url}lab`` too (its own server
extension); the profile then says where (``lab``), and the app offers "Open in JupyterLab" and "Open a notebook on this
kernel".

Under ``jupyterhub-singleuser`` (setup 4, docs/contracts/kernel-backends.md) the profile also says so: ``hub`` with the
server's owner, its name and the Hub's control panel and login URLs. Nothing secret goes into the page: no token (the
single-user server's ``JUPYTERHUB_API_TOKEN`` included), no cookie value.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from jupyter_server.auth.decorator import allow_unauthenticated
from jupyter_server.base.handlers import FileFindHandler, JupyterHandler
from jupyter_server.utils import url_path_join
from tornado import web

STATIC = Path(__file__).resolve().parent / "static"
MOUNT = "sclab/"


def hub_info(identity_provider, environ=None) -> dict | None:
    """The JupyterHub fields of the profile, or None when this server is not a Hub's single-user server.

    A Hub server is told by its identity provider (``jupyterhub-singleuser`` installs one with ``hub_auth``), not by the
    environment alone: a server started by hand in a Hub terminal inherits the ``JUPYTERHUB_*`` variables too. Only
    non-secret values: the owner (``JUPYTERHUB_USER``), the server's name (``JUPYTERHUB_SERVER_NAME``, '' for the
    default one), the Hub's prefix and, from them, its control panel and login URLs (absolute only when the Hub has its
    own host, ``JUPYTERHUB_HOST``, with per-user subdomains)."""
    hub_auth = getattr(identity_provider, "hub_auth", None)
    if hub_auth is None:
        return None
    env = os.environ if environ is None else environ
    prefix = str(getattr(hub_auth, "hub_prefix", "") or "/hub/")
    host = str(getattr(hub_auth, "hub_host", "") or "")
    return {
        "user": env.get("JUPYTERHUB_USER", ""),
        "server_name": env.get("JUPYTERHUB_SERVER_NAME", ""),
        "hub_prefix": prefix,
        "control_panel": host + url_path_join(prefix, "home"),
        "login": host + url_path_join(prefix, "login"),
    }


def lab_url(serverapp) -> str | None:
    """Where this server serves JupyterLab (``{base_url}lab``), or None when it doesn't (not installed, or the
    ``jupyterlab`` server extension disabled)."""
    mgr = getattr(serverapp, "extension_manager", None)
    if mgr is None:
        return None
    ext = mgr.extensions.get("jupyterlab")
    if ext is None or not ext.enabled or not mgr.linked_extensions.get("jupyterlab"):
        return None
    for app in mgr.extension_apps.get("jupyterlab", ()):
        url = getattr(app, "app_url", None)
        if isinstance(url, str) and url:
            return url_path_join(serverapp.base_url, url)
    return None


def profile_tag(base_url: str, hub: dict | None = None, lab: str | None = None) -> str:
    """The script tag the app reads (``#sclab-kernel``): a same-origin KernelProfile without a token (the cookie
    login covers it); under a Hub, its ``hub`` fields; ``lab``: JupyterLab's path on this server, when it serves it."""
    profile: dict = {"baseUrl": base_url, "sameOrigin": True}
    if hub:
        profile["hub"] = hub
    if lab:
        profile["lab"] = lab
    data = json.dumps(profile)
    # nothing in the JSON may close the tag
    data = data.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return f'<script id="sclab-kernel" type="application/json">{data}</script>'


def inject(html: str, base_url: str, hub: dict | None = None, lab: str | None = None) -> str:
    tag = profile_tag(base_url, hub, lab)
    i = html.lower().find("</head>")
    return html[:i] + tag + html[i:] if i >= 0 else tag + html


class IndexHandler(JupyterHandler):
    @web.authenticated
    async def get(self) -> None:
        index = STATIC / "index.html"
        if not index.is_file():
            raise web.HTTPError(503, "The sclab web build is missing from this install (npm run build:kernel)")
        # the app's cookie mode sends the _xsrf cookie back as X-XSRFToken on its requests (a kernel start, an
        # interrupt; under a Hub every one): this page is the app's only visit, so the cookie is set here (a static page
        # doesn't touch it on its own)
        self.xsrf_token  # noqa: B018
        self.set_header("Content-Type", "text/html; charset=UTF-8")
        self.set_header("Cache-Control", "no-cache")
        hub = hub_info(self.identity_provider)
        self.finish(inject(index.read_text(encoding="utf-8"), self.base_url, hub, lab_url(self.serverapp)))


class StaticHandler(FileFindHandler):
    """The build's other files, without a login (as Jupyter's /static/). Never index.html: only IndexHandler serves
    the page (with its profile)."""

    # its own lookup cache (FileFindHandler's class-level one is shared with Jupyter's /static/)
    _static_paths: dict[str, str] = {}

    @allow_unauthenticated
    def get(self, path: str, include_body: bool = True):
        return super().get(path, include_body)

    @allow_unauthenticated
    def head(self, path: str):
        return super().head(path)

    def validate_absolute_path(self, root: str, absolute_path: str) -> str | None:
        # any spelling of the page (./index.html, a/../index.html, %69ndex.html) resolves here
        if absolute_path and os.path.realpath(absolute_path) == os.path.realpath(STATIC / "index.html"):
            raise web.HTTPError(404)
        return super().validate_absolute_path(root, absolute_path)


class RedirectToIndex(JupyterHandler):
    @web.authenticated
    def get(self) -> None:
        self.redirect(url_path_join(self.base_url, MOUNT))


def _jupyter_server_extension_points() -> list[dict]:
    return [{"module": "sclab_web.server"}]


def cull_env(kernel_manager, environ=None) -> dict | None:
    """Put the server's idle-kernel culling (``MappingKernelManager.cull_idle_timeout``, ``cull_interval``) into the
    environment the kernels it starts inherit: ``SCLAB_WEB_CULL_IDLE`` / ``SCLAB_WEB_CULL_INTERVAL`` (seconds). The app
    reads it from the kernel (sclab_web.kernel.cull) for Running kernels. Off: both removed."""
    env = os.environ if environ is None else environ
    try:
        idle = int(getattr(kernel_manager, "cull_idle_timeout", 0) or 0)
        interval = int(getattr(kernel_manager, "cull_interval", 0) or 0)
    except (TypeError, ValueError):
        idle = interval = 0
    if idle <= 0:
        env.pop("SCLAB_WEB_CULL_IDLE", None)
        env.pop("SCLAB_WEB_CULL_INTERVAL", None)
        return None
    env["SCLAB_WEB_CULL_IDLE"] = str(idle)
    env["SCLAB_WEB_CULL_INTERVAL"] = str(interval)
    return {"idle": idle, "interval": interval}


def _load_jupyter_server_extension(serverapp) -> None:
    cull_env(getattr(serverapp, "kernel_manager", None))
    base = serverapp.web_app.settings["base_url"]
    mount = url_path_join(base, MOUNT)
    serverapp.web_app.add_handlers(
        ".*$",
        [
            (url_path_join(base, "sclab"), RedirectToIndex),
            (mount, IndexHandler),
            (mount + r"index\.html", IndexHandler),
            (mount + r"(.*)", StaticHandler, {"path": str(STATIC)}),
        ],
    )
    serverapp.log.info("sclab-web: app at %s", mount)
