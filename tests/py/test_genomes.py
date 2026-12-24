"""The Genomes page's Python side (sclab_web/genomes.py, over sclab.genomes): the storage sidecar (round trip, newer
wins, tombstones, bad version, a v1 file migrated as sclab's load() would), presets (and the app's bundled snapshot of them), load (refused entries left out with
sclab's message), check, count, sniff, guess, and the registry of dataset_info.get. Synthetic data only."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import re
import types
from pathlib import Path

import anndata as ad
import numpy as np
import pandas as pd
import pytest

from sclab_web import dataset_info, genomes, rpc


def doc(orgs=(), gens=(), anns=(), deleted=None, version=2, strains=(), refs=()):
    return {"version": version, "organisms": list(orgs), "strains": list(strains), "genomes": list(gens), "annotations": list(anns),
            "references": list(refs), "deleted": dict(deleted or {})}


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
    with pytest.raises(ValueError, match=r"Not a genomes file · version 3"):
        genomes.save(root, doc(version=3))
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


S288C = "builtin:saccharomyces-cerevisiae-s288c"
V1 = {
    "version": 1,
    "organisms": [
        {"id": "organism:RH", "name": "Toxoplasma gondii", "taxon_id": "383379", "strain": "RH", "modified": 5},
        {"id": "organism:lab", "name": "Lab species", "strain": "L1", "modified": 6},
        {"id": S288C, "name": "Saccharomyces cerevisiae", "taxon_id": "559292", "strain": "S288C", "modified": 7},
        {"id": "builtin:plasmodium-falciparum", "name": "Plasmodium falciparum", "taxon_id": "36329", "strain": None, "modified": 8},
    ],
    "genomes": [
        {"id": "genome:RHv1", "name": "RH v1", "organism": "organism:RH", "modified": 9},
        {"id": "genome:L", "name": "L", "organism": "organism:lab", "modified": 10},
        {"id": "builtin:R64", "name": "R64", "organism": S288C, "aliases": ["sacCer3"], "build_regex": "R64|sacCer3",
         "id_patterns": [], "organism_level": False, "source": None, "modified": 11},
        {"id": "genome:yeast", "name": "My yeast", "organism": S288C, "modified": 12},
    ],
    "annotations": [],
}


def test_v1_file_is_read_as_v2(tmp_path):
    from sclab import genomes as g

    (tmp_path / ".sclab").mkdir()
    (tmp_path / ".sclab" / "genomes.json").write_text(json.dumps(V1))
    out = genomes.saved(str(tmp_path))["doc"]
    assert out["version"] == 2
    assert {s["id"]: (s["name"], s["organism"], s["modified"]) for s in out["strains"]} == {
        "organism:RH": ("RH", "builtin:toxoplasma-gondii", 5),
        "organism:lab": ("L1", "organism:lab-species", 6),
        S288C: ("S288C", "builtin:saccharomyces-cerevisiae", 7),
    }
    r64 = next(e for e in out["genomes"] if e["id"] == "builtin:R64")
    assert r64["accession"] == "GCA_000146045.2" and r64["strain"] == S288C and r64["modified"] == 11
    # the same registry as sclab's own migration of the v1 entries
    raw = {s: [{k: v for k, v in e.items() if k != "modified"} for e in V1[s]] for s in ("organisms", "genomes")}
    theirs = g.load({"version": 1, **raw}).to_dict()
    ours = g.load(genomes.clean(out)).to_dict()
    for s in genomes.SECTIONS:
        assert {e["id"]: e for e in ours[s]} == {e["id"]: e for e in theirs[s]}, s
    assert genomes.load(V1)["errors"] == []
    # saving over a v1 file writes v2
    genomes.save(str(tmp_path), doc(strains=[{"id": "strain:new", "name": "N", "organism": "builtin:homo-sapiens", "modified": 20}]))
    on_disk = json.loads((tmp_path / ".sclab" / "genomes.json").read_text())
    assert on_disk["version"] == 2 and len(on_disk["strains"]) == 4 and len(on_disk["genomes"]) == 4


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


# ---------------------------------------------------------------- over sclab.genomes
def make_adata(names):
    return ad.AnnData(np.zeros((2, len(names)), dtype=np.float32), var=pd.DataFrame(index=list(names)))


TG = {"id": "organism:Tg", "name": "Toxoplasma lab", "taxon_id": "5811", "modified": 3}
RH = {"id": "genome:RH", "name": "RH", "organism": "organism:Tg", "id_patterns": [{"prefix": "TGRH_"}], "modified": 4}


def test_features_and_rpc_methods():
    assert genomes.features() == {"available": True}
    assert {"genomes.features", "genomes.presets", "genomes.load", "genomes.check", "genomes.count", "genomes.sniff", "genomes.guess"} <= set(rpc.HANDLERS)


def test_presets_and_the_apps_snapshot():
    from sclab import genomes as g

    p = genomes.presets()
    assert p == g.presets().to_dict() and p["genomes"][0]["id"] == "builtin:GRCh38"
    # src/lib/genomePresets.ts (npm run build:genome-presets) is the pinned sclab's presets()
    ts = (Path(__file__).resolve().parents[2] / "src/lib/genomePresets.ts").read_text()
    snap = json.loads(re.search(r"export const PRESET_DATA = (\{.*\});", ts, re.S).group(1))
    assert snap == p, "src/lib/genomePresets.ts is stale: npm run build:genome-presets"


def test_load_leaves_out_refused_entries():
    bad = {"id": "genome:Bad", "name": "Bad", "organism": "organism:Tg", "id_patterns": [{"regex": "x("}]}
    orphan = {"id": "genome:O", "name": "O", "organism": "organism:none"}
    r = genomes.load(doc(orgs=[TG], gens=[RH, bad, orphan], deleted={"x": 1}))
    assert [e["id"] for e in r["errors"]] == ["genome:Bad", "genome:O"]
    assert "invalid regex" in r["errors"][0]["message"] and "unknown organism id" in r["errors"][1]["message"]
    reg = r["registry"]
    assert reg["genomes"][0]["id"] == "genome:RH" and reg["genomes"][0]["source_kind"] == "user"
    assert reg["genomes"][0]["organism_name"] == "Toxoplasma lab" and reg["genomes"][0]["taxon_id"] == "5811"
    assert reg["organisms"][0]["id"] == "organism:Tg" and "modified" not in reg["organisms"][0]
    assert genomes.registry(None) is None
    assert genomes.registry(doc()).genomes[0]["id"] == "builtin:GRCh38"


def test_check_names_only_this_entry():
    d = doc(orgs=[TG], gens=[RH, {"id": "genome:Bad", "name": "Bad", "organism": "organism:none"}])
    ok = genomes.check(d, "genomes", {"id": "genome:New", "name": "New", "organism": "organism:Tg", "id_patterns": [{"prefix": "A_"}]})
    assert ok == {"error": None, "patterns": [None]}, "another entry's problem isn't this one's"
    r = genomes.check(d, "genomes", {"id": "genome:New", "name": "New", "organism": "organism:Tg", "id_patterns": [{"prefix": "A_"}, {"regex": "b("}, {"regex": "(?P<n>a)"}]})
    assert r["patterns"][0] is None and r["patterns"][1].startswith("invalid regex 'b('") and "must not name its groups" in r["patterns"][2]
    assert "position" not in r["patterns"][1]
    assert genomes.check(d, "genomes", {"id": "genome:N", "name": "N", "organism": "organism:nope"})["error"] == "unknown organism id 'organism:nope'"
    assert genomes.check(d, "organisms", {"id": "organism:Tg", "name": "Renamed", "taxon_id": "5811"})["error"] is None, "an edit replaces its entry"


def test_count():
    a = make_adata(["TGME49_1", "TGME49_2", "TGME49_API", "ENSG1"])
    r = genomes.count([{"prefix": "TGME49_"}], a)
    assert r == {"available": True, "matched": 2, "total": 4} and type(r["matched"]) is int
    assert genomes.count([{"prefix": "X"}], None) == {"available": False}
    assert genomes.count([{"regex": "("}], a)["error"].startswith("invalid regex '('")


def test_count_rpc_uses_open_dataset(monkeypatch):
    monkeypatch.setattr(rpc.S.live, "session", None)
    assert rpc.HANDLERS["genomes.count"](patterns=[{"prefix": "A"}]) == {"available": False}
    monkeypatch.setattr(rpc.S.live, "session", types.SimpleNamespace(adata=make_adata(["A1", "B1"])))
    assert rpc.HANDLERS["genomes.count"](patterns=[{"prefix": "A"}]) == {"available": True, "matched": 1, "total": 2}


GFF = "##gff-version 3\n##species https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=5811\n" + "".join(
    f"chr1\tVEuPathDB\tprotein_coding_gene\t1\t9\t.\t+\t.\tID=TGME49_{200010 + i};Name=g\n" for i in range(5)
)


def test_sniff(monkeypatch):
    seen = []
    from sclab import genomes as g

    real = g.sniff_annotation
    monkeypatch.setattr(g, "sniff_annotation", lambda p, registry=None: (seen.append(p), real(p, registry=registry))[1])
    r = genomes.sniff("../sub/ToxoDB-68 ME49.gff.gz", GFF)
    assert r == {"available": True, "taxon_id": "5811", "build": None, "id_prefix": "TGME49_", "source": "VEuPathDB", "organism": "Toxoplasma gondii"}
    assert os.path.basename(seen[-1]) == "ToxoDB-68_ME49.gff", "basename only, spaces sanitized, .gz removed"
    assert not os.path.exists(os.path.dirname(seen[-1])), "the temp dir is removed"
    assert os.path.dirname(os.path.dirname(seen[-1])) == tempfile.gettempdir()
    assert genomes.sniff("a.gff", GFF, doc(orgs=[TG]))["organism"] == "Toxoplasma lab", "the user's organism first"
    assert rpc.HANDLERS["genomes.sniff"](name="x.gtf", head="a\tb\n")["available"] is True


def test_guess(monkeypatch):
    d = doc(orgs=[TG], gens=[RH])
    g = genomes.guess(d, ids=[f"TGRH_{i}" for i in range(20)])
    assert g == [{"organism": "Toxoplasma lab", "genome": "RH", "evidence": "TGRH_ prefix", "confidence": "medium", "genome_id": "genome:RH"}]
    g = genomes.guess(doc(), ids=[f"ENSG{i:011d}" for i in range(20)], header={"genome-build": "GRCh38.p14", "other": "x"})
    assert g[0]["genome"] == "GRCh38.p14" and g[0]["genome_id"] == "builtin:GRCh38" and g[0]["evidence"] == "#!genome-build"
    a = make_adata([f"ENSMUSG{i:011d}" for i in range(20)])
    monkeypatch.setattr(rpc.S.live, "session", types.SimpleNamespace(adata=a))
    out = rpc.HANDLERS["genomes.guess"](doc=doc())["guesses"]
    assert out[0]["organism"] == "Mus musculus" and out[0]["genome"] is None and out[0]["genome_id"] == "builtin:mus-musculus-ensembl"
    assert genomes.guess(doc()) == []


def test_dataset_info_registry(monkeypatch):
    seen = []
    import sclab.tools.annotate as annotate

    real = annotate.guess_genomes
    monkeypatch.setattr(annotate, "guess_genomes", lambda adata, registry=None: (seen.append(registry), real(adata, registry))[1])

    class S:
        def __init__(self, adata):
            self.adata, self.seen = adata, []

        def dataset_info(self, registry=None):
            self.seen.append(registry)
            return {"info": {}, "checklist": [], "cellxgene": [], "fields": [], "suggested": {}}

    a = make_adata(["g1", "g2"])
    a.obs["sample_id"] = ["s1", "s2"]
    s = S(a)
    out = dataset_info.get(s, registry=doc(orgs=[TG], gens=[RH]))
    assert s.seen[0].genomes[0]["id"] == "genome:RH" and seen[0] is s.seen[0] and out["by"] == "sample_id"
    s2 = S(a)
    seen.clear()
    dataset_info.get(s2)
    assert s2.seen == [None] and seen == [None], "no registry: the built-ins, no ids"
