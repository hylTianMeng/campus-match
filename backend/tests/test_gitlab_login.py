"""GitLab OAuth 登录单测：用 mock 模拟 GitLab API，验证账号关联与会话建立。

覆盖决策表 D1~D11 的核心分支：正常建号、正常关联、已注销拒绝、域名外拒绝、
邮箱缺失拒绝、封禁可登录、state 不匹配拒绝、换 token 失败拒绝、并发建号兜底，
以及 name 截断 / 空 username 回退 / 允许重名。
"""

import sqlite3
from unittest.mock import Mock
from urllib.parse import parse_qs, unquote, urlparse

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.db import connect
from app import gitlab
import app.routers.gitlab as gitlab_router


CAMPUS_EMAIL = "kou.qa@mails.tsinghua.edu.cn"
FRONTEND_ORIGIN = "http://localhost:5173"


@pytest.fixture
def gitlab_client(tmp_path, monkeypatch):
    """全新临时库 + 固定的前端地址与 GitLab OAuth 配置（无种子账号）。"""
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "gitlab.sqlite3"))
    monkeypatch.setenv("FRONTEND_ORIGIN", FRONTEND_ORIGIN)
    monkeypatch.setattr(gitlab.client, "client_id", "test-client-id")
    monkeypatch.setattr(gitlab.client, "client_secret", "test-client-secret")
    monkeypatch.setattr(
        gitlab.client, "redirect_uri", f"{FRONTEND_ORIGIN}/api/auth/gitlab/callback"
    )
    with TestClient(app) as client:
        yield client


def begin(client) -> str:
    """发起登录并返回 Location 中的 state（同时已在 Cookie 中种下 state）。"""
    resp = client.get("/api/auth/gitlab/login", follow_redirects=False)
    assert resp.status_code == 302, resp.text
    return parse_qs(urlparse(resp.headers["location"]).query)["state"][0]


def set_user(monkeypatch, email=CAMPUS_EMAIL, username="kou"):
    """mock 掉外部网络：换 token 与拉用户均返回固定结果。"""
    monkeypatch.setattr(gitlab.client, "exchange_code", lambda code: "access-token")
    monkeypatch.setattr(
        gitlab.client, "fetch_user", lambda token: {"username": username, "email": email}
    )


def callback(client, state, code="auth-code"):
    return client.get(
        "/api/auth/gitlab/callback",
        params={"code": code, "state": state},
        follow_redirects=False,
    )


def location(resp) -> str:
    return resp.headers["location"]


# ---------------------------------------------------------------------------
# T02 验收：发起登录 302 到正确的 GitLab 授权 URL
# ---------------------------------------------------------------------------


def test_login_redirects_to_gitlab_authorize(gitlab_client):
    resp = gitlab_client.get("/api/auth/gitlab/login", follow_redirects=False)
    assert resp.status_code == 302
    url = urlparse(location(resp))
    assert url.scheme == "https"
    assert url.netloc == "gitlab.tsinghua.edu.cn"
    assert url.path == "/oauth/authorize"
    qs = parse_qs(url.query)
    assert qs["client_id"] == ["test-client-id"]
    assert qs["redirect_uri"] == [f"{FRONTEND_ORIGIN}/api/auth/gitlab/callback"]
    assert qs["scope"] == ["read_user"]
    assert qs["response_type"] == ["code"]
    assert len(qs["state"][0]) > 20
    # state 已种为 HttpOnly Cookie，供回调校验。
    assert gitlab_client.cookies.get("gitlab_oauth_state") is not None


# ---------------------------------------------------------------------------
# 决策表核心分支
# ---------------------------------------------------------------------------


def test_d1_new_email_creates_account_and_session(gitlab_client, monkeypatch):
    state = begin(gitlab_client)
    set_user(monkeypatch)
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert location(resp) == f"{FRONTEND_ORIGIN}/#/auth?gitlab=1"
    # 会话已建立，state Cookie 已删除。
    assert gitlab_client.cookies.get("campus_session") is not None
    assert gitlab_client.cookies.get("gitlab_oauth_state") is None
    with connect() as db:
        row = db.execute("SELECT * FROM users WHERE email=?", (CAMPUS_EMAIL,)).fetchone()
    assert row is not None
    assert row["verified"] == 1
    assert row["name"] == "kou"
    # 密码为随机占位（salt:digest 格式），邮箱密码登录不可用。
    assert ":" in row["password_hash"]
    # /auth/me 可正常带 Cookie 返回登录态。
    assert gitlab_client.get("/api/auth/me").json()["email"] == CAMPUS_EMAIL


def test_d2_existing_email_logs_in_directly(gitlab_client, monkeypatch):
    with connect() as db:
        db.execute(
            "INSERT INTO users(email,password_hash,name,verified) VALUES(?,?,?,1)",
            (CAMPUS_EMAIL, "salt:digest", "老用户"),
        )
        db.commit()
    state = begin(gitlab_client)
    set_user(monkeypatch, username="新昵称")
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert location(resp) == f"{FRONTEND_ORIGIN}/#/auth?gitlab=1"
    with connect() as db:
        rows = db.execute("SELECT * FROM users WHERE email=?", (CAMPUS_EMAIL,)).fetchall()
    assert len(rows) == 1
    # 直接登录：不覆盖原昵称，也不改动原密码。
    assert rows[0]["name"] == "老用户"
    assert rows[0]["password_hash"] == "salt:digest"
    assert gitlab_client.cookies.get("campus_session") is not None


