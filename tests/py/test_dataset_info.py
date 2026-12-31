"""Dataset info (docs/contracts/dataset-info.md): dataset_info.get (sclab's Session.dataset_info plus the editor's
extras), dataset_info.samples (per-sample values and "mixed"), the step run through step.run with constants and
per-sample maps, History, replay and the generated code, and the step kept out of steps.list. Synthetic data only."""

from __future__ import annotations

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import dataset_info, rpc

N, G = 60, 20


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


@pytest.fixture()
def opened(tmp_path):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    obs = pd.DataFrame(index=[f"c{i}" for i in range(N)])
    obs["sample_id"] = pd.Categorical(["s1"] * 20 + ["s2"] * 25 + ["s3"] * 15, categories=["s1", "s2", "s3", "s4"])
    # batch varies inside s2 (Mixed in the Samples table); sclab hints at it for batch_condition
    obs["batch"] = pd.Categorical(["b1"] * 20 + ["b1"] * 10 + ["b2"] * 15 + ["b2"] * 15)
    obs["treatment"] = pd.Categorical(["ctrl"] * 20 + ["drug"] * 25 + ["drug"] * 15)
    obs["plate"] = [1] * 30 + [2] * 30  # numbers: not a row column
    obs["note"] = ["x"] * 19 + [None] + ["y"] * 40  # s1: one cell without a value
    a = ad.AnnData(sp.csr_matrix(c), obs=obs, var=pd.DataFrame(index=[f"ENSG{i:011d}" for i in range(G)]))
    a.layers["counts"] = sp.csr_matrix(c)
    path = tmp_path / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    yield tmp_path
    rpc.S.__init__()


def test_get(opened):
    d = call("dataset_info.get")
    assert set(d) >= {"info", "checklist", "cellxgene", "fields", "suggested", "suggest", "row_columns", "by", "samples"}
    assert d["by"] == "sample_id", "auto: sample_id first"
    assert d["row_columns"] == ["sample_id", "batch", "treatment", "note"], "categorical and text, not numbers"
    names = [f["name"] for f in d["fields"]]
    assert {"title", "organism_ontology_term_id", "tissue", "tissue_ontology_term_id", "genome", "accessions"} <= set(names)
    tissue = next(f for f in d["fields"] if f["name"] == "tissue_ontology_term_id")
    assert tissue["ontology"][:2] == ["UBERON", "CL"] and tissue["cellxgene"] == "required"
    assert next(f for f in d["fields"] if f["name"] == "tissue")["label_of"] == "tissue_ontology_term_id"
    # ENSG ids: the organism suggested (sclab names no assembly), with its evidence
    assert d["suggested"].get("organism_ontology_term_id") == "NCBITaxon:9606"
    assert d["suggest"]["organism"] == {"id": "NCBITaxon:9606", "label": "Homo sapiens", "evidence": "ENSG prefix"}
    assert all(i["status"] == "missing" for i in d["checklist"] if i["field"] == "title")
    # no batch field (dev84): batches are marked by batch_condition only; sclab's hint rides on its check message
    assert "batch" not in names
    bc = next(i for i in d["checklist"] if i["field"] == "batch_condition")
    assert bc["status"] == "missing" and bc["message"] == "the 'batch' column looks like one; add it to batch_condition"
    with pytest.raises(Exception, match="batch"):
        call("step.run", step=dataset_info.STEP, params={"info": {"batch": "b1"}})
    call("step.run", step=dataset_info.STEP, params={"info": {"batch_condition": ["batch"]}})
    bc = next(i for i in call("dataset_info.get")["checklist"] if i["field"] == "batch_condition")
    assert bc["status"] == "present" and bc["message"] == ""
    # a row column asked for; an unknown one falls back to the automatic one
    assert call("dataset_info.get", by="treatment")["by"] == "treatment"
    assert call("dataset_info.get", by="plate")["by"] == "sample_id"


def test_samples_mixed(opened):
    s = call("dataset_info.samples", by="sample_id", columns=["batch", "treatment", "note", "tissue"])
    assert s["rows"] == [{"key": "s1", "n": 20}, {"key": "s2", "n": 25}, {"key": "s3", "n": 15}], "unused categories left out"
    assert s["missing"] == 0
    assert s["values"]["batch"] == ["b1", {"mixed": 2, "missing": 0}, "b2"], "batch varies in s2: mixed"
    assert s["values"]["treatment"] == ["ctrl", "drug", "drug"]
    assert s["values"]["note"] == [{"mixed": 1, "missing": 1}, "y", "y"], "a missing cell: not one value"
    assert "tissue" not in s["values"], "a column not in obs is left out"
    with pytest.raises(ValueError):
        call("dataset_info.samples", by="plate")


def test_step_hidden_from_catalog(opened):
    assert dataset_info.STEP not in [st["name"] for st in call("steps.list")]


