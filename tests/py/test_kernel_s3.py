"""The kernel's half of S3 (docs/contracts/kernel-backends.md "S3 with a kernel"): downloads through presigned URLs
(dataset.fetch_url, dataset.fetch_files: Range resume after an expired link), uploads of a temp file (s3.put_object,
s3.put_parts: ETags, retries, the failure kinds), and the rule that a presigned URL's query never comes back in an
error, a traceback or a result. A local HTTP server stands in for S3; its "presigned" URLs carry fake X-Amz-* values."""

from __future__ import annotations

import hashlib
import http.server
import json
import os
import threading
from urllib.parse import parse_qs, urlsplit

import pytest

from conftest import run_code

SIG = "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIDTESTFAKE%2F20261209%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20261209T000000Z&X-Amz-Expires=3600&X-Amz-SignedHeaders=host&X-Amz-Security-Token=fake-session-token-for-tests&X-Amz-Signature=0123456789abcdef"
SECRETS = ("X-Amz-", "Signature", "fake-session-token", "AKIDTESTFAKE", "0123456789abcdef")


def clean(text) -> bool:
    s = json.dumps(text)
    return not any(x in s for x in SECRETS)


class Fake:
    """Objects by path; faults by query flag: expired=N (the first N requests of that path answer "Request has
    expired"), fail=N (N transient 500s), deny (403 AccessDenied), drop (close the connection)."""

    def __init__(self):
        self.objects: dict[str, bytes] = {}
        self.puts: list = []
        self.counts: dict = {}
        self.ranges: list = []


@pytest.fixture()
def s3():
    fake = Fake()

    class H(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *a):
            pass

        def _q(self):
            u = urlsplit(self.path)
            return u.path, {k: v[0] for k, v in parse_qs(u.query).items()}

        def _err(self, status, code, message):
            body = f"<Error><Code>{code}</Code><Message>{message}</Message></Error>".encode()
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _fault(self, path, q) -> bool:
            k = (self.command, path)
            fake.counts[k] = fake.counts.get(k, 0) + 1
            c = fake.counts[k]
            if "expired" in q and c <= int(q["expired"]):
                self._err(403, "AccessDenied", "Request has expired")
                return True
            if "fail" in q and c <= int(q["fail"]):
                self._err(500, "InternalError", "We encountered an internal error. Please try again.")
                return True
            if "deny" in q:
                self._err(403, "AccessDenied", "Access Denied")
                return True
            return False

        def do_GET(self):
            path, q = self._q()
            if self._fault(path, q):
                return
            data = fake.objects.get(path)
            if data is None:
                return self._err(404, "NoSuchKey", "The specified key does not exist.")
            rng = self.headers.get("Range")
            if "cut" in q and fake.counts[("GET", path)] == 1:
                # the first answer stops half way, then the link "expires": the next GET must continue with Range
                half = len(data) // 2
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data[:half])
                self.wfile.flush()
                self.connection.close()
                return
            if rng:
                fake.ranges.append(rng)
                start = int(rng.split("=")[1].split("-")[0])
                body = data[start:]
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
            else:
                body = data
                self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_PUT(self):
            path, q = self._q()
            if "early" in q:
                # S3's way with an expired link: the answer comes before the body is read, then the connection closes
                self._err(403, "AccessDenied", "Request has expired")
                self.wfile.flush()
                self.close_connection = True
                return
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if self._fault(path, q):
                return
            fake.puts.append((path, q.get("partNumber"), len(body), self.headers.get("Content-Type")))
            fake.objects[path + (f"#{q['partNumber']}" if "partNumber" in q else "")] = body
            self.send_response(200)
            self.send_header("ETag", '"' + hashlib.md5(body).hexdigest() + '"')
            self.send_header("Content-Length", "0")
            self.end_headers()

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    yield fake, f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


@pytest.fixture()
def root(kernel, tmp_path):
    _, kc = kernel
    r = run_code(kc, f"import sclab_web.kernel as k; k._ROOT[0] = {str(tmp_path)!r}; k.PUT_RETRIES = 2")
    assert r["status"] == "ok", r
    yield tmp_path
    run_code(kc, "import sclab_web.kernel as k; k._ROOT[0] = None; k.PUT_RETRIES = 3")


def ok(r):
    assert r["ok"] is True, r
    return r["result"]


def signed(base, path, extra=""):
    return f"{base}{path}?{SIG}{'&' + extra if extra else ''}"


def test_scrub_urls():
    import sclab_web.kernel as k

    u = f"https://b.s3.amazonaws.com/x/p.h5ad?{SIG}"
    a = k.scrub_urls("GET " + u + " failed")
    b = k.scrub_urls("X-Amz-Signature%3Dabc&X-Amz-Credential=AKID")
    c = k.scrub_error({"type": "E", "message": u, "traceback": "at " + u})
    assert a == "GET https://b.s3.amazonaws.com/x/p.h5ad failed"
    assert "abc" not in b and "AKID" not in b
    assert c == {"type": "E", "message": "https://b.s3.amazonaws.com/x/p.h5ad", "traceback": "at https://b.s3.amazonaws.com/x/p.h5ad"}


