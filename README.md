# TsingMate / Campus Match

开发协作遵循 [AGENTS.md](AGENTS.md)。产品、功能进展、架构和本地测试文档统一保存在 `doc/`，阅读入口见 [文档目录](doc/README.md)。

## macOS 本地部署与测试

本机环境已配置。访问 <http://127.0.0.1:5173/>，按 [本地运行与测试指南](doc/local-testing.md) 使用开发账号测试。

在仓库根目录执行以下命令管理本地服务及测试。

```bash
python3 scripts/local.py start
python3 scripts/local.py status
python3 scripts/local.py test
python3 scripts/local.py stop
```

## Windows / Conda 快速启动

在项目根目录执行（需要 Node.js 22.12+）：

```powershell
conda env create --prefix .conda --file environment.yml
.\.conda\python.exe -m pip install -r backend\requirements-dev.txt
Push-Location backend
..\.conda\python.exe -m app.seed
..\.conda\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

另开一个 PowerShell 窗口，在项目根目录执行：

```powershell
Push-Location frontend
npm.cmd ci
npm.cmd run dev
```

访问 <http://127.0.0.1:5173/>，API 文档位于 <http://127.0.0.1:8000/docs>。
如 Vite 在受限目录下加载配置或预构建依赖时报权限错误，可运行
`npm.cmd run build -- --configLoader runner`，再运行
`npm.cmd run preview -- --configLoader runner` 来预览构建结果。

校园组队平台的初版代码，技术栈为 **React + TypeScript + FastAPI + MySQL**。
页面沿用 `static-page-complete/dist` 当前静态原型的布局和样式；原型独立保留，不参与应用运行。

## 目录

```text
frontend/                 React 19 + TypeScript + Vite
  src/components/         布局、导航、卡片、弹窗等公共组件
  src/pages/              发现、详情、发布、个人中心、消息等页面
  src/api.ts              API 客户端、加载/错误状态、轮询
  src/context.tsx         当前会话与操作反馈
  e2e/                    浏览器端完整流程测试
backend/                  FastAPI + MySQL 8.4 / PyMySQL
  app/routers/            账户、招募申请、同学消息 HTTP 接口
  app/services.py         申请审核与招募状态转换
  app/db.py               MySQL 事务、数据库连接、截止处理
  app/schema.sql          MySQL 数据结构、外键与条件唯一约束
  app/schemas.py          请求校验
  app/auth.py             密码校验、会话与权限依赖
  app/seed.py              显式导入本地开发数据
  tests/                  API、权限和并发集成测试
scripts/e2e_server.py      使用临时数据库启动测试后端
```

## 本地启动

需要 **Node.js 22.12+、npm、Python 3.10+、MySQL 8.4**（新环境推荐 Python 3.12）。以下命令从仓库根目录开始。

先按 [MySQL 配置与迁移](doc/mysql-migration.md) 创建数据库及账号，复制 `backend/.env.example` 为 `backend/.env` 并填写 `DATABASE_URL`。

终端一，启动后端：

```bash
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
cd backend
.venv/bin/python -m app.seed
.venv/bin/python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

终端二，启动前端：

```bash
cd frontend
npm ci
npm run dev
```

- 页面：<http://127.0.0.1:5173>
- API 文档：<http://127.0.0.1:8000/docs>
- 健康检查：<http://127.0.0.1:8000/api/health>

应用通过 `DATABASE_URL` 连接 MySQL，重启后数据保留。招募、个人资料、申请和消息附件均保存在数据库中。已有 SQLite 文件通过离线迁移工具导入，源文件保留，不自动清空或覆盖。
`app.seed` 只在没有用户时添加演示账号、六条原型招募和一条完整功能示例（含岗位、附件及申请状态），不覆盖已有业务数据；它不会随服务启动自动执行。

### 本地开发账号

以下是明确创建的虚构测试账号，不发送真实邮件，不代表真实校园认证：

| 邮箱 | 姓名 | 用途 |
| --- | --- | --- |
| `lin@example.test` | 林知夏 | 申请者，也有自己的招募 |
| `chen@example.test` | 陈书宁 | 发布者，测试审核 |
| `shen@example.test` | 沈亦舟 | 第二位申请者 |
| `zhou@example.test` | 周映雪 | 同学与消息测试 |

