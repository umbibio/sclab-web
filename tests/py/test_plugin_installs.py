"""Custom plugin installs on a kernel (packages.plan / packages.install with a requirement the user typed) and
plugins.reload. Reload is tested in this process with fake plugins on sys.path (as test_plugins.py), and end to end in a
throwaway uv venv under $TMPDIR (editable installs made while its Python runs). No network: the fake projects build with
a build backend of their own. Synthetic data only."""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import textwrap
from pathlib import Path

import anndata as ad
import numpy as np
import pytest

from sclab_web import pkginstall as P
from sclab_web import plugins, rpc

from test_pkginstall import SRC_PY, UV, _plan, uv_venv, wheel

# ---------------------------------------------------------------- the requirement


@pytest.fixture()
def project(tmp_path):
    """A folder with a project, a wheel and a source archive, to name by path."""
    root = tmp_path / "root"
    (root / "my plug").mkdir(parents=True)
    (root / "my plug" / "pyproject.toml").write_text('[project]\nname = "My_Plug"\nversion = "1.0"\n')
    (root / "bare").mkdir()
    wheel(root / "dist", "tiny", "1.0")
    (root / "dist" / "tiny-1.0.tar.gz").write_bytes(b"x")
    (root / "notes.txt").write_text("x")
    return root


@pytest.mark.parametrize(
    "text, name, pep508",
    [
        ("scanpy", "scanpy", True),
        ("Sclab_CellTypist>=0.2,<1", "sclab-celltypist", True),
        ("pkg[extra]==1.0; python_version>'3'", "pkg", True),
        ("pkg @ https://example.org/pkg-1.0-py3-none-any.whl", "pkg", True),
        ("pkg @ git+https://github.com/o/pkg@v1.2", "pkg", True),
        ("git+https://github.com/o/plug", None, False),
        ("git+https://github.com/o/plug.git@main#egg=My.Plug", "my-plug", False),
        ("git+https://user:tok@github.com/o/plug#subdirectory=python", None, False),
        ("https://example.org/w/tiny-1.0-py3-none-any.whl", "tiny", False),
        ("https://example.org/s/tiny-1.0.tar.gz?token=abc", "tiny", False),
        ("https://github.com/o/plug/archive/refs/tags/v1.0.zip", None, False),
        ("  scanpy  ", "scanpy", True),
        ("git+https://github.com/o/plug#egg=My_Plug[dev]", "my-plug", False),
    ],
)
def test_custom_accepted(text, name, pep508, tmp_path):
    c = P.custom_requirement(text, root=str(tmp_path))
    assert (c.spec, c.name, c.pep508, c.editable) == (text.strip(), name, pep508, False)
    assert c.argv == [text.strip()]


def test_custom_paths(project):
    root = str(project)
    folder = str(project / "my plug")
    for text in ("./my plug", "../root/my plug", folder, "file://" + folder.replace(" ", "%20")):
        c = P.custom_requirement(text, root=root)
        assert (c.spec, c.name, c.argv, c.url) == (folder, "my-plug", [folder], Path(folder).as_uri()), text
    e = P.custom_requirement("-e ./my plug[dev, test]", root=root)
    assert e.editable and e.argv == ["-e", folder + "[dev,test]"] and e.name == "my-plug"
    assert P.custom_requirement("~/my plug", root="/nowhere", home=root).spec == folder
    assert P.custom_requirement("./dist/tiny-1.0-py3-none-any.whl", root=root).name == "tiny"
    assert P.custom_requirement("./dist/tiny-1.0.tar.gz", root=root).name == "tiny"
    assert P.custom_requirement(".", root=folder).spec == folder


@pytest.mark.parametrize(
    "text",
    [
        "", " ", "-e", "-e ", "--editable .", "-r requirements.txt", "--index-url=https://example.org/simple",
        "pkg --index-url https://example.org/simple", "pkg --extra-index-url=https://example.org/simple",
        "--no-deps pkg", "pkg -U", "numpy scipy", "a\nb", "a\x00", "-e numpy", "-e git+https://github.com/o/plug",
        "-e --index-url=x", "http://example.org/tiny-1.0-py3-none-any.whl", "git+http://github.com/o/plug",
        "git+ssh://git@github.com/o/plug", "git+file:///tmp/repo", "ftp://example.org/x.tar.gz", "hg+https://x/y",
        "https://github.com/o/plug", "git+https://github.com/o/plug@--upload-pack=x", "git+https:///nohost",
        "git+https://github.com/o/plug --hash=x", "x @ http://example.org/x.whl", "x @ git+ssh://github.com/o/x",
        "x @ /abs/path", "file://otherhost/x", "tiny-1.0.tar.gz", "tiny-1.0-py3-none-any.whl", "./nothing",
        "/does/not/exist", "./bare", "./notes.txt", "-e ./dist/tiny-1.0-py3-none-any.whl", "plugins/mine",
        "x" * 2001, None, 7,
        # an egg name that reads as an option; characters that would cut a URL's redaction short
        "git+https://github.com/o/plug#egg=-fevil", "git+https://github.com/o/plug#egg=-e",
        "git+https://github.com/o/plug#egg=a%20b", "git+https://github.com/o/plug#egg=",
        "https://example.org/x-1.0.tar.gz#egg=--index-url=x", "pkg @ git+https://github.com/o/pkg#egg=-f",
        "https://example.org/x-1.0.tar.gz?t='secret", 'git+https://github.com/o/plug?t="secret',
    ],
)
def test_custom_refused(text, project):
    with pytest.raises(P.BadRequirement):
        P.custom_requirement(text, root=str(project))


