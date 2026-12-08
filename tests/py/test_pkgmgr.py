"""detect_package_manager on temp prefix layouts."""

from __future__ import annotations

from sclab_web.pkgmgr import detect_package_manager


def which_of(found: dict):
    return lambda name: found.get(name)


def test_pixi(tmp_path):
    prefix = tmp_path / "proj" / ".pixi" / "envs" / "default"
    (prefix / "conda-meta").mkdir(parents=True)  # pixi envs are conda envs too: pixi wins
    r = detect_package_manager(prefix, {}, which_of({"pixi": "/bin/pixi", "conda": "/bin/conda"}))
    assert r == {"kind": "pixi", "exe": "/bin/pixi", "prefix": str(prefix)}


def test_pixi_without_pixi(tmp_path):
    prefix = tmp_path / ".pixi" / "envs" / "x"
    prefix.mkdir(parents=True)
    r = detect_package_manager(prefix, {}, which_of({}))
    assert r["kind"] == "none" and "pixi" in r["reason"]


def test_conda_prefers_mamba_env_var(tmp_path):
    (tmp_path / "conda-meta").mkdir()
    mamba = tmp_path / "micromamba"
    mamba.write_text("")
    r = detect_package_manager(tmp_path, {"MAMBA_EXE": str(mamba), "CONDA_EXE": "/c/conda"}, which_of({"conda": "/bin/conda"}))
    assert (r["kind"], r["exe"]) == ("conda", str(mamba))


def test_conda_from_path_order(tmp_path):
    (tmp_path / "conda-meta").mkdir()
    r = detect_package_manager(tmp_path, {}, which_of({"conda": "/bin/conda", "mamba": "/bin/mamba"}))
    assert r["exe"] == "/bin/mamba"
    r = detect_package_manager(tmp_path, {}, which_of({"conda": "/bin/conda"}))
    assert r["exe"] == "/bin/conda"
    r = detect_package_manager(tmp_path, {"CONDA_EXE": str(tmp_path / "missing")}, which_of({}))
    assert r["kind"] == "none" and "conda" in r["reason"]


def test_conda_env_var_conda_exe(tmp_path):
    (tmp_path / "conda-meta").mkdir()
    exe = tmp_path / "conda"
    exe.write_text("")
    r = detect_package_manager(tmp_path, {"CONDA_EXE": str(exe)}, which_of({}))
    assert (r["kind"], r["exe"]) == ("conda", str(exe))


def test_uv_venv(tmp_path):
    (tmp_path / "pyvenv.cfg").write_text("home = /usr/bin\nimplementation = CPython\nuv = 0.12.3\nversion_info = 3.12.3\n")
    r = detect_package_manager(tmp_path, {}, which_of({"uv": "/bin/uv"}), has_pip=lambda: True)
    assert (r["kind"], r["exe"]) == ("uv", "/bin/uv")


def test_uv_venv_without_uv(tmp_path):
    (tmp_path / "pyvenv.cfg").write_text("uv = 0.12.3\n")
    r = detect_package_manager(tmp_path, {}, which_of({}), has_pip=lambda: False)
    assert r["kind"] == "none" and "uv" in r["reason"]
    # seeded with pip: pip does it
    r = detect_package_manager(tmp_path, {}, which_of({}), has_pip=lambda: True)
    assert r["kind"] == "pip"


def test_plain_venv_pip(tmp_path):
    (tmp_path / "pyvenv.cfg").write_text("home = /usr/bin\nversion = 3.12.3\n")
    r = detect_package_manager(tmp_path, {}, which_of({"uv": "/bin/uv"}), has_pip=lambda: True)
    assert r["kind"] == "pip"  # a venv not made by uv: pip, even with uv around
    assert r["prefix"] == str(tmp_path) and "reason" not in r


def test_system_python_externally_managed(tmp_path):
    lib = tmp_path / "lib" / "python3.12"
    lib.mkdir(parents=True)
    (lib / "EXTERNALLY-MANAGED").write_text("[externally-managed]\n")
    r = detect_package_manager(tmp_path, {}, which_of({}), has_pip=lambda: True)
    assert r["kind"] == "none" and "externally managed" in r["reason"]
    (tmp_path / "x").mkdir()
    prefix_marker = tmp_path / "x"
    (prefix_marker / "EXTERNALLY-MANAGED").write_text("")
    assert detect_package_manager(prefix_marker, {}, which_of({}), has_pip=lambda: True)["kind"] == "none"


def test_no_pip(tmp_path):
    r = detect_package_manager(tmp_path, {}, which_of({}), has_pip=lambda: False)
    assert r["kind"] == "none" and r["reason"]
