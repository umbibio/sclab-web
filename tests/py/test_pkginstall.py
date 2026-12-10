"""Package installs into a kernel's environment (sclab_web.pkginstall): plans per manager, PEP 508 checks, refusals, and
real installs of tiny local wheels into throwaway venvs under $TMPDIR (uv; pip when the interpreter has ensurepip).
No network: every wheel is built here and installed by a direct file:// reference."""

from __future__ import annotations

import _thread
import json
import os
import shutil
import stat
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path

import pytest

from sclab_web import pkginstall as P

UV = shutil.which("uv")
SRC_PY = str(Path(__file__).resolve().parents[2] / "src" / "py")


def wheel(dest: Path, name: str, version: str, body: str = "") -> Path:
    """A minimal pure-Python wheel: module ``name`` with ``__version__``."""
    dest.mkdir(parents=True, exist_ok=True)
    whl = dest / f"{name}-{version}-py3-none-any.whl"
    info = f"{name}-{version}.dist-info"
    files = {
        f"{name}/__init__.py": f"__version__ = {version!r}\n{body}",
        f"{info}/METADATA": f"Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n",
        f"{info}/WHEEL": "Wheel-Version: 1.0\nGenerator: test\nRoot-Is-Purelib: true\nTag: py3-none-any\n",
        f"{info}/top_level.txt": f"{name}\n",
    }
    with zipfile.ZipFile(whl, "w") as z:
        for path, text in files.items():
            z.writestr(path, text)
        z.writestr(f"{info}/RECORD", "".join(f"{p},,\n" for p in files) + f"{info}/RECORD,,\n")
    return whl


def uv_venv(path: Path) -> Path:
    subprocess.run([UV, "venv", "--offline", "--quiet", "--python", sys.executable, str(path)], check=True, env={**os.environ, "VIRTUAL_ENV": ""})
    return path / "bin" / "python"


def env_of(py: Path) -> dict:
    """plan()'s environment parameters for another interpreter (a throwaway venv)."""
    code = (
        "import json, site, sys, sysconfig; p = sysconfig.get_paths();"
        "print(json.dumps({'prefix': sys.prefix, 'purelib': p['purelib'], 'scripts': p['scripts'],"
        " 'user_base': site.getuserbase(), 'user_site': bool(site.ENABLE_USER_SITE)}))"
    )
    out = json.loads(subprocess.run([str(py), "-c", code], check=True, capture_output=True, text=True).stdout)
    return {**out, "python": str(py)}


def dists_of(py: Path) -> dict:
    code = "import json; from importlib import metadata as m; print(json.dumps({d.metadata['Name'].lower(): d.version for d in m.distributions()}))"
    return json.loads(subprocess.run([str(py), "-c", code], check=True, capture_output=True, text=True).stdout)


needs_uv = pytest.mark.skipif(UV is None, reason="uv not on PATH")


# ---------------------------------------------------------------- PEP 508 and text


@pytest.mark.parametrize("ok", ["scrublet", "scvi-tools>=1.2", "pkg[extra]==1.0", "a.b_c-d", "x; python_version>'3'", "tiny @ file:///tmp/tiny-1.0-py3-none-any.whl"])
def test_requirements_accepted(ok):
    assert P.requirement(ok)[0] == ok


@pytest.mark.parametrize(
    "bad",
    ["", " ", "-r requirements.txt", "--index-url=https://x", "-e .", "a b", "x\n-e y", "x\0", "/abs/path", "./rel", "../up", "https://h/x.whl", "x==", "x[", "x>=1,,2", 7, None],
)
def test_requirements_refused(bad):
    with pytest.raises(P.BadRequirement):
        P.requirement(bad)


def test_plan_checks_every_requirement(tmp_path):
    with pytest.raises(P.BadRequirement):
        P.plan(["ok", "--pre"], manager={"kind": "pip"}, python="/py", prefix=str(tmp_path), purelib=str(tmp_path))
    with pytest.raises(P.BadRequirement):
        P.plan([], manager={"kind": "pip"}, python="/py", prefix=str(tmp_path), purelib=str(tmp_path))


def test_strip_credentials():
    s = "Looking in indexes: https://alice:s3cret@pypi.example.org/simple, http://tok@h:8080/x \x1b[31mred\x1b[0m"
    out = P.strip_credentials(s)
    assert "s3cret" not in out and "alice" not in out and "tok@" not in out
    assert out == "Looking in indexes: https://***@pypi.example.org/simple, http://***@h:8080/x red"


def test_command_has_no_credentials(tmp_path):
    p = P.plan(["tiny @ https://alice:s3cret@idx.example/tiny-1.0-py3-none-any.whl"], manager={"kind": "pip"}, python="/py", prefix=str(tmp_path), purelib=str(tmp_path))
    assert "s3cret" not in p["command"] and "https://***@idx.example/" in p["command"]


