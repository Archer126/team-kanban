# 部署打包

生成一个可直接在内网服务器上运行的 zip：代码、Node 运行时、占位数据、启停脚本全在里面。

## 打包

```bash
./deploy/make-package.sh                  # → dist/team-kanban-<版本>-<日期>.zip（约 43 MB）
NO_RUNTIME=1 ./deploy/make-package.sh     # 目标机已有 Node 20+，包降到约 300 KB
WITH_DATA=1 ./deploy/make-package.sh      # 连开发机的 state.json + archive/ 一起打进去
```

**默认不带开发数据。** 包里的 `data/` 只有一份占位 `team.json`（张三、李四、王五、赵六、孙七、周八、吴九、郑十），
`state.json` 不存在，`archive/` 与 `backups/` 是空目录；首次启动自动建当前周的空看板。
要迁移已有看板才用 `WITH_DATA=1`。

产物布局：

```
team-kanban-<版本>-<日期>/
├── bin/kanban.sh          启停：start|stop|restart|status|check|logs
├── etc/kanban.conf        端口、数据目录、Node 路径
├── app/                   server/ + web/ + package.json（无 node_modules）
├── runtime/node           Node 22.23.4，linux-x64，glibc ≥ 2.28
├── data/                  team.json（占位）+ 空的 archive/ 和 backups/
├── deploy/kanban.service  systemd 单元模板（可选开机自启）
├── logs/  run/
├── VERSION.md
└── 使用说明.md            给运维看的上手文档
```

**这个项目没有任何 npm 依赖**，所以不存在 `npm install`、离线包、vendor 目录。
包里唯一可能算"依赖"的就是 `runtime/node`，带上它之后目标机连 Node 都不用装
（已实测：`PATH` 里完全没有 node 时仍能启动）。

## 已验证

在干净目录里解开产物，逐项跑过：

| 场景 | 结果 |
|---|---|
| 包内运行时 + 占位数据（默认包） | 启动、`/`、`/css/app.css`、`/api/bootstrap` 全部 200，0 张卡 3 名成员 |
| `PATH` 无 node，只用 `runtime/node` | 正常启动并服务 |
| `WITH_DATA=1` 迁移包 | 32 张卡、77 份归档随包带过去 |
| 写入后 `restart` | 新建的卡片在重启后仍在（落盘正常） |
| `check` / `status` / `stop` | 端口占用、数据目录权限、成员名单都能查出来；停止后 `status` 返回码 3 |
| zip 里的执行位 | 解压后 `bin/kanban.sh` 仍是 755 |

## 已知限制（交付时请一并告知使用方）

1. **只能跑一个进程**。两个进程指向同一 `data/` 会互相覆盖，没有文件锁。
2. **数据目录必须在本地磁盘**。NFS/SMB 上 `rename` 的原子性不保证，可能写坏 `state.json`。
3. **没有登录**。成员身份由页面自选，服务端不验证；任何人可自称任意成员并归档/删卡。
   仅限内网使用，不要暴露到公网。
4. **运行时是 linux-x64**。目标机若是 arm64，用 `NO_RUNTIME=1` 打包并在目标机装 Node 20+。
5. **静态资源缓存 3600 秒**。升级后同事可能仍看到旧样式，`Ctrl-F5` 或等一小时；
   要彻底解决需改服务端加 ETag（本次未改代码）。
6. **备份不会自动发生**。`POST /api/export` 是唯一入口，前端没有调用它，
   所以 `data/backups/` 一直为空。用 `使用说明.md` 里的 crontab 每天打包 `data/`。
