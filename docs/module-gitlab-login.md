# GitLab OAuth 登录 — 增量实现规格

> 项目：CampusCrew / TsingMate 校园组队互助平台
> 分支：`develop`（当前工作区实际处于 `fix/74-admin-ui-spacing`，本规格为增量设计，与提交无关）
> 作者：架构师 高见远（software-architect-5）
> 目标：在保留现有「邮箱验证码登录」的基础上，新增「GitLab 账号登录」作为**并行登录方式**。

---

## 0. 结论速览（TL;DR）

1. **并行登录**：不动现有邮箱登录，登录页新增「使用 GitLab 账号登录」按钮。
2. **标准 OAuth 2.0 授权码流程**：`/api/auth/gitlab/login`（发起，302 到 GitLab）→ GitLab 授权 → `/api/auth/gitlab/callback`（回调，换 token + 拉用户 + 建会话 + 302 回前端）。
3. **按邮箱关联账号**：GitLab 邮箱已存在 → 直接登录；不存在 → 自动建号并登录。
4. **校园域名校验复用现有白名单**：直接复用 `emailing.is_campus_email()`（即 `ALLOWED_EMAIL_DOMAINS`），不新增重复配置。
5. **OAuth 账号的密码占位**：`password_hash` 用随机值占位（`hash_password(secrets.token_urlsafe(32))`），不加新列；用户后续可走「忘记密码」补设密码，即可同时获得邮箱登录能力。
6. **CSRF 防护**：`state` 随机串存 HttpOnly Cookie，回调时常量时间比较。
7. **回调重定向与 HashRouter 兼容**：登录结果通过 `FRONTEND_ORIGIN/#/auth?gitlab=1` / `#/auth?gitlab_error=…` 回传，query 放在 hash 内，`useSearchParams` 可直接读取。

---

## 1. 实现方式与关键决策

### 1.1 技术难点分析

| 难点 | 分析 | 对策 |
|------|------|------|
| OAuth 授权码换取与用户信息拉取 | 需要后端主动发起两次 HTTP 调用（token 换取、`/api/v4/user`） | 使用 `httpx`（当前环境已安装，见 `requirements-dev.txt`），封装为纯函数客户端 |
| 回调后的 Cookie 作用域 | 回调若直接打到 `127.0.0.1:8000`，`campus_session` 会种在 `127.0.0.1`，前端 `localhost:5173` 经 Vite 代理请求 `/api/auth/me` 时不会带上该 Cookie | **让回调也走前端同源**：`GITLAB_REDIRECT_URI` 配置成前端同源的 `/api/auth/gitlab/callback`，开发态经 Vite 代理，生产态经反向代理 |
| HashRouter 回调落点 | 前端是 HashRouter，路径在 `#` 之后 | 后端拼 `FRONTEND_ORIGIN + "/#" + hash 路径`，query 放进 hash 内 |
| 账号关联边界 | 邮箱存在/不存在/已注销/被封禁/域名非法/昵称冲突等多种情况 | 明确「账号关联决策表」（见 §4.4），单一 `_link_or_create` 函数收敛逻辑 |
| state 防 CSRF | 回调是 GET 且会改状态（建会话/建号），天然存在登录 CSRF 面 | state 随机串存 HttpOnly Cookie，回调常量时间比较后删除 |
| 并发建号 | 「查无此人 → 插入」存在竞态 | 依赖 `email` 唯一索引，捕获 `sqlite3.IntegrityError` 后重查（与 `account.py register_confirm` 同模式） |

### 1.2 框架与依赖选型

