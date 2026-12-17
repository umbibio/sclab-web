"""Params the app keeps out of view stay in the panel (value, replay) but are not visible."""
from sclab_web import rpc


def test_umap_zero_center_hidden():
    state = {"params": {"zero_center": {"value": False, "visible": True}, "n_components": {"value": 2, "visible": True}}}
    rpc._hide_app_params("umap", state)
    assert state["params"]["zero_center"] == {"value": False, "visible": False}
    assert state["params"]["n_components"]["visible"] is True
    other = {"params": {"zero_center": {"value": True, "visible": True}}}
    assert rpc._hide_app_params("pca", other)["params"]["zero_center"]["visible"] is True