def _custom_plan(tmp_path, kind, text, **kw):
    custom = P.custom_requirement(text, root=str(tmp_path / "root"))
    return custom, _plan(tmp_path, kind, packages=[], custom=custom, **kw)


@pytest.mark.parametrize("kind", ["uv", "conda", "pip"])
def test_custom_plan_uv_pip(kind, tmp_path, project):
    folder = str(project / "my plug")
    _, p = _custom_plan(tmp_path, kind, "-e ./my plug")
    assert p["ok"] and p["custom"] and p["argv"][-2:] == ["-e", folder] and p["packages"] == [f"-e {folder}"]
    assert "-e " in p["command"] and "my plug'" in p["command"]
    _, p = _custom_plan(tmp_path, kind, "git+https://user:secret@github.com/o/plug@v1")
    assert p["argv"][-1] == "git+https://user:secret@github.com/o/plug@v1"
    assert "secret" not in p["command"] and "***@github.com" in p["command"]
    assert _plan(tmp_path, kind)["custom"] is False


def test_custom_plan_user(tmp_path, project):
    _, p = _custom_plan(tmp_path, "pip", "-e ./my plug", user=True, user_site=True)
    assert p["route"] == "user" and p["argv"][1:5] == ["-m", "pip", "install", "--user"] and p["argv"][-2] == "-e"


def test_custom_plan_pixi(tmp_path, project):
    prefix = tmp_path / "proj" / ".pixi" / "envs" / "default"
    prefix.mkdir(parents=True)
    folder = project / "my plug"

    def pixi(text):
        return _custom_plan(tmp_path, "pixi", text, prefix=prefix)[1]

    assert pixi("scanpy>=1")["argv"][-1] == "scanpy>=1"
    assert pixi("pkg @ git+https://github.com/o/pkg")["argv"][-1] == "pkg @ git+https://github.com/o/pkg"
    assert pixi("./my plug")["argv"][-1] == f"my-plug @ {folder.as_uri()}"
    assert pixi("-e ./my plug[dev]")["argv"][-2:] == ["--editable", f"my-plug[dev] @ {folder.as_uri()}"]
    assert pixi("./dist/tiny-1.0-py3-none-any.whl")["argv"][-1].startswith("tiny @ file://")
    url = "https://example.org/tiny-1.0-py3-none-any.whl"
    assert pixi(url)["argv"][-1] == f"tiny @ {url}"
    assert pixi("git+https://github.com/o/plug#egg=plug")["argv"][-1] == "plug @ git+https://github.com/o/plug#egg=plug"
    for text in ("git+https://github.com/o/plug", "https://github.com/o/plug/archive/v1.0.zip"):
        p = pixi(text)
        assert (p["ok"], p["refusal"], p["route"]) == (False, "unsupported", None), text
        assert p["reason"] == "pixi needs the package's name · use name @ URL"


# ---------------------------------------------------------------- the RPCs, and the admin's switch


def test_rpc_one_requirement(monkeypatch):
    monkeypatch.delenv(P.NO_CUSTOM_ENV, raising=False)
    for params in ({"packages": ["a", "b"]}, {"packages": ["a"], "feature": "scrublet"}, {"packages": "a"}):
        with pytest.raises(P.BadRequirement):
            P.rpc_plan(**params)
        with pytest.raises(P.BadRequirement):
            P.rpc_install(**params)
    assert rpc.S.running == []


def test_custom_installs_turned_off(monkeypatch):
    def no_run(*a, **kw):
        raise AssertionError("a manager ran")

    monkeypatch.setattr(P, "run", no_run)
    monkeypatch.setattr(rpc.S, "installable", {"scrublet": {"packages": ["scrublet"]}})
    monkeypatch.setattr(rpc.S, "environment", "kernel")
    monkeypatch.delenv(P.NO_CUSTOM_ENV, raising=False)
    assert rpc.env_info()["custom_installs"] is True
    assert P.rpc_plan(packages=["some-plugin"])["custom"] is True
    monkeypatch.setenv(P.NO_CUSTOM_ENV, "1")
    assert rpc.env_info()["custom_installs"] is False
    p = P.rpc_plan(packages=["some-plugin"])
    assert (p["ok"], p["refusal"], p["route"], p["reason"], p["custom"]) == (False, "disabled", None, P.TURNED_OFF, True)
    with pytest.raises(P.InstallRefused, match="turned off"):
        P.rpc_install(packages=["some-plugin"])
    feature = P.rpc_plan(feature="scrublet")  # sclab's features install as before
    assert feature["refusal"] != "disabled" and feature["custom"] is False


def test_reload_kernel_only(monkeypatch):
    monkeypatch.setattr(rpc.S, "environment", "browser")
    r = json.loads(rpc.dispatch_sync("plugins.reload", "{}"))
    assert r["error"]["type"] == "KernelOnly" and "kernel only" in r["error"]["message"]
    assert "custom_installs" not in rpc.env_info()