默认密码均为 `CampusCrew-Dev-2026`。可在首次执行种子脚本时用 `SEED_PASSWORD` 环境变量替换。种子账号仅用于本地开发，不应导入生产环境。

建议先用陈书宁发布新招募，再在浏览器无痕窗口用林知夏申请，回到陈书宁账号审核。

## 已实现功能

- 校园邮箱注册、密码登录退出、验证码认证、密码找回与会话管理，当前本地采用开发验证码。
- 个人资料、头像上传删除、用户搜索、公开范围和账号匿名化注销。
- 在个人资料中添加最多 20 项网页链接或附件，自定义标题后保存到对外主页；认证同学可查看和下载。附件支持 PDF、DOCX、PNG、JPG、TXT，每个最多 5 MB，移除并保存后停止提供下载。
- 申请岗位时也可添加最多 20 项网页链接或附件，支持相同的文件格式与大小限制；提交后仅申请者和该招募发布者可在申请记录中查看、下载，不在公开页面展示。
- 后台用户检索、封禁解封、处罚记录及站内通知。
- 首页联想和发现页支持多关键词搜索，发现页可叠加分类和精确标签筛选。关键词搜索默认按相关度排序，也可切换为最新发布或即将截止。
- 自动及手动草稿、恢复删除、复制为独立新招募草稿。
- 进行中的招募可修改分类、岗位、名额和活动安排，截止仅可延长，容量不能低于已录取人数。有申请历史的岗位可停止接收申请。
- 已结束招募可修正说明、联系方式和补充资料，录取结果锁定。
- 最多 20 项自定义文字、网址或附件信息，单附件最多 5 MB，支持 PDF、DOCX、PNG、JPG、TXT，保留旧字段与附件兼容。
- 申请、审核、撤回、拒绝、录取、撤销和放弃，以及申请事件、名额、截止和满员联动。
- 收藏、申请与组队历史、文字私信、系统通知、内部已读及约 10 秒未读轮询。
- 申请留言、经历及简历或作品链接仅本人及对应发布者可查看。

- 私信支持安全重试、链接分享、个人删除隐藏，黑名单接入跨招募申请与私信限制。
- 举报提交、人工处置、安全通知、独立下架恢复及处罚历史已有端到端页面。
- 管理员按原因访问私信，分页授权 15 分钟，访问审计只读并由数据库触发器保护。

## 后续工作与当前边界

- 分类标签维护后台及完整筛选分页体验继续完善。
- 正式部署的数据保留与维护方案继续完善。
- 招募地点和截止区间筛选、完整分页界面。
- 真实 SMTP 配置验证及注销关联业务的后续产品调整。
- 有序数据库迁移、生产部署监控及跨实例任务调度。

有待审核申请时，当前先处理完待审才允许手动结束。`public_posts` 当前影响大厅及普通用户详情访问，相关代码标注待组长确认，其他历史与下载入口也需统一可见性。详细规则见 [业务规则](doc/03-business-rules.md)。

招募列表 API（`GET /api/posts`）支持 `limit/offset`，默认最多 100 条。传入 `include_total=true` 时返回 `{ items, total }`，其中 `total` 是分页前的匹配数。发现页每次加载 20 条。同学搜索最多 100 条，通知最近 200 条，私信按每批 200 条连续拉取。

专区可同时传入 `include_total=true&include_open_positions=true`，获取匹配招募中仍在接收申请的岗位余量。主题详情 API（`GET /api/topics/{id}`）也支持 `limit/offset`，`recruitment_count` 为分页前的总数。

### 本地模糊搜索

首页联想和发现页均支持语义招募推荐及英文拼写建议。发现页通过 `fuzzy=true` 请求混合搜索，纠错建议随 `spelling_suggestion` 返回。首页通过 `GET /api/search/suggestions` 返回招募联想，纠错项的类型为 `query`。点击纠错建议可使用修正后的关键词查询。

在 `backend/` 安装语义搜索依赖并下载模型后，重启后端即可启用语义检索。下面以 Windows Conda 环境为例，其他环境使用自己的 Python 解释器。

```powershell
..\.conda\python.exe -m pip install -r requirements-search.txt
..\.conda\python.exe -m app.recruitment_embeddings
```

