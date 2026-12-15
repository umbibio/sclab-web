"""The ``sclab-web`` command: a Jupyter Server with the sclab-web extension, opened at ``/sclab/``.

    sclab-web [--port N] [--ip ADDR] [--no-browser] [--notebook-dir DIR | --root-dir DIR] [any other jupyter server option]

With JupyterLab installed (pip install "sclab-web[lab]") the same server also serves it at /lab: browse the files, open
a notebook on the app's kernel (the app's kernel menu: Open in JupyterLab, Open a notebook on this kernel).
"""

from __future__ import annotations

import sys


def server_argv(args: list[str]) -> list[str]:
    """Jupyter Server's argv for ``args``: the extension on, default URL ``/sclab/`` (a later option wins)."""
    out = [
        "--ServerApp.jpserver_extensions={'sclab_web.server': True}",
        "--ServerApp.default_url=/sclab/",
    ]
    i = 0
    while i < len(args):
        a = args[i]
        if a in ("--root-dir", "--root_dir") and i + 1 < len(args):
            out.append(f"--ServerApp.root_dir={args[i + 1]}")
            i += 2
            continue
        if a.startswith(("--root-dir=", "--root_dir=")):
            out.append("--ServerApp.root_dir=" + a.split("=", 1)[1])
        else:
            out.append(a)
        i += 1
    return out


def main(argv: list[str] | None = None) -> None:
    args = sys.argv[1:] if argv is None else argv
    if any(a in ("--version", "-V") for a in args):
        from ._version import __version__

        print(__version__)
        return
    if any(a in ("-h", "--help") for a in args):
        print(__doc__)
        return
    from jupyter_server.serverapp import ServerApp

    ServerApp.launch_instance(argv=server_argv(args))


if __name__ == "__main__":
    main()
