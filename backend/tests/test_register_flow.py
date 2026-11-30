"""QA 验收：注册与校园认证合并流程（register_request / register_confirm）。

覆盖核心链路、校园邮箱校验、防重放、防爆破、邮箱绑定、并发建号与状态语义。
"""

from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.db import connect
import app.routers.account as account_mod
import app.emailing as emailing


CAMPUS_EMAIL = "yan.qa@mails.tsinghua.edu.cn"
CAMPUS_EMAIL_B = "yan.other@tsinghua.edu.cn"
NON_CAMPUS_EMAIL = "yan.qa@example.com"
PASSWORD = "Qa-pass-2026"
NAME = "严过关"


@pytest.fixture
def reg_client(tmp_path, monkeypatch):
    """全新临时库（无种子账号）+ 开发态直通（返回 dev_code）。"""
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "reg.sqlite3"))
    # SMTP_ENABLED 在 import 时被绑定，须同时覆盖两个模块的模块级常量，
    # 确保 register_request 返回 dev_code 且 send_code 不真正发信。
    monkeypatch.setattr(account_mod, "SMTP_ENABLED", False)
    monkeypatch.setattr(emailing, "SMTP_ENABLED", False)
    with TestClient(app) as client:
        yield client


def request_code(client, email=CAMPUS_EMAIL):
    return client.post(
        "/api/auth/register/request",
        json={"email": email, "password": PASSWORD, "name": NAME},
    )


def confirm(client, email, code, password=PASSWORD, name=NAME):
    return client.post(
        "/api/auth/register/confirm",
        json={"email": email, "password": password, "name": name, "code": code},
    )


def wrong_code(code):
    """返回一个与给定 code 不同的 6 位数字码。"""
    return f"{(int(code) + 1) % 1_000_000:06d}"


def user_count():
    with connect() as db:
        return db.execute("SELECT count(*) FROM users").fetchone()[0]


def code_attempts(email=CAMPUS_EMAIL):
    with connect() as db:
        row = db.execute(
            "SELECT attempts, consumed FROM email_codes WHERE email=? AND purpose='register' ORDER BY id DESC LIMIT 1",
            (email,),
        ).fetchone()
        return (row["attempts"], row["consumed"]) if row else None


# ---------------------------------------------------------------------------
# 核心流程
# ---------------------------------------------------------------------------


def test_full_flow_request_confirm_login_verified(reg_client):
    # 1. 发码：200 + dev_code，且此时不建号
    resp = request_code(reg_client)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["ok"] is True
    assert "dev_code" in body and len(body["dev_code"]) == 6
    assert user_count() == 0  # 发码不建号

    # 2. 输正确码：201，verified=true，自动登录
    confirmed = confirm(reg_client, CAMPUS_EMAIL, body["dev_code"])
    assert confirmed.status_code == 201, confirmed.text
    user = confirmed.json()
    assert user["email"] == CAMPUS_EMAIL
    assert user["verified"] == 1  # own_user 原样返回整数列，语义即 verified=1
    assert user["name"] == NAME
    assert "password_hash" not in confirmed.text
    assert user_count() == 1

    # 3. 该账号能登录（登录接口无"未认证"分支）
    login = reg_client.post(
        "/api/auth/login",
        json={"email": CAMPUS_EMAIL, "password": PASSWORD},
    )
    assert login.status_code == 200, login.text
    assert login.json()["verified"] == 1


def test_non_campus_email_request_422(reg_client):
    resp = request_code(reg_client, NON_CAMPUS_EMAIL)
    assert resp.status_code == 422
    assert user_count() == 0


def test_already_registered_email_409(reg_client):
    code = request_code(reg_client).json()["dev_code"]
    assert confirm(reg_client, CAMPUS_EMAIL, code).status_code == 201
    # 已注册邮箱再次发码 → 409
    assert request_code(reg_client).status_code == 409


def test_duplicate_request_within_cooldown_429(reg_client):
    assert request_code(reg_client).status_code == 200
    assert request_code(reg_client).status_code == 429
    # 未产生第二条未消费验证码
    with connect() as db:
        rows = db.execute(
            "SELECT count(*) FROM email_codes WHERE email=? AND purpose='register' AND consumed=0",
            (CAMPUS_EMAIL,),
        ).fetchone()[0]
    assert rows == 1


