"""sclab-web's Python side: the RPC layer the web app calls (see rpc.py)."""

from .rpc import HANDLERS, dispatch

__all__ = ["HANDLERS", "dispatch"]
