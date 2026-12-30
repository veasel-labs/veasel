#!/usr/bin/env python3
"""Patch V's vlib/fasthttp/fasthttp_linux.v against Linux fd double-close.

Applies the upstream fix from https://github.com/vlang/v/pull/39039 until
.v-version advances past a V commit that already includes it:
1. close_conn() returns early when fd is untracked (w.conns[fd] == nil) instead
   of falling through to remove_fd_from_epoll() + close_socket(fd), which could
   close an unrelated pipe/socket opened on another thread with the recycled fd.
2. process_events() EPOLLHUP|EPOLLERR guards on w.conns[fd] != nil before
   sending 444 or calling close_conn().

Idempotent: exits 0 cleanly if already patched upstream.
"""

import pathlib
import sys


OLD_CLOSE_CONN = """\tif fd <= 0 {
\t\treturn
\t}
\tif fd < w.conns.len {
\t\tmut cs := w.conns[fd]
\t\tif unsafe { cs != nil } {
\t\t\tclear_active(mut w, mut cs)
\t\t\t// A connection can have BOTH deadlines armed (leftover read bytes while a
\t\t\t// write is parked); decrement once per armed deadline so w.parked stays exact.
\t\t\tif cs.read_start_ns != 0 {
\t\t\t\tw.parked--
\t\t\t}
\t\t\tif cs.write_start_ns != 0 {
\t\t\t\tw.parked--
\t\t\t}
\t\t\tif cs.file_fd != -1 {
\t\t\t\tC.close(cs.file_fd)
\t\t\t}
\t\t\t$if prealloc {
\t\t\t\tif cs.request_arena != unsafe { nil } {
\t\t\t\t\tunsafe { prealloc_scope_free_after(cs.request_arena) }
\t\t\t\t}
\t\t\t}
\t\t\tcs.write_off = 0
\t\t\tcs.file_fd = -1
\t\t\tcs.file_off = 0
\t\t\tcs.file_remaining = 0
\t\t\tcs.should_close = false
\t\t\tcs.read_eof = false
\t\t\tcs.read_start_ns = 0
\t\t\tcs.write_start_ns = 0
\t\t\tcs.request_arena = unsafe { nil }
\t\t\tw.conns[fd] = unsafe { nil }
\t\t\trecycle_conn_state(mut w, mut cs)
\t\t}
\t}
\tremove_fd_from_epoll(w.epoll_fd, fd)
\tclose_socket(fd)"""

NEW_CLOSE_CONN = """\tif fd <= 0 || fd >= w.conns.len {
\t\treturn
\t}
\tmut cs := w.conns[fd]
\tif unsafe { cs == nil } {
\t\treturn
\t}
\tclear_active(mut w, mut cs)
\t// A connection can have BOTH deadlines armed (leftover read bytes while a
\t// write is parked); decrement once per armed deadline so w.parked stays exact.
\tif cs.read_start_ns != 0 {
\t\tw.parked--
\t}
\tif cs.write_start_ns != 0 {
\t\tw.parked--
\t}
\tif cs.file_fd != -1 {
\t\tC.close(cs.file_fd)
\t}
\t$if prealloc {
\t\tif cs.request_arena != unsafe { nil } {
\t\t\tunsafe { prealloc_scope_free_after(cs.request_arena) }
\t\t}
\t}
\tcs.write_off = 0
\tcs.file_fd = -1
\tcs.file_off = 0
\tcs.file_remaining = 0
\tcs.should_close = false
\tcs.read_eof = false
\tcs.read_start_ns = 0
\tcs.write_start_ns = 0
\tcs.request_arena = unsafe { nil }
\tw.conns[fd] = unsafe { nil }
\trecycle_conn_state(mut w, mut cs)
\tremove_fd_from_epoll(w.epoll_fd, fd)
\tclose_socket(fd)"""

OLD_EPOLLHUP = """\t\t\tif ev & u32(C.EPOLLHUP | C.EPOLLERR) != 0 {
\t\t\t\tif fd > 0 {
\t\t\t\t\thas_pending := fd < w.conns.len && unsafe { w.conns[fd] != nil }
\t\t\t\t\t\t&& has_pending_response(w.conns[fd])
\t\t\t\t\tif !has_pending {
\t\t\t\t\t\tC.send(fd, status_444_response.data, status_444_response.len, C.MSG_NOSIGNAL)
\t\t\t\t\t}
\t\t\t\t\tclose_conn(mut w, fd)
\t\t\t\t}
\t\t\t\tcontinue
\t\t\t}"""

NEW_EPOLLHUP = """\t\t\tif ev & u32(C.EPOLLHUP | C.EPOLLERR) != 0 {
\t\t\t\tif fd > 0 && fd < w.conns.len && unsafe { w.conns[fd] != nil } {
\t\t\t\t\thas_pending := has_pending_response(w.conns[fd])
\t\t\t\t\tif !has_pending {
\t\t\t\t\t\tC.send(fd, status_444_response.data, status_444_response.len, C.MSG_NOSIGNAL)
\t\t\t\t\t}
\t\t\t\t\tclose_conn(mut w, fd)
\t\t\t\t}
\t\t\t\tcontinue
\t\t\t}"""


def patch_file(path: pathlib.Path) -> str:
    text = path.read_text(encoding="utf-8")
    changed = False
    if OLD_CLOSE_CONN in text:
        text = text.replace(OLD_CLOSE_CONN, NEW_CLOSE_CONN, 1)
        changed = True
    elif NEW_CLOSE_CONN not in text:
        raise RuntimeError(f"Unexpected close_conn layout in {path}")

    if OLD_EPOLLHUP in text:
        text = text.replace(OLD_EPOLLHUP, NEW_EPOLLHUP, 1)
        changed = True
    elif "if fd > 0 && fd < w.conns.len && unsafe { w.conns[fd] != nil }" not in text:
        raise RuntimeError(f"Unexpected EPOLLHUP layout in {path}")

    if changed:
        path.write_text(text, encoding="utf-8")
        return "patched"
    return "already-patched"


def main() -> int:
    if len(sys.argv) != 2:
        print(f"usage: {sys.argv[0]} <vroot>", file=sys.stderr)
        return 2
    target = pathlib.Path(sys.argv[1]) / "vlib" / "fasthttp" / "fasthttp_linux.v"
    if not target.is_file():
        print(f"patch-v-fasthttp-linux: missing {target}", file=sys.stderr)
        return 1
    status = patch_file(target)
    print(f"patch-v-fasthttp-linux: {status} ({target})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
