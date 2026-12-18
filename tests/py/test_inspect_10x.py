"""dataset.inspect of 10x Genomics .h5 files through sclab's peek_shape: Cell Ranger 3+ (Gene Expression features only) and
legacy files with one or several genomes (their barcodes compared, the genomes in the label). Synthetic data only."""

from __future__ import annotations

import h5py
import numpy as np
import pytest
import scipy.sparse as sp

from sclab_web import rpc


def _legacy_group(f, name, barcodes, n_genes, seed):
    m = sp.random(len(barcodes), n_genes, density=0.3, format="csr", random_state=seed, dtype=np.float32)  # cells x genes
    m.data = np.ceil(m.data * 5).astype(np.int32)
    g = f.create_group(name)
    g["barcodes"] = np.array(barcodes, dtype="S")
    g["data"], g["indices"], g["indptr"] = m.data, m.indices.astype(np.int64), m.indptr.astype(np.int64)
    g["shape"] = np.array([n_genes, len(barcodes)], dtype=np.int32)
    g["genes"] = np.array([f"ENS{i}" for i in range(n_genes)], dtype="S")
    g["gene_names"] = np.array([f"{name}_G{i}" for i in range(n_genes)], dtype="S")
    return int(m.nnz)


def test_legacy_two_genomes(tmp_path):
    path = tmp_path / "legacy.h5"
    bcs = [f"AAAC{i:03d}-1" for i in range(40)]
    with h5py.File(path, "w") as f:
        n = _legacy_group(f, "hg19", bcs, 30, 1) + _legacy_group(f, "mm10", bcs, 20, 2)
    info = rpc.HANDLERS["dataset.inspect"](path=str(path))
    assert info["format"] == "10x-h5"
    assert info["format_label"] == "10x Genomics .h5 · 2 genomes · hg19, mm10"
    assert info["genomes"] == ["hg19", "mm10"]
    assert (info["n_obs"], info["n_vars"]) == (40, 50)
    assert info["matrices"][0]["nnz"] == n


def test_legacy_one_genome_has_no_genome_text(tmp_path):
    path = tmp_path / "one.h5"
    with h5py.File(path, "w") as f:
        _legacy_group(f, "GRCh38", [f"AAAC{i:03d}-1" for i in range(25)], 15, 3)
    info = rpc.HANDLERS["dataset.inspect"](path=str(path))
    assert info["format_label"] == "10x Genomics .h5" and (info["n_obs"], info["n_vars"]) == (25, 15)


def test_cr3_counts_gene_expression_only(tmp_path):
    path = tmp_path / "cr3.h5"
    n_obs, n_feat = 30, 12
    m = sp.random(n_feat, n_obs, density=0.4, format="csc", random_state=0, dtype=np.float32)
    m.data = np.ceil(m.data * 5).astype(np.int32)
    types = np.array(["Gene Expression"] * 9 + ["Antibody Capture"] * 3, dtype="S")
    with h5py.File(path, "w") as f:
        g = f.create_group("matrix")
        g["data"], g["indices"], g["indptr"] = m.data, m.indices.astype(np.int64), m.indptr.astype(np.int64)
        g["shape"] = np.array([n_feat, n_obs], dtype=np.int32)
        g["barcodes"] = np.array([f"C{i}-1" for i in range(n_obs)], dtype="S")
        ft = g.create_group("features")
        ft["id"] = np.array([f"ENSG{i}" for i in range(n_feat)], dtype="S")
        ft["name"] = np.array([f"G{i}" for i in range(n_feat)], dtype="S")
        ft["feature_type"] = types
        ft["genome"] = np.array(["GRCh38"] * n_feat, dtype="S")
    info = rpc.HANDLERS["dataset.inspect"](path=str(path))
    assert info["format"] == "10x-h5" and info["format_label"] == "10x Genomics .h5"
    assert (info["n_obs"], info["n_vars"]) == (n_obs, 9)  # what read_adata keeps
    assert info["matrices"][0]["nnz"] == m.nnz


def test_other_hdf5_is_not_10x(tmp_path):
    path = tmp_path / "other.h5"
    with h5py.File(path, "w") as f:
        f["x"] = np.arange(3)
    assert rpc.HANDLERS["dataset.inspect"](path=str(path))["format"] == "other"
