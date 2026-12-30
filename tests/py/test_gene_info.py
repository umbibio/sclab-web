"""Gene info (docs/contracts/gene-info.md): Make gene table from GFF3 / GTF (feature counts, attribute fill, repeats,
location, URL-escaped GFF3, quoted GTF, gzip) and the step Attach gene info (overlap, ID options, Replace / Keep both /
Skip, unmatched genes empty, History, replay, code, the toast, Citations of a hosted table). Synthetic data, made-up
IDs (XYZ_000001...)."""

from __future__ import annotations

import gzip

import anndata as ad
import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from sclab_web import gene_info, rpc

N, G = 40, 30
GENES = [f"XYZ_{i:06d}" for i in range(G)]


def call(method, **kw):
    return rpc.HANDLERS[method](**kw)


def gff3_text() -> str:
    lines = ["##gff-version 3", "##sequence-region chr1 1 100000"]
    for i, g in enumerate(GENES[:20]):
        attrs = f"ID={g};Name=Gn{i}"
        if i % 4:  # 15 of 20 have a description (75%), URL-escaped
            attrs += f";description=protein%20{i}%2C%20putative"
        if i == 3:
            attrs += ";Note=only%3Bone"
        lines.append(f"chr1\tsyn\tgene\t{i * 1000 + 1}\t{i * 1000 + 900}\t.\t{'+-'[i % 2]}\t.\t{attrs}")
        lines.append(f"chr1\tsyn\tmRNA\t{i * 1000 + 1}\t{i * 1000 + 900}\t.\t+\t.\tID={g}-t1;Parent={g}")
        lines.append(f"chr1\tsyn\tmRNA\t{i * 1000 + 1}\t{i * 1000 + 800}\t.\t+\t.\tID={g}-t2;Parent={g}")
    # a repeated gene ID (the first row is kept)
    lines.append(f"chr2\tsyn\tgene\t1\t50\t.\t+\t.\tID={GENES[0]};Name=Dup")
    lines += ["##FASTA", ">chr1", "ACGT"]
    return "\n".join(lines) + "\n"


def gtf_text() -> str:
    lines = ["#!genome-build SYN1"]
    for i, g in enumerate(GENES[:10]):
        lines.append(f'chr1\tsyn\tgene\t{i * 100 + 1}\t{i * 100 + 90}\t.\t+\t.\tgene_id "{g}.2"; gene_name "Gn{i}"; '
                     f'gene_biotype "protein_coding"; tag "a"; tag "b";')
        lines.append(f'chr1\tsyn\texon\t{i * 100 + 1}\t{i * 100 + 40}\t.\t+\t.\tgene_id "{g}.2"; transcript_id "{g}-t1";')
    return "\n".join(lines) + "\n"


@pytest.fixture()
def files(tmp_path):
    (tmp_path / "syn.gff3").write_text(gff3_text())
    with gzip.open(tmp_path / "syn.gtf.gz", "wt") as f:
        f.write(gtf_text())
    gene_info._SCAN.clear()
    gene_info._TABLE.clear()
    return tmp_path


# ---------------------------------------------------------------- GFF3 / GTF


def test_scan_gff3(files):
    s = call("gene_table.scan", path=str(files / "syn.gff3"))
    assert s["format"] == "gff3" and s["name"] == "syn.gff3"
    assert s["features"] == [{"type": "mRNA", "count": 40}, {"type": "gene", "count": 21}]
    assert s["default_feature"] == "gene" and s["id_default"]["gene"] == "ID"
    attrs = {a["key"]: a for a in s["attributes"]["gene"]}
    assert attrs["ID"]["filled"] == 1.0 and attrs["ID"]["sample"] == "XYZ_000000"
    assert attrs["Name"]["filled"] == 1.0
    assert attrs["description"]["filled"] == pytest.approx(15 / 21)
    assert attrs["description"]["sample"] == "protein 1, putative"  # URL-escaped
    assert attrs["Note"]["sample"] == "only;one"
    assert list(s["attributes"]) == ["gene"]  # another type's attributes: a pass of their own, asked for
    s = call("gene_table.scan", path=str(files / "syn.gff3"), feature="mRNA")
    assert [a["key"] for a in s["attributes"]["mRNA"]] == ["ID", "Parent"] and s["id_default"]["mRNA"] == "ID"
    assert [a["key"] for a in s["attributes"]["gene"]] == [a["key"] for a in attrs.values()]  # the earlier ones kept


