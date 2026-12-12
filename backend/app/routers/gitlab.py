"""GitLab OAuth 登录：授权发起、回调处理与账号关联。

与邮箱验证码登录并行：登录页点击「使用 GitLab 账号登录」→ 后端 302 到 GitLab
授权页 → 授权后 GitLab 302 回同源回调 → 换 token、拉用户信息、按邮箱关联账号、
建会话，最终 302 回前端 ``#/auth``。所有回调失败均以 ``gitlab_error`` 参数回传
前端（浏览器顶层跳转无法展示 JSON 错误）。
"""

import hmac
import os
import secrets
import sqlite3
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse

from .. import gitlab
from ..auth import hash_password
from ..db import write_db
from ..emailing import is_campus_email
from .auth import start_session

router = APIRouter(prefix="/api/auth/gitlab", tags=["账户"])

STATE_COOKIE = "gitlab_oauth_state"
STATE_COOKIE_MAX_AGE = 600  # 10 分钟，state 一次性校验的窗口期


def _frontend(location: str) -> str:
    """把前端 hash 路由拼接成完整同源地址（query 放在 ``#`` 之后）。

    HashRouter 下 ``useSearchParams`` 读取的正是 ``#/auth?...`` 里的 query。
    """
    origin = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173").rstrip("/")
    return f"{origin}/#/{location}"


def _error_redirect(message: str) -> RedirectResponse:
    """构造带 ``gitlab_error`` 的前端登录页重定向，并清除 state Cookie。"""
    redirect = RedirectResponse(
        _frontend(f"auth?gitlab_error={quote(message)}"), status_code=302
    )
    redirect.delete_cookie(STATE_COOKIE, path="/api/auth/gitlab")
    return redirect


def _link_or_create(db, email: str, username: str):
    """按邮箱关联账号：已存在且未注销则直接返回，否则自动建号。

    并发下「查无 → 插入」可能撞上 ``users.email`` 唯一索引；捕获
    ``sqlite3.IntegrityError`` 后重查，返回并发赢家（与注册确认同模式）。
    返回 ``None`` 表示邮箱对应账号已注销，应拒绝登录。
    """
    user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if user:
        return None if user["deleted_at"] else user

    # name 无唯一约束，允许重名；GitLab username 截断 40，空则回退邮箱本地部分。
    name = (username or "").strip()[:40] or email.split("@", 1)[0][:40]
    try:
        user_id = db.execute(
            "INSERT INTO users(email,password_hash,name,verified) VALUES(?,?,?,1)",
            (email, hash_password(secrets.token_urlsafe(32)), name),
        ).lastrowid
    except sqlite3.IntegrityError:
        user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        return None if (not user or user["deleted_at"]) else user
    return db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()


@router.get("/login")
def gitlab_login():
    """发起 GitLab OAuth：种 state Cookie 后 302 到 GitLab 授权页。"""
    if not (
        gitlab.client.client_id
        and gitlab.client.client_secret
        and gitlab.client.redirect_uri
    ):
        raise HTTPException(500, "GitLab 登录尚未配置，请联系管理员")
    state = gitlab.client.new_state()
    redirect = RedirectResponse(gitlab.client.authorize_url(state), status_code=302)
    redirect.set_cookie(
        STATE_COOKIE,
        state,
        httponly=True,
        samesite="lax",
        secure=os.getenv("COOKIE_SECURE", "0") == "1",
        max_age=STATE_COOKIE_MAX_AGE,
        path="/api/auth/gitlab",
    )
    return redirect


@router.get("/callback")
def gitlab_callback(
    request: Request,
    code: str = "",
    state: str = "",
    db=write_db,
):
    """处理 GitLab 授权回调：校验 state、换 token、拉用户、关联账号并登录。"""
    expected = request.cookies.get(STATE_COOKIE, "")
    if not expected or not state or not hmac.compare_digest(expected, state):
        return _error_redirect("登录状态校验失败，请重试")

    try:
        access_token = gitlab.client.exchange_code(code)
        profile = gitlab.client.fetch_user(access_token)
    except Exception:
        return _error_redirect("GitLab 授权失败，请重试")

    email = (profile.get("email") or "").strip().lower()
    if not email:
        return _error_redirect("无法获取 GitLab 账号邮箱，请确认已在 GitLab 公开邮箱")
    if not is_campus_email(email):
        return _error_redirect("GitLab 账号邮箱不在校园域名白名单内，无法登录")

    user = _link_or_create(db, email, profile.get("username") or "")
    if user is None:
        return _error_redirect("该邮箱对应的账号已注销，无法登录")

    redirect = RedirectResponse(_frontend("auth?gitlab=1"), status_code=302)
    redirect.delete_cookie(STATE_COOKIE, path="/api/auth/gitlab")
    start_session(db, redirect, user)
    return redirect