def test_child_env_drops_tokens():
    env = P.child_env({"JUPYTER_TOKEN": "t", "JUPYTERHUB_API_TOKEN": "h", "PATH": "/bin"})
    assert "JUPYTER_TOKEN" not in env and "JUPYTERHUB_API_TOKEN" not in env
    assert env["PATH"] == "/bin" and env["PIP_NO_INPUT"] == "1"


# ---------------------------------------------------------------- plans per manager (pure)


def _plan(tmp_path, kind, **kw):
    prefix = kw.pop("prefix", tmp_path / "env")
    purelib = Path(kw.pop("purelib", prefix / "lib" / "site-packages"))
    purelib.mkdir(parents=True, exist_ok=True)
    exe = {"uv": "/opt/bin/uv", "conda": "/opt/conda/bin/conda", "pixi": "/opt/bin/pixi", "pip": "/x/python"}.get(kind)
    return P.plan(
        kw.pop("packages", ["scvi-tools>=1.2"]),
        manager={"kind": kind, "exe": exe, "prefix": str(prefix), **({"reason": kw.pop("reason")} if "reason" in kw else {})},
        python=str(prefix / "bin" / "python"),
        prefix=str(prefix),
        purelib=str(purelib),
        home=str(tmp_path),
        **kw,
    )


def test_plan_uv(tmp_path):
    p = _plan(tmp_path, "uv", root=str(tmp_path))
    assert p["ok"] and p["route"] == "uv" and p["refusal"] is None
    assert p["argv"] == ["/opt/bin/uv", "pip", "install", "--python", str(tmp_path / "env/bin/python"), "scvi-tools>=1.2"]
    assert p["command"] == "uv pip install --python ~/env/bin/python 'scvi-tools>=1.2'"
    assert p["tool"] == "uv pip install"
    assert p["target"] == {"path": "env", "how": "uv"}  # relative to the server root


def test_plan_conda_pip(tmp_path):
    p = _plan(tmp_path, "conda", prefix=Path("/opt/conda/envs/sc"), purelib=tmp_path / "sp", upgrade=True)
    assert p["argv"] == ["/opt/conda/envs/sc/bin/python", "-m", "pip", "install", "--upgrade", "scvi-tools>=1.2"]
    assert p["command"] == "/opt/conda/envs/sc/bin/python -m pip install --upgrade 'scvi-tools>=1.2'"
    assert p["target"] == {"path": "/opt/conda/envs/sc", "how": "conda, with pip"} and p["tool"] == "pip install"
    q = _plan(tmp_path, "pip")
    assert q["argv"][1:4] == ["-m", "pip", "install"] and q["target"]["how"] == "pip"


def test_plan_pixi(tmp_path):
    project = tmp_path / "projects" / "atlas"
    prefix = project / ".pixi" / "envs" / "default"
    project.mkdir(parents=True)
    (project / "pixi.toml").write_text("[workspace]\n")
    p = _plan(tmp_path, "pixi", prefix=prefix, packages=["scvi-tools"])
    assert p["ok"]
    assert p["argv"] == ["/opt/bin/pixi", "add", "--pypi", "--manifest-path", str(project / "pixi.toml"), "scvi-tools"]
    assert p["command"] == "pixi add --pypi --manifest-path ~/projects/atlas/pixi.toml scvi-tools"
    assert (p["manifest"], p["project"], p["tool"], p["cwd"]) == ("~/projects/atlas/pixi.toml", "~/projects/atlas", "pixi add", str(project))


def test_plan_refusals(tmp_path):
    ext = _plan(tmp_path, "none", externally_managed=True, reason="system Python (externally managed): use a virtual environment")
    assert (ext["ok"], ext["refusal"], ext["route"]) == (False, "external", None)
    assert ext["command"] == "python -m pip install 'scvi-tools>=1.2'"  # still something to copy
    none = _plan(tmp_path, "none", reason="pixi environment, pixi not on PATH")
    assert (none["ok"], none["refusal"], none["reason"]) == (False, "none", "pixi environment, pixi not on PATH")