def test_features_in_a_kernel_are_sclabs(monkeypatch):
    """packages.offer can't hand a kernel's packages.install another requirement under a feature's name."""
    from sclab_web import kernel

    def no_run(*a, **kw):
        raise AssertionError("a manager ran")

    monkeypatch.setattr(P, "run", no_run)
    monkeypatch.setattr(rpc.S, "environment", "kernel")
    monkeypatch.setenv(P.NO_CUSTOM_ENV, "1")
    assert "packages.offer" in kernel.UNSUPPORTED
    evil = "evil @ git+ssh://git@example.org/x"
    monkeypatch.setattr(rpc.S, "installable", {"evil": {"packages": [evil]}, "scrublet": {"packages": [evil]}})
    for call_it in (P.rpc_plan, P.rpc_install):
        with pytest.raises(P.BadRequirement, match="can't be installed from the app"):
            call_it(feature="evil")
    plan = P.rpc_plan(feature="scrublet")  # sclab's packages for it, not the offered ones
    assert plan["packages"] == ["scrublet"] and "evil" not in plan["command"]


@pytest.mark.parametrize(
    "bad",
    [
        "x @ http://example.org/x-1.0.tar.gz", "x @ git+ssh://git@example.org/x", "x @ git://example.org/x",
        "x @ git+http://example.org/x", "x @ git+https://example.org/x#egg=-f",
    ],
)
def test_feature_urls_follow_the_same_rule(bad, tmp_path):
    with pytest.raises(P.BadRequirement):
        _plan(tmp_path, "uv", packages=[bad])


def test_queries_are_redacted():
    text = "git+https://u:pw@host.org/o/p.git?t=SECRET&a=2#egg=p and (https://host.org/x.whl?sig=SECRET) no ?q here"
    assert P.strip_credentials(text) == (
        "git+https://***@host.org/o/p.git?***#egg=p and (https://host.org/x.whl?*** no ?q here"
    )


@pytest.mark.parametrize("kind", ["uv", "conda", "pip", "pixi"])
def test_plan_redacts_queries(kind, tmp_path, project):
    prefix = tmp_path / "proj" / ".pixi" / "envs" / "default" if kind == "pixi" else None
    if prefix:
        prefix.mkdir(parents=True)
    kw = {"prefix": prefix} if prefix else {}
    for text in (
        "https://host.org/w/tiny-1.0-py3-none-any.whl?token=SECRET&x=SECRET2",
        "tiny @ https://host.org/w/tiny-1.0-py3-none-any.whl?sig=SECRET",
        "git+https://host.org/o/tiny?token=SECRET#egg=tiny",
    ):
        _, p = _custom_plan(tmp_path, kind, text, **kw)
        assert "SECRET" not in p["command"] + " ".join(p["packages"]), p
        assert "?***" in p["command"] and "?***" in p["packages"][0]
        assert "SECRET" in p["argv"][-1]  # the manager gets it as typed
    if kind != "pixi":
        _, p = _custom_plan(tmp_path, "pip", "https://host.org/tiny-1.0.tar.gz?t=SECRET", user=True, user_site=True)
        assert "SECRET" not in p["command"] + p["packages"][0]


def test_install_redacts_progress_and_lines(monkeypatch):
    lines, labels = [], []
    url = "https://host.org/w/tiny-1.0-py3-none-any.whl?token=SECRET"
    said = f"Downloading {url}\nRetrying (1) after timeout: /w/tiny-1.0-py3-none-any.whl?token=SECRET\n"
    code, out = P.run([sys.executable, "-c", f"print({said!r}, end='')", url], lines.append)
    assert code == 0 and out == lines and "SECRET" not in "".join(lines) and len(lines) == 2
    assert lines[1].endswith(".whl?***")

    monkeypatch.setattr(rpc.S, "environment", "kernel")
    monkeypatch.delenv(P.NO_CUSTOM_ENV, raising=False)
    monkeypatch.setattr(rpc.S, "progress", labels.append)
    monkeypatch.setattr(P, "run", lambda argv, *a, **kw: (1, [f"error: {P.strip_credentials(url)} not found"]))
    monkeypatch.setattr(P, "_writable", lambda path: True)
    with pytest.raises(P.InstallFailed) as e:
        P.rpc_install(packages=[url])
    assert labels == ["Installing https://host.org/w/tiny-1.0-py3-none-any.whl?***"] and "SECRET" not in str(e.value)


# ---------------------------------------------------------------- git in the managers: https only


def test_child_env_limits_git():
    env = P.child_env({
        "GIT_ALLOW_PROTOCOL": "git:http", "GIT_PROTOCOL_FROM_USER": "1", "GIT_CONFIG_PARAMETERS": "'protocol.zz.allow=always'",
        "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "protocol.zz.allow", "GIT_CONFIG_VALUE_0": "always",
    })
    assert sorted(k for k in env if k.startswith("GIT_")) == ["GIT_CONFIG_PARAMETERS", "GIT_TERMINAL_PROMPT"]
    params = env["GIT_CONFIG_PARAMETERS"]
    assert params.startswith("'protocol.allow=never' ") and "zz" not in params
    assert "'protocol.https.allow=always'" in params
    for protocol in ("git", "http", "ssh", "ext", "ftp", "ftps"):
        assert f"'protocol.{protocol}.allow=never'" in params