- **HTTP 客户端**：`httpx`（`0.28.1`）。理由：已在 `.venv` 中作为测试依赖安装，接口清晰、超时/异常处理完善；本项目后端同步路由（`def`）中直接使用同步 `httpx.Client` 即可。**需从 `requirements-dev.txt` 提升为运行时依赖**（写入 `requirements.txt`）。备选：标准库 `urllib.request`（零新依赖，但代码冗长、错误处理弱），不推荐。
- **配置读取**：沿用现有模式——`python-dotenv` 已在 `main.py` 顶部 `load_dotenv()`，各模块用 `os.getenv(...)` 在 import 时读取（与 `db.py`、`emailing.py` 一致）。
- **会话**：复用现有 `start_session()`（`routers/auth.py:24-40`），GitLab 登录成功后建立与邮箱登录完全一致的 `campus_session` HttpOnly Cookie。
- **校园域名白名单**：复用 `emailing.is_campus_email()`（`emailing.py:25-28`，读 `ALLOWED_EMAIL_DOMAINS`）。
- **架构模式**：保持现状（FastAPI 扁平 `routers/` + 原生 `sqlite3` + 前端 React HashRouter）。新增模块遵循「纯函数客户端 + 薄路由」分层，便于单测。

---

## 2. OAuth 2.0 授权码流程

### 2.1 完整时序

```mermaid
sequenceDiagram
    autonumber
    participant U as 浏览器(前端 HashRouter)
    participant B as 后端 gitlab 路由
    participant G as GitLab 实例
    participant D as SQLite

    U->>B: GET /api/auth/gitlab/login（经 Vite 代理，同源）
    B->>B: state = token_urlsafe(32)
    B->>U: Set-Cookie: gitlab_oauth_state（HttpOnly, SameSite=Lax, 10min）
    B->>U: 302 → {GITLAB_BASE_URL}/oauth/authorize?client_id&redirect_uri&state&scope=read_user
    U->>G: 授权页，用户确认授权
    G->>U: 302 → redirect_uri?code=…&state=…
    U->>B: GET /api/auth/gitlab/callback?code=…&state=…
    B->>B: 常量时间比较 state 与 Cookie，随后删除 Cookie
    B->>G: POST /oauth/token（client_id, client_secret, code, grant_type=authorization_code, redirect_uri）
    G-->>B: {access_token}
    B->>G: GET /api/v4/user（Authorization: Bearer access_token）
    G-->>B: {username, email}
    B->>B: email 小写化 → is_campus_email 校验
    B->>D: SELECT users WHERE email=?
    alt 邮箱不存在
        B->>D: INSERT users(email, password_hash=随机占位, name=username, verified=1)
    end
    B->>B: start_session()（写 sessions + Set-Cookie campus_session）
    B->>U: 302 → FRONTEND_ORIGIN/#/auth?gitlab=1
    U->>U: SessionProvider 拉取 /auth/me → 登录态就绪 → 跳转
```

### 2.2 流程要点

1. **发起登录是 GET + 302**：前端按钮直接 `window.location.assign('/api/auth/gitlab/login')` 做顶层跳转，浏览器跟随 302 到 GitLab。
2. **回调也是 GET**：GitLab 只支持把浏览器 302 回 `redirect_uri`（GET），无法改为 POST，因此回调是「会改状态的 GET」。这一点的 CSRF 防护完全依赖 `state`（见 §6）。
3. **回调必须同源**：`redirect_uri` 配成前端同源地址（开发态 `http://localhost:5173/api/auth/gitlab/callback` 经 Vite 代理到后端），保证 `gitlab_oauth_state` 与 `campus_session` 两个 Cookie 都种在浏览器视角的同一 host 上。
4. **结果回传**：成功 → `/#/auth?gitlab=1`；失败 → `/#/auth?gitlab_error=<urlencoded 提示>`。前端 Auth 页据此显示错误或跳转。

---

## 3. 后端接口设计

### 3.1 新增文件

| 文件 | 职责 |
|------|------|
| `backend/app/gitlab.py` | GitLab OAuth 客户端（配置读取 + 纯函数：authorize_url / exchange_code / fetch_user / new_state） |
| `backend/app/routers/gitlab.py` | 两个 HTTP 端点 + 账号关联逻辑（复用 `start_session` / `is_campus_email` / `hash_password`） |

