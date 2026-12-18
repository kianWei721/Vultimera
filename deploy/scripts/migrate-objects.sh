#!/usr/bin/env bash
# 先关闭调用方的跟踪模式，凭据只经环境传给 mc。
set +x
set -euo pipefail
# Node 的子进程调试输出会展开环境变量。
unset NODE_DEBUG

script_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
exec node "$script_dir/migrate-objects.mjs" "$@"
