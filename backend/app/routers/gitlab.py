"""GitLab OAuth 登录：授权发起、回调处理与账号关联。

与邮箱验证码登录并行：登录页点击「使用 GitLab 账号登录」→ 后端 302 到 GitLab
授权页 → 授权后 GitLab 302 回同源回调 → 换 token、拉用户信息、按邮箱关联账号、
建会话，最终 302 回前端 ``#/auth``。所有回调失败均以 ``gitlab_error`` 参数回传
前端（浏览器顶层跳转无法展示 JSON 错误）。
"""

import hmac
import os
import sqlite3
import threading
import time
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
STATE_COOKIE_MAX_AGE = 1800  # 30 分钟，state 一次性校验的窗口期

# GitLab OAuth 自动建号时的固定初始密码。用户首次登录后前端会提示该密码，
# 并引导其尽快到账号设置中修改；它同时保证用户可用「邮箱 + 密码」登录、
# 修改密码（change_password 需要 current_password）以及主动注销账号。
DEFAULT_GITLAB_PASSWORD = "TsingMate123"

# 已处理授权码的内存标记（本项目单进程 uvicorn，内存标记足够）：code → 认领状态。
# 授权码本身时效极短，标记保留 10 分钟即可覆盖浏览器重复回调的窗口，过期自动
# 清理，避免长期运行内存无限增长。
_consumed_codes: dict[str, "_ConsumedCode"] = {}
_consumed_codes_lock = threading.Lock()
_CODE_TTL_SECONDS = 600.0
# 重复回调等待首次回调完成的最长时间；首次回调最多做两次 10s 超时的外部请求。
_WAIT_TIMEOUT_SECONDS = 30.0


class _ConsumedCode:
    """单个授权码的认领状态，供并发重复回调安全等待首次回调的结果。

    ``done`` 在首次回调结束时（无论成功还是失败）置位；``user_id`` / ``error`` /
    ``is_new`` 记录最终结果，供重复回调恢复会话、回传一致的错误提示，或回传
    「新建账号」标记。
    """

    __slots__ = ("claimed_at", "done", "user_id", "error", "is_new")

    def __init__(self, claimed_at: float) -> None:
        self.claimed_at = claimed_at
        self.done = threading.Event()
        self.user_id: int | None = None
        self.error: str | None = None
        self.is_new: bool = False

    def finish(self, user_id: int | None, error: str | None, is_new: bool = False) -> None:
        """记录首次回调的最终结果并唤醒所有等待中的重复回调。"""
        self.user_id = user_id
        self.error = error
        self.is_new = is_new
        self.done.set()


def _prune_consumed_codes(now_monotonic: float) -> None:
    """清理过期的 code 标记；调用方需已持有 ``_consumed_codes_lock``。"""
    expired = [
        code
        for code, state in _consumed_codes.items()
        if now_monotonic - state.claimed_at > _CODE_TTL_SECONDS
    ]
    for code in expired:
        del _consumed_codes[code]


def _claim_code(code: str) -> tuple[bool, "_ConsumedCode"]:
    """原子地认领一个授权码。

    返回 ``(is_first, state)``：
    - ``is_first=True``：本次为首次处理该 code，调用方必须完成整个流程并以
      ``state.finish(...)`` 收尾；
    - ``is_first=False``：该 code 已被认领（重复回调），调用方应等待
      ``state.done`` 后依据 ``state`` 记录的结果恢复登录态。
    """
    with _consumed_codes_lock:
        now = time.monotonic()
        _prune_consumed_codes(now)
        state = _consumed_codes.get(code)
        if state is not None:
            return False, state
        state = _ConsumedCode(now)
        _consumed_codes[code] = state
        return True, state


def _release_code(code: str) -> None:
    """释放授权码认领（仅在 code 尚未被消耗的失败时调用，允许用户重试）。"""
    with _consumed_codes_lock:
        _consumed_codes.pop(code, None)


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


def _success_redirect(db, user, is_new: bool = False) -> RedirectResponse:
    """种会话并 302 回前端成功页（首次成功与重复回调共用）。

    ``is_new=True`` 时在跳转地址追加 ``created=1``，前端据此提示用户初始
    密码是 ``DEFAULT_GITLAB_PASSWORD``，并引导其尽快修改。
    """
    query = "gitlab=1&created=1" if is_new else "gitlab=1"
    redirect = RedirectResponse(_frontend(f"auth?{query}"), status_code=302)
    redirect.delete_cookie(STATE_COOKIE, path="/api/auth/gitlab")
    start_session(db, redirect, user)
    return redirect


def _success_redirect_for_user(db, user_id: int, is_new: bool = False) -> RedirectResponse:
    """按 ``user_id`` 查库、校验未注销并种会话，返回成功跳转。"""
    user = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    if user is None or user["deleted_at"]:
        return _error_redirect("该邮箱对应的账号已注销，无法登录")
    return _success_redirect(db, user, is_new)