def test_wrong_code_400_and_attempts_increment(reg_client):
    code = request_code(reg_client).json()["dev_code"]
    assert confirm(reg_client, CAMPUS_EMAIL, wrong_code(code)).status_code == 400
    attempts, consumed = code_attempts()
    assert attempts == 1 and consumed == 0


def test_five_wrong_codes_then_sixth_429(reg_client):
    code = request_code(reg_client).json()["dev_code"]
    wrong = wrong_code(code)
    for i in range(5):
        resp = confirm(reg_client, CAMPUS_EMAIL, wrong)
        assert resp.status_code == 400, f"第 {i+1} 次应为 400: {resp.text}"
    # 第 6 次（attempts 已达 5）应 429，即使这次给的是正确码也锁定
    assert confirm(reg_client, CAMPUS_EMAIL, code).status_code == 429
    assert code_attempts()[0] == 5


def test_consumed_code_reuse_410(reg_client):
    code = request_code(reg_client).json()["dev_code"]
    assert confirm(reg_client, CAMPUS_EMAIL, code).status_code == 201
    # 验证码已消费，复用应 410
    resp = confirm(reg_client, CAMPUS_EMAIL, code)
    assert resp.status_code == 410
    assert user_count() == 1


def test_code_bound_to_email_cannot_confirm_other_email(reg_client):
    code = request_code(reg_client, CAMPUS_EMAIL).json()["dev_code"]
    # B 邮箱没有验证码 → 410
    assert confirm(reg_client, CAMPUS_EMAIL_B, code).status_code == 410
    # B 邮箱自己发码后，用 A 的码确认 B → 400（码与邮箱绑定，不匹配）
    code_b = request_code(reg_client, CAMPUS_EMAIL_B).json()["dev_code"]
    assert confirm(reg_client, CAMPUS_EMAIL_B, code).status_code == 400
    # A 的码仍可用（未被消费）
    assert confirm(reg_client, CAMPUS_EMAIL, code).status_code == 201
    # B 邮箱仍未被建号
    with connect() as db:
        assert db.execute("SELECT 1 FROM users WHERE email=?", (CAMPUS_EMAIL_B,)).fetchone() is None


# ---------------------------------------------------------------------------
# 状态语义
# ---------------------------------------------------------------------------


def test_no_account_exists_before_confirm(reg_client):
    assert user_count() == 0
    request_code(reg_client)
    assert user_count() == 0


def test_guest_can_browse_but_not_write(reg_client):
    assert reg_client.get("/api/posts").status_code == 200
    assert reg_client.post("/api/posts", json={}).status_code == 401
    assert reg_client.get("/api/auth/me").status_code == 401


def test_register_confirm_rejects_non_campus_email(reg_client):
    code = request_code(reg_client).json()["dev_code"]
    assert confirm(reg_client, NON_CAMPUS_EMAIL, code).status_code == 422


def test_short_password_rejected_422(reg_client):
    resp = request_code(reg_client)
    assert resp.status_code == 200
    resp = confirm(reg_client, CAMPUS_EMAIL, resp.json()["dev_code"], password="short")
    assert resp.status_code == 422


def test_code_with_non_digits_rejected_422(reg_client):
    request_code(reg_client)
    resp = confirm(reg_client, CAMPUS_EMAIL, "12ab56")
    assert resp.status_code == 422


# ---------------------------------------------------------------------------
# 并发：同邮箱同码并发确认，只允许一个建号成功
# ---------------------------------------------------------------------------


def test_concurrent_confirm_only_creates_one_account(reg_client):
    code = request_code(reg_client).json()["dev_code"]

    def do_confirm(_):
        with TestClient(app) as other:
            return confirm(other, CAMPUS_EMAIL, code).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(do_confirm, range(2)))
    assert 201 in statuses
    # 第二个请求要么 410（码已消费）要么 409（邮箱已注册）
    assert any(s in (409, 410) for s in statuses)
    assert user_count() == 1
