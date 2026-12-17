"""Option labels in a Jupyter kernel vs the browser bundle (rpc._label_options), in-process."""

from __future__ import annotations

import pytest

from sclab_web import rpc


@pytest.fixture
def env():
    old = (rpc.S.environment, rpc.S.installable)
    yield rpc.S
    rpc.S.environment, rpc.S.installable = old


def _state(value: str) -> dict:
    return {
        "params": {
            "flavor": {
                "options": [["scrublet", "scrublet"], ["doubletdetection", "doubletdetection"], ["sclab", "sclab"]],
                "option_needs": {"scrublet": ["scrublet"], "doubletdetection": ["doubletdetection"], "sclab": []},
                "value": value,
                "visible": True,
            }
        }
    }


def test_browser_labels(env):
    env.environment = "browser"
    env.installable = {"scrublet": {"packages": ["scrublet"], "bytes": 1}}
    st = _state("sclab")
    rpc._label_options(st)
    assert [o[0] for o in st["params"]["flavor"]["options"]] == [
        "scrublet · not installed",
        "doubletdetection · needs a Jupyter kernel",
        "sclab",
    ]
    assert "unavailable" not in st


def test_kernel_labels(env):
    env.environment = "kernel"
    env.installable = {}
    st = _state("scrublet")
    rpc._label_options(st)
    assert [o[0] for o in st["params"]["flavor"]["options"]] == [
        "scrublet · not installed in the kernel",
        "doubletdetection · not installed in the kernel",
        "sclab",
    ]
    # the selected one can't run: the reason Run is disabled, no install offer
    assert st["unavailable"] == "scrublet · not installed in the kernel"
    assert st["install"] is None


def test_kernel_labels_installable(env):
    """A kernel whose app can install the option's package (pkginstall.offerable): Install and run, not blocked."""
    env.environment = "kernel"
    env.installable = {"scrublet": {"packages": ["scrublet"], "bytes": 0}}
    st = _state("scrublet")
    rpc._label_options(st)
    assert [o[0] for o in st["params"]["flavor"]["options"]][:2] == [
        "scrublet · not installed in the kernel",
        "doubletdetection · not installed in the kernel",
    ]
    assert "unavailable" not in st
    st = _state("doubletdetection")
    rpc._label_options(st)
    assert st["unavailable"] == "doubletdetection · not installed in the kernel"


# scDblFinder's Backend (sclab dev64): Python (pyscdblfinder) or R (rpy2 + the R packages)
def _backend(value: str) -> dict:
    return {
        "params": {
            "backend": {
                "options": [["Python", "python"], ["R", "r"]],
                "option_needs": {"python": ["pyscdblfinder", "igraph"], "r": ["rpy2", "anndata2ri"]},
                "value": value,
                "visible": True,
            }
        }
    }


@pytest.fixture
def no_r(monkeypatch):
    monkeypatch.setattr(rpc, "_r_present", lambda: False)


@pytest.fixture
def with_r(monkeypatch):
    monkeypatch.setattr(rpc, "_r_present", lambda: True)


def test_browser_never_has_r(env, monkeypatch):
    """Pyodide has no R: _r_present is False there whatever the machine has."""
    monkeypatch.setattr(rpc, "_R_PRESENT", True)
    env.environment = "browser"
    assert rpc._r_present() is False


def test_r_option_hidden_without_r(env, no_r):
    """No R: the R option is not offered; the Backend, left with Python alone, is hidden (nothing to choose)."""
    for environment in ("browser", "kernel"):
        env.environment = environment
        env.installable = {}
        st = _backend("python")
        rpc._label_options(st)
        assert [o[1] for o in st["params"]["backend"]["options"]] == ["python"]
        assert not any("R" == o[0].split(" · ")[0] for o in st["params"]["backend"]["options"])
        assert st["params"]["backend"]["visible"] is False


def test_r_option_kept_when_selected(env, no_r):
    """A value already set to R (an older workflow) stays listed, with why it can't run."""
    env.environment = "kernel"
    env.installable = {}
    st = _backend("r")
    rpc._label_options(st)
    assert [o[0] for o in st["params"]["backend"]["options"]] == ["Python · not installed in the kernel", "R · not installed in the kernel"]
    assert st["params"]["backend"]["visible"] is True
    assert st["unavailable"] == "R · not installed in the kernel"


def test_r_option_shown_with_r(env, with_r, monkeypatch):
    """A kernel with R and R methods on (sclab dev76 settings.use_r): both backends, as before."""
    from sclab import settings

    monkeypatch.setattr(settings, "use_r", True)
    env.environment = "kernel"
    env.installable = {}
    st = _backend("python")
    rpc._label_options(st)
    assert [o[0] for o in st["params"]["backend"]["options"]] == ["Python · not installed in the kernel", "R · not installed in the kernel"]
    assert st["params"]["backend"]["visible"] is True


def test_r_option_hidden_while_r_off(env, with_r, monkeypatch):
    """A kernel with R but R methods off (sclab dev76's default): R is not offered, as without R."""
    from sclab import settings

    monkeypatch.setattr(settings, "use_r", False)
    env.environment = "kernel"
    env.installable = {}
    st = _backend("python")
    rpc._label_options(st)
    assert [o[1] for o in st["params"]["backend"]["options"]] == ["python"]


def test_kernel_packages_hide_r_without_r(env, monkeypatch):
    """Settings → Packages in a kernel: the R features (rpy2) are listed only where R is there."""
    from sclab._compat import FEATURES

    r_features = {n for n, f in FEATURES.items() if set(f.pip) & {"rpy2", "anndata2ri"}}
    assert r_features  # sclab's "R" and "scDblFinder"
    env.environment = "kernel"
    env.installable = {}
    titles = {"doublet_detection": "Doublet detection", "differential_expression": "Differential expression"}
    monkeypatch.setattr(rpc, "_r_present", lambda: False)
    names = {f["feature"] for f in rpc._kernel_packages(titles)["features"]}
    assert not names & r_features and "scrublet" in names
    monkeypatch.setattr(rpc, "_r_present", lambda: True)
    names = {f["feature"] for f in rpc._kernel_packages(titles)["features"]}
    assert r_features <= names
