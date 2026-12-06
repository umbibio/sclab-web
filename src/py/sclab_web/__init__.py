"""sclab-web's Python side: the RPC layer the web app calls (see rpc.py)."""

from .rpc import HANDLERS, dispatch, dispatch_to

__all__ = ["HANDLERS", "dispatch", "dispatch_to"]
