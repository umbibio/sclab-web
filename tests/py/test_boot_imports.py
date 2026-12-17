"""The boot (import sclab, sclab_web; env.info) imports none of sclab.tools, matplotlib, sklearn, scipy.stats,
scipy.signal, scipy.integrate (sclab dev71+: sclab.methods, sclab.workflows and sclab.session load them lazily; env.info's
genes_split reads the version), nor anndata (sclab dev76: ``import sclab.io``, as a plugin registering a reader does, is
light; env.info's ``readers`` lists the suffixes from sclab._readers)."""

from __future__ import annotations

import subprocess
import sys

CODE = """
import json, sys
import sclab, sclab_web, sclab.io
from sclab_web import rpc
info = rpc.HANDLERS["env.info"]()
heavy = ("sclab.tools", "matplotlib", "sklearn", "scipy.stats", "scipy.signal", "scipy.integrate", "anndata", "sclab._io")
print(json.dumps([info["genes_split"], ".h5ad" in info["readers"]["adata"], [m for m in heavy if m in sys.modules]]))
"""


def test_boot_is_light():
    out = subprocess.run([sys.executable, "-c", CODE], capture_output=True, text=True, check=True).stdout
    assert out.strip().splitlines()[-1] == '[true, true, []]'
