> 数据库迁移更新：本分支运行环境已改为 MySQL 8.4，使用 `DATABASE_URL`。以下 SQLite 路径和既有服务器记录是切换前的部署现状，不应作为本分支的新部署配置。正式切换须按 [mysql-migration.md](mysql-migration.md) 停写、导入、校验后更新各实例环境文件；本次代码修改未切换线上数据库。

# A7 服务器部署

部署日期为 2026 年 11 月 17 日。

## 访问与版本

- 应用地址为 http://82.157.161.154:8081/ 。
- 健康检查地址为 http://82.157.161.154:8081/api/health 。
- SSH 用户为 `ubuntu`，端口为 `22`。
- 当前发布编号为 `20261117-162315`，代码来自合并后的 `develop` 提交，具体提交记录在服务器发布目录的 `release.json`。
- 当前通过 HTTP 访问。HTTPS 证书尚未配置。
- 邮件验证码发送与邮件找回密码暂时返回服务未配置提示，配置 SMTP 后启用。

## 运行结构

Nginx 在 8081 端口提供前端静态文件，将 `/api/` 转发至监听本机 `127.0.0.1:8017` 的 FastAPI 服务。

后端使用独立 Python 3.12 虚拟环境、单进程 Uvicorn 和 SQLite。systemd 管理进程，已启用开机启动与异常退出自动重启。

| 内容 | 服务器路径或名称 |
| --- | --- |
| 后端服务 | `campus-match-a7.service` |
| 当前代码 | `/home/ubuntu/campus-match/current/backend` |
| 代码发布目录 | `/home/ubuntu/campus-match/releases/` |
| 当前前端 | `/var/www/campus-match/current` |
| 前端发布目录 | `/var/www/campus-match/releases/` |
| SQLite 数据库 | `/home/ubuntu/campus-match/shared/campuscrew.sqlite3` |
| 头像目录 | `/home/ubuntu/campus-match/shared/avatars/` |
| 环境变量 | `/home/ubuntu/campus-match/shared/app.env` |
| 初始化账号凭据 | `/home/ubuntu/campus-match/shared/initial-accounts.json`，权限为 `600` |
| Nginx 配置 | `/etc/nginx/sites-available/campus-match-a7` |
| Nginx 请求日志 | `/var/log/nginx/campus-match-a7.access.log` |
| Nginx 错误日志 | `/var/log/nginx/campus-match-a7.error.log` |

数据库与头像使用持久化目录，更新发布目录时继续使用这些数据。首次部署初始化了五个招募分类、一个 A7 管理员和两个测试账号。

## 常用维护命令

以下命令在 SSH 登录服务器后执行。

```sh
sudo systemctl status campus-match-a7 --no-pager
sudo journalctl -u campus-match-a7 -n 100 --no-pager
sudo systemctl restart campus-match-a7
curl --noproxy '*' -fsS http://127.0.0.1:8081/api/health
sudo nginx -t
```

更新版本时上传新的前端构建产物和后端代码到对应发布目录，为后端创建独立虚拟环境并安装 `backend/requirements.txt`，随后更新两个 `current` 链接并重启后端。部署沿用现有数据库、头像目录和账号密码。更新发布时不执行账号初始化或种子脚本。

## 配置邮件服务