### 3.2 修改文件

| 文件 | 改动 |
|------|------|
| `backend/app/main.py` | `from .routers import gitlab` 并 `app.include_router(gitlab.router)` |
| `backend/.env.example` / `backend/.env` | 新增 GitLab OAuth 配置块 |
| `backend/requirements.txt` | 新增 `httpx==0.28.1` |

### 3.3 配置项

在 `backend/.env.example` 追加（`backend/.env` 同步补充）：

```bash
# ============ GitLab OAuth（校内 GitLab 一键登录）============
# 校内 GitLab 实例根地址（不含尾部斜杠）
GITLAB_BASE_URL=https://gitlab.tsinghua.edu.cn
# 在 GitLab 管理后台创建 OAuth Application 后获得
GITLAB_CLIENT_ID=
GITLAB_CLIENT_SECRET=
# 授权回调地址：必须与 GitLab 应用中注册的 redirect_uri 完全一致，
# 且必须是与前端同源、公网可达的地址（开发态走 Vite 代理，见 §6）。
GITLAB_REDIRECT_URI=http://localhost:5173/api/auth/gitlab/callback
# 登录成功后跳回前端（HashRouter，后端据此拼 # 路由）
FRONTEND_ORIGIN=http://localhost:5173
# 请求的 OAuth scope：read_user 可读取 username 与 email
GITLAB_SCOPE=read_user
```

> 说明：**校园邮箱域名白名单不新增配置**，复用现有 `ALLOWED_EMAIL_DOMAINS`（`emailing.py` 已在用）。

### 3.4 接口契约

| 项 | 发起登录 | 回调 |
|----|----------|------|
| 方法/路径 | `GET /api/auth/gitlab/login` | `GET /api/auth/gitlab/callback` |
| 入参 | 无（可选预留 `return`，v1 不实现） | `code: str`（必填）、`state: str`（必填） |
| 成功返回 | `302` → GitLab `/oauth/authorize` | `302` → `FRONTEND_ORIGIN/#/auth?gitlab=1` |
| 失败返回 | 无（配置缺失则 500 兜底） | `302` → `FRONTEND_ORIGIN/#/auth?gitlab_error=<提示>` |
| 副作用 | 种 `gitlab_oauth_state` Cookie | 删 state Cookie；可能建号；建会话 + 种 `campus_session` Cookie |

> 说明：回调的所有失败都走 302 重定向回前端登录页（而非抛 JSON），因为 OAuth 回调是浏览器顶层跳转，JSON 错误无法友好展示。state 校验失败也统一回前端提示，不返回 403 页面。

### 3.5 数据结构与接口（classDiagram）

```mermaid
classDiagram
    class GitLabOAuth {
        <<backend/app/gitlab.py>>
        +base_url: str
        +client_id: str
        +client_secret: str
        +redirect_uri: str
        +scope: str
        +new_state() str
        +authorize_url(state: str) str
        +exchange_code(code: str) str
        +fetch_user(access_token: str) dict
    }

    class GitLabRouter {
        <<backend/app/routers/gitlab.py>>
        +gitlab_login(request: Request, response: Response) RedirectResponse
        +gitlab_callback(code: str, state: str, request: Request, response: Response, db: write_db) RedirectResponse
        +_link_or_create(db, email: str, username: str) Row | None
        +_frontend(location: str) str
    }

    class auth_start_session {
        <<backend/app/routers/auth.py>>
        +start_session(db, response, user) None
    }
    class emailing_is_campus_email {
        <<backend/app/emailing.py>>
        +is_campus_email(email: str) bool
    }
    class auth_hash_password {
        <<backend/app/auth.py>>
        +hash_password(password: str) str
    }

    GitLabRouter ..> GitLabOAuth : 调用
    GitLabRouter ..> auth_start_session : 复用建会话
    GitLabRouter ..> emailing_is_campus_email : 复用域名白名单
    GitLabRouter ..> auth_hash_password : 生成随机密码占位
```