模型及分词器约 487 MB，默认保存在 `backend/data/semantic-model/`，也可通过 `SEARCH_MODEL_DIR` 指定目录。后端在本机 CPU 推理，启动后构建 MySQL 索引，每 10 秒检查公开招募的变化。更新中的索引会按当前公开权限和内容校验。模型缺失或加载失败时，发现页仍可使用关键词搜索和拼写建议。

消息与治理的逐项实现状态见 [临时清单](TEMP-message-governance-checklist.md)。

## 验证

```bash
# API、权限及真实 MySQL 并发测试
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
cd backend
.venv/bin/python -m pytest -q
```

```bash
# 在另一个终端中，从仓库根目录开始
cd frontend
npm run build
npm run test:e2e
```

浏览器测试默认使用本机 Google Chrome；测试会自行启动独立的 8001/5174 端口，运行前请停止占用这两个端口的开发服务。测试使用独立临时数据库，不接触开发数据。没有 Chrome 时可修改 `playwright.config.ts`，去掉 `channel: 'chrome'` 并执行 `npx playwright install chromium`。

## 配置

### 主题介绍与组织者认证

个人中心「组织者工作台」集中处理组织者申请、创建及编辑官方主题、接管和多主题合并。持有有效组织者资格的成员也可从主导航进入。「我的申请」汇总审核进度。申请证明仅本人和管理员可查看。

每个组织同时只能有一位有效组织者，同一同学可以负责多个组织。通过审核时须设置有效天数（1–3650 天），管理员调整有效期时从操作时间重新计时。组织者到期后，主题仍显示原组织，后续经审核接任的组织者可继续维护。

同名组织可按组织编号区分。管理员可在「组织者审核 → 身份有效期」修改组织名称，或撤销被封禁账号的身份以便新代表接任。现有主题归属与组织编号会保留。

随招募创建的是普通主题。经管理员认证、尚未由组织负责的是平台认证主题。由组织者创建或接管后的是官方认证主题，详情页会列出当前组织者并链接到个人主页。主题发布后名称和分类固定，主题介绍、网页链接、图片和文档可在主题资料中更新。

组织者只可申请接管平台认证主题。管理员在「组织者审核」中查看并处理申请，通过后原主题会关联负责组织，保留已有招募。同一主题的其他待审核接管申请会一并关闭。

新建课程项目或学科竞赛主题时，从下拉框选择年份和学期。合并时以保留的主题为目标，在按名称相似度排序的下拉列表里勾选一个或多个同分类、同学期的来源主题。审批通过后，来源主题的招募和别名会迁移至目标主题，原链接会跳转。管理员可在「后台 → 主题管理」更正学期及直接合并。

目标主题会展示合并来源的介绍和资料。归档主题停止接收新招募，仍在招募的公开帖子可从对应专区继续访问。

学科竞赛专区上方展示赛事主题，可按最近发布招募或近 7 天热度排序。主题卡片始终显示当前公开在招和剩余名额。下方「正在招募」汇集所有公开在招的竞赛帖子，可按发布时间或截止时间浏览。

后端启动会自动读取工作目录中的 `.env`，shell 环境变量优先。参考 `backend/.env.example`，本机配置保存在 `backend/.env`。

- `DATABASE_URL`：MySQL 连接地址（密码中的特殊字符须 URL 编码）。
- `TEST_DATABASE_URL`：隔离测试凭证，测试只创建并删除 `campusmatch_test_` 前缀的临时数据库。
- `ALLOWED_ORIGINS`：允许浏览器写入的来源，逗号分隔；默认仅本地开发地址。
- `COOKIE_SECURE=1`：HTTPS 部署时启用 Secure Cookie。
- `SEED_PASSWORD`：首次导入开发账号使用的密码。

开发时 Vite 将 `/api` 代理到本机 8000 端口。生产构建命令 `npm run build` 只生成 `frontend/dist/`，正式部署应由同域反向代理分别提供静态文件与 `/api`，并设置 HTTPS 与来源白名单。

## 文档与原型

- [产品、进展、架构与测试文档](doc/README.md)
- [较小静态原型](static-page/README.md)
- [完整静态原型](static-page-complete/README.md)
