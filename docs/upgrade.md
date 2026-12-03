# 增量更新

只替换程序代码，**不动 `data/`**。步骤假设旧版本装在 `/opt/team-kanban-v0.1.0`，新版本解压到 `/opt/team-kanban-v0.1.1`。

## 一、准备

从 Release 下载新包和校验和文件：

```bash
cd /tmp
wget https://github.com/Archer126/team-kanban/releases/download/v0.1.1/team-kanban-v0.1.1.zip
wget https://github.com/Archer126/team-kanban/releases/download/v0.1.1/SHA256SUMS.txt
sha256sum -c SHA256SUMS.txt     # 两个包都显示 OK 才继续
```

## 二、备份数据

这是最容易被跳过、代价最大的一步：

```bash
cp -a /opt/team-kanban-v0.1.0/data /var/lib/kanban-backup-$(date +%F)
tar czf /var/lib/kanban-$(date +%F-%H%M).tgz -C /opt/team-kanban-v0.1.0 data
```

## 三、停止旧版本

```bash
cd /opt/team-kanban-v0.1.0
bin/kanban.sh status            # 确认在跑
bin/kanban.sh stop
```

如果用 systemd：

```bash
sudo systemctl stop kanban
```

**必须确认进程真的停了**，否则两个进程写同一个 `data/` 会互相覆盖：

```bash
pgrep -af 'server/index.js'     # 应该没有输出
```

## 四、解压新包并接管数据

```bash
cd /opt
unzip /tmp/team-kanban-v0.1.1.zip

# 新包自带的是空数据骨架，用旧数据覆盖它
rm -rf /opt/team-kanban-v0.1.1/data
cp -a /var/lib/kanban-backup-$(date +%F) /opt/team-kanban-v0.1.1/data

# 端口和配置如果改过，从旧包拷过来
cp /opt/team-kanban-v0.1.0/etc/kanban.conf /opt/team-kanban-v0.1.1/etc/
```

如果 `DATA_DIR` 配置的是代码目录**之外**的独立路径（例如 `/var/lib/kanban`），这一步更简单：两边都指向同一个目录，什么都不用拷，只要确认没有进程在跑。

## 五、启动与验证

```bash
cd /opt/team-kanban-v0.1.1
bin/kanban.sh check             # 运行时、数据目录、端口全绿
bin/kanban.sh start
bin/kanban.sh status

curl http://127.0.0.1:8787/api/bootstrap | head -c 200
```

确认卡片数、成员名单、归档数量与升级前一致。用 systemd 的则执行 `sudo systemctl start kanban`。

## 六、回滚

出问题就停新版本、启旧版本，数据目录原样不动：

```bash
cd /opt/team-kanban-v0.1.1 && bin/kanban.sh stop
cd /opt/team-kanban-v0.1.0 && bin/kanban.sh start
```

旧包**别急着删**，观察一周再清理。

## 关于浏览器缓存

静态资源设了 `max-age=3600` 且文件名不含内容哈希，升级后同事可能仍看到旧界面。让他们 `Ctrl-F5` 强制刷新一次即可，服务端不用改。

## v0.1.0 → v0.1.1

唯一的行为变化是：编辑卡片时修改优先级现在会真正保存。数据结构没有变化，`state.json` 和 `archive/` 不需要迁移。v0.1.0 里已经存在的卡片优先级值保持不变。
