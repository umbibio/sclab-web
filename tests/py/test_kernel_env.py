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
