"""A truncated .h5 / .h5ad is named as incomplete (hdf5_header, dataset.inspect). Synthetic files only."""

from __future__ import annotations

import h5py
import numpy as np
import pytest

from sclab_web import hdf5_header, rpc


@pytest.mark.parametrize("kw", [{}, {"libver": "latest"}, {"userblock_size": 512}])
def test_truncated_file(tmp_path, kw):
    path = tmp_path / "a.h5"
    with h5py.File(path, "w", **kw) as f:
        f["x"] = np.zeros(2_000_000, dtype=np.float32)
    data = path.read_bytes()
    assert hdf5_header.stored_eof(data[:4096]) == len(data)
    hdf5_header.check_complete(str(path))
    path.write_bytes(data[:6_000_000])
    with pytest.raises(hdf5_header.FileIncomplete) as e:
        rpc.HANDLERS["dataset.inspect"](path=str(path))
    assert str(e.value) == "File incomplete · 6 of 8\u00a0MB · copy it again from its source"


def test_not_hdf5(tmp_path):
    path = tmp_path / "a.csv"
    path.write_text("a,b\n1,2\n")
    assert hdf5_header.stored_eof(path.read_bytes()) is None
    hdf5_header.check_complete(str(path))


def test_exact_bytes_when_sizes_read_the_same():
    assert hdf5_header._measure(8_841_000, 8_841_442) == "8,841,000 of 8,841,442\u00a0B"