def test_scan_gtf_gz(files):
    s = call("gene_table.scan", path=str(files / "syn.gtf.gz"))
    assert s["format"] == "gtf"
    assert {f["type"]: f["count"] for f in s["features"]} == {"gene": 10, "exon": 10}
    attrs = {a["key"]: a for a in s["attributes"]["gene"]}
    assert s["id_default"]["gene"] == "gene_id"
    assert attrs["gene_id"]["sample"] == "XYZ_000000.2" and attrs["gene_name"]["sample"] == "Gn0"
    assert attrs["tag"]["sample"] == "a,b"  # a repeated key's values joined


def test_preview_repeats_and_location(files):
    p = call("gene_table.preview", path=str(files / "syn.gff3"), feature="gene", id_from="ID",
             columns=["Name", "description"], location=True)
    assert p["header"] == ["ID", "Name", "seqid", "start", "end", "strand", "description"]  # Description last
    assert p["n_rows"] == 20 and p["repeats"] == 1 and len(p["rows"]) == 5
    assert p["rows"][0] == ["XYZ_000000", "Gn0", "chr1", "1", "900", "+", ""]  # first row kept, not "Dup"
    assert p["rows"][1][-1] == "protein 1, putative"
    # mRNA: repeats by Parent
    m = call("gene_table.preview", path=str(files / "syn.gff3"), feature="mRNA", id_from="Parent", columns=["ID"])
    assert m["n_rows"] == 20 and m["repeats"] == 20 and m["header"] == ["Parent", "ID"]


def test_attributes_named_like_sclabs_columns(files):
    """sclab's own columns (symbol, biotype, description, gene_id, location) can't be asked for as fields: read as ids."""
    t = call("gene_table.preview", path=str(files / "syn.gtf.gz"), feature="gene", id_from="gene_name",
             columns=["gene_id", "gene_biotype"], location=True)
    assert t["header"] == ["gene_name", "gene_id", "gene_biotype", "seqid", "start", "end", "strand"]
    assert t["rows"][0] == ["Gn0", "XYZ_000000.2", "protein_coding", "chr1", "1", "90", "+"]
    d = call("gene_table.make", path=str(files / "syn.gff3"), feature="gene", id_from="Name",
             columns=["description", "ID"], location=False)
    lines = d["text"].splitlines()
    assert lines[0] == "Name\tID\tdescription" and lines[2] == "Gn1\tXYZ_000001\tprotein 1, putative"
    s = call("gene_table.scan", path=str(files / "syn.gff3"))
    assert {a["key"]: a["sample"] for a in s["attributes"]["gene"]}["description"] == "protein 1, putative"


def test_gene_level_types_and_no_gene_rows(files):
    lines = ["##gff-version 3"]
    lines += [f"chr1\tsyn\t{t}\t1\t9\t.\t+\t.\tID=g{i}" for i, t in enumerate(["ncRNA_gene", "pseudogene", "gene"])]
    lines.append("chr1\tsyn\tmRNA\t1\t9\t.\t+\t.\tID=t1;Parent=g0")
    (files / "mixed.gff3").write_text("\n".join(lines) + "\n")
    s = call("gene_table.scan", path=str(files / "mixed.gff3"))
    assert s["default_feature"] == "gene" and {f["type"]: f["count"] for f in s["features"]}["gene"] == 3
    assert call("gene_table.preview", path=str(files / "mixed.gff3"), feature="gene", id_from="ID")["n_rows"] == 3
    assert call("gene_table.preview", path=str(files / "mixed.gff3"), feature="pseudogene", id_from="ID")["n_rows"] == 1
    (files / "tx.gff3").write_text("##gff-version 3\n" + "\n".join(
        f"chr1\tsyn\tmRNA\t1\t9\t.\t+\t.\tID=t{i}" for i in range(3)) + "\n")
    s = call("gene_table.scan", path=str(files / "tx.gff3"))
    assert s["default_feature"] == "mRNA" and s["features"] == [{"type": "mRNA", "count": 3}]
    assert [a["key"] for a in s["attributes"]["mRNA"]] == ["ID"]


