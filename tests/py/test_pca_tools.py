"""PCA tools (pcs.py) through the RPC layer: the result, the PC list and columns grid, loadings, saved and deleted PC
subsets, Neighbors and Guided Pseudotime on a subset, History / Code / replay, and the enrichment of each PC's top
genes. Synthetic data with planted loadings only."""

from __future__ import annotations

import json

import anndata as ad
import numpy as np
import pandas as pd
import pytest

from sclab_web import pcs, rpc

N_CELLS, N_GENES = 300, 40


def call(rpc_name, **params):
    r = json.loads(rpc.dispatch_sync(rpc_name, json.dumps(params)))
    assert r["ok"], r["error"]
    return r["result"]


def fail(rpc_name, **params):
    r = json.loads(rpc.dispatch_sync(rpc_name, json.dumps(params)))
    assert not r["ok"], r
    return r["error"]["message"]


@pytest.fixture(autouse=True)
def clean():
    call("dataset.close")
    yield
    call("dataset.close")
    rpc._STAGED.clear()


def make(seed=0):
    """Two planted programs: PC1 is genes 0-4 against 5-9 (the two groups), PC2 genes 10-14 against 15-19 (depth)."""
    rng = np.random.default_rng(seed)
    f1 = np.repeat([-1.0, 1.0], N_CELLS // 2)
    f2 = rng.uniform(-1, 1, N_CELLS)
    v1, v2 = np.zeros(N_GENES), np.zeros(N_GENES)
    v1[:5], v1[5:10], v2[10:15], v2[15:20] = 1, -1, 1, -1
    X = 10 + 3 * np.outer(f1, v1) + 2 * np.outer(f2, v2) + 0.2 * rng.standard_normal((N_CELLS, N_GENES))
    obs = pd.DataFrame({"group": pd.Categorical(np.where(f1 > 0, "b", "a")), "depth": f2, "const": 1,
                        "ids": [f"i{i}" for i in range(N_CELLS)]}, index=[f"c{i}" for i in range(N_CELLS)])
    return ad.AnnData(X.astype(np.float32), obs=obs, var=pd.DataFrame(index=[f"gene{i}" for i in range(N_GENES)]))


def open_(adata, tmp_path, name="d.h5ad"):
    p = str(tmp_path / name)
    adata.write_h5ad(p)
    return call("dataset.open", path=p, name=name)


def run_pca(tmp_path, n_comps=8):
    open_(make(), tmp_path)
    return call("step.run", step="pca", params={"n_comps": n_comps})


def save(*numbers):
    return call("step.run", step="pc_subset", params={"pcs": list(numbers)})


def neighbors(rep, **params):
    return call("step.run", step="neighbors", params={"use_rep": rep, **params})


def history():
    return call("dataset.summary")["history"]


def test_a_pole_without_genes_to_test(tmp_path):
    run_pca(tmp_path)

    def poles(pc):
        return [(p["tested"], bool(p["terms"])) for p in call("pca.enrichment", pc=pc)["poles"]]

    # PC 2's top genes are in no set: sclab leaves both its lists out of the table
    enrich(pcs=[1, 2], n=5)
    assert poles(1) == [(True, True), (True, True)]
    assert poles(2) == [(False, False), (False, False)]
    # genes to test and nothing under q
    enrich(pcs=[1], n=5, alpha=1e-300)
    assert poles(1) == [(True, False), (True, False)]
    # a table without any row: the loadings say
    table = rpc.S.adata.uns["pc_enrichment_2"]["table"]
    rpc.S.adata.uns["pc_enrichment_2"]["table"] = table.iloc[:0] if hasattr(table, "iloc") else {k: v[:0] for k, v in table.items()}
    assert poles(1) == [(True, False), (True, False)]


def test_a_small_q_is_not_zero(tmp_path):
    run_pca(tmp_path)
    enrich(pcs=[1], n=5)
    table = rpc.S.adata.uns["pc_enrichment"]["table"]
    table["q_global"] = [1e-16] * len(table["q_global"])
    qs = [t["q"] for p in call("pca.enrichment", pc=1)["poles"] for t in p["terms"]]
    assert qs and all(q == 1e-16 for q in qs)


def test_subset_key_is_sclabs(tmp_path):
    from sclab.tools.pca import select_pcs

    run_pca(tmp_path, n_comps=8)
    for numbers in ([1, 2, 3, 4, 5, 7], [8, 2], [3, 4]):
        assert pcs.subset_key(sorted(numbers)) == select_pcs(rpc.S.adata, numbers)


def test_pcs_text_and_pole_names():
    assert pcs.pcs_text([3]) == "PC 3"
    assert pcs.pcs_text([7, 1, 2, 3, 4, 5]) == "PCs 1–5, 7"
    assert pcs.pcs_text([1, 3]) == "PCs 1, 3"
    assert pcs.pole_name("PC3+") == "PC 3 +" and pcs.pole_name("PC12-") == "PC 12 −"
    assert pcs.pole_name("Pasted genes") is None


def test_result_summary_and_loadings(tmp_path):
    open_(make(), tmp_path)
    assert not [r for r in call("results.list") if r["kind"] == "pca"]
    assert "Run PCA first" in fail("pca.summary")
    call("step.run", step="pca", params={"n_comps": 8})
    (info,) = [r for r in call("results.list") if r["kind"] == "pca"]
    assert info["name"] == "PCA · 8 components" and info["n_rows"] == 8 and info["history_id"] == len(history()) - 1

    s = call("pca.summary")
    assert s["n"] == 8 and len(s["ratio"]) == 8 and s["ratio"][0] > s["ratio"][1] > 0.1
    assert s["loadings"]
    columns = {c["key"]: c for c in s["columns"]}
    assert columns["group"]["kind"] == "categorical" and columns["group"]["values"][0] > 0.99
    assert columns["depth"]["kind"] == "numeric" and abs(columns["depth"]["values"][1]) > 0.99
    assert s["left_out"] == ["const", "ids"]

    load = call("pca.loadings", pc=1, n=5)
    poles = [{g for g, _ in load["plus"]}, {g for g, _ in load["minus"]}]
    assert sorted(map(sorted, poles)) == [[f"gene{i}" for i in range(5)], [f"gene{i}" for i in range(5, 10)]]
    assert all(v > 0 for _, v in load["plus"]) and all(v < 0 for _, v in load["minus"])
    assert load["plus"][0][1] >= load["plus"][-1][1]
    assert "1 to 8" in fail("pca.loadings", pc=9)


def test_no_loadings(tmp_path):
    a = make()
    a.obsm["X_pca"] = np.random.default_rng(1).standard_normal((N_CELLS, 4)).astype(np.float32)
    open_(a, tmp_path)
    s = call("pca.summary")
    assert s["loadings"] is False and s["ratio"] is None and s["n"] == 4 and s["columns"]
    assert "No loadings" in fail("pca.loadings", pc=1)
    (info,) = [r for r in call("results.list") if r["kind"] == "pca"]
    assert info["history_id"] is None
    assert save(1, 2)["summary"]["pc_subsets"][0]["pcs"] == [1, 2]


def test_save_and_delete_subsets(tmp_path):
    run_pca(tmp_path)
    assert fail("step.run", step="pc_subset", params={"pcs": [1]}).endswith(pcs.TOO_FEW)
    assert pcs.out_of_range(8) in fail("step.run", step="pc_subset", params={"pcs": [1, 9]})
    r = save(7, 1, 2, 3, 4, 5)
    assert r["entry"]["step"] == "PC subset"
    assert r["entry"]["params"]["pcs"] == [1, 2, 3, 4, 5, 7] and r["entry"]["params"]["of"] == 8
    key = "X_pca_pcs_1-5_7"
    assert r["summary"]["pc_subsets"] == [{"key": key, "pcs": [1, 2, 3, 4, 5, 7], "stale": False, "used_by": []}]
    assert {"key": key, "width": 6} in r["summary"]["obsm"]
    assert len(save(1, 2, 3, 4, 5, 7)["summary"]["pc_subsets"]) == 1, "the same PCs reuse the subset"
    save(1, 2)

    r = neighbors(key)
    assert r["entry"]["params"]["dims"] == [1, 6] and r["summary"]["graph_rep"] == key
    used = {s["key"]: s["used_by"] for s in r["summary"]["pc_subsets"]}
    assert used == {key: ["Neighbors"], "X_pca_pcs_1-2": []}
    assert "Used by Neighbors" in fail("step.run", step="drop_pc_subset", params={"key": key})
    assert neighbors("X_pca")["entry"]["params"]["dims"] == [1, 8]
    r = call("step.run", step="drop_pc_subset", params={"key": key})
    assert r["entry"]["step"] == "Delete PC subset" and r["entry"]["params"]["pcs"] == [1, 2, 3, 4, 5, 7]
    assert [s["key"] for s in r["summary"]["pc_subsets"]] == ["X_pca_pcs_1-2"]
    assert not any(o["key"] == key for o in r["summary"]["obsm"])


def test_dims_of_a_subset_leave_the_users(tmp_path):
    """Neighbors passes all of a subset's columns, whatever "Use dims" says, and the user's choice stays for X_pca."""
    run_pca(tmp_path, n_comps=14)
    assert neighbors("X_pca", dims=[1, 12])["entry"]["params"]["dims"] == [1, 12]
    save(1, 2, 3)
    assert neighbors("X_pca_pcs_1-3", dims=[1, 12])["entry"]["params"]["dims"] == [1, 3]
    assert neighbors("X_pca")["entry"]["params"]["dims"] == [1, 12]
    save(*range(1, 13))
    assert neighbors("X_pca_pcs_1-12", dims=[1, 2])["entry"]["params"]["dims"] == [1, 12]


def test_neighbors_panel_lists_the_subsets(tmp_path):
    run_pca(tmp_path, n_comps=14)

    def panel(**params):
        return call("step.panel_state", step="neighbors", params=params)["params"]

    before = panel(use_rep="X_pca")
    assert before["dims"]["visible"] and ["X_pca", "X_pca"] in before["use_rep"]["options"], "as today without subsets"
    save(1, 2, 3, 4, 5, 7)
    save(2, 3)
    p = panel(use_rep="X_pca_pcs_1-5_7", dims=[1, 12])
    assert p["use_rep"]["options"] == [["PCA · all 14", "X_pca"], ["PCA · PCs 1–5, 7", "X_pca_pcs_1-5_7"],
                                       ["PCA · PCs 2–3", "X_pca_pcs_2-3"]]
    assert not p["dims"]["visible"] and p["dims"]["value"] == [1, 12] and "max" not in p["dims"]
    p = panel(use_rep="X_pca", dims=[1, 12])
    assert p["dims"]["visible"] and p["dims"]["value"] == [1, 12]


def test_stale_subset(tmp_path):
    run_pca(tmp_path)
    save(1, 3)
    r = call("step.run", step="pca", params={"n_comps": 5, "zero_center": True})
    assert r["summary"]["pc_subsets"][0]["stale"]
    for step in ("neighbors", "integration"):  # marked before it is chosen, still a choice
        options = call("step.panel_state", step=step, params={})["params"]["use_rep"]["options"]
        assert ["PCA · PCs 1, 3 · older PCA", "X_pca_pcs_1_3"] in options
    assert not save(1, 3)["summary"]["pc_subsets"][0]["stale"]


def test_history_code_and_replay(tmp_path):
    run_pca(tmp_path, n_comps=14)
    wide = list(range(1, 13))
    save(*wide)
    neighbors("X_pca_pcs_1-12")
    call("step.run", step="guided_pseudotime", params={
        "use_rep": "X_pca_pcs_1-12", "order_rep": "X_pca_pcs_1-12", "order_method": "Auto",
        "order_auto": "Principal curve"})
    save(2, 3)
    call("step.run", step="drop_pc_subset", params={"key": "X_pca_pcs_2-3"})

    hist = history()
    gp = next(e for e in hist if e["step"] == "Guided Pseudotime")
    assert "n_dims" not in gp["params"]  # sclab takes all of a subset's columns
    code = call("session.code")["code"]
    assert f"sclab.tools.pca.select_pcs(adata, {wide})" in code
    assert "n_dims" not in code and 'use_rep="X_pca_pcs_1-12"' in code
    assert 'sclab.tools.pca.drop_pc_subset(adata, "X_pca_pcs_2-3")' in code
    assert code.index("select_pcs") < code.index("sclab.preprocess.neighbors")
    compile(code, "code", "exec")

    open_(make(), tmp_path, "again.h5ad")
    out = rpc.S.session.replay(hist)
    assert [(e["step"], e["status"]) for e in out] == [(e["step"], "success") for e in hist]
    subsets = call("dataset.summary")["pc_subsets"]
    assert [(s["key"], s["used_by"]) for s in subsets] == [("X_pca_pcs_1-12", ["Neighbors", "Guided Pseudotime"])]


def test_a_history_with_n_dims_replays(tmp_path):
    """Entries from before sclab dev108 recorded the subset's width."""
    run_pca(tmp_path, n_comps=14)
    wide = list(range(1, 13))
    save(*wide)
    call("step.run", step="guided_pseudotime", params={
        "use_rep": "X_pca_pcs_1-12", "order_rep": "X_pca_pcs_1-12", "order_method": "Auto",
        "order_auto": "Principal curve"})
    new = rpc.S.adata.obs["pseudotime"].to_numpy().copy()
    hist = history()
    old = [{**e, "params": {**e["params"], "n_dims": 12}} if e["step"] == "Guided Pseudotime" else e for e in hist]

    open_(make(), tmp_path, "again.h5ad")
    out = rpc.S.session.replay(old)
    assert [(e["step"], e["status"]) for e in out] == [(e["step"], "success") for e in old]
    assert next(e for e in out if e["step"] == "Guided Pseudotime")["params"]["n_dims"] == 12
    np.testing.assert_allclose(rpc.S.adata.obs["pseudotime"].to_numpy(), new)
    assert "n_dims=12," in call("session.code")["code"]


def test_narrow_pseudotime_takes_sclabs_default(tmp_path):
    run_pca(tmp_path)
    save(1, 2, 3)
    r = call("step.run", step="guided_pseudotime", params={
        "use_rep": "X_pca_pcs_1-3", "order_rep": "X_pca_pcs_1-3", "order_method": "Auto",
        "order_auto": "Principal curve"})
    assert "n_dims" not in r["entry"]["params"]


CUSTOM = {"kind": "custom"}


def collection():
    sets = [{"id": f"gene_set:{name}", "name": name, "kind": "enrichment", "component": None,
             "genes": [f"gene{j}" for j in genes], "source": CUSTOM}
            for name, genes in (("up", range(5)), ("down", range(5, 10)), ("other", range(30, 35)),
                                ("more", range(35, 40)))]
    return {"id": "collection:syn", "name": "Syn sets", "component": None, "source": CUSTOM, "sets": sets}


def enrich(**params):
    call("gene_sets.stage", key="syn", item=collection())
    return call("step.run", step="pc_enrichment", params={"collections": [{"$staged": "syn"}], **params})


def test_enrichment_of_top_genes(tmp_path):
    run_pca(tmp_path)
    assert call("pca.enrichment", pc=1) is None
    r = enrich(pcs=[1], n=5)
    assert r["entry"]["step"] == "PCA enrichment" and r["entry"]["params"]["key_added"] == "pc_enrichment"
    assert r["done"] == "PCA enrichment · 2 significant terms"

    found = call("pca.enrichment", pc=1)
    assert found["key"] == "pc_enrichment"
    poles = {p["sign"]: p for p in found["poles"]}
    assert {p["terms"][0]["set_name"] for p in poles.values()} == {"up", "down"}
    assert all(p["n"] == 1 and len(p["terms"][0]["genes"]) == 5 and p["terms"][0]["q"] < 0.05 for p in poles.values())
    assert call("pca.enrichment", pc=2) is None

    (info,) = [x for x in call("results.list") if x["kind"] == "enrichment"]
    assert info["name"] == "PCA enrichment · Syn sets" and info["history_id"] == len(history()) - 1
    assert {x["list"] for x in info["enrichment"]["lists"]} == {"PC 1 +", "PC 1 −"}
    assert call("enrichment.view", key="pc_enrichment")["rows"]

    r = enrich(pcs=None, n=5)  # all PCs (the app sends every param): a second table, the first stays
    assert r["entry"]["params"]["key_added"] == "pc_enrichment_2" and r["entry"]["params"]["pcs"] is None
    assert call("pca.enrichment", pc=2)["key"] == "pc_enrichment_2"
    assert "pc_enrichment" in rpc.S.adata.uns

    code = call("session.code")["code"]
    assert "sclab.tools.pca.pc_enrichment(" in code
    compile(code, "code", "exec")
    hist = history()
    open_(make(), tmp_path, "again.h5ad")
    assert [e["status"] for e in rpc.S.session.replay(hist)] == ["success"] * len(hist)

    call("step.run", step="pca", params={"n_comps": 8})
    assert call("pca.enrichment", pc=1) is None, "the components are new"


# ---------------------------------------------------------------- what a file may hold


def forged(pcs_value, key="X_pca_pcs_1-2", source="X_pca"):
    """A dataset with X_pca, an obsm entry ``key`` of 2 columns and a record of it as given."""
    adata = make()
    rng = np.random.default_rng(1)
    adata.obsm["X_pca"] = rng.standard_normal((N_CELLS, 8)).astype(np.float32)
    adata.obsm["X_umap"] = adata.obsm["X_pca"][:, :2].copy()
    if key not in adata.obsm:
        adata.obsm[key] = adata.obsm["X_pca"][:, :2].copy()
    adata.uns["pc_subsets"] = {key: {"pcs": pcs_value, "source": source}}
    return adata


@pytest.mark.parametrize("value", [["x"], 3, [], [-500, 1], [0, 1], True, [True, False], [2, 1], [1, 1], [1.0, 2.0],
                                   [1, 9], [1, 2, 3]])
def test_unreadable_record_is_skipped(tmp_path, value):
    open_(forged(value), tmp_path)
    assert call("dataset.summary")["pc_subsets"] == []
    panel = call("step.panel_state", step="neighbors", params={"use_rep": "X_pca_pcs_1-2", "dims": [1, 2]})["params"]
    assert panel["dims"]["visible"]
    assert neighbors("X_pca_pcs_1-2", dims=[1, 1])["entry"]["params"]["dims"] == [1, 1], "a plain embedding"


def test_readable_record_after_reopening(tmp_path):
    open_(forged([1, 2]), tmp_path)
    assert [s["pcs"] for s in call("dataset.summary")["pc_subsets"]] == [[1, 2]]


@pytest.mark.parametrize("key, source", [("X_pca", "X_pca"), ("X_umap", "X_pca"), ("X_pca_pcs_1-2", "X_umap"),
                                         ("X_pca_pcs_3-4", "X_pca")])
def test_forged_record_is_not_a_subset(tmp_path, key, source):
    open_(forged([1, 2], key=key, source=source), tmp_path)
    assert call("dataset.summary")["pc_subsets"] == []
    assert "No PC subset of that name" in fail("step.run", step="drop_pc_subset", params={"key": key})
    assert key in rpc.S.adata.obsm


def test_bad_uns_history_and_tables_are_skipped(tmp_path):
    run_pca(tmp_path)
    adata = rpc.S.adata
    for bad in ("abc", 5, {"a": 1}, [[1, 2], [3, 4]], []):
        adata.uns["pca"]["variance_ratio"] = bad
        pcs._CACHE = None
        assert call("pca.summary")["ratio"] is None, bad
    adata.uns["broken"] = {"table": pd.DataFrame({"list": ["PC1+"]})}
    run = {"step": "PCA enrichment", "status": "success"}
    hist = [{"step": "PCA", "params": 3}, "junk", {**run, "params": 3}, {**run, "params": {}},
            {**run, "params": {"key_added": "broken"}}, {**run, "params": {"key_added": "broken", "pcs": "x"}}]
    assert pcs.enrichment(adata, hist, 1) is None
    info = pcs.result_info(adata, hist)
    assert info["params"] == {} and info["history_id"] == 0
    assert pcs.used_by(hist, "X_pca") == []


def test_integration_keeps_both_inputs_used():
    def run(step, **params):
        return {"step": step, "status": "success", "params": params}

    hist = [run("Integration", use_rep="S", flavor="harmony"), run("Integration", use_rep="X_pca", flavor="harmony")]
    assert pcs.used_by(hist, "S") == ["Integration"] and pcs.used_by(hist, "X_pca") == ["Integration"]
    hist = [run("Neighbors", use_rep="S"), run("Neighbors", use_rep="X_pca")]
    assert pcs.used_by(hist, "S") == [], "one graph: the last run"


def test_integration_on_a_subset_then_on_all(tmp_path):
    run_pca(tmp_path)
    save(1, 2, 3)
    for rep in ("X_pca_pcs_1-3", "X_pca"):
        call("step.run", step="integration", params={"use_rep": rep, "group_by": "group", "flavor": "cca"})
    (s,) = call("dataset.summary")["pc_subsets"]
    assert s["used_by"] == ["Integration"]
    assert "Used by Integration" in fail("step.run", step="drop_pc_subset", params={"key": s["key"]})


def test_the_view_is_of_the_open_dataset(tmp_path):
    run_pca(tmp_path)
    first = pcs.view(rpc.S.adata, history())
    assert pcs.view(rpc.S.adata, history()) is first
    other = rpc.S.adata.copy()
    assert pcs.view(other, history()) is not first and pcs._CACHE[0]() is other


def test_pole_names_only_in_pca_enrichment(tmp_path):
    run_pca(tmp_path)
    call("gene_sets.stage", key="syn", item=collection())
    r = call("step.run", step="enrichment", params={
        "collections": [{"$staged": "syn"}], "gene_lists": {"PC3+": [f"gene{j}" for j in range(5)]}, "min_size": 1})
    key = r["entry"]["params"]["key_added"]
    (info,) = [x for x in call("results.list") if x["kind"] == "enrichment"]
    assert [x["list"] for x in info["enrichment"]["lists"]] == ["PC3+"]
    assert {row["list"] for row in call("enrichment.view", key=key, significant_only=False)["rows"]} == {"PC3+"}
    assert [x["id"] for x in call("enrichment.top", key=key)["lists"]] == ["PC3+"]
