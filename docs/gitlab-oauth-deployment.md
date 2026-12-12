# GitLab OAuth 登录 — 部署与测试指南

> 本文档面向部署到服务器后的配置与测试，以及本地开发环境的搭建。供团队成员（开发、测试、运维）共同参考。

## 0. 适用范围

本文档覆盖 CampusCrew/TsingMate 平台「GitLab 账号登录」功能的：

1. **本地开发环境**如何配置与测试
2. **服务器部署**时如何配置 GitLab OAuth 与后端环境变量
3. 部署后的**真实登录测试**流程与验收清单

功能实现细节见 `docs/module-gitlab-login.md`（设计规格），本文档只讲"怎么配、怎么测"。

---

## 1. 前置条件

- 已在校内 GitLab（`https://git.tsinghua.edu.cn`）创建 OAuth Application，拿到 `Application ID` 和 `Secret`。
- 后端环境已安装依赖（`httpx`）。
- 已了解 OAuth 2.0 授权码流程的基本概念。

---

## 2. 核心配置项（后端 `.env`）

后端 `backend/.env` 中与 GitLab OAuth 相关的配置项（**生产环境必须逐项核对**）：

```bash
# ============ GitLab OAuth（校内 GitLab 一键登录）============
# 校内 GitLab 实例根地址（不含尾部斜杠）
GITLAB_BASE_URL=https://git.tsinghua.edu.cn
# OAuth Application 的 client_id / client_secret
GITLAB_CLIENT_ID=<你的 Application ID>
GITLAB_CLIENT_SECRET=<你的 Secret>
# 授权回调地址：必须与 GitLab 应用中注册的 redirect_uri 完全一致
GITLAB_REDIRECT_URI=http://localhost:5173/api/auth/gitlab/callback
# 登录成功后跳回前端（HashRouter，后端据此拼 # 路由）
FRONTEND_ORIGIN=http://localhost:5173
# 请求的 OAuth scope
GITLAB_SCOPE=read_user
```

### 关键约束（务必理解）

| 约束 | 说明 |
| --- | --- |
| **回调地址三处一致** | GitLab 应用 Redirect URI、`.env` 的 `GITLAB_REDIRECT_URI`、前端实际访问地址，三者必须**一字不差**地一致 |
| **回调走前端同源** | `GITLAB_REDIRECT_URI` 必须指向前端地址（开发态经 Vite 代理，生产态经反向代理），否则 `campus_session` Cookie 会种错域 |
| **client_secret 不泄露** | `secret` 只存后端 `.env`（已被 `.gitignore` 忽略），绝不提交到 git、不写进前端代码 |
| **COOKIE_SECURE** | HTTPS 部署时设为 `1`，本地 HTTP 为 `0` |

---

## 3. 本地开发环境配置

### 3.1 GitLab OAuth Application 创建

1. 登录 `https://git.tsinghua.edu.cn`（清华统一身份认证）。
2. 进入「头像 → 编辑资料 → 应用」（用户级应用，适合个人开发测试）或「群组 → Settings → Applications」（群组级，适合团队长期使用）。
3. 点击「Add new application / 添加应用程序」，填写：
   - **Name**：`TsingMate`（任意可识别名称）
   - **Redirect URI**：`http://localhost:5173/api/auth/gitlab/callback`
   - **Scopes**：勾选 `read_user`（仅此一个）
   - **Confidential**：保持勾选（默认）
4. 创建后立即复制 **Application ID** 和 **Secret**（Secret 只显示一次）。

### 3.2 后端 `.env` 填写

把上一步的 ID/Secret 填入 `backend/.env` 的 `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET`，`GITLAB_REDIRECT_URI` 与 `FRONTEND_ORIGIN` 保持 `http://localhost:5173...`。

### 3.3 启动前后端

```bash
# 后端（127.0.0.1:8000）
cd backend && .venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# 前端（127.0.0.1:5173，Vite 代理 /api → 8000）
cd frontend && npm run dev
```

### 3.4 本地测试注意（已踩过的坑）

| 坑 | 说明 | 规避 |
| --- | --- | --- |
| **localhost vs 127.0.0.1** | 访问地址必须与 GitLab 注册的 Redirect URI 的 host 一致。若注册的是 `localhost`，就必须用 `http://localhost:5173` 访问，不能用 `127.0.0.1`，否则 state Cookie 跨域丢失 | 统一用 `localhost`，或统一用 `127.0.0.1`，并同步改 GitLab 应用 |
| **GitLab 授权后「Redirecting...」过渡页** | 这是 GitLab 的安全跳转页（英文），无法改文案/速度 | 接受；后端已做 code 幂等 + session 保留，手动点「Click here to redirect」也不会失败 |
| **默认密码** | GitLab 新建账号的初始密码固定为 `TsingMate123` | 登录后 toast 提示 + 修改密码弹窗提示 |

---

## 4. 服务器部署配置

### 4.1 确定公网访问地址

部署后确定前端的公网地址，假设为 `https://your-domain.com`（示例，实际以服务器为准）。

### 4.2 修改 GitLab OAuth Application 的 Redirect URI

在 GitLab 后台编辑 TsingMate 应用，在 Redirect URI 中**追加**（不要删掉 localhost 那行，方便本地开发）一行：

```
https://your-domain.com/api/auth/gitlab/callback
```

> GitLab 支持一个应用配置多个 Redirect URI（每行一个），本地和服务器可并存。

### 4.3 修改服务器 `.env`