def test_make_tsv(files):
    r = call("gene_table.make", path=str(files / "syn.gtf.gz"), feature="gene", id_from="gene_id",
             columns=["gene_name", "gene_id"], location=False)
    assert r["name"] == "syn_genes.tsv" and r["n_rows"] == 10 and r["repeats"] == 0
    lines = r["text"].splitlines()
    assert lines[0] == "gene_id\tgene_name" and lines[1] == "XYZ_000000.2\tGn0" and len(lines) == 11
    assert gene_info.default_name("toxo.gff") == "toxo_genes.tsv"
    assert gene_info.default_name("ToxoDB-68_TgondiiME49.gff.gz") == "ToxoDB-68_TgondiiME49_genes.tsv"


def test_unreadable(files):
    (files / "bad.gff").write_text("not a gff\n")
    with pytest.raises(ValueError, match="No features"):
        call("gene_table.scan", path=str(files / "bad.gff"))
    with pytest.raises(ValueError, match="No such file"):
        call("gene_table.scan", path=str(files / "none.gff"))


# ---------------------------------------------------------------- Description: one normalized column


def test_scan_description_gff3(files):
    """GFF3: the gene's description= is the Description; Columns lists it once (the raw attribute stays an ID option)."""
    s = call("gene_table.scan", path=str(files / "syn.gff3"))
    d = s["description"]["gene"]
    assert d["filled"] == pytest.approx(15 / 21) and d["sample"] == "protein 1, putative"
    assert d["source"] == "description" and d["keys"] == ["description"]
    assert "description" in [a["key"] for a in s["attributes"]["gene"]]  # "ID from" lists the raw attributes
    s = call("gene_table.scan", path=str(files / "syn.gff3"), feature="mRNA")
    assert s["description"]["mRNA"] is None  # no row has one: no Description row


def gtf_desc_text() -> str:
    """4 genes: two gene_description, one description, one none (a GTF's descriptions)."""
    rows = [("XYZ_000000", 'gene_description "kinase A";'), ("XYZ_000001", 'gene_description "kinase B";'),
            ("XYZ_000002", 'description "transporter";'), ("XYZ_000003", "")]
    return "".join(f'chr1\tsyn\tgene\t{i * 100 + 1}\t{i * 100 + 90}\t.\t+\t.\tgene_id "{g}"; gene_name "Gn{i}"; {a}\n'
                   for i, (g, a) in enumerate(rows))


def test_description_gtf_normalized(files):
    """GTF: description, else gene_description, as one column named description, last; the source most rows took;
    empty where neither (a blank cell)."""
    (files / "desc.gtf").write_text(gtf_desc_text())
    s = call("gene_table.scan", path=str(files / "desc.gtf"))
    d = s["description"]["gene"]
    assert d["filled"] == 0.75 and d["source"] == "gene_description"
    assert d["keys"] == ["description", "gene_description"]  # both fed it: Columns doesn't list them again
    t = call("gene_table.make", path=str(files / "desc.gtf"), feature="gene", id_from="gene_id",
             columns=["description", "gene_name"])
    lines = t["text"].splitlines()
    assert lines[0] == "gene_id\tgene_name\tdescription"  # the saved name: gene-names auto-detect finds it
    assert [ln.split("\t")[2] for ln in lines[1:]] == ["kinase A", "kinase B", "transporter", ""]
    assert gene_info.description_source(["description", "gene_description", None, "gene_description"]) == "gene_description"
    assert gene_info.description_source(["a", "b"]) == "a" and gene_info.description_source([None]) is None


def ncbi_text() -> str:
    """NCBI-style GFF3: genes without description=, their mRNAs with product= (one gene has its own description)."""
    lines = ["##gff-version 3"]
    for i in range(4):
        own = ";description=own%20text" if i == 0 else ""
        lines.append(f"chr1\tRefSeq\tgene\t{i * 100 + 1}\t{i * 100 + 90}\t.\t+\t.\tID=gene-G{i};Name=G{i}{own}")
        lines.append(f"chr1\tRefSeq\tmRNA\t{i * 100 + 1}\t{i * 100 + 90}\t.\t+\t.\tID=rna-T{i};Parent=gene-G{i};"
                     f"product=protein%20{i}")
    return "\n".join(lines) + "\n"


