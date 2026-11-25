#!/usr/bin/env bash
# 团队看板 启停脚本
#
#   bin/kanban.sh start      后台启动（默认）
#   bin/kanban.sh stop       停止
#   bin/kanban.sh restart    重启
#   bin/kanban.sh status     查看运行状态
#   bin/kanban.sh logs       跟踪日志（Ctrl-C 退出）
#   bin/kanban.sh check      自检：运行时、端口、数据目录是否就绪
#
# 端口与数据目录在 etc/kanban.conf 里改。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONF="$ROOT/etc/kanban.conf"

# ---- 配置 ----
# 留空表示"用默认值"，所以配置里的空字符串不能直接覆盖默认值。
_DEFAULT_PORT=8787
_DEFAULT_DATA="$ROOT/data"
PORT=""
DATA_DIR=""
# 留空 = 自动：优先用包内 runtime/node，没有再找系统的
NODE_BIN=""
[ -f "$CONF" ] && . "$CONF"
PORT="${PORT:-$_DEFAULT_PORT}"
DATA_DIR="${DATA_DIR:-$_DEFAULT_DATA}"

RUN_DIR="$ROOT/run"
LOG_DIR="$ROOT/logs"
PID_FILE="$RUN_DIR/kanban.pid"
LOG_FILE="$LOG_DIR/kanban.log"
mkdir -p "$RUN_DIR" "$LOG_DIR"

# ---- 选运行时 ----
pick_node() {
  if [ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ]; then echo "$NODE_BIN"; return; fi
  local bundled="$ROOT/runtime/node"
  if [ -x "$bundled" ] && "$bundled" -e '' 2>/dev/null; then echo "$bundled"; return; fi
  if command -v node >/dev/null 2>&1; then command -v node; return; fi
  return 1
}

NODE="$(pick_node || true)"
if [ -z "$NODE" ]; then
  echo "找不到可用的 Node 运行时。" >&2
  echo "包内自带的是 linux-x64 版本；当前机器是 $(uname -s)/$(uname -m)。" >&2
  echo "装一个 Node 20+，或在 etc/kanban.conf 里用 NODE_BIN=/path/to/node 指定。" >&2
  exit 1
fi

alive() {
  [ -f "$PID_FILE" ] || return 1
  local pid; pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null
}

# 用自带的 node 探活，不依赖 curl
ready() {
  "$NODE" -e '
    const url = process.argv[1];
    const t = setTimeout(() => process.exit(1), 2000);
    fetch(url).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));
  ' "http://127.0.0.1:${PORT}/api/bootstrap"
}

lan_ip() {
  local ip
  ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [ -n "$ip" ] && echo "$ip" || echo "127.0.0.1"
}

do_start() {
  if alive; then
    echo "已经在运行（PID $(cat "$PID_FILE")）。用 restart 重启。"
    return 0
  fi
  rm -f "$PID_FILE"

  if [ ! -f "$DATA_DIR/team.json" ]; then
    echo "缺少成员名单：$DATA_DIR/team.json" >&2
    echo "把它放进数据目录再启动（格式见包内 data/team.json）。" >&2
    exit 1
  fi

  echo "运行时：$NODE（$("$NODE" -v)）"
  echo "数据目录：$DATA_DIR"
  echo "启动中…"

  PORT="$PORT" DATA_DIR="$DATA_DIR" \
    nohup "$NODE" "$ROOT/app/server/index.js" >>"$LOG_FILE" 2>&1 &
  local pid=$!
  echo "$pid" >"$PID_FILE"

  # 等端口真正可用再报成功，避免"启动即挂"却显示已启动
  local i
  for i in $(seq 1 50); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "启动失败，进程已退出。最近日志：" >&2
      tail -n 20 "$LOG_FILE" >&2
      rm -f "$PID_FILE"
      exit 1
    fi
    if ready; then
      echo "已启动（PID $pid）"
      echo "  本机：http://127.0.0.1:$PORT"
      echo "  内网：http://$(lan_ip):$PORT"
      echo "  日志：$LOG_FILE"
      return 0
    fi
    sleep 0.2
  done

  echo "进程在跑，但 10 秒内没响应。看看日志：$LOG_FILE" >&2
  tail -n 20 "$LOG_FILE" >&2
  exit 1
}

do_stop() {
  if ! alive; then
    echo "没在运行。"
    rm -f "$PID_FILE"
    return 0
  fi
  local pid; pid="$(cat "$PID_FILE")"
  echo "停止中（PID $pid）…"
  kill -TERM "$pid" 2>/dev/null || true
  local i
  for i in $(seq 1 50); do
    kill -0 "$pid" 2>/dev/null || { rm -f "$PID_FILE"; echo "已停止。"; return 0; }
    sleep 0.2
  done
  echo "10 秒未退出，强制结束。"
  kill -KILL "$pid" 2>/dev/null || true
  rm -f "$PID_FILE"
  echo "已停止。"
}

do_status() {
  if alive; then
    local pid; pid="$(cat "$PID_FILE")"
    echo "运行中：PID $pid，端口 $PORT"
    echo "  内网地址：http://$(lan_ip):$PORT"
    if ready; then echo "  接口：正常"; else echo "  接口：无响应"; fi
  else
    echo "未运行。"
    return 3
  fi
}

do_check() {
  local bad=0
  echo "运行时"
  echo "  路径：$NODE"
  echo "  版本：$("$NODE" -v)"
  case "$("$NODE" -p 'process.versions.node' | cut -d. -f1)" in
    2[0-9]|[3-9][0-9]) ;;
    *) echo "  需要 Node 20+"; bad=1 ;;
  esac
  echo "  平台：$("$NODE" -p 'process.platform + "-" + process.arch')"

  echo "数据目录"
  if [ -d "$DATA_DIR" ]; then echo "  $DATA_DIR"; else echo "  不存在：$DATA_DIR"; bad=1; fi
  if [ -w "$DATA_DIR" ]; then echo "  可写：是"; else echo "  可写：否（权限不对）"; bad=1; fi
  if [ -f "$DATA_DIR/team.json" ]; then
    echo "  成员名单：有"
  else
    echo "  成员名单：缺少 $DATA_DIR/team.json"; bad=1
  fi

  echo "端口 $PORT"
  if "$NODE" -e 'require("net").createServer().once("error",e=>process.exit(e.code==="EADDRINUSE"?1:2)).listen(Number(process.argv[1]),()=>process.exit(0))' "$PORT"; then
    echo "  空闲"
  else
    if alive; then echo "  已被本服务占用（正常）"; else echo "  被其它程序占用，请改 etc/kanban.conf"; bad=1; fi
  fi

  [ "$bad" -eq 0 ] && echo "自检通过。" || echo "自检发现问题，见上。"
  return "$bad"
}

case "${1:-start}" in
  start)   do_start ;;
  stop)    do_stop ;;
  restart) do_stop; do_start ;;
  status)  do_status ;;
  check)   do_check ;;
  logs)    tail -n 100 -f "$LOG_FILE" ;;
  *)
    echo "用法：$0 {start|stop|restart|status|check|logs}" >&2
    exit 2
    ;;
esac