def _restore_duplicate(db, claimed: "_ConsumedCode") -> RedirectResponse:
    """重复回调：等待首次回调完成，按其结果恢复会话或回传一致错误。

    首次回调成功时，已把 ``user_id`` 记入 ``claimed``；这里重新查库并种一个新
    会话，使「手动点击 GitLab 过渡页链接」触发的第二次跳转同样携带
    ``campus_session``，避免浏览器以无 session 的第二次响应为最终状态导致登录态
    丢失。首次回调失败时，回传与首次一致的错误，避免把已消耗的 code 再换一次
    而误报为「授权失败」。
    """
    if not claimed.done.wait(_WAIT_TIMEOUT_SECONDS):
        return _error_redirect("登录请求处理中，请稍后重试")

    if claimed.user_id is None:
        return _error_redirect(claimed.error or "GitLab 授权失败，请重试")

    return _success_redirect_for_user(db, claimed.user_id, claimed.is_new)


def _link_or_create(db, email: str, username: str) -> tuple[object | None, bool]:
    """按邮箱关联账号：已存在且未注销则直接返回，否则自动建号。

    并发下「查无 → 插入」可能撞上 ``users.email`` 唯一索引；捕获
    ``sqlite3.IntegrityError`` 后重查，返回并发赢家（与注册确认同模式）。

    返回 ``(user, is_new)``：
    - ``user`` 为账号行（sqlite3.Row），``None`` 表示邮箱对应账号已注销，应拒绝登录；
    - ``is_new=True`` 表示本次回调新建了账号，前端据此提示初始密码。
    """
    user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if user:
        return (None, False) if user["deleted_at"] else (user, False)

    # name 无唯一约束，允许重名；GitLab username 截断 40，空则回退邮箱本地部分。
    name = (username or "").strip()[:40] or email.split("@", 1)[0][:40]
    try:
        user_id = db.execute(
            "INSERT INTO users(email,password_hash,name,verified) VALUES(?,?,?,1)",
            (email, hash_password(DEFAULT_GITLAB_PASSWORD), name),
        ).lastrowid
    except sqlite3.IntegrityError:
        user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        return (None, False) if (not user or user["deleted_at"]) else (user, False)
    return db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone(), True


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
    """处理 GitLab 授权回调：幂等认领 code、校验 state、换 token、关联账号并登录。

    浏览器可能对同一回调发起两次请求（GitLab 过渡页的手动跳转 + 自动跳转），
    而授权码是一次性的。这里在入口原子认领 code：
    - 首次回调完整执行「校验 state → 换 token → 关联账号 → 种会话」，并把最终
      结果（``user_id`` 或错误信息）记入认领状态；
    - 重复回调等待首次回调结束，按其结果重新种会话（成功）或回传一致错误
      （失败），从而保证「最终被浏览器采纳的那次跳转」也携带 campus_session。
    """
    if not code:
        return _error_redirect("GitLab 授权失败，请重试")

    is_first, claimed = _claim_code(code)
    if not is_first:
        return _restore_duplicate(db, claimed)

    user_id: int | None = None
    error: str | None = None
    is_new = False  # 本次回调是否新建了账号（决定前端是否提示初始密码）
    consumed = False  # 是否已成功用 code 换到 access_token（即 code 已被消耗）
    try:
        expected = request.cookies.get(STATE_COOKIE, "")
        if not expected or not state or not hmac.compare_digest(expected, state):
            error = "登录已超时或页面已过期，请重新点击登录"
        else:
            try:
                access_token = gitlab.client.exchange_code(code)
            except Exception:
                error = "GitLab 授权失败，请重试"
            else:
                consumed = True
                try:
                    profile = gitlab.client.fetch_user(access_token)
                except Exception:
                    error = "GitLab 授权失败，请重试"
                else:
                    email = (profile.get("email") or "").strip().lower()
                    if not email:
                        error = "无法获取 GitLab 账号邮箱，请确认已在 GitLab 公开邮箱"
                    elif not is_campus_email(email):
                        error = "GitLab 账号邮箱不在校园域名白名单内，无法登录"
                    else:
                        user, is_new = _link_or_create(db, email, profile.get("username") or "")
                        if user is None:
                            error = "该邮箱对应的账号已注销，无法登录"
                        else:
                            user_id = user["id"]
    finally:
        # 先记录结果唤醒等待中的重复回调，再决定是否释放认领。
        claimed.finish(user_id, error, is_new)
        # 只有 code 尚未被消耗的失败（state 不匹配 / 换 token 失败）才释放认领，
        # 允许用户用同一 code 重试；code 已消耗后的失败保留标记与错误，重复回调
        # 会回传同一错误，而不是把已消耗的 code 再换一次而误报「授权失败」。
        if not consumed:
            _release_code(code)

    if user_id is not None:
        return _success_redirect_for_user(db, user_id, is_new)
    return _error_redirect(error or "GitLab 授权失败，请重试")
