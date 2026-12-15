"""The CellTypist step: a sclab ProcessorStepBase subclass, registered with register_sclab_method.

The panel is built from ``params`` (sclab's schema); celltypist (which imports scanpy) is imported only when the step
runs, so that listing the step and refreshing its panel stay cheap.
"""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import time
from pathlib import Path

import numpy as np
from sclab.dataset.processor import schema
from sclab.dataset.processor._codegen import Name, call, literal
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_sclab_method
from sclab.utils import layer_keys, text_or_category_columns

DEFAULT_MODEL = "Immune_All_Low.pkl"
# celltypist.models.download_model_index's URL
INDEX_URL = "https://celltypist.cog.sanger.ac.uk/models/models.json"
TARGET_SUM = 1e4  # CellTypist expects log1p of counts normalized to 10,000 per cell, all genes
MIN_CELLS_VOTING = 51  # celltypist.annotate skips majority voting for 50 cells or fewer
DATA = Name("data")  # a variable of the generated code (call renders it unquoted)


# ---------------------------------------------------------------- models


def models_dir() -> Path:
    """celltypist's models folder (``celltypist.models.models_path``, fixed when celltypist is imported), without
    importing celltypist: ``$CELLTYPIST_FOLDER/data/models``, by default ``~/.celltypist/data/models``."""
    if (imported := sys.modules.get("celltypist.models")) is not None:
        return Path(imported.models_path)
    root = os.getenv("CELLTYPIST_FOLDER", os.path.join(str(Path.home()), ".celltypist"))
    return Path(root) / "data" / "models"


_index_failed = 0.0  # when fetching the model list last failed (offline): retried after a minute


def model_index() -> list[dict]:
    """celltypist's model list (models.json): its downloaded copy, else fetched once (5 s timeout) and kept where
    celltypist keeps it. [] when offline and never downloaded."""
    global _index_failed
    path = models_dir() / "models.json"
    if not path.exists() and time.time() - _index_failed > 60:
        try:
            import requests

            response = requests.get(INDEX_URL, timeout=5)
            response.raise_for_status()
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(response.content)
        except Exception:  # noqa: BLE001 - offline: the downloaded models only
            _index_failed = time.time()
    try:
        return list(json.loads(path.read_text())["models"])
    except (OSError, ValueError, KeyError, TypeError):
        return []


def downloaded_models() -> list[str]:
    folder = models_dir()
    return sorted(p.name for p in folder.glob("*.pkl")) if folder.is_dir() else []


def model_options(step, params) -> dict:
    """The models of celltypist's list, then other downloaded ones; those not downloaded yet say so."""
    local = downloaded_models()
    names = [m["filename"] for m in model_index() if "filename" in m]
    names += [n for n in local if n not in names]
    return {(n if n in local else f"{n} · download"): n for n in names}


def default_model(step, params) -> str | None:
    names = list(model_options(step, params).values())
    return DEFAULT_MODEL if DEFAULT_MODEL in names else (names[0] if names else None)


# ---------------------------------------------------------------- input


def input_options(step, params) -> dict:
    """The counts layer (normalized and log-transformed by the step), then log-transformed layers (sclab's
    Preprocess keeps ``counts_normt_log1p``: library size to 10,000 then log1p)."""
    counts = step.parent.dataset.counts_layer
    keys = layer_keys(step.parent.dataset.adata)
    out = {f"{counts} · normalized here": counts} if counts in keys else {}
    out.update({k: k for k in keys if k != counts and k.endswith("log1p")})
    return out


def default_input(step, params) -> str | None:
    return next(iter(input_options(step, params).values()), None)


def cluster_options(step, params) -> dict:
    """Over-clustering: CellTypist's own (None) or a text or categorical obs column."""
    obs = step.parent.dataset.adata.obs
    return {"Auto": None, **{c: c for c in text_or_category_columns(obs)}}


def not_log1p_10k(X) -> bool:
    """The first cell is not log1p of 10,000 counts over all genes (celltypist.annotate's own check)."""
    row = X[:1]
    row = row.toarray() if hasattr(row, "toarray") else np.asarray(row)
    return abs(np.expm1(row).sum() - TARGET_SUM) > 1


# ---------------------------------------------------------------- the run (and what the generated code does)


def annotate(adata, *, model, layer, normalize, majority_voting=False, over_clustering=None, key_added="celltypist"):
    """Annotate ``adata``'s cells with the CellTypist ``model`` (downloaded first if needed), from ``layer`` (counts:
    ``normalize``). Writes obs ``<key_added>_label`` (categorical), ``<key_added>_conf`` (the label's probability)
    and, with majority voting, ``<key_added>_majority`` (categorical)."""
    import anndata
    import celltypist
    import scanpy as sc
    from celltypist import models

    if not os.path.isfile(models.get_model_path(model)):
        models.download_models(model=model)
    obs = adata.obs[[over_clustering]] if over_clustering else adata.obs[[]]
    data = anndata.AnnData(adata.layers[layer].astype("float32"), obs=obs, var=adata.var[[]])
    if normalize:
        sc.pp.normalize_total(data, target_sum=TARGET_SUM)
        sc.pp.log1p(data)
    result = celltypist.annotate(data, model=model, majority_voting=majority_voting, over_clustering=over_clustering)
    labels = result.predicted_labels
    adata.obs[f"{key_added}_label"] = labels["predicted_labels"].astype("category")
    adata.obs[f"{key_added}_conf"] = result.probability_matrix.max(axis=1).to_numpy()
    if majority_voting:
        adata.obs[f"{key_added}_majority"] = labels["majority_voting"].astype("category")