def test_description_ncbi_child_product(files):
    """sclab dev99: read_gene_annotation takes description_source (the app asks for it), and a GFF3 gene without
    description= takes its mRNA's product=: every gene has a Description, its source "description" or "product (mRNA)"
    (the label the one most rows took). The scan's sample of the raw description attribute stays the gene's own."""
    assert gene_info._reads_description_source()
    (files / "ncbi.gff3").write_text(ncbi_text())
    s = call("gene_table.scan", path=str(files / "ncbi.gff3"))
    d = s["description"]["gene"]
    assert d["filled"] == 1.0 and d["sample"] == "own text" and d["keys"] == ["description"]
    assert d["source"] == "product (mRNA)"  # 1 own, 3 products
    t = call("gene_table.preview", path=str(files / "ncbi.gff3"), feature="gene", id_from="ID",
             columns=["Name", "description"])
    assert t["header"] == ["ID", "Name", "description"]
    assert t["rows"] == [["G0", "G0", "own text"], ["G1", "G1", "protein 1"], ["G2", "G2", "protein 2"],
                         ["G3", "G3", "protein 3"]]
    raw = {a["key"]: a["sample"] for a in s["attributes"]["gene"]}
    assert raw["description"] == "own text"
    _, _, _, _, sources = gene_info._read_attrs(str(files / "ncbi.gff3"), None, "gene", ["description"])
    assert list(sources) == ["description", "product (mRNA)", "product (mRNA)", "product (mRNA)"]


def test_description_attached_to_var(files):
    """Into the dataset only through Attach gene info: the table's description lands in var as description; genes
    without one get an empty value (no "No description" text), which the label columns read as none."""
    (files / "desc.gtf").write_text(gtf_desc_text())
    t = call("gene_table.make", path=str(files / "desc.gtf"), feature="gene", id_from="gene_id",
             columns=["gene_name", "description"])
    (files / "desc_genes.tsv").write_text(t["text"])
    c = np.ones((3, G), dtype=np.float32)
    a = ad.AnnData(sp.csr_matrix(c), obs=pd.DataFrame(index=["c0", "c1", "c2"]), var=pd.DataFrame(index=GENES))
    a.write_h5ad(files / "d.h5ad")
    call("dataset.open", path=str(files / "d.h5ad"), name="d.h5ad", roles={"X": "lognorm"}, analyze="X")
    try:
        st = call("step.panel_state", step=gene_info.STEP, params={"path": str(files / "desc_genes.tsv")})
        assert list(st["params"]["columns"]["value"]) == ["gene_name", "description"]  # checked, as every column
        call("step.run", step=gene_info.STEP, params={"path": str(files / "desc_genes.tsv")})
        var = rpc.S.adata.var
        assert var.loc[GENES[0], "description"] == "kinase A" and var.loc[GENES[2], "description"] == "transporter"
        assert pd.isna(var.loc[GENES[3], "description"]) and pd.isna(var.loc[GENES[9], "description"])
        info = {c["name"]: c for c in call("var.label_info")["columns"]}
        assert info["description"]["filled"] == pytest.approx(3 / G)
        lab = call("var.labels", descs="description")["descriptions"]
        assert [lab["values"][k] if k >= 0 else None for k in lab["codes"][:4]] == ["kinase A", "kinase B", "transporter", None]
        assert "No description" not in lab["values"]
    finally:
        rpc.S.__init__()


# ---------------------------------------------------------------- Attach gene info


