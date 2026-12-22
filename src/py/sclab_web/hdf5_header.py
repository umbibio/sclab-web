"""An HDF5 file records in its superblock how long it is; a shorter one is named as such before h5py says "truncated
file". The kernel's copy of src/lib/storage/hdf5Header.ts (wording: docs/contracts/wording.md)."""

from __future__ import annotations

import os

_SIGNATURE = b"\x89HDF\r\n\x1a\n"
_HEAD_BYTES = 4096


class FileIncomplete(Exception):
    """The file is shorter than its HDF5 header says."""


def stored_eof(head: bytes) -> int | None:
    """The bytes the file must have, from its first bytes; None: not HDF5, or a header this can't read."""
    at = 0
    while at + len(_SIGNATURE) <= len(head):
        if head[at : at + len(_SIGNATURE)] != _SIGNATURE:
            at = at * 2 if at else 512  # after a user block: 512, 1024, 2048 …
            continue
        sb = head[at:]
        version = sb[8] if len(sb) > 8 else None
        # (where the size of offsets is, where the base address is)
        layout = {0: (13, 24), 1: (13, 28), 2: (9, 12), 3: (9, 12)}.get(version)
        if layout is None or len(sb) <= layout[0] or (n := sb[layout[0]]) not in (2, 4, 8):
            return None
        base, eof = (sb[i : i + n] for i in (layout[1], layout[1] + 2 * n))
        if len(eof) < n or base == b"\xff" * n or eof == b"\xff" * n:
            return None
        # counted from the recorded base address; a user block added after writing moves it along
        end = int.from_bytes(eof, "little") - int.from_bytes(base, "little") + at
        return end if end > 0 else None
    return None


def _measure(have: int, need: int) -> str:
    """"6.8 of 8.4 MB" (the app's decimal units); exact bytes when rounding would show the two as equal."""
    unit, d = ("GB", 1e9) if need >= 1e9 else ("MB", 1e6) if need >= 1e6 else ("KB", 1e3)
    a, b = (f"{n / d:.1f}" if unit == "GB" else str(int(n / d + 0.5)) for n in (have, need))
    return f"{have:,} of {need:,}\u00a0B" if a == b else f"{a} of {b}\u00a0{unit}"


def check_complete(path: str) -> None:
    """Raise FileIncomplete for an HDF5 file shorter than its header says."""
    with open(path, "rb") as f:
        head = f.read(_HEAD_BYTES)
    need = stored_eof(head)
    have = os.path.getsize(path)
    if need is not None and have < need:
        raise FileIncomplete(f"File incomplete · {_measure(have, need)} · copy it again from its source")