def test_gene_set_steps_listed(opened):
    """sclab's Gene Set Scores and Enrichment, with the app's labels (docs/contracts/enrichment.md)."""
    labels = {st["name"]: st["label"] for st in call("steps.list")}
    assert (labels["gene_set_scores"], labels["enrichment"]) == ("Gene sets", "Enrichment")


def test_write_maps_history_replay_code(opened):
    info = {
        "title": "Synthetic lung",
        "description": "Made up",
        "license": "CC-BY-4.0",
        "accessions": [{"db": "GEO", "id": "GSE000001"}],
        "genome": [{"assembly": "GRCh38", "annotation": "Ensembl 116"}],
        "tissue": {"from": "sample_id", "map": {"s1": "lung", "s2": "lung", "s3": "liver"}},
        "tissue_ontology_term_id": {"from": "sample_id", "map": {"s1": "UBERON:0002048", "s2": "UBERON:0002048", "s3": "UBERON:0002107"}},
        "condition": {"from": "treatment"},
    }
    r = call("step.run", step=dataset_info.STEP, params={"info": info})
    assert r["entry"]["step"] == dataset_info.TITLE and r["entry"]["params"] == {"info": info}
    d = call("dataset_info.get", columns=["tissue", "tissue_ontology_term_id", "condition"])
    assert d["info"]["title"] == "Synthetic lung" and d["info"]["genome"] == info["genome"]
    assert d["samples"]["values"]["tissue"] == ["lung", "lung", "liver"]
    assert d["samples"]["values"]["condition"] == ["ctrl", "drug", "drug"]
    st = {i["field"]: i["status"] for i in d["checklist"]}
    assert st["tissue_ontology_term_id"] == "present" and st["title"] == "present" and st["donor_id"] == "missing"
    # a second save changes only what it names
    call("step.run", step=dataset_info.STEP, params={"info": {"title": "Renamed", "license": None}})
    d = call("dataset_info.get")
    assert d["info"]["title"] == "Renamed" and "license" not in d["info"] and d["info"]["description"] == "Made up"
    # bad input: ValueError, nothing written
    with pytest.raises(ValueError):
        call("step.run", step=dataset_info.STEP, params={"info": {"title": "x", "tissue": {"from": "nope"}}})
    assert call("dataset_info.get")["info"]["title"] == "Renamed"
    code = call("session.code")["code"]
    assert "sclab.dataset_info.write(" in code
    # replay on the reopened file gives the same record
    entries = [e for e in rpc.summary()["history"] if e["step"] == dataset_info.TITLE]
    assert len(entries) == 2
    call("dataset.open", path=str(opened / "syn.h5ad"), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    call("session.replay", entries=entries)
    d2 = call("dataset_info.get", columns=["tissue"])
    assert d2["info"]["title"] == "Renamed" and d2["samples"]["values"]["tissue"] == ["lung", "lung", "liver"]


def test_export_keeps_info(opened):
    call("step.run", step=dataset_info.STEP, params={"info": {"title": "Kept", "contact": "someone@example.org", "donor_id": {"from": "sample_id", "map": {"s1": "d1", "s2": "d2", "s3": "d2"}}}})
    out = opened / "out.h5ad"
    call("dataset.export_h5ad", path=str(out))
    call("dataset.open", path=str(out), name="out.h5ad")
    d = call("dataset_info.get", columns=["donor_id"])
    assert d["info"]["title"] == "Kept" and d["info"]["contact"] == "someone@example.org"
    assert d["samples"]["values"]["donor_id"] == ["d1", "d2", "d2"]


def test_organisms_taxon_id_round_trip(opened):
    """Info › Species in sample writes the species' NCBI taxon ID on each `organisms` item (`taxon_id`, the bare number as
    text; sclab 0.5.0.dev114 keeps the key). The pinned sclab must keep it too: through Edit Dataset Info, an h5ad
    export and a reopen, with the item still read as present."""
    import sclab

    items = [
        {"organism": "Toxoplasma gondii", "strain": "ME49", "taxon_id": "5811"},
        {"organism": "Homo sapiens"},
    ]
    call("step.run", step=dataset_info.STEP, params={"info": {"organisms": items}})
    d = call("dataset_info.get")
    assert d["info"]["organisms"] == items, f"sclab {sclab.__version__} dropped or changed taxon_id"
    assert next(i for i in d["checklist"] if i["field"] == "organisms")["status"] == "present"
    out = opened / "taxon.h5ad"
    call("dataset.export_h5ad", path=str(out))
    call("dataset.open", path=str(out), name="taxon.h5ad")
    assert call("dataset_info.get")["info"]["organisms"] == items, "kept in the file"
    a = ad.read_h5ad(out)
    assert sclab.dataset_info.read(a)["organisms"] == items