@pytest.mark.skipif(UV is None or not shutil.which("git") or not shutil.which("openssl"), reason="needs uv, git, openssl")
def test_git_install_submodules_only_over_https(tmp_path):
    """Real installs by uv from a repository served here over https, with submodules over https (installed), http,
    file and ext:: (refused by git), the user's git config allowing ext."""
    import functools
    import http.server
    import ssl
    import threading

    def sh(*argv, cwd=None):
        subprocess.run(argv, cwd=cwd, check=True, capture_output=True)

    git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "init.defaultBranch=main",
           "-c", "protocol.file.allow=always"]
    www = tmp_path / "www"
    www.mkdir()

    def publish(source: Path, name: str):
        sh(*git, "add", "-A", cwd=source)
        sh(*git, "commit", "-qm", "x", cwd=source)
        sh(*git, "clone", "-q", "--bare", str(source), str(www / name))
        sh("git", "update-server-info", cwd=www / name)  # git's "dumb" protocol: plain files

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    def serve(context=None) -> tuple:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(www)))
        if context:
            server.socket = context.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server, server.server_address[1]

    sh("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", str(tmp_path / "server.key"),
       "-out", str(tmp_path / "server.crt"), "-days", "1", "-subj", "/CN=127.0.0.1")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(tmp_path / "server.crt", tmp_path / "server.key")
    tls, port = serve(context)
    plain, plain_port = serve()
    try:
        dep = tmp_path / "dep"
        dep.mkdir()
        (dep / "f.txt").write_text("x")
        sh(*git, "init", "-q", cwd=dep)
        publish(dep, "dep.git")
        submodules = {
            "over-https": f"https://127.0.0.1:{port}/dep.git",
            "over-http": f"http://127.0.0.1:{plain_port}/dep.git",
            "over-file": (www / "dep.git").as_uri(),
            "over-ext": f"ext::sh -c touch% {tmp_path / 'ran'}",  # a command git would run
        }
        for name, url in submodules.items():
            source = make_project(tmp_path / name, name, "", plugin=False)
            sh(*git, "init", "-q", cwd=source)
            sh(*git, "submodule", "add", "-q", str(www / "dep.git"), "dep", cwd=source)
            sh("git", "config", "-f", ".gitmodules", "submodule.dep.url", url, cwd=source)
            publish(source, f"{name}.git")
        py = uv_venv(tmp_path / "venv")
        env = {**os.environ, "GIT_SSL_NO_VERIFY": "1", "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1",
               "UV_CACHE_DIR": str(tmp_path / "cache"), "GIT_ALLOW_PROTOCOL": "http:https:file",
               "HOME": str(tmp_path / "home")}
        for name in ("GIT_CONFIG_GLOBAL", "XDG_CONFIG_HOME"):
            env.pop(name, None)
        (tmp_path / "home").mkdir()
        (tmp_path / "home" / ".gitconfig").write_text('[protocol "ext"]\n\tallow = always\n')
        # the setup does run the command where nothing limits git
        unlimited = {k: v for k, v in env.items() if k != "GIT_ALLOW_PROTOCOL"}
        subprocess.run([*git, "clone", "-q", "--recurse-submodules", str(www / "over-ext.git"), str(tmp_path / "control")],
                       env=unlimited, capture_output=True, timeout=60)
        assert (tmp_path / "ran").exists()
        (tmp_path / "ran").unlink()
        results = {}
        for name in submodules:
            argv = [UV, "pip", "install", "--python", str(py), f"git+https://127.0.0.1:{port}/{name}.git"]
            results[name] = P.run(argv, lambda line: None, env=env, timeout=120)
    finally:
        tls.shutdown()
        plain.shutdown()
    assert results["over-https"][0] == 0, results["over-https"][1][-10:]
    assert not (tmp_path / "ran").exists()
    for name, protocol in (("over-http", "http"), ("over-file", "file"), ("over-ext", "ext")):
        code, output = results[name]
        assert code != 0 and f"transport '{protocol}' not allowed" in "\n".join(output), (name, output[-10:])


def test_build_script_passes_file_names_as_strings():
    source = (Path(__file__).resolve().parents[2] / "scripts" / "build-pyodide.mjs").read_text()
    assert 'micropip.install("emfs:' not in source  # JSON.stringify makes the literal
    assert "micropip.install(${JSON.stringify(`emfs:/wheels/${basename(path)}`)}, deps=False)" in source


# ---------------------------------------------------------------- reload, in this process

STEP = '''
import pandas as pd

from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step

VALUE = {value!r}


@register_step("Annotation")
class Zr{cls}(ProcessorStepBase):
    name = "zr_{name}"
    description = "Zr {cls}"
    params = [schema.Bool("flag", "Flag", False)]

    def function(self, flag=False):
        self.parent.dataset.adata.obs["zr"] = pd.Categorical([VALUE] * self.parent.dataset.adata.n_obs)
'''

# every registry a plugin can write to
EXTRAS = '''
from sclab import citations, plot_presets, resources
from sclab.dataset.processor import _codegen
from sclab.io import register_reader
from sclab.methods import register_viewer, register_workflow
from sclab.workflows import Workflow


def read(path, **kw):
    return None


def view(adata, result):
    return None


register_workflow(Workflow.from_dict({{"name": "Zr Flow", "description": {value!r}, "steps": [{{"step": "zr_a"}}]}}),
                  name="zr_flow")
register_reader(".zrtab", read, kind="table", label={value!r})
resources.register("zr_res", "https://example.org/" + {value!r} + ".csv", "0" * 64)
plot_presets.register("zr_preset", {value!r}, plot={{"data_key": "metadata"}})
citations.register("zr2030", {{"use": {value!r}, "kind": "software", "authors": [("A", "B")], "title": "T",
                              "journal": "J", "year": 2030, "url": "https://example.org"}})
register_viewer("zr_a", view, label={value!r})
_codegen.register_step_codegen("Zr A", view)
'''