在 `shared/app.env` 中填入 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASSWORD` 与 `MAIL_FROM`，保留 `SMTP_ENABLED=1`。当前邮件实现要求 SMTP 支持 STARTTLS，通常使用 587 端口。

配置并测试邮件发送后，移除本项目 Nginx 配置中 `/api/auth/register/request` 与 `/api/auth/reset/request` 两个返回 503 的精确匹配段，执行 `sudo nginx -t`，随后重新加载 Nginx 并重启后端。

## 部署验证

- 公网首页与 `/api/health` 返回 200。
- 浏览器验证两个测试账号登录、私信发送与接收、附件分享菜单和回形针图标。
- 管理员账号可访问举报管理接口。
- 手机端聊天页面无横向溢出。

本次发布包含会话未读数、固定聊天区与自动滚动、发送状态恢复、双向私信拉黑、管理员拉黑权限限制及页面空状态清理。发布使用已提交的 `develop` 代码。

## 邮箱验证独立实例（8082 端口）

为在服务器上验证「校园邮箱验证码」与「邮件找回密码」，额外部署了一个独立实例，运行在 8082 端口，与 8081 的主实例互不影响、共用同一数据库。

- 应用地址为 http://82.157.161.154:8082/ 。
- 健康检查地址为 http://82.157.161.154:8082/api/health 。

### 与 8081 主实例的差异

| 内容 | 8081（主实例） | 8082（邮箱验证实例） |
| --- | --- | --- |
| 后端 systemd 服务 | `campus-match-a7.service` | `campus-match-a7-mail.service` |
| 后端端口 | `127.0.0.1:8017` | `127.0.0.1:8018` |
| Nginx 配置 | `campus-match-a7` | `campus-match-a7-mail` |
| 环境变量文件 | `shared/app.env` | `shared/app-mail.env` |
| 邮箱验证端点 | Nginx 拦截返回 503 | 走真实 SMTP 发送 |
| 数据库 | `shared/campuscrew.sqlite3` | 同一个（数据共享） |

### 部署方式

配置模板位于仓库 `deploy/` 目录：

- `deploy/app-mail.env.example` — SMTP 环境变量模板（复制为 `shared/app-mail.env` 并填入真实 SMTP 配置）
- `deploy/campus-match-a7-mail.service` — systemd 服务文件（复用 `current` 代码，端口 8018）
- `deploy/campus-match-a7-mail.nginx` — Nginx 配置（监听 8082，不拦截邮箱端点）

部署步骤（SSH 登录服务器后执行）：

```sh
# 1. 写入 SMTP 环境变量（参考 deploy/app-mail.env.example，填写真实值）
sudo install -m 600 deploy/app-mail.env /home/ubuntu/campus-match/shared/app-mail.env

# 2. 安装 systemd 服务并启动
sudo install -m 644 deploy/campus-match-a7-mail.service /etc/systemd/system/campus-match-a7-mail.service
sudo systemctl daemon-reload
sudo systemctl enable --now campus-match-a7-mail

# 3. 安装 Nginx 配置并生效
sudo install -m 644 deploy/campus-match-a7-mail.nginx /etc/nginx/sites-available/campus-match-a7-mail
sudo ln -sfn /etc/nginx/sites-available/campus-match-a7-mail /etc/nginx/sites-enabled/campus-match-a7-mail
sudo nginx -t && sudo systemctl reload nginx
```

### 验证邮箱验证

1. 访问 http://82.157.161.154:8082/ 注册一个真实可收信的校园邮箱账号。
2. 在注册表单填写邮箱、昵称和密码，点击「发送验证码」。
3. 验证码邮件由配置的 SMTP 发件邮箱发出，登录邮箱查收并输入验证码，点击「完成注册并登录」即建号并完成认证。
4. 亦可通过「找回密码」输入已存在的校园邮箱，收到重置码邮件验证 SMTP 链路。

注意：`shared/app-mail.env` 含 SMTP 授权码，权限为 `600` 且不应提交到仓库。示例中的发件邮箱为个人 QQ 邮箱，正式交付时应替换为学校邮箱或团队专用邮箱。

## 实时消息代理

后端安装 requirements.txt，并保持单进程 Uvicorn。事件队列在进程内，SQLite 保存业务记录。设置 ALLOWED_ORIGINS 为实际前端来源（含协议和端口）。在对应 Nginx server 中增加以下位置，复用现有公网端口。示例上游为 8017，其他实例使用其自身上游。

```nginx
location = /api/ws {
    proxy_pass http://127.0.0.1:8017;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
}
```

Uvicorn 使用 websockets 协议，可显式指定 --ws websockets --ws-ping-interval 20 --ws-ping-timeout 20 --ws-max-size 1024。检查 nginx -t 后重新加载，用已登录浏览器确认 /api/ws 返回 101，空闲超过 120 秒后仍可收取事件。正式公网服务使用 HTTPS/WSS 并设置 COOKIE_SECURE=1；现有 HTTP 测试部署传输未加密。