---

## 4. 账号关联逻辑（重点）

### 4.1 关联总流程

```
GitLab 返回 email（lowercase 后）
  ├─ 1. email 为空 → 拒绝（提示公开邮箱）
  ├─ 2. is_campus_email(email) 为假 → 拒绝（域名白名单外）
  ├─ 3. SELECT users WHERE email=?
  │     ├─ 命中且 deleted_at 非空 → 拒绝（已注销）
  │     ├─ 命中且正常 → 直接登录（banned 不阻断，见 4.4）
  │     └─ 未命中 → 自动建号（随机密码占位 + verified=1 + name=GitLab username）
  └─ 4. start_session() 建立会话 → 302 回前端
```

### 4.2 自动建号字段映射

| users 列 | 取值 | 说明 |
|----------|------|------|
| `email` | GitLab `email`（lowercase） | 唯一键，关联依据 |
| `password_hash` | `hash_password(secrets.token_urlsafe(32))` | 随机占位，邮箱密码登录不可用；用户可「忘记密码」补设 |
| `name` | GitLab `username`（截断 40 字符；空则回退 email 本地部分） | `name` 无唯一约束，允许重名 |
| `verified` | `1` | 与「注册即认证」口径一致 |
| `dept / year / bio / tags / resources` | 默认值（`''` / `'[]'`） | 走 schema 默认，`profile_complete` 为 false → 前端引导完善资料 |
| `banned / is_admin / deleted_at` | `0 / 0 / NULL` | 默认 |

### 4.3 关键实现要点

- **复用注册同款 INSERT**：`INSERT INTO users(email,password_hash,name,verified) VALUES(?,?,?,1)`，其余列依赖 schema 默认值（与 `account.py:120-123` 一致）。
- **并发兜底**：捕获 `sqlite3.IntegrityError`（email 唯一索引冲突）后重查并返回该用户，避免「查无→插入」竞态。
- **banned 语义**：现有邮箱登录（`auth.py login`）**不检查 banned**，封禁只表现为「只读」（`auth.py student` 抛 403「账号当前只读」）。GitLab 登录与之保持一致，避免两条登录路径行为分叉。

### 4.4 账号关联决策表

| # | 场景 | 判定条件 | 决策 | 结果 / 提示 | 备注 |
|---|------|----------|------|-------------|------|
| D1 | 邮箱不存在 | `SELECT` 未命中 | 自动建号并登录 | 登录成功 | 密码随机占位，`verified=1` |
| D2 | 邮箱已存在且正常 | `deleted_at IS NULL` | 直接 `start_session` 登录 | 登录成功 | 邮箱注册用户也可用 GitLab 登录 |
| D3 | 邮箱已存在但已注销 | `deleted_at IS NOT NULL` | **拒绝** | 「该邮箱对应的账号已注销，无法登录」 | 注销时邮箱已被改写成 `deleted+N@deleted.invalid`，原邮箱通常已释放，见 D7 |
| D4 | 邮箱已存在但被封禁 | `banned=1` | **允许登录**（只读） | 登录成功，写操作被 `student` 拦截 | 与邮箱登录口径一致 |
| D5 | 邮箱不在校园域名白名单 | `is_campus_email()==False` | **拒绝** | 「GitLab 账号邮箱不在校园域名白名单内，无法登录」 | 在查库之前先校验，避免泄露账号存在性 |
| D6 | GitLab 未返回邮箱 | `email` 为空 | **拒绝** | 「无法获取 GitLab 账号邮箱，请确认已在 GitLab 公开邮箱」 | 需 OAuth 应用具备 `read_user` scope |
| D7 | 已注销账号的原邮箱被重新关联 | 注销流程已把该行 email 改为 `deleted+N@deleted.invalid` | 视为 D1，新建账号 | 登录成功（全新账号） | 符合「注销=放弃该邮箱」语义 |
| D8 | GitLab username 与现有 `name` 重名 | `name` 无唯一约束 | **允许重名**（直接使用 username） | 登录成功 | 与邮箱注册允许重名一致；可选优化见 §11 |
| D9 | state 缺失/不匹配 | Cookie 与 query 常量时间比较失败 | **拒绝** | 「登录状态校验失败，请重试」 | 防登录 CSRF |
| D10 | code 换 token 失败 / 拉用户失败 | httpx 抛异常 / 非 2xx | **拒绝** | 「GitLab 授权失败，请重试」 | access_token 不落库 |
| D11 | 并发建号撞唯一索引 | `sqlite3.IntegrityError` | 重查后按 D2 处理 | 登录成功 | 与 `register_confirm` 同模式 |