def test_fetch_presigned_and_errors(root, comm, s3):
    fake, base = s3
    fake.objects["/b/data/p.h5ad"] = os.urandom(3 * 2**20 + 7)
    st = ok(comm.call("dataset.fetch_url", {"trusted": True, "url": signed(base, "/b/data/p.h5ad"), "name": "p.h5ad", "key": "a1b2c3d4"}, timeout=60))
    assert st == {"path": "sclab-web-tmp/a1b2c3d4.h5ad", "name": "p.h5ad", "bytes": len(fake.objects["/b/data/p.h5ad"])}
    assert (root / st["path"]).read_bytes() == fake.objects["/b/data/p.h5ad"]
    assert clean(st)
    # a missing object: the browser path's wording, the URL without its query
    r = comm.call("dataset.fetch_url", {"trusted": True, "url": signed(base, "/b/data/none.h5ad"), "name": "none.h5ad"})
    assert r["ok"] is False and r["error"]["type"] == "HTTPError"
    assert r["error"]["message"] == f"Could not download {base}/b/data/none.h5ad: HTTP 404"
    assert clean(r)
    # nothing listening: Unreachable names the host and port only
    r = comm.call("dataset.fetch_url", {"trusted": True, "url": f"http://127.0.0.1:9/b/p.h5ad?{SIG}", "name": "p.h5ad"})
    assert r["ok"] is False and r["error"] == {**r["error"], "type": "Unreachable", "message": "The kernel can't reach 127.0.0.1:9"}
    assert clean(r)
    # a connection cut half way: Unreachable, nothing kept
    fake.objects["/b/data/q.h5ad"] = os.urandom(2**20 + 3)
    r = comm.call("dataset.fetch_url", {"trusted": True, "url": signed(base, "/b/data/q.h5ad", "cut=1"), "name": "q.h5ad", "key": "feedbeef"})
    assert r["ok"] is False and r["error"]["type"] == "Unreachable", r
    assert clean(r) and not [f for f in os.listdir(root / "sclab-web-tmp") if f.startswith("feedbeef")]
    # expired: LinkExpired, the partial file kept for the next try with the same key
    fake.objects["/b/data/r.h5ad"] = os.urandom(2**20 + 3)
    r = comm.call("dataset.fetch_url", {"trusted": True, "url": signed(base, "/b/data/r.h5ad", "expired=1"), "name": "r.h5ad", "key": "cafebabe"})
    assert r["ok"] is False and r["error"]["type"] == "LinkExpired" and r["error"]["message"] == "Download link expired"
    assert clean(r)
    st = ok(comm.call("dataset.fetch_url", {"trusted": True, "url": signed(base, "/b/data/r.h5ad", "expired=1"), "name": "r.h5ad", "key": "cafebabe"}))
    assert (root / st["path"]).read_bytes() == fake.objects["/b/data/r.h5ad"]
    assert ok(comm.call("dataset.drop_temp", {"path": st["path"]}))["deleted"] is True
    assert not [f for f in os.listdir(root / "sclab-web-tmp") if f.startswith(("cafebabe", "a1b2c3d4.h5ad.part"))]


def test_fetch_resumes_a_partial_file(root, comm, s3):
    fake, base = s3
    data = os.urandom(2**20 + 11)
    fake.objects["/b/r.h5ad"] = data
    (root / "sclab-web-tmp").mkdir(exist_ok=True)
    (root / "sclab-web-tmp" / "0badc0de.h5ad.part").write_bytes(data[:1000])
    st = ok(comm.call("dataset.fetch_url", {"trusted": True, "url": signed(base, "/b/r.h5ad"), "name": "r.h5ad", "key": "0badc0de"}))
    assert fake.ranges[-1] == "bytes=1000-"
    assert (root / st["path"]).read_bytes() == data


def test_fetch_files_mtx(root, comm, s3):
    fake, base = s3
    files = {"matrix.mtx.gz": os.urandom(5000), "features.tsv.gz": os.urandom(300), "barcodes.tsv.gz": os.urandom(200)}
    for n, b in files.items():
        fake.objects[f"/b/mtx/{n}"] = b
    lst = [{"name": n, "url": signed(base, f"/b/mtx/{n}", "expired=1" if n.startswith("bar") else ""), "bytes": len(b)} for n, b in files.items()]
    r = comm.call("dataset.fetch_files", {"trusted": True, "files": lst, "name": "mtx", "key": "abcdef12"})
    # the last file's link expired: the first two are kept
    assert r["ok"] is False and r["error"]["type"] == "LinkExpired" and clean(r)
    got = sorted(os.listdir(root / "sclab-web-tmp" / "abcdef12"))
    assert got == ["features.tsv.gz", "matrix.mtx.gz"]
    n_gets = sum(v for (m, _p), v in fake.counts.items() if m == "GET")
    st = ok(comm.call("dataset.fetch_files", {"trusted": True, "files": lst, "name": "mtx", "key": "abcdef12"}))
    assert sum(v for (m, _p), v in fake.counts.items() if m == "GET") == n_gets + 1  # only the missing file again
    assert st == {"path": "sclab-web-tmp/abcdef12", "name": "mtx", "bytes": sum(len(b) for b in files.values())}
    for n, b in files.items():
        assert (root / st["path"] / n).read_bytes() == b
    assert ok(comm.call("dataset.drop_temp", {"path": st["path"]}))["deleted"] is True
    assert not (root / st["path"]).exists()