@pytest.fixture()
def opened(files):
    rng = np.random.default_rng(0)
    c = rng.poisson(1.0, (N, G)).astype(np.float32)
    var = pd.DataFrame(index=GENES)
    var["Name"] = [f"old{i}" for i in range(G)]  # exists: Replace / Keep both / Skip
    a = ad.AnnData(sp.csr_matrix(c), obs=pd.DataFrame(index=[f"c{i}" for i in range(N)]), var=var)
    a.layers["counts"] = sp.csr_matrix(c)
    path = files / "syn.h5ad"
    a.write_h5ad(path)
    call("dataset.open", path=str(path), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"}, analyze="X")
    t = call("gene_table.make", path=str(files / "syn.gff3"), feature="gene", id_from="ID",
             columns=["Name", "description"], location=False)
    (files / "syn_genes.tsv").write_text(t["text"])
    # an ID column that matches nothing, and one that matches some genes with versions
    pd.DataFrame({"other": ["a", "b"], "gid": [f"{GENES[0]}.3", f"{GENES[1]}.1"], "x": ["1", "2"]}).to_csv(
        files / "versions.csv", index=False)
    yield files
    rpc.S.__init__()


def base(d, **kw):
    return {"path": str(d / "syn_genes.tsv"), **kw}


def test_one_attach_gene_info_step(opened):
    """sclab's own Attach Gene Info is the only one: in the catalog next to Attach Metadata, no wrapper of the app's."""
    sts = [st for st in call("steps.list") if st["name"] == gene_info.STEP]
    assert [st["description"] for st in sts] == [gene_info.TITLE] and sts[0]["label"] == "Attach gene info"
    assert [d for d, st in rpc._session().processor.steps.items() if getattr(st, "name", None) == gene_info.STEP] == [gene_info.TITLE]
    names = [st["name"] for st in call("steps.list")]
    assert names.index(gene_info.STEP) == names.index("attach_metadata") + 1


def test_panel(opened):
    st = call("step.panel_state", step=gene_info.STEP, params=base(opened))
    p = st["params"]
    assert st["reason"] is None
    assert p["id_column"]["value"] == "ID"
    assert p["id_column"]["options"][0] == ["ID · 20 matched", "ID"]
    assert ["Name · 0 matched", "Name"] in p["id_column"]["options"]
    assert p["key"]["options"][0] == ["Gene IDs", None] and ["Name", "Name"] in p["key"]["options"]
    assert p["key"]["value"] is None
    assert [o[0] for o in p["columns"]["options"]] == ["Name", "description"]
    assert list(p["columns"]["value"]) == ["Name", "description"]
    assert p["on_conflict"]["value"] == "replace"
    assert p["on_conflict"]["options"] == [["Replace", "replace"], ["Keep both", "keep_both"], ["Skip", "skip"]]
    assert not any(p[k]["visible"] for k in ("feature", "id_attr", "fields"))  # GFF-only
    gi = st["gene_info"]
    assert gi["matched"] == 20 and gi["total"] == G and gi["exists"] == ["Name"]
    assert gi["preview"]["columns"] == ["ID", "Name", "description"]
    assert gi["preview"]["rows"][0] == ["XYZ_000000", "Gn0", ""] and len(gi["preview"]["rows"]) == 5


def test_reasons(opened):
    assert call("step.panel_state", step=gene_info.STEP, params={})["reason"] == gene_info.NO_TABLE
    st = call("step.panel_state", step=gene_info.STEP, params=base(opened, id_column="Name"))
    assert st["reason"] == "No genes matched · check the ID column"
    st = call("step.panel_state", step=gene_info.STEP, params=base(opened, id_column="ID", columns=[]))
    assert st["reason"] == gene_info.NO_COLUMNS
    (opened / "broken.csv").write_bytes(b"\xff\xfe\x00")
    st = call("step.panel_state", step=gene_info.STEP, params={"path": str(opened / "broken.csv")})
    assert st["reason"].startswith("Can't read broken.csv · ")


def test_versions_stripped(opened):
    st = call("step.panel_state", step=gene_info.STEP, params={"path": str(opened / "versions.csv")})
    assert st["params"]["id_column"]["value"] == "gid"
    assert st["gene_info"]["matched"] == 2


@pytest.mark.parametrize("mode,names", [
    ("replace", {"Name": "Gn1", "description": "protein 1, putative"}),
    ("keep_both", {"Name": "old1", "Name_2": "Gn1", "description": "protein 1, putative"}),
    ("skip", {"Name": "old1", "description": "protein 1, putative"}),
])
def test_run_modes(opened, mode, names):
    r = call("step.run", step=gene_info.STEP, params=base(opened, on_conflict=mode))
    var = rpc.S.adata.var
    for col, want in names.items():
        assert var.loc[GENES[1], col] == want, (mode, col)
    # unmatched genes (20 of 30 in the table) get empty values
    assert var.loc[GENES[25], "description"] is None or pd.isna(var.loc[GENES[25], "description"])
    p = r["entry"]["params"]
    assert p["matched"] == 20 and p["total"] == G and p["id_column"] == "ID" and p["on_conflict"] == mode
    want_added = {"replace": ["Name", "description"], "keep_both": ["Name_2", "description"], "skip": ["description"]}[mode]
    assert p["added"] == want_added
    assert p["path_file"] == "syn_genes.tsv" and len(p["path_sha256"]) == 64
    assert r["done"] == f"Attached {len(want_added)} column{'s' if len(want_added) > 1 else ''} to 20 genes"
    assert r["entry"]["step"] == "Attach Gene Info"


def test_replace_by_default(opened):
    r = call("step.run", step=gene_info.STEP, params=base(opened))
    assert r["entry"]["params"]["on_conflict"] == "replace" and rpc.S.adata.var.loc[GENES[1], "Name"] == "Gn1"


def test_match_on_names_column(opened):
    t = pd.DataFrame({"sym": [f"old{i}" for i in range(5)], "note": list("abcde")})
    t.to_csv(opened / "by_name.tsv", sep="\t", index=False)
    st = call("step.panel_state", step=gene_info.STEP, params={"path": str(opened / "by_name.tsv"), "key": "Name"})
    assert st["params"]["id_column"]["value"] == "sym" and st["gene_info"]["matched"] == 5
    call("step.run", step=gene_info.STEP, params={"path": str(opened / "by_name.tsv"), "key": "Name"})
    assert rpc.S.adata.var.loc[GENES[2], "note"] == "c"


def test_replay_and_code(opened):
    call("step.run", step=gene_info.STEP, params=base(opened, on_conflict="keep_both"))
    hist = call("dataset.summary")["history"]
    entry = [h for h in hist if h["step"] == "Attach Gene Info"][-1]
    code = call("session.code")["code"]
    assert "sclab.io.read_table(" in code and "sclab.tools.annotate.attach_gene_info(" in code
    assert "on_conflict='keep_both'" in code or 'on_conflict="keep_both"' in code
    # a fresh open of the file, then the History replayed
    call("dataset.open", path=str(opened / "syn.h5ad"), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"},
         analyze="X")
    assert "Name_2" not in rpc.S.adata.var
    call("session.replay", entries=[entry])
    var = rpc.S.adata.var
    assert var.loc[GENES[1], "Name_2"] == "Gn1" and var.loc[GENES[1], "Name"] == "old1"
    assert var.loc[GENES[1], "description"] == "protein 1, putative"
    # a changed file: the replay is refused
    (opened / "syn_genes.tsv").write_text((opened / "syn_genes.tsv").read_text() + f"{GENES[29]}\tx\ty\n")
    call("dataset.open", path=str(opened / "syn.h5ad"), name="syn.h5ad", roles={"X": "lognorm", "counts": "counts"},
         analyze="X")
    with pytest.raises(ValueError, match="missing or changed"):
        call("session.replay", entries=[entry])


def dev50_entry(d, **kw):
    """An entry of this app's earlier step (dev.50): its description and params as it recorded them."""
    import hashlib

    path = d / "syn_genes.tsv"
    params = {"path": str(path), "id_column": "ID", "match_on": None, "columns": ["Name", "description"],
              "if_exists": "keep_both", "source": None, "path_file": path.name,
              "path_sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "path_size": path.stat().st_size,
              "matched": 20, "total": G, "added": ["Name_2", "description"], "added_from": ["Name", "description"],
              "strip_version": False, **kw}
    return {"step": "Attach gene info", "params": params, "status": "success"}


def test_replay_dev50_entry(opened):
    """An entry the app's earlier step recorded replays as sclab's step (match_on, if_exists, source mapped)."""
    entry = dev50_entry(opened)
    call("session.replay", entries=[entry])
    var = rpc.S.adata.var
    assert var.loc[GENES[1], "Name_2"] == "Gn1" and var.loc[GENES[1], "Name"] == "old1"
    assert var.loc[GENES[1], "description"] == "protein 1, putative"
    new = call("dataset.summary")["history"][-1]
    assert new["step"] == "Attach Gene Info" and new["params"]["on_conflict"] == "keep_both"
    assert new["params"]["added"] == ["Name_2", "description"] and new["params"]["matched"] == 20


def test_replay_dev50_entry_matching_names(opened):
    t = pd.DataFrame({"sym": [f"old{i}" for i in range(5)], "note": list("abcde")})
    t.to_csv(opened / "by_name.tsv", sep="\t", index=False)
    import hashlib

    p = opened / "by_name.tsv"
    entry = {"step": "Attach gene info", "status": "success", "params": {
        "path": str(p), "id_column": "sym", "match_on": "Name", "columns": ["note"], "if_exists": "replace",
        "path_file": p.name, "path_sha256": hashlib.sha256(p.read_bytes()).hexdigest(), "path_size": p.stat().st_size,
        "matched": 5, "total": G, "added": ["note"], "added_from": ["note"], "strip_version": False}}
    call("session.replay", entries=[entry])
    assert rpc.S.adata.var.loc[GENES[2], "note"] == "c"


def test_hosted_citation(opened):
    """A hosted table's reference is found by its file's fingerprint (Files' metadata), the earlier step's by its source."""
    src = {"id": "syn-1", "name": "SynDB 1 · SYN1", "source": "SynDB", "license": "CC BY 4.0",
           "citation": "Synthetic Gene Database, release 1 (2026).", "url": "http://localhost/syn.tsv"}
    r = call("step.run", step=gene_info.STEP, params=base(opened))
    sha = r["entry"]["params"]["path_sha256"]
    assert [e for e in call("citations.list")["entries"] if e["section"] == "data"] == []
    lst = call("citations.list", hosted={sha: src})
    data = [e for e in lst["entries"] if e["section"] == "data"]
    assert len(data) == 1 and data[0]["text"] == src["citation"] and data[0]["year"] == 2026
    assert data[0]["used_by"][0]["step"] == "Attach Gene Info"
    assert "Synthetic Gene Database" in call("citations.export", format="bibtex", hosted={sha: src})
    assert [e for e in call("citations.list", hosted={"0" * 64: src})["entries"] if e["section"] == "data"] == []


def test_citation_of_an_earlier_entry(monkeypatch):
    src = {"id": "syn-1", "name": "SynDB 1", "source": "SynDB", "citation": "Synthetic Gene Database (2026)."}
    entry = {"step": "Attach gene info", "status": "success", "params": {"source": src, "path_sha256": "a" * 64}}
    monkeypatch.setattr(gene_info, "_history", lambda adata: [entry, entry])
    refs = gene_info.data_refs(None)
    assert len(refs) == 1 and [u["index"] for u in refs[0]["used_by"]] == [0, 1]


def test_citations_one_entry_per_genome(monkeypatch):
    """sclab dev113 records one entry per genome: each hosted release is its own reference, found by the gene info file's
    fingerprint or the alias table's library path; a release read twice (gene info and aliases, or two runs) is one."""
    ens = {"id": "ensembl-116-grch38", "name": "Ensembl 116 · GRCh38", "source": "Ensembl", "citation": "Ensembl 2026."}
    plas = {"id": "plasmodb-72-3d7", "name": "PlasmoDB 72 · 3D7", "source": "PlasmoDB", "citation": "PlasmoDB (2025)."}
    a, b, c = "a" * 64, "b" * 64, "c" * 64

    def run(sha, alias_sha, genome):
        return {"step": "Attach Gene Info", "status": "success", "params": {
            "path": f"/files/{sha}/x.genes.tsv.gz", "path_sha256": sha, "genes": f"genome_{genome}",
            "aliases": f"/files/{alias_sha}/x.aliases.tsv.gz", "provenance": {"genome": genome}}}

    hist = [run(a, b, "Homo_sapiens.GRCh38"), run(c, c, "Pfalciparum3D7"),
            {"step": "Attach Gene Info", "status": "failed", "params": {"path_sha256": a}}]
    monkeypatch.setattr(gene_info, "_history", lambda adata: hist)
    refs = gene_info.data_refs(None, {a: ens, b: ens, c: plas})
    assert [r["key"] for r in refs] == ["gene-info-ensembl-116-grch38", "gene-info-plasmodb-72-3d7"]
    assert [[u["index"] for u in r["used_by"]] for r in refs] == [[0], [1]]
    # an alias table from another hosted release than the gene info's: both cited
    refs = gene_info.data_refs(None, {a: ens, b: plas})
    assert [r["title"] for r in refs] == ["Ensembl 116 · GRCh38", "PlasmoDB 72 · 3D7"]
