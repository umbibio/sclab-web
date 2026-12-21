"""The Genomes page's Python side (sclab_web/genomes.py): the storage sidecar (round trip, newer wins, tombstones, bad
version), the feature detection of sclab.genomes (off on a sclab without it; on with a fake module), registry / count /
sniff over the fake, and the registry pass-through of dataset_info.get. Synthetic data only."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import types

import anndata as ad
import numpy as np
import pandas as pd
import pytest

from sclab_web import dataset_info, genomes, rpc


def doc(orgs=(), gens=(), anns=(), deleted=None, version=1):
    return {"version": version, "organisms": list(orgs), "genomes": list(gens), "annotations": list(anns), "deleted": dict(deleted or {})}


def ent(id, modified, **kw):
    return {"id": id, "modified": modified, "name": id.split(":")[-1], **kw}


# ---------------------------------------------------------------- storage
def test_round_trip(tmp_path):
    root = tmp_path / "data"
    root.mkdir()
    r = genomes.saved(str(root))
    assert r == {"doc": doc(), "path": "data/.sclab/genomes.json"}
    assert not (root / ".sclab" / "genomes.json").exists()
    g = ent("genome:ME49", 1000, organism="organism:tg", id_patterns=[{"prefix": "TGME49_"}])
    out = genomes.save(str(root), doc(gens=[g]))
    assert out == {"doc": doc(gens=[g])}
    on_disk = json.loads((root / ".sclab" / "genomes.json").read_text())
    assert on_disk == doc(gens=[g]) and not (root / ".sclab" / "genomes.json.part").exists()
    assert genomes.saved(str(root))["doc"] == doc(gens=[g])
    # a second save adds, sections sorted by id
    o = ent("organism:tg", 900)
    out = genomes.save(str(root), doc(orgs=[o], gens=[ent("genome:A", 5)]))["doc"]
    assert [e["id"] for e in out["genomes"]] == ["genome:A", "genome:ME49"] and out["organisms"] == [o]


def test_newer_wins_both_ways(tmp_path):
    root = str(tmp_path)
    genomes.save(root, doc(gens=[ent("genome:X", 100, source="a")]))
    # older incoming loses
    out = genomes.save(root, doc(gens=[ent("genome:X", 50, source="old")]))["doc"]
    assert out["genomes"][0]["source"] == "a"
    # newer incoming wins
    out = genomes.save(root, doc(gens=[ent("genome:X", 200, source="new")]))["doc"]
    assert out["genomes"][0]["source"] == "new"
    # tie: the incoming wins
    out = genomes.save(root, doc(gens=[ent("genome:X", 200, source="tie")]))["doc"]
    assert out["genomes"][0]["source"] == "tie"
    assert genomes.saved(root)["doc"]["genomes"][0]["source"] == "tie"


def test_tombstones(tmp_path):
    root = str(tmp_path)
    genomes.save(root, doc(gens=[ent("genome:X", 100), ent("genome:Y", 100)]))
    # a tombstone at or after the entry's time removes it and is kept
    out = genomes.save(root, doc(deleted={"genome:X": 100}))["doc"]
    assert [e["id"] for e in out["genomes"]] == ["genome:Y"] and out["deleted"] == {"genome:X": 100}
    # an older entry coming back stays deleted
    out = genomes.save(root, doc(gens=[ent("genome:X", 90)]))["doc"]
    assert [e["id"] for e in out["genomes"]] == ["genome:Y"] and out["deleted"] == {"genome:X": 100}
    # a newer entry drops the tombstone
    out = genomes.save(root, doc(gens=[ent("genome:X", 150)]))["doc"]
    assert [e["id"] for e in out["genomes"]] == ["genome:X", "genome:Y"] and out["deleted"] == {}
    # tombstones keep the max
    genomes.save(root, doc(deleted={"genome:Z": 10}))
    out = genomes.save(root, doc(deleted={"genome:Z": 7, "organism:q": 3}))["doc"]
    assert out["deleted"] == {"genome:Z": 10, "organism:q": 3}
    # a delete newer than the file's entry
    out = genomes.save(root, doc(deleted={"genome:Y": 500}))["doc"]
    assert [e["id"] for e in out["genomes"]] == ["genome:X"] and out["deleted"]["genome:Y"] == 500


def test_loose_shape_and_bad_version(tmp_path):
    root = str(tmp_path)
    bad = {"version": 1, "organisms": ["x", {"name": "no id"}, {"id": 3}, {"id": "organism:ok", "modified": 1}], "genomes": "nope",
           "annotations": None, "deleted": {"a": 1, "b": "x", "c": True}}
    out = genomes.save(root, bad)["doc"]
    assert out == doc(orgs=[{"id": "organism:ok", "modified": 1}], deleted={"a": 1})
    with pytest.raises(ValueError, match=r"Not a genomes file · version 2"):
        genomes.save(root, doc(version=2))
    with pytest.raises(ValueError, match="Not a genomes file"):
        genomes.save(root, {"organisms": []})
    assert genomes.saved(root)["doc"] == out  # unchanged by the refused saves
    # a file of another version is refused when read
    (tmp_path / ".sclab" / "genomes.json").write_text(json.dumps({"version": 7}))
    with pytest.raises(ValueError, match="version 7"):
        genomes.saved(root)
    # an unreadable file reads as empty
    (tmp_path / ".sclab" / "genomes.json").write_text("{not json")
    assert genomes.saved(root)["doc"] == doc()


def test_rpc_methods_registered():
    assert {"genomes.features", "genomes.count", "genomes.sniff"} <= set(rpc.HANDLERS)


def test_install_handlers(tmp_path):
    saved_handlers = {k: rpc.HANDLERS.get(k) for k in ("genomes.saved", "genomes.save")}
    try:
        genomes.install(lambda: str(tmp_path))
        out = rpc.HANDLERS["genomes.save"](doc=doc(orgs=[ent("organism:a", 1)]))
        assert rpc.HANDLERS["genomes.saved"]() == {"doc": out["doc"], "path": f"{tmp_path.name}/.sclab/genomes.json"}
    finally:
        for k, v in saved_handlers.items():
            if v is None:
                rpc.HANDLERS.pop(k, None)
            else:
                rpc.HANDLERS[k] = v


# ---------------------------------------------------------------- sclab.genomes absent (today's pin)
def has_sclab_genomes() -> bool:
    try:
        import sclab.genomes  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


@pytest.mark.skipif(has_sclab_genomes(), reason="this sclab has sclab.genomes")
def test_features_off_without_sclab_genomes():
    assert genomes.features() == {"available": False, "load": False, "count": False, "sniff": False}
    assert genomes.registry(doc(gens=[ent("genome:X", 1)])) is None
    assert genomes.count([{"prefix": "A"}], make_adata(["A1"])) == {"available": False}
    assert genomes.sniff("a.gtf", "x") == {"available": False}
    assert rpc.HANDLERS["genomes.features"]() == {"available": False, "load": False, "count": False, "sniff": False}
    assert rpc.HANDLERS["genomes.sniff"](name="a.gtf", head="x") == {"available": False}
    assert rpc.HANDLERS["genomes.count"](patterns=[{"prefix": "A"}]) == {"available": False}


# ---------------------------------------------------------------- a fake sclab.genomes
def make_adata(names):
    return ad.AnnData(np.zeros((2, len(names)), dtype=np.float32), var=pd.DataFrame(index=list(names)))


@pytest.fixture()
def fake(monkeypatch):
    import sclab

    calls: dict = {"load": [], "count": [], "sniff": []}
    m = types.ModuleType("sclab.genomes")

    def load(obj):
        calls["load"].append(obj)
        return {"registry": obj}

    def count_matches(patterns, var_names):
        calls["count"].append((patterns, var_names))
        for p in patterns:
            if p.get("regex") == "(":
                raise ValueError("bad regex '(' in pattern")
        total = len(var_names)
        matched = sum(1 for v in var_names if any(v.startswith(p.get("prefix", "\0")) for p in patterns))
        return {"matched": np.int64(matched), "total": np.int64(total)}

    def sniff_annotation(path):
        calls["sniff"].append((path, open(path, encoding="utf-8").read()))
        return {"taxon_id": 5811, "build": "ME49", "id_prefix": "TGME49_", "source": None}

    m.load, m.count_matches, m.sniff_annotation = load, count_matches, sniff_annotation
    monkeypatch.setitem(sys.modules, "sclab.genomes", m)
    monkeypatch.setattr(sclab, "genomes", m, raising=False)
    m.calls = calls
    return m


def test_features_on(fake):
    assert genomes.features() == {"available": True, "load": True, "count": True, "sniff": True}
    del fake.sniff_annotation
    assert genomes.features() == {"available": True, "load": True, "count": True, "sniff": False}


def test_registry_cleans_and_needs_entries(fake):
    assert genomes.registry(None) is None
    assert genomes.registry(doc(deleted={"genome:X": 5})) is None, "tombstones only: no user entries"
    d = doc(orgs=[ent("organism:tg", 7, taxon_id=5811)], gens=[ent("genome:ME49", 9)], deleted={"genome:Q": 1})
    reg = genomes.registry(d)
    sent = fake.calls["load"][-1]
    assert reg == {"registry": sent}
    assert sent == {"version": 1, "organisms": [{"id": "organism:tg", "name": "tg", "taxon_id": 5811}],
                    "genomes": [{"id": "genome:ME49", "name": "ME49"}], "annotations": []}
    assert "modified" in d["genomes"][0] and "deleted" in d, "the caller's document is not changed"


def test_count(fake):
    a = make_adata(["TGME49_1", "TGME49_2", "ENSG1"])
    r = genomes.count([{"prefix": "TGME49_"}], a)
    assert r == {"available": True, "matched": 2, "total": 3} and type(r["matched"]) is int
    assert fake.calls["count"][-1][1] == ["TGME49_1", "TGME49_2", "ENSG1"]
    assert genomes.count([{"prefix": "X"}], None) == {"available": False}
    assert genomes.count([{"regex": "("}], a) == {"available": True, "error": "bad regex '(' in pattern"}


def test_count_rpc_uses_open_dataset(fake, monkeypatch):
    monkeypatch.setattr(rpc.S.live, "session", None)
    assert rpc.HANDLERS["genomes.count"](patterns=[{"prefix": "A"}]) == {"available": False}
    monkeypatch.setattr(rpc.S.live, "session", types.SimpleNamespace(adata=make_adata(["A1", "B1"])))
    assert rpc.HANDLERS["genomes.count"](patterns=[{"prefix": "A"}]) == {"available": True, "matched": 1, "total": 2}


def test_sniff(fake):
    r = genomes.sniff("../sub/ToxoDB-68 ME49.gff.gz", "##gff-version 3\nTGME49_1\n")
    assert r == {"available": True, "taxon_id": 5811, "build": "ME49", "id_prefix": "TGME49_", "source": None}
    path, text = fake.calls["sniff"][-1]
    assert text == "##gff-version 3\nTGME49_1\n"
    assert os.path.basename(path) == "ToxoDB-68_ME49.gff", "basename only, spaces sanitized, .gz removed"
    assert not os.path.exists(os.path.dirname(path)), "the temp dir is removed"
    assert os.path.dirname(os.path.dirname(path)) == tempfile.gettempdir()
    assert rpc.HANDLERS["genomes.sniff"](name="x.gtf", head="a\tb\n")["available"] is True


# ---------------------------------------------------------------- dataset_info.get pass-through
class _Session:
    def __init__(self, adata):
        self.adata = adata

    def _info(self):
        return {"info": {}, "checklist": [], "cellxgene": [], "fields": [], "suggested": {}}


class WithRegistry(_Session):
    def __init__(self, adata):
        super().__init__(adata)
        self.seen = []

    def dataset_info(self, registry=None):
        self.seen.append(registry)
        return self._info()


class WithoutRegistry(_Session):
    def dataset_info(self):
        return self._info()


def test_dataset_info_registry_passthrough(fake, monkeypatch):
    seen = []

    def guess_genomes(adata, registry=None):
        seen.append(registry)
        return []

    import sclab.tools.annotate as annotate

    monkeypatch.setattr(annotate, "guess_genomes", guess_genomes)
    a = make_adata(["g1", "g2"])
    a.obs["sample_id"] = ["s1", "s2"]
    d = doc(gens=[ent("genome:ME49", 9)])
    s = WithRegistry(a)
    out = dataset_info.get(s, registry=d)
    assert s.seen == [{"registry": {"version": 1, "organisms": [], "genomes": [{"id": "genome:ME49", "name": "ME49"}], "annotations": []}}]
    assert seen == s.seen and out["by"] == "sample_id"
    # no registry: nothing passed
    s2 = WithRegistry(a)
    seen.clear()
    dataset_info.get(s2)
    assert s2.seen == [None] and seen == [None]
    # a session that doesn't take the keyword: called as before
    out = dataset_info.get(WithoutRegistry(a), registry=d)
    assert out["by"] == "sample_id"


def test_dataset_info_registry_ignored_by_old_sclab(fake, monkeypatch):
    seen = []

    def guess_genomes(adata):  # no registry keyword
        seen.append("called")
        return []

    import sclab.tools.annotate as annotate

    monkeypatch.setattr(annotate, "guess_genomes", guess_genomes)
    a = make_adata(["g1"])
    s = WithRegistry(a)
    dataset_info.get(s, registry=doc(gens=[ent("genome:ME49", 9)]))
    assert seen == ["called"] and len(s.seen) == 1


def test_accepts_registry():
    assert genomes.accepts_registry(lambda x, registry=None: 0) is True
    assert genomes.accepts_registry(lambda x, **kw: 0) is True
    assert genomes.accepts_registry(lambda x: 0) is False
    assert genomes.accepts_registry(WithRegistry(None).dataset_info) is True
    assert genomes.accepts_registry(WithoutRegistry(None).dataset_info) is False