def test_d3_deleted_account_rejected(gitlab_client, monkeypatch):
    with connect() as db:
        db.execute(
            "INSERT INTO users(email,password_hash,name,verified,deleted_at) "
            "VALUES(?,?,?,1,?)",
            (CAMPUS_EMAIL, "salt:digest", "已注销", "2026-01-01T00:00:00+00:00"),
        )
        db.commit()
    state = begin(gitlab_client)
    set_user(monkeypatch)
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert "gitlab_error" in location(resp)
    assert "已注销" in unquote(location(resp))
    assert gitlab_client.cookies.get("campus_session") is None


def test_d4_banned_account_can_login(gitlab_client, monkeypatch):
    with connect() as db:
        db.execute(
            "INSERT INTO users(email,password_hash,name,verified,banned) VALUES(?,?,?,1,1)",
            (CAMPUS_EMAIL, "salt:digest", "封禁用户"),
        )
        db.commit()
    state = begin(gitlab_client)
    set_user(monkeypatch)
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert location(resp) == f"{FRONTEND_ORIGIN}/#/auth?gitlab=1"
    assert gitlab_client.cookies.get("campus_session") is not None


def test_d5_non_campus_email_rejected(gitlab_client, monkeypatch):
    state = begin(gitlab_client)
    set_user(monkeypatch, email="kou@example.com")
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert "gitlab_error" in location(resp)
    assert "白名单" in unquote(location(resp))
    assert gitlab_client.cookies.get("campus_session") is None
    with connect() as db:
        assert db.execute("SELECT 1 FROM users WHERE email='kou@example.com'").fetchone() is None


def test_d6_missing_email_rejected(gitlab_client, monkeypatch):
    state = begin(gitlab_client)
    set_user(monkeypatch, email="")
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert "无法获取" in unquote(location(resp))
    assert gitlab_client.cookies.get("campus_session") is None


def test_d9_state_mismatch_rejected(gitlab_client, monkeypatch):
    exchange = Mock(return_value="access-token")
    fetch = Mock(return_value={"username": "kou", "email": CAMPUS_EMAIL})
    monkeypatch.setattr(gitlab.client, "exchange_code", exchange)
    monkeypatch.setattr(gitlab.client, "fetch_user", fetch)
    begin(gitlab_client)
    resp = callback(gitlab_client, "wrong-state")
    assert resp.status_code == 302
    assert "登录状态校验失败" in unquote(location(resp))
    exchange.assert_not_called()
    fetch.assert_not_called()
    assert gitlab_client.cookies.get("campus_session") is None


def test_d10_exchange_failure_rejected(gitlab_client, monkeypatch):
    state = begin(gitlab_client)

    def boom(code):
        raise RuntimeError("upstream down")

    monkeypatch.setattr(gitlab.client, "exchange_code", boom)
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert "GitLab 授权失败" in unquote(location(resp))
    assert gitlab_client.cookies.get("campus_session") is None


def test_d11_link_or_create_requeries_after_integrity_error():
    """并发建号撞唯一索引：捕获 IntegrityError 后重查，返回并发赢家。"""
    existing = {"id": 7, "email": CAMPUS_EMAIL, "deleted_at": None}
    calls = {"select": 0}

    class Cursor:
        def __init__(self, row):
            self.row = row

        def fetchone(self):
            return self.row

    class FakeDb:
        def execute(self, sql, params=()):
            if sql.startswith("SELECT * FROM users WHERE email=?"):
                calls["select"] += 1
                return Cursor(None if calls["select"] == 1 else existing)
            if sql.startswith("INSERT INTO users"):
                raise sqlite3.IntegrityError("UNIQUE constraint failed: users.email")
            raise AssertionError(f"unexpected sql: {sql}")

    assert gitlab_router._link_or_create(FakeDb(), CAMPUS_EMAIL, "kou") is existing


# ---------------------------------------------------------------------------
# 建号字段映射：name 截断 / 空 username 回退 / 允许重名
# ---------------------------------------------------------------------------


def test_long_username_truncated_to_40(gitlab_client, monkeypatch):
    state = begin(gitlab_client)
    set_user(monkeypatch, username="x" * 50)
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert location(resp) == f"{FRONTEND_ORIGIN}/#/auth?gitlab=1"
    with connect() as db:
        row = db.execute("SELECT name FROM users WHERE email=?", (CAMPUS_EMAIL,)).fetchone()
    assert row["name"] == "x" * 40


def test_empty_username_falls_back_to_email_local(gitlab_client, monkeypatch):
    state = begin(gitlab_client)
    set_user(monkeypatch, username="")
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    with connect() as db:
        row = db.execute("SELECT name FROM users WHERE email=?", (CAMPUS_EMAIL,)).fetchone()
    assert row["name"] == "kou.qa"


def test_duplicate_name_allowed(gitlab_client, monkeypatch):
    with connect() as db:
        db.execute(
            "INSERT INTO users(email,password_hash,name,verified) VALUES(?,?,?,1)",
            ("other@mails.tsinghua.edu.cn", "salt:digest", "同名"),
        )
        db.commit()
    state = begin(gitlab_client)
    set_user(monkeypatch, username="同名")
    resp = callback(gitlab_client, state)
    assert resp.status_code == 302
    assert location(resp) == f"{FRONTEND_ORIGIN}/#/auth?gitlab=1"
    with connect() as db:
        count = db.execute("SELECT count(*) FROM users WHERE name='同名'").fetchone()[0]
    assert count == 2