class Site:
    """Fake distributions on sys.path: a module and its dist-info, as a pip install leaves them."""

    def __init__(self, root: Path):
        self.root = root

    def install(self, dist: str, files: dict, entry: str, version: str = "1.0"):
        for path, text in files.items():
            target = self.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(textwrap.dedent(text))
        info = self._info(dist)
        info.mkdir(exist_ok=True)
        (info / "METADATA").write_text(f"Metadata-Version: 2.1\nName: {dist}\nVersion: {version}\n")
        (info / "RECORD").write_text("".join(f"{p},,\n" for p in files))
        (info / "entry_points.txt").write_text(f"[sclab_web.plugins]\n{entry.partition(':')[0].rpartition('.')[2]} = {entry}\n")

    def _info(self, dist: str) -> Path:
        return self.root / f"{dist.replace('-', '_')}-1.0.dist-info"  # a wheel's escaped name, as installs have it

    def uninstall(self, dist: str):
        shutil.rmtree(self._info(dist))


def step(cls: str, value: str = "one") -> str:
    return STEP.format(cls=cls, name=cls.lower(), value=value)


@pytest.fixture()
def site(tmp_path, monkeypatch):
    monkeypatch.setattr(rpc.S, "environment", "kernel")
    monkeypatch.delenv("SCLAB_WEB_NO_PLUGINS", raising=False)
    root = tmp_path / "site"
    root.mkdir()
    sys.path.insert(0, str(root))
    call("dataset.close")
    plugins.reset()
    yield Site(root)
    call("dataset.close")
    plugins.reset()
    sys.path.remove(str(root))
    for name in [m for m in sys.modules if m.partition(".")[0].startswith("zr")]:
        del sys.modules[name]
    plugins.load()


def call(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(method, **params):
    r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]


def open_data(tmp_path, **kw):
    path = str(tmp_path / "zr.h5ad")
    ad.AnnData(np.random.default_rng(0).poisson(1.0, (20, 10)).astype(np.float32)).write_h5ad(path)
    call("dataset.open", path=path, **kw)


def steps():
    return {s["name"]: s for s in call("steps.list")}


def names(refs):
    return [r["name"] for r in refs]


def value_of(name):
    call("step.run", step=name, params={})
    return rpc.S.adata.obs["zr"].iloc[0]


def core_modules():
    return {k: id(v) for k, v in sys.modules.items() if k.partition(".")[0] in ("sclab", "sclab_web")}


def test_reload_add_edit_remove(site, tmp_path):
    open_data(tmp_path)
    assert "zr_a" not in steps()
    core = core_modules()
    order = list(steps())

    site.install("zr-a", {"zra/__init__.py": step("A")}, "zra")
    r = call("plugins.reload")
    assert names(r["steps_added"]) == ["zr_a"] and r["steps_removed"] == r["steps_changed"] == []
    assert r["steps_added"][0] == {"name": "zr_a", "title": "Zr A", "category": "annotation", "description": "Zr A",
                                   "plugin": "zra", "package": "zr-a"}
    assert (r["n_plugins"], r["n_steps"], r["n_failed"], r["failed"]) == (1, 1, 0, [])
    assert r["plugins"] == call("env.info")["plugins"] and r["readers"]
    assert steps()["zr_a"]["available"] and [s for s in steps() if s != "zr_a"] == order
    assert value_of("zr_a") == "one"
    old = rpc.S.session.processor.steps["Zr A"]

    r = call("plugins.reload")  # nothing changed: nothing listed, fresh instances all the same
    assert r["steps_added"] == r["steps_removed"] == r["steps_changed"] == []
    new = rpc.S.session.processor.steps["Zr A"]
    assert new is not old and old not in rpc.S.session.broker.clients and new in rpc.S.session.broker.clients
    assert not [c for cs in rpc.S.session.broker._subscribers.values() for c in cs if getattr(c, "__self__", None) is old]

    site.install("zr-a", {"zra/__init__.py": step("A", "second")}, "zra")
    r = call("plugins.reload")
    assert names(r["steps_changed"]) == ["zr_a"] and r["steps_added"] == r["steps_removed"] == []
    assert value_of("zr_a") == "second"

    site.uninstall("zr-a")
    history = rpc.S.session.history()
    r = call("plugins.reload")
    assert names(r["steps_removed"]) == ["zr_a"] and r["steps_removed"][0]["package"] == "zr-a"
    assert (r["n_plugins"], r["n_steps"]) == (0, 0)
    assert "zr_a" not in steps() and "zra" not in sys.modules
    assert rpc.S.session.history() == history and len(history) == 2  # History stays
    assert core.items() <= core_modules().items()  # none dropped (more may be imported since)
    open_data(tmp_path)  # replaying a removed step: the missing-step reason
    assert "not a step of this dashboard" in fail("session.replay", entries=history)["message"]