```bash
GITLAB_BASE_URL=https://git.tsinghua.edu.cn
GITLAB_CLIENT_ID=<同一个 Application ID>
GITLAB_CLIENT_SECRET=<同一个 Secret>
GITLAB_REDIRECT_URI=https://your-domain.com/api/auth/gitlab/callback
FRONTEND_ORIGIN=https://your-domain.com
GITLAB_SCOPE=read_user
COOKIE_SECURE=1   # HTTPS 必须开启
```

### 4.4 前端反向代理

生产环境前端静态文件通常由后端或 nginx 托管，需保证 `/api` 请求正确转发到后端：

- 若前端与后端同域（推荐）：由 nginx/网关把 `/api` 反向代理到后端服务。
- 关键：`/api/auth/gitlab/callback` 这个路径必须能被正确转发到后端，否则回调 404。

### 4.5 安全注意事项

1. **`client_secret` 旋转**：如果 secret 曾在对话/截图/日志中泄露，部署前到 GitLab 后台 rotate（重置）secret，并同步更新服务器 `.env`。
2. **默认密码风险**：`TsingMate123` 是固定默认密码，属校园课程项目权衡。生产若需更严格，可改为"随机初始密码 + 首次登录强制改密"（见设计文档 §11 可扩展点）。
3. **HTTPS**：生产必须 HTTPS，`COOKIE_SECURE=1`，否则会话 Cookie 明文传输有安全风险。

---

## 5. 部署后真实登录测试流程

### 5.1 测试环境准备

- 一个校内 GitLab 账号（其邮箱已在 GitLab 设为「公开」，否则 `/api/v4/user` 拿不到 email）。
- 该账号的邮箱在平台内**不存在**（用于测"自动建号"），或已存在（用于测"按邮箱关联"）。

### 5.2 测试用例清单

| # | 场景 | 操作 | 预期结果 |
| --- | --- | --- | --- |
| 1 | 发起登录 | 登录页点「使用 GitLab 账号登录」 | 302 跳转到 GitLab 授权页 |
| 2 | 授权 | 用信息门户账号登录并点「授权」 | 经 GitLab 过渡页跳回平台 |
| 3 | 自动建号 | 邮箱不存在 | 自动建号，昵称=GitLab username，toast 提示初始密码 |
| 4 | 按邮箱关联 | 邮箱已存在 | 直接登录该账号，不建新号、不提示默认密码 |
| 5 | 默认密码登录 | 用「邮箱 + TsingMate123」登录 | 登录成功 |
| 6 | 修改密码 | 用默认密码改新密码 | 成功，其他设备会话失效 |
| 7 | 注销账号 | 用当前密码注销 | 成功，邮箱释放 |
| 8 | 校园域名校验 | 用一个非 `@mails.tsinghua.edu.cn` 的 GitLab 账号 | 拒绝，提示"不在校园域名白名单" |
| 9 | 重复回调 | 授权后手动点「Click here to redirect」 | 不失败，登录态保留 |
| 10 | 已有账号用 GitLab 登录 | 用已改过密码的账号 GitLab 登录 | 登录成功，不覆盖已改的密码 |

### 5.3 后端日志观察点

测试时关注后端日志：

- `GET /api/auth/gitlab/login` → 应 302 到 GitLab
- `GET /api/auth/gitlab/callback?code=...&state=...` → 应 302 回前端
- 之后 `GET /api/auth/me` → 应 200（登录态建立）

若 `callback` 后 `/auth/me` 仍 401，说明回调地址不一致或 Cookie 域有问题，优先检查三处回调地址是否一致。

---

## 6. 常见问题排查（FAQ）

### 6.1 点击登录无反应 / 500
- 检查 `.env` 的 `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET` 是否为空。
- 后端是否加载了 GitLab 路由（重启后端）。

### 6.2 回调后回到登录页，提示"登录已超时或页面已过期"
- state Cookie 失效：检查访问地址的 host 是否与 `GITLAB_REDIRECT_URI` 的 host 一致（localhost vs 127.0.0.1）。

### 6.3 提示"GitLab 授权失败，请重试"
- `client_secret` 错误，或 code 已被消费（重复回调）。重复回调问题已通过幂等修复解决，若仍出现，检查是否多次点了「Click here to redirect」且修复未部署。

### 6.4 提示"无法获取 GitLab 账号邮箱"
- GitLab 账号的邮箱未设为「公开」。到 GitLab 个人设置 → 资料 → 邮箱，设为公开。

### 6.5 提示"邮箱不在校园域名白名单"
- GitLab 账号邮箱不是 `@mails.tsinghua.edu.cn`。校园域名白名单定义在 `backend/app/emailing.py` 的 `ALLOWED_EMAIL_DOMAINS`。

---

## 7. 部署检查清单（上线前逐项确认）

- [ ] GitLab OAuth 应用 Redirect URI 已含服务器回调地址
- [ ] 服务器 `.env` 的 `GITLAB_REDIRECT_URI` / `FRONTEND_ORIGIN` 与 GitLab 应用、前端实际地址三者一致
- [ ] `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET` 已填（非空、非占位）
- [ ] HTTPS 已启用，`COOKIE_SECURE=1`
- [ ] `/api/auth/gitlab/callback` 能被正确反向代理到后端
- [ ] `client_secret` 未提交到 git（`.env` 已被 gitignore）
- [ ] 已按 §5.2 跑通测试用例 1~10
- [ ] 默认密码 `TsingMate123` 的安全风险已评估（课程项目可接受）