# ---------------------------------------------------------------- the step


@register_sclab_method("Annotation", short_label="CellTypist")
class CellTypist(ProcessorStepBase):
    """CellTypist: cell types from a pre-trained logistic regression model (celltypist.annotate)."""

    name = "celltypist"
    description = "CellTypist"  # the step's key in the history: keep it stable
    background = True
    params = [
        schema.Choice("model", "Model", schema.Source(model_options, "CellTypistModels"),
                      schema.Source(default_model, "CellTypistDefaultModel"),
                      help="Downloaded on first use to celltypist's models folder"),
        schema.Choice("layer", "Input", schema.Source(input_options, "CellTypistInputs"),
                      schema.Source(default_input, "CellTypistDefaultInput"),
                      help="Counts, normalized to 10,000 per cell and log1p here, or a log1p layer like that"),
        schema.Bool("majority_voting", "Majority voting", False,
                    help="Refine the labels by the most common one per cluster"),
        schema.Choice("over_clustering", "Clusters", schema.Source(cluster_options, "CellTypistClusters"), None,
                      enabled=lambda step, params: bool(params.get("majority_voting")),
                      help="Auto: CellTypist's own over-clustering"),
        schema.Text("key_added", "Column prefix", "celltypist"),
    ]

    def unavailable(self, params):
        if importlib.util.find_spec("celltypist") is None:
            return "Needs celltypist · pip install celltypist"
        return super().unavailable(params)

    def validate(self, params):
        if not params.get("model"):
            return "No CellTypist model · offline · none downloaded"
        layer = params.get("layer")
        if not layer:
            return "Needs counts or a log-normalized layer"
        adata = self.parent.dataset.adata
        if layer != self.parent.dataset.counts_layer and not_log1p_10k(adata.layers[layer]):
            return f"{layer} · not log1p of 10,000 per cell · all genes"
        if params.get("majority_voting") and adata.n_obs < MIN_CELLS_VOTING:
            return f"Majority voting needs {MIN_CELLS_VOTING} cells or more"
        if not str(params.get("key_added") or "").strip():
            return "Name the columns"
        return None

    def tool(self, params):
        return "Python · celltypist.annotate"

    def resolved_params(self, params):
        # recorded: whether this run normalized its input (the counts layer), for the replay and the code
        resolved = super().resolved_params(params)
        if resolved.get("normalize") is None:
            resolved["normalize"] = resolved.get("layer") == self.parent.dataset.counts_layer
        if not resolved.get("majority_voting"):
            resolved["over_clustering"] = None  # not used
        return resolved

    def function(self, model=None, layer=None, majority_voting=False, over_clustering=None, key_added="celltypist",
                 normalize=None):
        if normalize is None:
            normalize = layer == self.parent.dataset.counts_layer
        if not majority_voting:
            over_clustering = None
        yield from self.compute(annotate, model=model, layer=layer, normalize=normalize,
                                majority_voting=majority_voting, over_clustering=over_clustering, key_added=key_added)
        self.broker.publish("dset_metadata_change", self.parent.dataset.metadata, f"{key_added}_label")

    def to_code(self, params):
        model, layer, key = params["model"], params["layer"], params["key_added"]
        voting = bool(params.get("majority_voting"))
        clusters = params.get("over_clustering") if voting else None
        obs = f"adata.obs[[{literal(clusters)}]]" if clusters else "adata.obs[[]]"
        lines = [
            "import os",
            "",
            "import anndata",
            "import celltypist",
            "import scanpy as sc",
            "from celltypist import models",
            "",
            f"if not os.path.isfile(models.get_model_path({literal(model)})):",
            f"    models.download_models(model={literal(model)})",
            f'data = anndata.AnnData(adata.layers[{literal(layer)}].astype("float32"), obs={obs}, var=adata.var[[]])',
        ]
        if params.get("normalize"):
            lines += [call("sc.pp.normalize_total", DATA, target_sum=TARGET_SUM),
                      call("sc.pp.log1p", DATA)]
        lines.append("result = " + call("celltypist.annotate", DATA, model=model,
                                         majority_voting=voting, over_clustering=clusters))
        lines += [
            f'adata.obs[{literal(key + "_label")}] = result.predicted_labels["predicted_labels"].astype("category")',
            f'adata.obs[{literal(key + "_conf")}] = result.probability_matrix.max(axis=1).to_numpy()',
        ]
        if voting:
            lines.append(f'adata.obs[{literal(key + "_majority")}] = '
                         'result.predicted_labels["majority_voting"].astype("category")')
        return "\n".join(lines)

    @staticmethod
    def outputs(params, adata):
        key = params.get("key_added", "celltypist")
        columns = [f"{key}_label", f"{key}_conf"] + ([f"{key}_majority"] if params.get("majority_voting") else [])
        title = f"CellTypist ({params.get('model')})"
        return [{"kind": "obs_columns", "location": {"obs": columns}, "title": title}]