---

## 5. 前端改动

### 5.1 修改文件

`frontend/src/pages/Auth.tsx`（唯一必需改动；可选 `frontend/src/styles.css` 加一条分割线样式）。

### 5.2 登录按钮

在登录表单（`<form>`）之后、底部「还没有账号？」之前，插入：

```tsx
<div className="auth-divider"><span>或</span></div>
<button
  type="button"
  className="btn secondary"
  onClick={() => window.location.assign('/api/auth/gitlab/login')}
>
  使用 GitLab 账号登录
</button>
```

- 直接顶层跳转到同源 `/api/auth/gitlab/login`（开发态由 Vite 代理到后端），后端 302 到 GitLab。
- 按钮为 `type="button"`，避免触发表单 submit。

### 5.3 回调结果处理

在 `Auth` 组件中新增一个 `useEffect`，读取 hash 内的查询参数并处理：

```tsx
const { setUser, user } = useSession();   // 现有 setUser 增加 user 解构
// ...
const gitlabError = params.get('gitlab_error');
const gitlabOk = params.get('gitlab');
useEffect(() => {
  if (gitlabError) {
    setError(gitlabError);
    return;
  }
  if (gitlabOk && user) {
    navigate(user.profile_complete ? '/discover' : '/profile', { replace: true });
  }
}, [gitlabError, gitlabOk, user, navigate]);
```

行为说明：

- 成功：后端已种 `campus_session`，页面重新加载时 `SessionProvider` 会 `GET /auth/me` 得到 `user`，effect 检测到 `gitlab=1` 且 `user` 就绪后，跳转 `/discover`（资料未完善则 `/profile`，与邮箱登录跳转逻辑一致）。
- 失败：显示后端传来的 `gitlab_error`（React 默认转义，无 XSS 风险）。
- `useSearchParams` 在 HashRouter 下读取的就是 `#/auth?...` 里的 query，无需额外处理。
- 可选样式（`styles.css`）：

```css
.auth-divider { display: flex; align-items: center; gap: 10px; color: #888; margin: 16px 0; }
.auth-divider::before, .auth-divider::after { content: ''; flex: 1; height: 1px; background: #e5e5e5; }
```

---

## 6. 安全考虑

