#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
stage="$(mktemp -d "${TMPDIR:-/tmp}/veasel-vt-bench.XXXXXX")"
trap 'rm -rf "$stage"' EXIT

cp "$repo_root/desktop/src-vulpi/pty_vt.v" "$stage/"
cp "$repo_root/desktop/src-vulpi/pty_vt_witty.v" "$stage/"
cp "$repo_root/desktop/src-vulpi/pty_vt_witty_dl.c.v" "$stage/"
cp "$repo_root/desktop/src-vulpi/witty_vt_dl.h" "$stage/"
cp "$repo_root/desktop/src-vulpi/pty_vt_notd_veasel_libghostty.v" "$stage/"
cp "$repo_root/benchmarks/terminal-engine/vt_benchmark.v" "$stage/"

cc_bin="${CC:-gcc}"
v -no-parallel -prod -cc "$cc_bin" -o "$stage/vt_bench" "$stage"

echo '| Workload | Engine | Elapsed (ms) | Throughput (MiB/s) | us/op | Payload (B) | Peak RSS (KiB) |'
echo '|---|---|---:|---:|---:|---:|---:|'
for eng in witty-vt witty-vt-native legacy; do
  "$stage/vt_bench" "--engine=$eng"
done
