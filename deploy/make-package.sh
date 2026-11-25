#!/usr/bin/env bash
# 打一个可在内网服务器上直接运行的部署包（zip）。
#
#   deploy/make-package.sh                # 产物放 dist/
#   deploy/make-package.sh /tmp/out       # 指定输出目录
#   NO_RUNTIME=1 deploy/make-package.sh   # 不带 Node 运行时（目标机已装 Node 20+）
#   WITH_DATA=1 deploy/make-package.sh    # 连开发机的 state.json + archive/ 一起打进去
#   PKG_NAME=team-kanban-v0.1.0 deploy/make-package.sh   # 指定产物名（发布用）
#
# 默认不带开发数据：data/ 里只有一份占位 team.json（8 位虚构成员），
# state.json 与 archive/ 都不放，首次启动自动建当前周的空看板。
#
# 包里含：app/（代码）、web 静态资源、runtime/node（可选）、data/、启停脚本、说明。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-$ROOT/dist}"
NO_RUNTIME="${NO_RUNTIME:-0}"
WITH_DATA="${WITH_DATA:-0}"

VERSION="$(node -p "require('$ROOT/package.json').version" 2>/dev/null || echo '0.0.0')"
STAMP="$(date +%Y%m%d)"
# PKG_NAME 可由外部指定：发布时用它让产物名与 Release 标签对齐（不带日期）。
NAME="${PKG_NAME:-team-kanban-${VERSION}-${STAMP}}"
STAGE="$(mktemp -d)"
PKG="$STAGE/$NAME"

cleanup() { rm -rf "$STAGE"; }
trap cleanup EXIT

echo "打包 $NAME"

mkdir -p "$PKG/app" "$PKG/bin" "$PKG/etc" "$PKG/deploy" "$PKG/logs" "$PKG/run"

# ---- 代码 ----
cp -a "$ROOT/server" "$ROOT/web" "$ROOT/package.json" "$PKG/app/"
# 开发期用的测试与脚本不进生产包
rm -rf "$PKG/app/server/test"
echo "  代码：server/ + web/"

# ---- data ----
# 默认：占位名单 + 空目录。开发机上那 32 张卡和 77 份归档不进包。
mkdir -p "$PKG/data"
if [ "$WITH_DATA" = "1" ]; then
  cp -a "$ROOT/data/team.json" "$PKG/data/"
  cp -a "$ROOT/data/state.json" "$PKG/data/" 2>/dev/null || true
  cp -a "$ROOT/data/archive" "$PKG/data/" 2>/dev/null || true
  echo "  数据：开发数据（team.json + state.json + archive/）"
else
  cp -a "$ROOT/deploy/template/data/team.json" "$PKG/data/"
  echo "  数据：占位 team.json（8 位虚构成员），首次启动建空看板"
fi
mkdir -p "$PKG/data/archive" "$PKG/data/backups"

# ---- 脚本 ----
cp -a "$ROOT/deploy/template/bin/kanban.sh" "$PKG/bin/"
cp -a "$ROOT/deploy/template/etc/kanban.conf" "$PKG/etc/"
cp -a "$ROOT/deploy/template/deploy/kanban.service" "$PKG/deploy/"
cp -a "$ROOT/deploy/template/使用说明.md" "$PKG/"
chmod +x "$PKG/bin/kanban.sh"
echo "  脚本：bin/ etc/ deploy/ 使用说明.md"

# ---- 许可证 ----
# 再分发 Node 运行时必须随包附上 Node 的许可证，本项目的 MIT 许可也一起放进去。
cp -a "$ROOT/LICENSE" "$PKG/LICENSE"
NODE_LICENSE=""
for cand in /usr/local/nvm/versions/node/*/LICENSE "$(dirname "$(readlink -f "$(command -v node 2>/dev/null || echo /nonexistent)")")/../LICENSE"; do
  [ -f "$cand" ] && NODE_LICENSE="$cand" && break
done
if [ -n "$NODE_LICENSE" ]; then
  cp -a "$NODE_LICENSE" "$PKG/LICENSE-NODE.txt"
  echo "  许可证：本项目 MIT + Node 运行时许可证"
else
  echo "  许可证：本项目 MIT（未找到 Node 许可证文件，请手动补 LICENSE-NODE.txt）" >&2
fi

# ---- Node 运行时 ----
if [ "$NO_RUNTIME" = "1" ]; then
  echo "  运行时：跳过（NO_RUNTIME=1）"
else
  SYS_NODE="$(command -v node || true)"
  if [ -n "$SYS_NODE" ]; then
    mkdir -p "$PKG/runtime"
    # 可能是指向 nvm 的软链，要拷真实文件
    cp "$(readlink -f "$SYS_NODE")" "$PKG/runtime/node"
    chmod +x "$PKG/runtime/node"
    echo "  运行时：$("$PKG/runtime/node" -v) $("$PKG/runtime/node" -p 'process.platform+"-"+process.arch')"
  else
    echo "  运行时：未找到 node，跳过（目标机需自备 Node 20+）"
  fi
fi

# ---- 包内的 README 覆盖一层版本信息 ----
{
  echo "# 团队看板 $VERSION"
  echo
  echo "- 打包时间：$(date '+%F %T')"
  echo "- 运行时：$(if [ -x "$PKG/runtime/node" ]; then "$PKG/runtime/node" -v; else echo "系统 Node（需 20+）"; fi)"
  echo "- 数据：$(if [ "$WITH_DATA" = "1" ]; then echo "开发数据（初始化前请确认是否该带）"; else echo "占位成员名单，空看板"; fi)"
  echo
  echo "下一步看同目录的《使用说明.md》，先跑 \`bin/kanban.sh check\`。"
} > "$PKG/VERSION.md"

# ---- 打 zip ----
mkdir -p "$OUT_DIR"
ZIP="$OUT_DIR/$NAME.zip"
rm -f "$ZIP"
( cd "$STAGE" && zip -q -9 -r "$ZIP" "$NAME" )

SIZE="$(du -h "$ZIP" | cut -f1)"
echo
echo "完成：$ZIP（$SIZE）"
echo "上传后在服务器上："
echo "  unzip $(basename "$ZIP") -d /opt && cd /opt/$NAME"
echo "  bin/kanban.sh check && bin/kanban.sh start"
