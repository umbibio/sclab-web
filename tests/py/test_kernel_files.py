"""Every sclab_web module the kernel can import is sent to a kernel that lacks sclab_web (KERNEL_FILES in
src/lib/backend/kernel/sources.ts). Only the server extension and the command stay out: they import Jupyter Server."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PKG = ROOT / "src" / "py" / "sclab_web"
SOURCES = ROOT / "src" / "lib" / "backend" / "kernel" / "sources.ts"
SERVER_ONLY = {"server.py", "cli.py"}


def test_kernel_files_cover_the_package():
    m = re.search(r"KERNEL_FILES\s*=\s*\[([^\]]*)\]", SOURCES.read_text())
    assert m, "KERNEL_FILES not found"
    listed = set(re.findall(r"'([^']+\.py)'", m.group(1)))
    on_disk = {p.name for p in PKG.glob("*.py")} - SERVER_ONLY
    assert on_disk - listed == set(), f"missing from KERNEL_FILES: {sorted(on_disk - listed)}"
    assert listed - on_disk == set(), f"listed but not on disk: {sorted(listed - on_disk)}"