@pytest.mark.skipif(os.geteuid() == 0, reason="root writes anywhere")
def test_plan_not_writable(tmp_path):
    purelib = tmp_path / "env" / "lib" / "site-packages"
    purelib.mkdir(parents=True)
    purelib.chmod(stat.S_IRUSR | stat.S_IXUSR)
    try:
        # pip's user site on: the refusal offers an install for this user
        p = _plan(tmp_path, "conda", purelib=purelib, user_site=True, has_pip=True, user_base=str(tmp_path / ".local"))
        assert (p["ok"], p["refusal"]) == (False, "readonly-user")
        assert p["user"]["target"] == {"path": "~/.local", "how": "pip --user"}
        assert p["user"]["command"] == "~/env/bin/python -m pip install --user 'scvi-tools>=1.2'"
        u = _plan(tmp_path, "conda", purelib=purelib, user=True, user_site=True, has_pip=True, user_base=str(tmp_path / ".local"))
        assert (u["ok"], u["route"], u["argv"][3:5]) == (True, "user", ["install", "--user"])
        # no user site (a venv), or no pip: read-only, nothing to offer
        for kw in ({"user_site": False, "has_pip": True}, {"user_site": True, "has_pip": False}):
            q = _plan(tmp_path, "uv", purelib=purelib, **kw)
            assert (q["ok"], q["refusal"], q["user"]) == (False, "readonly", None)
        r = _plan(tmp_path, "uv", purelib=purelib, user=True, user_site=False)
        assert (r["ok"], r["refusal"]) == (False, "readonly")
    finally:
        purelib.chmod(stat.S_IRWXU)


# ---------------------------------------------------------------- running


def test_run_streams_lines_and_strips_credentials():
    code = "import sys\nprint('Looking in indexes: https://u:pw@idx.example/simple', flush=True)\nprint('ERROR: no such thing', file=sys.stderr)\nsys.exit(3)"
    seen = []
    rc, lines = P.run([sys.executable, "-c", code], seen.append)
    assert rc == 3
    assert seen == lines == ["Looking in indexes: https://***@idx.example/simple", "ERROR: no such thing"]
    assert P.last_error(lines, rc) == "ERROR: no such thing"


def test_run_timeout_kills():
    with pytest.raises(TimeoutError):
        P.run([sys.executable, "-c", "import time; print('x', flush=True); time.sleep(30)"], lambda _l: None, idle_timeout=0.5)


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    # a zombie is gone for our purpose
    try:
        return Path(f"/proc/{pid}/stat").read_text().split()[2] != "Z"
    except OSError:
        return True


def test_cancel_ends_the_process_tree():
    """Cancel = the kernel's interrupt (KeyboardInterrupt in the call): the manager and what it started are ended."""
    code = (
        "import subprocess, sys, time\n"
        "c = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])\n"
        "print('pids', c.pid, flush=True)\n"
        "time.sleep(60)\n"
    )
    pids: list[int] = []

    def on_line(text: str) -> None:
        if text.startswith("pids"):
            pids.append(int(text.split()[1]))
            threading.Timer(0.3, _thread.interrupt_main).start()

    t0 = time.monotonic()
    with pytest.raises(KeyboardInterrupt):
        P.run([sys.executable, "-c", code], on_line)
    assert time.monotonic() - t0 < 20
    assert pids
    deadline = time.monotonic() + 5
    while _alive(pids[0]) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert not _alive(pids[0]), "the manager's child survived Cancel"


# ---------------------------------------------------------------- real installs into throwaway venvs


@needs_uv
def test_install_uv_venv(tmp_path):
    py = uv_venv(tmp_path / "venv")
    whl = wheel(tmp_path / "wheels", "sclabtiny", "1.0")
    e = env_of(py)
    from sclab_web.pkgmgr import detect_package_manager

    mgr = detect_package_manager(e["prefix"], {}, shutil.which)
    assert mgr["kind"] == "uv"
    p = P.plan([f"sclabtiny @ {whl.as_uri()}"], manager=mgr, **e, home=str(tmp_path))
    assert p["ok"], p
    lines: list[str] = []
    out = P.install(p, lines.append, snapshot=lambda: dists_of(py))
    assert out["changed"] == {"sclabtiny": "1.0"} and out["restart"] == [] and out["route"] == "uv"
    assert any("sclabtiny" in line for line in lines)
    assert subprocess.run([str(py), "-c", "import sclabtiny; print(sclabtiny.__version__)"], capture_output=True, text=True).stdout.strip() == "1.0"

    # a failing install: InstallFailed with the manager's last error line, credentials stripped
    bad = P.plan(["sclabtiny @ https://u:pw@127.0.0.1:9/sclabtiny-9.0-py3-none-any.whl"], manager=mgr, **e)
    seen: list[str] = []
    with pytest.raises(P.InstallFailed) as ei:
        P.install(bad, seen.append, snapshot=lambda: dists_of(py), env={**os.environ, "UV_HTTP_RETRIES": "0"})
    assert str(ei.value) and seen
    assert not any("pw@" in s for s in [str(ei.value), *seen])
    gone = P.plan(["sclabtiny @ file:///nonexistent/sclabtiny-9.0-py3-none-any.whl"], manager=mgr, **e)
    with pytest.raises(P.InstallFailed, match="(?i)not found|no such|error"):
        P.install(gone, lambda _l: None, snapshot=lambda: dists_of(py))