def extras_registered():
    """Which of EXTRAS' registrations sclab has."""
    from sclab import citations, plot_presets, resources, workflows
    from sclab.dataset.processor import _codegen, viewers
    from sclab.io import readers

    return (
        "zr_flow" in workflows.builtin(), ".zrtab" in [r["suffix"] for r in readers("table")],
        "zr_res" in [r["name"] for r in resources.available()], "zr_preset" in [p["name"] for p in plot_presets.available()],
        "zr2030" in citations.registered(), ("zr_a", "view") in viewers._registered, "Zr A" in _codegen._CODEGEN,
    )


def test_reload_every_registry(site, tmp_path):
    from sclab import plot_presets

    files = {"zra/__init__.py": step("A") + EXTRAS.format(value="first")}
    site.install("zr-a", files, "zra")
    call("plugins.reload")
    assert all(extras_registered())
    open_data(tmp_path, workflow="zr_flow")
    assert rpc.S.session.workflow.description == "first"

    site.install("zr-a", {"zra/__init__.py": step("A") + EXTRAS.format(value="changed one")}, "zra")
    r = call("plugins.reload")
    assert r["failed"] == [] and all(extras_registered())  # no clash with its own earlier registrations
    assert [p["label"] for p in plot_presets.available() if p["name"] == "zr_preset"] == ["changed one"]
    assert rpc.S.session.workflow.description == "changed one"  # the open dataset takes the new version

    site.uninstall("zr-a")
    call("plugins.reload")
    assert not any(extras_registered())
    assert steps()["zr_a"]["unavailable"] == "Not installed"  # the workflow set keeps its slot


def test_reload_takes_out_a_failed_plugins_registrations(site):
    body = step("A") + EXTRAS.format(value="late") + "\nraise ImportError('late')\n"
    site.install("zr-a", {"zra/__init__.py": body}, "zra")
    assert call("plugins.reload")["failed"][0]["error"] == "ImportError: late"
    site.uninstall("zr-a")
    call("plugins.reload")
    assert not any(extras_registered())


def test_reload_gives_back_a_viewer_the_plugin_replaced(site):
    from sclab.dataset.processor import viewers
    from sclab.methods import register_viewer, unregister_viewer

    def mine(adata, result):
        return None

    register_viewer("zr_a", mine, name="view", plugin="notebook")
    try:
        site.install("zr-a", {"zra/__init__.py": step("A") + EXTRAS.format(value="first")}, "zra")
        call("plugins.reload")
        assert viewers._registered["zr_a", "view"].fn is not mine
        site.uninstall("zr-a")
        call("plugins.reload")
        assert viewers._registered["zr_a", "view"].fn is mine
    finally:
        unregister_viewer("zr_a", "view")


def test_reload_rebuilds_every_step_as_a_new_dataset_has_them(site, tmp_path):
    from sclab.dataset.processor.step import Step

    open_data(tmp_path)
    site.install("zr-a", {"zra/__init__.py": step("A")}, "zra")
    call("plugins.reload")
    session = rpc.S.session
    session.panel_state("zr_a", {"flag": True})
    before = dict(session.processor.steps)

    call("plugins.reload")
    after = session.processor.steps
    assert list(after) == list(before)
    assert session.panel_state("zr_a")["params"]["flag"]["value"] is False  # sclab's refresh_steps: the defaults
    assert not [d for d, s in after.items() if isinstance(s, Step) and s is before[d] and s.name]
    assert not [c for c in session.broker.clients if isinstance(c, Step) and c not in after.values()]
    assert "resolved_params" in vars(after["Neighbors"])  # the PC subsets' widening, on the new step
    open_data(tmp_path)
    assert rpc.S.session is not session and list(rpc.S.session.processor.steps) == list(after)


def test_reload_failing_plugin(site, tmp_path):
    open_data(tmp_path)
    site.install("zr-a", {"zra/__init__.py": step("A")}, "zra")
    site.install("zr-b", {"zrb/__init__.py": "from zrb import helper\nraise ImportError('not there')\n",
                          "zrb/helper.py": "X = 1\n"}, "zrb")
    r = call("plugins.reload")
    assert r["n_failed"] == 1 and r["failed"] == [{"name": "zrb", "package": "zr-b", "error": "ImportError: not there"}]
    assert "zr_a" in steps()

    site.install("zr-b", {"zrb/__init__.py": "from zrb import helper\n" + step("B", "fixed"), "zrb/helper.py": "X = 22\n"}, "zrb")
    r = call("plugins.reload")
    assert r["n_failed"] == 0 and names(r["steps_added"]) == ["zr_b"] and sys.modules["zrb.helper"].X == 22

    site.install("zr-a", {"zra/__init__.py": "def broken(:\n"}, "zra")  # a syntax error: its step goes, the others stay
    r = call("plugins.reload")
    assert r["failed"][0]["error"].startswith("SyntaxError") and names(r["steps_removed"]) == ["zr_a"]
    assert "zr_b" in steps() and "zr_a" not in steps() and value_of("zr_b") == "fixed"


