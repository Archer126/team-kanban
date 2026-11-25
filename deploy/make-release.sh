#!/usr/bin/env bash
# 打发布用的产物：全量包（自带 Node 运行时）+ 瘦包（目标机自备 Node 20+）。
#
#   deploy/make-release.sh              # → dist/team-kanban-v<版本>.zip
#   deploy/make-release.sh /tmp/out     # 指定输出目录
#
# 只在 GitHub Actions 与本地手动发布时用。日常调试直接跑 deploy/make-package.sh。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-$ROOT/dist}"

VERSION="${VERSION:-$(node -p "require('$ROOT/package.json').version")}"
TAG="v${VERSION}"

mkdir -p "$OUT_DIR"

echo "打发布产物 $TAG"

# 全量包：自带 linux-x64 运行时，目标机什么都不用装
PKG_NAME="team-kanban-${TAG}" "$ROOT/deploy/make-package.sh" "$OUT_DIR"

# 瘦包：约 300 KB，arm64 或其他平台的目标机用它 + 自备 Node 20+
NO_RUNTIME=1 PKG_NAME="team-kanban-${TAG}-noruntime" "$ROOT/deploy/make-package.sh" "$OUT_DIR"

echo
echo "产物："
ls -lh "$OUT_DIR"/team-kanban-*.zip

# 给 GitHub Release 用的校验和
( cd "$OUT_DIR" && sha256sum team-kanban-*.zip > SHA256SUMS.txt )
echo
echo "校验和：$OUT_DIR/SHA256SUMS.txt"
cat "$OUT_DIR/SHA256SUMS.txt"