@pytest.mark.skipif(os.geteuid() == 0, reason="root writes anywhere")
@needs_uv
def test_install_refused_when_not_writable(tmp_path):
    py = uv_venv(tmp_path / "venv")
    e = env_of(py)
    os.chmod(e["purelib"], stat.S_IRUSR | stat.S_IXUSR)
    try:
        from sclab_web.pkgmgr import detect_package_manager

        p = P.plan(["sclabtiny"], manager=detect_package_manager(e["prefix"], {}, shutil.which), **e, has_pip=False)
        assert (p["ok"], p["refusal"]) == (False, "readonly")  # a venv: no user site
        with pytest.raises(P.InstallRefused):
            P.install(p, lambda _l: None)
    finally:
        os.chmod(e["purelib"], stat.S_IRWXU)


@needs_uv
def test_install_pip_venv(tmp_path):
    """A plain venv with pip (python -m venv; ensurepip's bundled wheel, no network): python -m pip install."""
    r = subprocess.run([sys.executable, "-c", "import ensurepip"], capture_output=True)
    base = subprocess.run([sys.executable, "-c", "import sys; print(sys.base_prefix)"], capture_output=True, text=True).stdout.strip()
    vpy = Path(base) / "bin" / "python3"
    if r.returncode or not vpy.exists():
        pytest.skip("no ensurepip")
    made = subprocess.run([str(vpy), "-m", "venv", str(tmp_path / "venv")], capture_output=True)
    if made.returncode:
        pytest.skip("python -m venv failed (no ensurepip)")
    py = tmp_path / "venv" / "bin" / "python"
    whl = wheel(tmp_path / "wheels", "sclabtiny", "1.0")
    e = env_of(py)
    from sclab_web.pkgmgr import detect_package_manager

    mgr = detect_package_manager(e["prefix"], {}, lambda _n: None, has_pip=lambda: True)
    assert mgr["kind"] == "pip"
    p = P.plan([f"sclabtiny @ {whl.as_uri()}"], manager=mgr, **e)
    out = P.install(p, lambda _l: None, snapshot=lambda: dists_of(py))
    assert out["changed"] == {"sclabtiny": "1.0"} and p["argv"][:4] == [str(py), "-m", "pip", "install"]


# the already-imported case runs inside the throwaway venv's own Python: it imports the package, then installs a new
# version of it into its own environment (as a kernel does) and reports what needs a restart
_INSIDE = r"""
import json, shutil, sys, types
pkg = types.ModuleType("sclab_web"); pkg.__path__ = [sys.argv[1] + "/sclab_web"]; sys.modules["sclab_web"] = pkg
from sclab_web import pkginstall as P
env = P.this_environment()
env["manager"] = {"kind": "uv", "exe": shutil.which("uv"), "prefix": sys.prefix}
import sclabtiny
assert sclabtiny.__version__ == "1.0"
p = P.plan([sys.argv[2]], **env)
out = P.install(p, lambda line: None)
fresh = P.plan([sys.argv[3]], **env)
out2 = P.install(fresh, lambda line: None)
print(json.dumps({"restart": out["restart"], "changed": out["changed"], "fresh": out2["restart"]}))
"""


@needs_uv
def test_already_imported_needs_restart(tmp_path):
    py = uv_venv(tmp_path / "venv")
    v1 = wheel(tmp_path / "w1", "sclabtiny", "1.0")
    v2 = wheel(tmp_path / "w2", "sclabtiny", "2.0")
    other = wheel(tmp_path / "w3", "sclabother", "1.0")
    subprocess.run([UV, "pip", "install", "--offline", "--quiet", "--python", str(py), f"sclabtiny @ {v1.as_uri()}"], check=True)
    r = subprocess.run([str(py), "-c", _INSIDE, SRC_PY, f"sclabtiny @ {v2.as_uri()}", f"sclabother @ {other.as_uri()}"], capture_output=True, text=True, env={**os.environ, "PATH": f"{Path(UV).parent}:{os.environ['PATH']}"})
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout.strip().splitlines()[-1])
    assert out["changed"] == {"sclabtiny": "2.0"}
    assert out["restart"] == ["sclabtiny"]  # imported before the install: the kernel keeps 1.0 until it restarts
    assert out["fresh"] == []  # a package never imported takes effect at once


def test_needs_restart_pure():
    before = {"numpy": "2.0", "tiny": "1.0"}
    after = {"numpy": "2.1", "tiny": "1.0", "new": "1.0", "scikit-learn": "1.6"}
    assert P.needs_restart(before, after, modules={"numpy", "sklearn"}, tops={"numpy": {"numpy"}, "scikit-learn": {"sklearn"}}) == ["numpy", "scikit-learn"]
    assert P.needs_restart(before, after, modules={"tiny"}, tops={}) == []
