"""sclab_web.warm: dataset.open's imports warmed after boot, quietly, one module at a time; in a kernel on the event loop
with other callbacks (comm messages) running between the steps. Each case in a fresh interpreter (real imports)."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap


def _run(code: str, tmp_path) -> tuple[list, str]:
    env = {**os.environ, "PYTHONPATH": os.pathsep.join([str(tmp_path), *sys.path])}
    p = subprocess.run([sys.executable, "-c", textwrap.dedent(code)], capture_output=True, text=True, check=True, env=env)
    return json.loads(p.stdout.strip().splitlines()[-1]), p.stdout + p.stderr


def test_step_is_quiet_and_once(tmp_path):
    (tmp_path / "noisy_mod.py").write_text('import sys, warnings\nprint("hello")\nprint("oops", file=sys.stderr)\nwarnings.warn("careful")\n')
    out, text = _run(
        """
        import json, sys
        from sclab_web import warm
        first = warm.step("noisy_mod")
        again = warm.step("noisy_mod")
        missing = warm.step("no_such_module_here")
        print(json.dumps([first > 0, again, missing, "noisy_mod" in sys.modules]))
        """,
        tmp_path,
    )
    assert out == [True, 0.0, 0.0, True]
    assert "hello" not in text and "oops" not in text and "careful" not in text


def test_kernel_loop_interleaves(tmp_path):
    out, _ = _run(
        """
        import asyncio, json, sys
        from importlib.util import find_spec
        from sclab_web import warm

        async def main():
            order = []
            loop = asyncio.get_running_loop()

            def message():  # a comm message on every turn of the loop
                order.append("msg")
                if warm.STATE["seconds"] is None:
                    loop.call_soon(message)

            started = warm.start_in_loop()
            again = warm.start_in_loop()
            orig = warm.step
            warm.step = lambda name: (order.append(name), orig(name))[1]
            loop.call_soon(message)
            while warm.STATE["seconds"] is None:
                await asyncio.sleep(0.01)
            idx = [i for i, x in enumerate(order) if x != "msg"]
            steps = [order[i] for i in idx]
            between = all(order[i + 1] == "msg" for i in idx[:-1])
            return [started, again, steps == [m for m in warm.MODULES if m in steps], between, warm.STATE["modules"],
                    [m for m in warm.MODULES if m.partition(":")[0] not in sys.modules and find_spec(m.split(".")[0].partition(":")[0])],
                    "sclab._io" in sys.modules]  # "sclab.io:read_adata" loads sclab's readers

        no_loop = warm.start_in_loop()
        print(json.dumps([no_loop, *asyncio.run(main())]))
        """,
        tmp_path,
    )
    no_loop, started, again, in_order, between, modules, missing, readers = out
    assert no_loop is False and started is True and again is False
    assert in_order, "the steps in MODULES order"
    assert between, "a message runs between two steps"
    assert modules > 5
    assert missing == [], "every installed module imported"
    assert readers, "an attribute entry loads what it names"