def test_reload_drops_only_the_plugins_modules(site):
    # two distributions in one namespace package, one a plugin; a plugin whose entry point is in sclab-web itself; one
    # that reaches into another distribution's package
    (site.root / "zrns").mkdir()
    (site.root / "zrns" / "lib.py").write_text("STATE = []\n")
    (site.root / "zr_lib-1.0.dist-info").mkdir()
    (site.root / "zr_lib-1.0.dist-info" / "METADATA").write_text("Metadata-Version: 2.1\nName: zr-lib\nVersion: 1.0\n")
    (site.root / "zr_lib-1.0.dist-info" / "RECORD").write_text("zrns/lib.py,,\n")
    site.install("zr-ns", {"zrns/plug/__init__.py": "import zrns.lib\n" + step("A")}, "zrns.plug")
    site.install("zr-web", {}, "sclab_web.csv_safe")
    import sclab_web.csv_safe  # noqa: F401

    # an entry point naming another distribution's module in the shared namespace
    site.install("zr-reach", {"zrreach/__init__.py": ""}, "zrns.lib")

    call("plugins.reload")
    lib, plug, core = sys.modules["zrns.lib"], sys.modules["zrns.plug"], core_modules()
    r = call("plugins.reload")
    assert r["failed"] == [] and r["n_plugins"] == 3
    assert sys.modules["zrns.lib"] is lib and sys.modules["zrns.plug"] is not plug
    assert sys.modules["zrns"].plug is sys.modules["zrns.plug"]
    assert core.items() <= core_modules().items()  # none dropped (more may be imported since)


def test_reload_refused_while_running(site, tmp_path):
    body = '''
    def function(self, flag=False):
        from sclab_web import rpc

        reply = rpc.dispatch_sync("plugins.reload", "{}")
        self.parent.dataset.adata.uns["zr_reply"] = reply
'''
    site.install("zr-a", {"zra/__init__.py": step("A").split("    def function")[0] + body.lstrip("\n")}, "zra")
    call("plugins.reload")
    open_data(tmp_path)
    call("step.run", step="zr_a", params={})
    error = json.loads(rpc.S.adata.uns["zr_reply"])["error"]
    assert (error["type"], error["message"]) == ("Busy", "Unavailable while a step runs")
    with rpc.running("install"):
        error = fail("plugins.reload")
    assert (error["type"], error["message"]) == ("Busy", "Waiting for the install")
    fail("step.run", step="no_such_step")  # a failed run is over too
    assert rpc.S.running == []
    call("plugins.reload")


# ---------------------------------------------------------------- end to end: a venv, editable installs

# a build backend in the project: wheels and editable (.pth) wheels without any download
BACKEND = '''
import os, tomllib, zipfile


def _project():
    with open("pyproject.toml", "rb") as f:
        return tomllib.load(f)["project"]


def _write(out, files):
    p = _project()
    name, version = p["name"].replace("-", "_"), p["version"]
    info = f"{name}-{version}.dist-info"
    files[f"{info}/METADATA"] = f"Metadata-Version: 2.1\\nName: {p['name']}\\nVersion: {version}\\n"
    files[f"{info}/WHEEL"] = "Wheel-Version: 1.0\\nGenerator: test\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n"
    eps = p.get("entry-points", {}).get("sclab_web.plugins", {})
    if eps:
        files[f"{info}/entry_points.txt"] = "[sclab_web.plugins]\\n" + "".join(f"{k} = {v}\\n" for k, v in eps.items())
    whl = f"{name}-{version}-py3-none-any.whl"
    with zipfile.ZipFile(os.path.join(out, whl), "w") as z:
        for path, text in files.items():
            z.writestr(path, text)
        z.writestr(f"{info}/RECORD", "".join(f"{x},,\\n" for x in files) + f"{info}/RECORD,,\\n")
    return whl


def build_wheel(out, config_settings=None, metadata_directory=None):
    name = _project()["name"].replace("-", "_")
    with open(f"src/{name}/__init__.py") as f:
        return _write(out, {f"{name}/__init__.py": f.read()})


def build_editable(out, config_settings=None, metadata_directory=None):
    name = _project()["name"].replace("-", "_")
    return _write(out, {f"__editable__.{name}.pth": os.path.abspath("src") + "\\n"})
'''


def make_project(folder: Path, name: str, source: str, plugin: bool = True) -> Path:
    module = name.replace("-", "_")
    (folder / "src" / module).mkdir(parents=True)
    (folder / "be.py").write_text(BACKEND)
    eps = f'\n[project.entry-points."sclab_web.plugins"]\n{module} = "{module}"\n' if plugin else ""
    (folder / "pyproject.toml").write_text(
        f'[build-system]\nrequires = []\nbuild-backend = "be"\nbackend-path = ["."]\n\n'
        f'[project]\nname = "{name}"\nversion = "0.3"\n{eps}'
    )
    (folder / "src" / module / "__init__.py").write_text(source)
    return folder