| 项 | 措施 |
|----|------|
| state 防 CSRF | 发起登录生成 `token_urlsafe(32)` 存 HttpOnly Cookie（`path=/api/auth/gitlab`，10min 有效，SameSite=Lax）；回调用 `hmac.compare_digest` 常量时间比较，随后立即删除 Cookie。攻击者无法预测/注入 state，登录 CSRF 被阻断 |
| client_secret 不暴露前端 | 仅存在于后端 `.env`，前端只跳 `/api/auth/gitlab/login`，不接触任何 GitLab 凭据 |
| access_token 不落库、不回传 | 换取的 token 只在回调请求内存中使用（拉 `/api/v4/user`），不写库、不写日志、不返回前端 |
| 回调重定向安全 | 最终跳转目标由后端拼装为固定 `FRONTEND_ORIGIN/#/auth?...`，不拼接任何用户可控的任意 URL；错误信息经 `urllib.parse.quote` 编码进 hash，前端文本渲染默认转义 |
| 回调同源，Cookie 作用域正确 | `redirect_uri` 配成前端同源 `/api/auth/gitlab/callback`，使 `campus_session` 种在浏览器视角正确 host，后续 `/api/auth/me` 能正常带 Cookie |
| 状态变更 GET 的风险 | 回调是「会改状态的 GET」（OAuth 规范强制），防护依赖 state 一次性校验；此外 `same_origin_writes` 中间件对 GET 不生效，此处已由 state 兜底。**切勿把回调改写成 POST**，否则 GitLab 无法重定向 |
| 信息泄露 | 域名非法、邮箱缺失在查库**之前**返回，且回调错误统一回前端泛化提示，不区分「邮箱已存在/不存在」 |
| 依赖完整性 | `httpx` 由 `requirements-dev.txt` 提升为 `requirements.txt` 运行时依赖，避免生产环境缺失 |

---

## 7. 文件清单

**新增：**

| 文件 | 说明 |
|------|------|
| `backend/app/gitlab.py` | GitLab OAuth 客户端（配置 + 纯函数） |
| `backend/app/routers/gitlab.py` | 登录/回调端点 + 账号关联 |
| `backend/tests/test_gitlab_login.py` | 后端单测（state 校验、域名校验、关联决策表） |
| `docs/module-gitlab-login.md` | 本文档 |

**修改：**

| 文件 | 说明 |
|------|------|
| `backend/app/main.py` | 注册 gitlab 路由 |
| `backend/.env.example` | 新增 GitLab 配置块 |
| `backend/.env` | 本地补充 GitLab 配置（本地开发，不入库） |
| `backend/requirements.txt` | 新增 `httpx==0.28.1` |
| `frontend/src/pages/Auth.tsx` | 登录按钮 + 回调结果处理 |
| `frontend/src/styles.css` | （可选）`.auth-divider` 样式 |

---

## 8. 任务分解（按实现顺序）

> 依据「基础设施优先、按功能模块分组」原则拆为 4 个任务。T02 依赖 T01；T03 与 T02 仅依赖接口契约（可并行，但收口在 T04 联调）。

| Task | 名称 | 涉及文件 | 依赖 | 优先级 |
|------|------|----------|------|--------|
| **T01** | 后端基础设施：依赖 + 配置 + OAuth 客户端 | `backend/requirements.txt`、`backend/.env.example`、`backend/.env`、`backend/app/gitlab.py` | — | P0 |
| **T02** | 后端路由与账号关联 | `backend/app/routers/gitlab.py`、`backend/app/main.py`（复用 `routers/auth.py`、`app/auth.py`、`app/emailing.py`、`app/db.py`） | T01 | P0 |
| **T03** | 前端登录页 GitLab 入口 + 回调处理 | `frontend/src/pages/Auth.tsx`、`frontend/src/styles.css`（复用 `api.ts`、`context.tsx`、`types.ts`） | 依赖 T02 的接口契约（可并行开发） | P0 |
| **T04** | 自动化测试与联调 | `backend/tests/test_gitlab_login.py`、`backend/tests/conftest.py`（扩展 fixture） | T01, T02, T03 | P1 |

### T01 验收要点

- `httpx` 进入 `requirements.txt`；`.env.example` 含完整 GitLab 配置块并带注释。
- `gitlab.py` 提供 `new_state / authorize_url / exchange_code / fetch_user` 四个纯函数，可用 monkeypatch 隔离外部网络。

### T02 验收要点

- `/api/auth/gitlab/login` 302 到正确的 GitLab 授权 URL（含 `client_id/redirect_uri/state/scope`）。
- `/api/auth/gitlab/callback` 覆盖决策表 D1~D11，`start_session` 后 `campus_session` 正确种下，302 回 `#/auth`。
- `main.py` 中路由注册在 `business=[Depends(require_profile)]` **之外**（公开路由）。

