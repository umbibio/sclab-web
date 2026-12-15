"""The CellTypist step through sclab's headless Session, as the app runs it: no download (a small model trained here on
synthetic data, an empty model list), synthetic counts whose genes are the model's features."""

import os
import tempfile

os.environ.setdefault("CELLTYPIST_FOLDER", tempfile.mkdtemp())  # celltypist makes its folder on import

import anndata as ad  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import pytest  # noqa: E402
from sclab.session import Session  # noqa: E402

import sclab_celltypist  # noqa: E402, F401 - registers the step (sclab-web does it through the entry point)
from sclab_celltypist._step import models_dir  # noqa: E402

MODEL = "tiny.pkl"


@pytest.fixture(scope="module")
def genes(tmp_path_factory):
    """A models folder of its own (never the user's, nor one shared with other tests): a tiny model, no model list."""
    import celltypist
    from celltypist import models

    patch = pytest.MonkeyPatch()
    patch.setattr(models, "models_path", str(tmp_path_factory.mktemp("models")))
    rng = np.random.default_rng(1)
    names = [f"G{i}" for i in range(100)]
    lam = rng.gamma(1.0, 1.0, (3, 100))
    labels = rng.integers(0, 3, 300)
    a = ad.AnnData(rng.poisson(lam[labels]).astype(np.float32), var=pd.DataFrame(index=names))
    a.X = np.log1p(a.X / a.X.sum(1, keepdims=True) * 1e4)
    folder = models_dir()
    folder.mkdir(parents=True, exist_ok=True)
    celltypist.train(a, labels=[f"type{i}" for i in labels], feature_selection=False, use_SGD=True, max_iter=50).write(
        str(folder / MODEL)
    )
    (folder / "models.json").write_text('{"models": []}')  # the model list, empty: nothing to download
    yield names
    patch.undo()


@pytest.fixture()
def session(genes):
    rng = np.random.default_rng(0)
    obs = pd.DataFrame({"group": pd.Categorical(rng.choice(["a", "b"], 120))}, index=[f"c{i}" for i in range(120)])
    counts = rng.poisson(1.0, (120, len(genes))).astype(np.float32)
    return Session(ad.AnnData(counts, obs=obs, var=pd.DataFrame(index=genes)))


def test_panel(session):
    state = session.panel_state("celltypist")
    assert state["reason"] is None
    assert state["params"]["model"]["value"] == MODEL
    assert state["params"]["layer"]["value"] == "counts"
    state = session.panel_state("celltypist", {"key_added": " "})
    assert state["reason"] == "Column prefix required"


def test_run_history_code(session):
    entry = session.run("celltypist", {"majority_voting": True, "over_clustering": "group"})
    assert entry["status"] == "success", entry.get("error")
    # History records celltypist's version (Step.packages); this package's too when installed (not with pip -e)
    assert set(entry["step_versions"]) - {"sclab-celltypist"} == {"celltypist"}
    obs = session.adata.obs
    assert isinstance(obs["celltypist_label"].dtype, pd.CategoricalDtype)
    assert obs["celltypist_conf"].between(0, 1).all()
    assert obs.groupby("group", observed=True)["celltypist_majority"].nunique().max() == 1
    # the generated code (its CellTypist block), on the original data: the same labels
    code = session.to_code()
    counts = session.adata.layers["counts"].copy()
    adata = ad.AnnData(counts, obs=obs[["group"]].copy(), var=session.adata.var[[]], layers={"counts": counts})
    # the block's imports moved to the script's top, the versions into its header
    header, block = code[: code.index("# CellTypist")], code[code.index("# CellTypist") :]
    assert "\nimport celltypist\n" in header and "import " not in block and "celltypist " in header.splitlines()[1]
    imports = "\n".join(line for line in header.splitlines() if line.startswith(("import ", "from ")))
    ns = {"adata": adata, "counts_layer": "counts"}  # the script header defines counts_layer
    exec(imports + "\n" + block, ns)
    assert (ns["adata"].obs["celltypist_majority"] == obs["celltypist_majority"]).all()