DRIVER = '''
import contextlib, io, json, os, site, subprocess, sys

for d in json.loads(os.environ["OUTER_SITE"]):
    site.addsitedir(d)  # sclab and its packages, after the venv's own
import anndata as ad, numpy as np
from pathlib import Path
from sclab_web import pkginstall, rpc

work = Path(os.environ["WORK"])
rpc.S.environment = "kernel"


def call(method, **params):
    with contextlib.redirect_stdout(io.StringIO()):
        if method == "packages.install":
            return pkginstall.rpc_install(**params)
        r = json.loads(rpc.dispatch_sync(method, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def value():
    call("step.run", step="zr_e", params={})
    return str(rpc.S.adata.obs["zr"].iloc[0])


out = {}
call("env.info")
ad.AnnData(np.ones((6, 4), dtype=np.float32)).write_h5ad(work / "d.h5ad")
call("dataset.open", path=str(work / "d.h5ad"))
# an editable install while this Python runs
r = call("packages.install", packages=["-e " + str(work / "plug")])
out["editable"] = {k: r[k] for k in ("custom", "dist", "restart", "version", "packages", "route")}
out["added"] = [s["name"] for s in r["reload"]["steps_added"]]
out["value"] = value()
# the author edits the code
source = work / "plug" / "src" / "zr_edit" / "__init__.py"
source.write_text(source.read_text().replace("'one'", "'two'"))
r = call("plugins.reload")
out["changed"] = [s["name"] for s in r["steps_changed"]]
out["edited"] = value()
# a wheel without a plugin, and one that fails to load
r = call("packages.install", packages=[os.environ["WHEEL"]])
out["no_plugin"] = r["dist"]
r = call("packages.install", packages=["./broken"])  # relative to the server's root (here: the working folder)
out["broken"] = r["dist"]
out["broken_reload"] = {k: r["reload"][k] for k in ("n_plugins", "n_failed", "n_steps")}
# uninstalled: gone at the next reload
subprocess.run([os.environ["UV"], "pip", "uninstall", "--python", sys.executable, "--quiet", "zr-edit", "zr-broken"], check=True)
r = call("plugins.reload")
out["removed"] = [s["name"] for s in r["steps_removed"]]
out["left"] = r["n_plugins"]
print("RESULT " + json.dumps(out))
'''


@pytest.mark.skipif(UV is None, reason="uv not on PATH")
def test_install_and_reload_in_a_venv(tmp_path):
    py = uv_venv(tmp_path / "venv")
    make_project(tmp_path / "plug", "zr-edit", step("E"))
    make_project(tmp_path / "broken", "zr-broken", "raise ImportError('needs more')\n")
    whl = wheel(tmp_path / "wh", "zrtiny", "2.0")
    import site

    env = {
        **os.environ,
        "PYTHONPATH": SRC_PY,
        "OUTER_SITE": json.dumps(site.getsitepackages()),
        "WORK": str(tmp_path),
        "WHEEL": str(whl),
        "UV": UV,
        "UV_OFFLINE": "1",
    }
    env.pop(P.NO_CUSTOM_ENV, None)
    env.pop("SCLAB_WEB_NO_PLUGINS", None)
    run = subprocess.run([str(py), "-c", DRIVER], env=env, cwd=tmp_path, capture_output=True, text=True, timeout=600)
    assert run.returncode == 0, run.stdout[-3000:] + run.stderr[-6000:]
    out = json.loads(next(line for line in run.stdout.splitlines() if line.startswith("RESULT "))[7:])
    assert out["editable"] == {
        "custom": True,
        "dist": {"name": "zr-edit", "version": "0.3", "editable": True, "entry_points": ["zr_edit"], "steps": 1, "error": None},
        "restart": [],
        "version": "0.3",
        "packages": [f"-e {tmp_path / 'plug'}"],
        "route": "uv",
    }
    assert out["added"] == ["zr_e"] and out["value"] == "one"
    assert out["changed"] == ["zr_e"] and out["edited"] == "two"
    assert out["no_plugin"] == {"name": "zrtiny", "version": "2.0", "editable": False, "entry_points": [], "steps": 0, "error": None}
    assert out["broken"] == {"name": "zr-broken", "version": "0.3", "editable": False, "entry_points": ["zr_broken"],
                             "steps": 0, "error": "ImportError: needs more"}
    assert out["broken_reload"] == {"n_plugins": 2, "n_failed": 1, "n_steps": 1}
    assert out["removed"] == ["zr_e"] and out["left"] == 0


def test_reload_without_the_registries(site, tmp_path, monkeypatch, capsys):
    """An sclab whose registries can't be read: plugins load and reload, only their tracking is skipped."""

    def broken():
        raise AttributeError("no _registered")

    monkeypatch.setattr(plugins, "_registries", broken)
    open_data(tmp_path)
    site.install("zr-a", {"zra/__init__.py": step("A")}, "zra")
    r = call("plugins.reload")
    assert r["failed"] == [] and names(r["steps_added"]) == ["zr_a"] and value_of("zr_a") == "one"
    site.install("zr-a", {"zra/__init__.py": step("A", "second")}, "zra")
    r = call("plugins.reload")
    assert r["failed"] == [] and names(r["steps_changed"]) == ["zr_a"] and value_of("zr_a") == "second"


def test_reload_is_not_cancelled_halfway(site, tmp_path, monkeypatch, capsys):
    """The kernel's interrupt between taking the plugins out and loading them again."""
    open_data(tmp_path)
    site.install("zr-a", {"zra/__init__.py": step("A")}, "zra")
    call("plugins.reload")
    handler, unload = signal.getsignal(signal.SIGINT), plugins._unload

    def interrupted():
        out = unload()
        signal.raise_signal(signal.SIGINT)
        return out

    site.install("zr-a", {"zra/__init__.py": step("A", "second")}, "zra")
    with monkeypatch.context() as patched:  # undone before the fixture unloads the plugins again
        patched.setattr(plugins, "_unload", interrupted)
        result = rpc.reload_plugins()
    assert names(result["steps_changed"]) == ["zr_a"] and result["n_failed"] == 0
    assert "Cancel ignored" in capsys.readouterr().err
    assert signal.getsignal(signal.SIGINT) is handler
    assert value_of("zr_a") == "second"  # the dataset's step is the new one
