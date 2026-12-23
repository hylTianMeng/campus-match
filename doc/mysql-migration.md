# MySQL 8.4 配置、测试与旧库迁移

应用和测试仅使用 MySQL 8.4 / InnoDB。SQLite 仅用于 `tools.migrate_sqlite` 读取历史数据；历史 SQL 和升级代码集中在 `backend/migrations/legacy_sqlite/`，不会被应用启动加载。

## 新环境

可以自行安装 MySQL 8.4，也可以在仓库根目录设置 `MYSQL_ROOT_PASSWORD`、`MYSQL_PASSWORD` 后执行：

```bash
docker compose -f compose.mysql.yml up -d
```

服务只绑定 `127.0.0.1:3306`，数据放在持久卷中。不要执行 `down -v` 来更新应用。Compose 对可信应用的触发器和确定性函数启用了 `log_bin_trust_function_creators`；已有 MySQL 由管理员确认并配置相同选项。业务账号无需 SUPER 权限。

复制 `backend/.env.example` 为 `backend/.env`：

```dotenv
DATABASE_URL=mysql://campusmatch:YOUR_URL_ENCODED_PASSWORD@127.0.0.1:3306/campusmatch
TEST_DATABASE_URL=mysql://campusmatch_test:YOUR_URL_ENCODED_PASSWORD@127.0.0.1:3306/test
```

密码中的 `@`、`/`、`#` 等字符必须 URL 编码。两个账号使用不同密码，配置文件不能提交。应用账号仅授予目标库权限（初始化需要建表、索引、触发器及例程权限）。生产可使用迁移专用凭证先初始化，之后按部署策略收紧 DDL 权限。

测试账号由管理员单独创建，只授权测试库前缀：

```sql
CREATE USER 'campusmatch_test'@'%' IDENTIFIED BY 'REPLACE_WITH_STRONG_TEST_PASSWORD';
GRANT ALL PRIVILEGES ON `campusmatch\_test\_%`.* TO 'campusmatch_test'@'%';
```

测试连接 URL 中的 `/test` 仅为配置占位；工具连接时先移除库名，只创建随机的 `campusmatch_test_<uuid>` 数据库，完成后删除。应用库不会用于测试。不要给测试账号授权业务库。

安装后端依赖并启动：

```bash
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
cd backend
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

应用启动会幂等初始化 schema，不自动生成账号。仅空的开发库需要演示数据时，显式执行 `python -m app.seed`。已有业务库不要执行种子脚本。

## 导入旧 SQLite 数据

1. 停止所有写入同一源库的后端实例，包括 8081、8082、8083，避免快照后仍有新增数据。保存原环境配置和应用版本。
2. 创建一个**空**的 MySQL 目标库，安装本分支依赖，让导入进程的 `DATABASE_URL` 指向目标库。
3. 从 `backend/` 执行以下命令，保存输出校验报告：

```bash
.venv/bin/python -m tools.migrate_sqlite --source /absolute/path/campuscrew.sqlite3 > migration-report.json
```

工具只读打开源库并取得一致性快照，只升级临时副本。它检查源库完整性与外键、拒绝向非空目标库导入，保留主键、密码哈希、历史记录、JSON 和附件二进制；在单个事务内导入，对每张表的所有业务字段做逐值 SHA-256 校验，并检查 MySQL 全部外键，失败回滚业务数据。校验不通过时不要切换服务。

旧库历史版本会沿用原有升级规则（例如年级转为入学年、历史举报格式和组织身份兼容），校验对象是升级后的临时快照。源文件不改变；schema_version 使用 MySQL 版本 3。头像文件位于库外，应沿用原头像目录。

4. 检查报告中的表行数，并使用已有普通账号和管理员检查登录、招募、申请、私信、群聊、附件和权限。
5. 同一组共享数据的实例必须全部改用相同的 `DATABASE_URL`；不应让部分实例继续写旧 SQLite。8083 继续保留 `SEARCH_MODEL_DIR` 和模型依赖，搜索索引会自动更新。
6. 确认完成后恢复流量。源 SQLite 保留。若切换后已产生 MySQL 新数据，不能直接回切旧库，否则会丢失这些新增记录；须先停写并制定数据同步方案。

## 事务及实时消息

所有读前写业务事务通过 InnoDB `transaction_mutex` 行锁串行化，跨连接和后端进程保持名额与治理约束；事务完成即释放。条件唯一索引使用可空生成列实现，普通唯一冲突处理不会吞掉外键或非法数据错误。

消息触发器在同一事务中记录失效事件，提交前清理、提交后通知客户端，回滚不会推送。进程内 WebSocket 分发与原架构相同：每个实例维持单 Uvicorn worker。不同端口共享数据库时，跨实例的实时广播仍需额外的消息总线，当前没有新增跨实例推送保证。

搜索使用 MySQL JSON_TABLE、CTE 与确定性规范化函数，保留关键词、英文纠错、语义索引及可见性校验。连接禁用 semijoin/derived_merge，规避 MySQL 8.4 在相关 JSON_TABLE 子查询中提前求值的问题。

## 验证命令

```bash
cd backend
.venv/bin/python -m pytest -q
cd ../frontend
npm run build
E2E_BROWSER_CHANNEL=chrome npm run test:e2e -- profile-resources.spec.ts realtime.spec.ts organizers.spec.ts
```

Windows 使用对应虚拟环境的 `Scripts/python.exe` 和 `npm.cmd`；环境变量在 PowerShell 用 `$env:E2E_BROWSER_CHANNEL='chrome'` 设置。

本机此任务安装的 MySQL 在 `.run/mysql`、端口 3307，由 `python3 scripts/mysql_local.py start|stop|status` 管理。`python3 scripts/local.py start` 会启动该已安装实例。数据库、密码、模型和迁移报告均放在忽略目录或 `.env` 中，不提交到仓库。
