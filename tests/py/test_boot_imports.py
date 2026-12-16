"""The boot (import sclab, sclab_web; env.info) imports none of sclab.tools, matplotlib, sklearn, scipy.stats,
scipy.signal, scipy.integrate (sclab dev71+: sclab.methods, sclab.workflows and sclab.session load them lazily; env.info's
genes_split reads the version)."""

from __future__ import annotations

import subprocess
import sys

CODE = """
import json, sys
import sclab, sclab_web
from sclab_web import rpc
info = rpc.HANDLERS["env.info"]()
print(json.dumps([info["genes_split"], [m for m in ("sclab.tools", "matplotlib", "sklearn", "scipy.stats", "scipy.signal", "scipy.integrate") if m in sys.modules]]))
"""


def test_boot_is_light():
    out = subprocess.run([sys.executable, "-c", CODE], capture_output=True, text=True, check=True).stdout
    assert out.strip().splitlines()[-1] == '[true, []]'