def test_put_object_and_parts(root, comm, s3):
    fake, base = s3
    (root / "sclab-web-tmp").mkdir(exist_ok=True)
    data = os.urandom(3 * 2**20 + 5)
    (root / "sclab-web-tmp" / "up.h5ad").write_bytes(data)
    rid = comm.request("s3.put_object", {"path": "sclab-web-tmp/up.h5ad", "url": signed(base, "/b/out/up.h5ad"), "content_type": "application/x-hdf5"})
    r = ok(comm.reply(rid, timeout=60))
    assert r == {"etag": '"' + hashlib.md5(data).hexdigest() + '"'}
    assert fake.objects["/b/out/up.h5ad"] == data and fake.puts[-1][3] == "application/x-hdf5"
    comm.drain(0.3)
    prog = [e["event"] for e in comm.events if e["id"] == rid and e["event"]["type"] == "progress"]
    assert prog and prog[-1] == {"type": "progress", "label": "Uploading", "done": len(data), "total": len(data)}

    ps = 2**20
    parts = [{"n": n, "url": signed(base, "/b/out/mp.h5ad", f"partNumber={n}&uploadId=U1" + ("&fail=1" if n == 2 else ""))} for n in (1, 2, 3, 4)]
    r = ok(comm.call("s3.put_parts", {"path": "sclab-web-tmp/up.h5ad", "part_size": ps, "parts": parts, "base": 0, "total": len(data)}, timeout=60))
    assert r["failed"] is None and [p["n"] for p in r["parts"]] == [1, 2, 3, 4]
    assert b"".join(fake.objects[f"/b/out/mp.h5ad#{n}"] for n in (1, 2, 3, 4)) == data
    assert r["parts"][1]["etag"] == '"' + hashlib.md5(data[ps : 2 * ps]).hexdigest() + '"'  # a 500 retried
    # an expired link: the parts before it count, the kind says so (the browser signs again)
    parts = [{"n": n, "url": signed(base, f"/b/out/e{n}", "expired=1" if n == 2 else "")} for n in (1, 2, 3)]
    r = ok(comm.call("s3.put_parts", {"path": "sclab-web-tmp/up.h5ad", "part_size": ps, "parts": parts}))
    assert [p["n"] for p in r["parts"]] == [1] and r["failed"] == {"status": 403, "code": "AccessDenied", "kind": "expired", "n": 2}
    # the answer before the body is read, the connection closed mid-body: still heard as an expired link
    (root / "sclab-web-tmp" / "big.h5ad").write_bytes(os.urandom(48 * 2**20))
    r = ok(comm.call("s3.put_object", {"path": "sclab-web-tmp/big.h5ad", "url": signed(base, "/b/out/big", "early=1")}, timeout=60))
    assert r == {"failed": {"status": 403, "code": "AccessDenied", "kind": "expired"}}
    # denied, network, transient that persists
    r = ok(comm.call("s3.put_object", {"path": "sclab-web-tmp/up.h5ad", "url": signed(base, "/b/out/x", "deny=1")}))
    assert r == {"failed": {"status": 403, "code": "AccessDenied", "kind": "refused"}}
    r = ok(comm.call("s3.put_object", {"path": "sclab-web-tmp/up.h5ad", "url": f"http://127.0.0.1:9/b/x?{SIG}"}, timeout=60))
    assert r == {"failed": {"status": None, "code": None, "kind": "network"}}
    r = ok(comm.call("s3.put_object", {"path": "sclab-web-tmp/up.h5ad", "url": signed(base, "/b/out/y", "fail=9")}, timeout=60))
    assert r == {"failed": {"status": 500, "code": "InternalError", "kind": "network"}}
    # only temp files go out
    r = comm.call("s3.put_object", {"path": "../etc/passwd", "url": signed(base, "/b/out/z")})
    assert r["ok"] is False and r["error"]["type"] == "ValueError" and clean(r)
    # a bad URL: no query in the message
    r = comm.call("s3.put_object", {"path": "sclab-web-tmp/up.h5ad", "url": f"nope://x/y?{SIG}"})
    assert r["ok"] is False and clean(r), r


def test_s3_methods_other_than_transfers_stay_unsupported(comm):
    for m in ("s3.save", "s3.resume", "s3.list"):
        r = comm.call(m)
        assert r["ok"] is False and r["error"]["type"] == "Unsupported", m