### T03 验收要点

- 登录页出现「使用 GitLab 账号登录」按钮，点击跳转 `/api/auth/gitlab/login`。
- `#/auth?gitlab_error=…` 正确显示错误；`#/auth?gitlab=1` 在 user 就绪后跳转 `/discover` 或 `/profile`。

### T04 验收要点

- monkeypatch `gitlab.exchange_code / fetch_user`，覆盖：正常建号、正常关联、已注销拒绝、域名外拒绝、state 不匹配拒绝、并发建号。
- 手动端到端：本地起 GitLab 模拟（或真实校内 GitLab）走通一次完整授权。

---

## 9. 任务依赖图

```mermaid
graph TD
    T01[T01 基础设施：依赖+配置+OAuth客户端] --> T02[T02 后端路由与账号关联]
    T01 --> T04[T04 测试与联调]
    T02 --> T04
    T03[T03 前端登录页改造] --> T04
```

---

## 10. 共享约定（Shared Knowledge）

- 所有后端写操作经 `db=write_db` 依赖在 `WRITE_LOCK` 串行化事务内提交（`db.py get_db`），不要自行 `db.commit()`（除非要像 `account._consume_code` 那样在异常前持久化防爆破计数）。
- 时间统一用 `db.now()`（UTC ISO-8601）；Cookie `secure` 统一取 `COOKIE_SECURE` 环境变量。
- 用户身份读取：会话命中后 `session_user` 仅过滤 `deleted_at IS NULL`，**不**过滤 `banned`；封禁是「只读」语义，由 `student` 依赖在写路径拦截。
- 校园邮箱判定唯一入口：`emailing.is_campus_email(email)`，不要在各路由里重复解析域名。
- 错误提示用中文；用户可见错误统一走 `HTTPException(status, detail)` 或回调场景的 `gitlab_error` 重定向参数。
- 前端 `fetch` 统一 `credentials: 'same-origin'`，`/api` 前缀；新增页面/按钮遵循现有 `btn` / `Field` / `ErrorNote` 样式约定。
- 不新增数据库列、不新增表（OAuth 账号用随机密码占位，无需标记列）。

---

## 11. 不明确项 / 假设 / 可扩展点

1. **GitLab 实例地址**：假设为 `https://gitlab.tsinghua.edu.cn`（默认值），实际以学校提供为准，需在 `.env` 配置。GitLab OAuth 应用需具备 `read_user` scope，且回调地址需在 GitLab 后台登记为 `GITLAB_REDIRECT_URI`。
2. **name 冲突**：v1 采用「允许重名」最简方案。若后续希望避免重名困扰，可在建号时检测 `name` 已被占用则追加后缀（如 `username-2`），不引入唯一约束。
3. **`return` 透传**：v1 未实现「GitLab 登录后回到原目标页」（成功固定跳 `/discover`）。如需支持，可在发起登录时把 `return`（校验为内部路径）暂存于一个额外 HttpOnly Cookie 或签名进 state，回调成功后拼入 `#/auth?gitlab=1&return=…`。
4. **是否标记 OAuth 账号**：v1 不加列。由于 OAuth 账号邮箱有效，用户可走「忘记密码」补设密码从而获得邮箱登录能力；如需在 UI 上区分「仅 OAuth 账号」再考虑加 `auth_provider` 列（需迁移）。
5. **回调失败体验**：所有失败回登录页并显示中文提示，无法区分「已注销/域名外」的精确 HTTP 状态码（浏览器顶层跳转的限制）。若后续要做埋点/精确提示，可让回调先落一个带一次性 ticket 的中间页，由前端凭 ticket 拉取详情。
6. **分支说明**：任务说明标注当前分支为 `develop`，工作区实际检出为 `fix/74-admin-ui-spacing`；本规格是增量设计文档，不涉及提交，实现时请以实际目标分支为准。
