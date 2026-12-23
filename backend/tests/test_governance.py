"""Integration coverage for private data, moderation, retries, and legacy databases."""

import base64
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from fastapi.testclient import TestClient
from app.main import app
from app.db import connect, init_db, now, notify
from conftest import login
from test_api import new_post, apply


def send(client, peer_id, text="hello", key="request-1"):
    response = client.post(
        f"/api/messages/{peer_id}", json={"body": text, "client_id": key}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_personal_deletion_hiding_and_idempotent_send(client):
    login(client, "chen")
    message_id = send(client, 1)
    assert send(client, 1) == message_id
    assert (
        client.post(
            "/api/messages/1", json={"body": "changed", "client_id": "request-1"}
        ).status_code
        == 409
    )
    login(client, "lin")
    assert client.get("/api/unread").json()["messages"] == 1
    assert client.delete(f"/api/messages/{message_id}").status_code == 200
    assert client.get("/api/messages/2").json() == []
    assert client.get("/api/unread").json()["messages"] == 0
    login(client, "chen")
    assert client.get("/api/messages/1").json()[0]["body"] == "hello"
    send(client, 1, "next", "request-2")
    login(client, "lin")
    assert client.post("/api/conversations/2/hide", json={}).status_code == 200
    assert client.get("/api/conversations").json() == []
    assert client.get("/api/unread").json()["messages"] == 0
    login(client, "chen")
    assert client.get("/api/conversations").json()
    send(client, 1, "new after hide", "request-3")
    login(client, "lin")
    assert (
        client.get("/api/conversations").json()[0]["last"]["body"] == "new after hide"
    )
    assert client.get("/api/unread").json()["messages"] == 1
    login(client, "shen")
    assert client.delete(f"/api/messages/{message_id}").status_code == 404
    assert client.get("/api/messages/2").json() == []


def test_block_direction_cascades_multiple_posts_and_preserves_acceptance(client):
    login(client, "chen")
    first, second = new_post(client, (2,)), new_post(client, (2,))
    login(client, "shen")
    app_a, app_b = apply(client, first), apply(client, second)
    login(client, "chen")
    assert (
        client.post(
            f"/api/applications/{app_a}/decision", json={"action": "accept"}
        ).status_code
        == 200
    )
    assert client.put("/api/blocks/3", json={}).status_code == 200
    assert client.put("/api/blocks/3", json={}).status_code == 200
    apps = {
        r["id"]: r for r in client.get(f"/api/posts/{second['id']}/applications").json()
    }
    assert apps[app_b]["status"] == "rejected"
    assert client.get("/api/blocks").json()[0]["id"] == 3
    assert client.post("/api/messages/3", json={"body": "blocked outgoing"}).status_code == 403
    assert client.get("/api/conversations/3").json()["can_message"] is False
    login(client, "shen")
    assert client.post("/api/messages/2", json={"body": "blocked"}).status_code == 403
    assert (
        client.post(
            f"/api/posts/{second['id']}/applications",
            json={"role_id": second["roles"][0]["id"]},
        ).status_code
        == 403
    )
    mine = {a["id"]: a for a in client.get("/api/me/applications").json()}
    assert mine[app_a]["status"] == "accepted"
    assert mine[app_b]["status"] == "rejected"
    login(client, "chen")
    client.delete("/api/blocks/3")
    login(client, "shen")
    send(client, 2, "allowed again")
    assert apply(client, second) != app_b
    assert (
        len(
            [
                n
                for n in client.get("/api/notices").json()
                if n["body"] == "当前申请无法继续，已结束审核。"
            ]
        )
        == 1
    )


def test_reports_sanitize_notifications_and_preserve_retry_state(client):
    login(client, "chen")
    post = new_post(client)
    login(client, "shen")
    body = {
        "target_type": "post",
        "target_id": post["id"],
        "reason": "private-reporter-evidence",
    }
    report = client.post("/api/reports", json=body).json()
    assert client.post("/api/reports", json=body).json()["id"] == report["id"]
    assert client.get("/api/admin/reports").status_code == 403
    assert client.get("/api/posts/" + str(post["id"])).status_code == 200
    login(client)
    decision = {"action": "take-down", "reason": "private-reporter-evidence"}
    assert (
        client.post(
            f"/api/admin/reports/{report['id']}/resolve", json=decision
        ).status_code
        == 200
    )
    count = len(client.get("/api/admin/actions").json())
    assert (
        client.post(
            f"/api/admin/reports/{report['id']}/resolve", json=decision
        ).status_code
        == 200
    )
    assert len(client.get("/api/admin/actions").json()) == count
    login(client, "chen")
    assert "private-reporter-evidence" not in client.get("/api/notices").text
    assert client.get("/api/me/reports").json() == []
    login(client, "shen")
    assert client.get("/api/me/reports").json()[0]["status"] == "resolved"


def test_independent_restrictions_expiry_and_history(client):
    login(client, "chen")
    post = new_post(client)
    login(client, "shen")
    app_id = apply(client, post)
    client.put(f"/api/posts/{post['id']}/favorite", json={})
    login(client)
    assert (
        client.post(
            f"/api/admin/posts/{post['id']}/take-down",
            json={"reason": "internal reason"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/admin/users/2/ban", json={"reason": "account issue"}
        ).status_code
        == 200
    )
    assert (
        client.post("/api/admin/users/2/ban", json={"reason": "retry"}).status_code
        == 200
    )
    assert client.post("/api/admin/users/2/unban", json={}).status_code == 200
    login(client, "shen")
    assert client.get(f"/api/posts/{post['id']}").status_code == 404
    assert client.get("/api/me/favorites").json()[0] == {
        "id": post["id"],
        "title": "内容暂不可查看",
        "unavailable": True,
    }
    assert not client.get("/api/people/2").json()["posts"] or all(
        p.get("id") != post["id"] for p in client.get("/api/people/2").json()["posts"]
    )
    assert (
        client.post(
            f"/api/applications/{app_id}/decision", json={"action": "withdraw"}
        ).status_code
        == 409
    )
    login(client, "chen")
    assert (
        client.post(
            f"/api/applications/{app_id}/decision", json={"action": "accept"}
        ).status_code
        == 409
    )
    login(client)
    assert (
        client.post(
            f"/api/admin/posts/{post['id']}/restore", json={"reason": "restored"}
        ).status_code
        == 200
    )
    login(client, "shen")
    assert client.get(f"/api/posts/{post['id']}").status_code == 200
    login(client)
    client.post(
        f"/api/admin/posts/{post['id']}/take-down", json={"reason": "another issue"}
    )
    with connect() as db:
        db.execute(
            "UPDATE posts SET deadline=? WHERE id=?",
            (
                (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(),
                post["id"],
            ),
        )
    assert post["id"] not in {row["id"] for row in client.get("/api/admin/posts").json()}
    assert (
        client.post(
            f"/api/admin/posts/{post['id']}/restore", json={"reason": "late"}
        ).status_code
        == 409
    )
    login(client, "shen")
    assert {a["id"]: a for a in client.get("/api/me/applications").json()}[app_id][
        "status"
    ] == "expired"
    assert "internal reason" not in client.get("/api/notices").text


def test_message_report_direct_view_and_permissions(client):
    login(client, "chen")
    message_id = send(client, 3, "sensitive-private-content")
    login(client, "shen")
    report_id = client.post(
        "/api/reports",
        json={
            "target_type": "message",
            "target_id": 2,
            "subject_message_id": message_id,
            "reason": "quoted sensitive-private-content",
        },
    ).json()["id"]
    # 非管理员不能查看举报对应的私信会话
    login(client, "chen")
    assert client.get(f"/api/admin/reports/{report_id}/messages").status_code == 403
    # 管理员按举报 ID 直查会话，无需审计
    login(client)
    result = client.get(f"/api/admin/reports/{report_id}/messages").json()
    assert result["conversation"]["first_user_id"] == 2
    assert result["conversation"]["second_user_id"] == 3
    assert result["messages"][0]["body"] == "sensitive-private-content"
    assert result["messages"][0]["sender_name"] == "陈书宁"
    assert result["subject_message_id"] == message_id
    # 举报列表直接返回真实 reason，不再替换为审计占位文案
    report = next(
        r for r in client.get("/api/admin/reports").json() if r["id"] == report_id
    )
    assert report["reason"] == "quoted sensitive-private-content"


def test_message_report_view_type_validation(client):
    login(client, "chen")
    post = new_post(client)
    login(client, "shen")
    report_id = client.post(
        "/api/reports",
        json={"target_type": "post", "target_id": post["id"], "reason": "不是消息举报"},
    ).json()["id"]
    login(client)
    # 非 message 类型举报不能走私信直查接口
    assert client.get(f"/api/admin/reports/{report_id}/messages").status_code == 404
    # 不存在的举报返回 404
    assert client.get("/api/admin/reports/99999/messages").status_code == 404


def test_profile_conversation_report_requires_existing_conversation(client):
    # 主页「消息（私信）」入口：target_id 直接是对方 peer，不携带消息锚点。
    login(client, "chen")
    send(client, 3, "existing-conversation")
    login(client, "shen")
    report = client.post(
        "/api/reports",
        json={"target_type": "message", "target_id": 2, "reason": "主页会话举报"},
    )
    assert report.status_code == 201, report.text
    # 双方尚无任何消息时不可举报会话。
    assert (
        client.post(
            "/api/reports",
            json={"target_type": "message", "target_id": 4, "reason": "无会话"},
        ).status_code
        == 404
    )
    # 不能举报自己。
    assert (
        client.post(
            "/api/reports",
            json={"target_type": "message", "target_id": 3, "reason": "自己"},
        ).status_code
        == 422
    )
    # 不存在的 peer 返回 404。
    assert (
        client.post(
            "/api/reports",
            json={"target_type": "message", "target_id": 99999, "reason": "不存在"},
        ).status_code
        == 404
    )


def test_concurrent_report_resolution_and_message_retry(client):
    login(client, "chen")
    cookie = client.cookies.get("campus_session")

    def concurrent_send(_):
        with TestClient(app) as other:
            other.cookies.set("campus_session", cookie)
            return send(other, 3, "one copy", "same-key")

    with ThreadPoolExecutor(max_workers=2) as pool:
        ids = list(pool.map(concurrent_send, range(2)))
    assert len(set(ids)) == 1
    login(client, "shen")
    report_id = client.post(
        "/api/reports", json={"target_type": "message", "target_id": 2, "reason": "issue"}
    ).json()["id"]
    login(client)
    cookie = client.cookies.get("campus_session")

    def resolve(_):
        with TestClient(app) as other:
            other.cookies.set("campus_session", cookie)
            return other.post(
                f"/api/admin/reports/{report_id}/resolve",
                json={"action": "ban", "reason": "confirmed"},
            ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(resolve, range(2))) == [200, 200]
    assert len(client.get("/api/admin/actions").json()) == 1
    assert client.post("/api/admin/users/1/unban", json={}).status_code == 200
    login(client, "chen")
    assert (
        len([n for n in client.get("/api/notices").json() if n["kind"] == "moderation"])
        == 1
    )


def test_legacy_migration_and_notification_transaction(client):
    login(client)
    init_db()
    init_db()
    with connect() as db:
        db.begin_write()
        notify(
            db, 1, "once", event_key="one-event", kind="report", target_path="/reports"
        )
        notify(
            db, 1, "once", event_key="one-event", kind="report", target_path="/reports"
        )
        db.commit()
        assert (
            db.execute(
                "SELECT count(*) FROM notices WHERE event_key='one-event'"
            ).fetchone()[0]
            == 1
        )
        db.begin_write()
        notify(db, 1, "rolled back", event_key="failed")
        db.rollback()
        assert (
            db.execute("SELECT 1 FROM notices WHERE event_key='failed'").fetchone()
            is None
        )
    notice_id = client.get("/api/notices").json()[0]["id"]
    with connect() as db:
        notify(db, 1, "arrived after viewing")
    login(client, "shen")
    assert client.post("/api/notices/read-displayed", json=[notice_id]).status_code == 200
    login(client)
    assert not next(n for n in client.get("/api/notices").json() if n["id"] == notice_id)["is_read"]
    assert client.post("/api/notices/read-displayed", json=[notice_id]).status_code == 200
    notices = client.get("/api/notices").json()
    assert next(n for n in notices if n["id"] == notice_id)["is_read"]
    assert not next(n for n in notices if n["body"] == "arrived after viewing")["is_read"]
    assert client.post(f"/api/notices/{notice_id}/read", json={}).status_code == 200
    login(client, "shen")
    assert client.post(f"/api/notices/{notice_id}/read", json={}).status_code == 404


def test_real_legacy_schema_migration_preserves_records(tmp_path, monkeypatch):
    from migrations.legacy_sqlite.db import connect, init_db
    from pathlib import Path

    path = tmp_path / "legacy.sqlite3"
    monkeypatch.setenv("DATABASE_PATH", str(path))
    with sqlite3.connect(path) as db:
        db.executescript((Path(__file__).parents[1] / "migrations/legacy_sqlite/schema.sql").read_text(encoding="utf-8"))
        db.execute(
            "INSERT INTO users(id,email,password_hash,name) VALUES(1,'legacy@example.test','hash','历史用户')"
        )
        db.execute(
            "INSERT INTO users(id,email,password_hash,name) VALUES(2,'peer@example.test','hash','历史同学')"
        )
        db.execute(
            "INSERT INTO messages(sender_id,recipient_id,body,created_at) VALUES(1,2,'历史私信',?)",
            (now(),),
        )
        db.execute(
            "INSERT INTO notices(user_id,body,created_at) VALUES(1,'历史通知',?)",
            (now(),),
        )
    init_db()
    init_db()
    with connect() as db:
        assert db.execute("SELECT body FROM messages").fetchone()[0] == "历史私信"
        assert db.execute("SELECT body FROM notices").fetchone()[0] == "历史通知"
        assert "client_id" in [
            r["name"] for r in db.execute("PRAGMA table_info(messages)")
        ]
        assert "taken_down" in [
            r["name"] for r in db.execute("PRAGMA table_info(posts)")
        ]
        assert (
            db.execute(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='message_access_audits'"
            ).fetchone()[0]
            == 0
        )


def test_legacy_report_migration_rebuilds_to_conversation_and_chat(tmp_path, monkeypatch):
    from migrations.legacy_sqlite.db import connect, init_db
    from pathlib import Path

    path = tmp_path / "legacy-reports.sqlite3"
    monkeypatch.setenv("DATABASE_PATH", str(path))
    schema = (Path(__file__).parents[1] / "migrations/legacy_sqlite/schema.sql").read_text(encoding="utf-8")
    with sqlite3.connect(path) as db:
        db.executescript(schema)
        db.executescript(
            """
            CREATE TABLE reports(
                id INTEGER PRIMARY KEY,
                reporter_id INTEGER NOT NULL,
                target_type TEXT NOT NULL CHECK(target_type IN ('post','user','message','chat_message')),
                target_id INTEGER NOT NULL,
                subject_user_id INTEGER NOT NULL,
                post_id INTEGER,
                reason TEXT NOT NULL,
                target_summary TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','resolved','dismissed')),
                resolution TEXT NOT NULL DEFAULT '',
                action TEXT NOT NULL DEFAULT '',
                admin_id INTEGER,
                created_at TEXT NOT NULL,
                resolved_at TEXT
            );
            CREATE UNIQUE INDEX one_pending_report ON reports(reporter_id,target_type,target_id) WHERE status='pending';
            """
        )
        db.executemany(
            "INSERT INTO users(id,email,password_hash,name) VALUES(?,?,?,?)",
            [(2, "chen@legacy.test", "x", "旧陈"), (3, "shen@legacy.test", "x", "旧沈")],
        )
        db.execute(
            "INSERT INTO posts(id,owner_id,title,category,description,deadline,created_at,updated_at) VALUES(10,2,'旧招募','课程项目','旧描述',?,?,?)",
            (now(), now(), now()),
        )
        db.execute(
            "INSERT INTO messages(id,sender_id,recipient_id,body,created_at) VALUES(100,2,3,'旧私信',?)",
            (now(),),
        )
        db.execute(
            "INSERT INTO chat_messages(id,chat_id,sender_id,body,created_at) VALUES(200,50,2,'旧群聊消息',?)",
            (now(),),
        )
        db.executemany(
            "INSERT INTO reports(id,reporter_id,target_type,target_id,subject_user_id,post_id,reason,target_summary,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            [
                (1, 2, "user", 3, 3, None, "旧用户举报", "旧用户", "pending", now()),
                (2, 2, "post", 10, 2, 10, "旧招募举报", "旧招募", "pending", now()),
                (3, 2, "message", 100, 3, None, "旧私信举报", "旧私信", "pending", now()),
                (4, 2, "chat_message", 200, 2, 10, "旧群聊举报", "旧群聊", "pending", now()),
            ],
        )
    init_db()
    init_db()
    with connect() as db:
        cols = {row["name"] for row in db.execute("PRAGMA table_info(reports)")}
        assert "subject_message_id" in cols
        assert db.execute("SELECT count(*) FROM reports WHERE target_type='user'").fetchone()[0] == 0
        rows = {row["id"]: row for row in db.execute("SELECT * FROM reports")}
        assert set(rows) == {2, 3, 4}
        assert rows[2]["target_type"] == "post" and rows[2]["target_id"] == 10 and rows[2]["subject_message_id"] is None
        assert rows[3]["target_type"] == "message" and rows[3]["target_id"] == 3 and rows[3]["subject_message_id"] == 100
        assert rows[4]["target_type"] == "chat_message" and rows[4]["target_id"] == 50 and rows[4]["subject_message_id"] == 200


def test_message_report_direct_view_pagination(client):
    with connect() as db:
        db.executemany(
            "INSERT INTO messages(sender_id,recipient_id,body,created_at) VALUES(2,3,?,?)",
            [(f"item-{i}", now()) for i in range(205)],
        )
        target_id = db.execute(
            "SELECT min(id) FROM messages WHERE sender_id=2 AND recipient_id=3"
        ).fetchone()[0]
    login(client, "shen")
    report_id = client.post(
        "/api/reports",
        json={"target_type": "message", "target_id": 2, "subject_message_id": target_id, "reason": "pagination"},
    ).json()["id"]
    login(client)
    opened = client.get(f"/api/admin/reports/{report_id}/messages").json()
    assert len(opened["messages"]) == 200
    rest = client.get(
        f"/api/admin/reports/{report_id}/messages",
        params={"after": opened["messages"][-1]["id"]},
    ).json()
    assert len(rest["messages"]) == 5


def test_notice_failure_rolls_back_blacklist_and_can_retry(client):
    login(client, "chen")
    post = new_post(client)
    login(client, "shen")
    app_id = apply(client, post)
    login(client, "chen")
    with connect() as db:
        db.execute(
            "CREATE TRIGGER fail_notice BEFORE INSERT ON notices FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='temporary notice failure'"
        )
    with TestClient(app, raise_server_exceptions=False) as other:
        other.cookies.update(client.cookies)
        assert other.put("/api/blocks/3", json={}).status_code == 500
    assert client.get("/api/blocks").json() == []
    apps = {
        a["id"]: a for a in client.get(f"/api/posts/{post['id']}/applications").json()
    }
    assert apps[app_id]["status"] == "pending"
    with connect() as db:
        db.execute("DROP TRIGGER fail_notice")
    assert client.put("/api/blocks/3", json={}).status_code == 200
    apps = {
        a["id"]: a for a in client.get(f"/api/posts/{post['id']}/applications").json()
    }
    assert apps[app_id]["status"] == "rejected"


def test_expired_history_survives_ban_and_deleted_users_cannot_receive(client):
    login(client, "chen")
    post = new_post(client)
    login(client, "shen")
    client.put(f"/api/posts/{post['id']}/favorite", json={})
    with connect() as db:
        db.execute(
            "UPDATE posts SET deadline=? WHERE id=?",
            (
                (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(),
                post["id"],
            ),
        )
    client.get("/api/posts")
    login(client)
    client.post("/api/admin/users/2/ban", json={"reason": "test"})
    login(client, "shen")
    assert client.get(f"/api/posts/{post['id']}").status_code == 200
    assert client.get("/api/me/favorites").json()[0]["title"] == post["title"]
    login(client, "chen")
    client.post("/api/auth/delete", json={"password": "test-password"})
    login(client, "shen")
    assert (
        client.post("/api/messages/2", json={"body": "unavailable"}).status_code == 404
    )
    assert client.get("/api/conversations/2").json()["can_message"] is False
    assert client.get("/api/me/favorites").json()[0]["unavailable"] is True


def test_stale_identity_is_rechecked_after_moderation(client):
    from app.auth import current_user

    login(client, "chen")
    with connect() as db:
        stale = db.execute("SELECT * FROM users WHERE id=2").fetchone()
        db.execute("UPDATE users SET banned=1 WHERE id=2")
    app.dependency_overrides[current_user] = lambda: stale
    try:
        assert (
            client.post("/api/messages/3", json={"body": "must be blocked"}).status_code
            == 403
        )
        assert client.put("/api/blocks/3", json={}).status_code == 403
    finally:
        app.dependency_overrides.clear()
    login(client)
    with connect() as db:
        stale = db.execute("SELECT * FROM users WHERE id=1").fetchone()
        db.execute("UPDATE users SET is_admin=0 WHERE id=1")
    app.dependency_overrides[current_user] = lambda: stale
    try:
        assert client.get("/api/admin/reports/1/messages").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_legacy_takedown_state_migrates_to_independent_restriction(client):
    login(client, 'chen')
    post = new_post(client)
    login(client, 'shen')
    app_id = apply(client, post)
    with connect() as db:
        db.execute("UPDATE posts SET status='ended',end_reason='taken_down',taken_down=0 WHERE id=?", (post['id'],))
        db.execute("INSERT INTO admin_post_actions(admin_id,post_id,action,reason,created_at) VALUES(1,?,'takedown','历史下架',?)", (post['id'], now()))
    init_db()
    assert client.get(f"/api/posts/{post['id']}").status_code == 404
    login(client)
    state = client.get(f"/api/posts/{post['id']}").json()
    assert state['status'] == 'open' and state['taken_down'] == 1
    assert any(row['reason'] == '历史下架' for row in client.get('/api/admin/actions').json())
    assert client.post(f"/api/admin/posts/{post['id']}/restore",json={}).status_code == 200
    login(client,'shen')
    own = {a['id']:a for a in client.get('/api/me/applications').json()}
    assert own[app_id]['status'] == 'pending'
    assert client.get(f"/api/posts/{post['id']}").status_code == 200


def test_conversation_unread_counts_follow_visible_messages_and_read_cursor(client):
    login(client, "chen")
    first = send(client, 3, "first unread", "unread-1")
    second = send(client, 3, "second unread", "unread-2")
    login(client, "zhou")
    send(client, 3, "another contact", "unread-other")
    login(client, "shen")
    counts = {row["peer"]["id"]: row["unread_count"] for row in client.get("/api/conversations").json()}
    assert counts == {2: 2, 4: 1}
    assert client.get("/api/unread").json()["messages"] == sum(counts.values())
    assert client.post("/api/messages/2/read", json={"through_id": first}).status_code == 200
    counts = {row["peer"]["id"]: row["unread_count"] for row in client.get("/api/conversations").json()}
    assert counts == {2: 1, 4: 1}
    assert client.delete(f"/api/messages/{second}").status_code == 200
    counts = {row["peer"]["id"]: row["unread_count"] for row in client.get("/api/conversations").json()}
    assert counts == {2: 0, 4: 1}
    assert client.post("/api/conversations/4/hide", json={}).status_code == 200
    assert client.get("/api/unread").json()["messages"] == 0
    login(client, "zhou")
    send(client, 3, "new after hiding", "unread-reappears")
    login(client, "shen")
    counts = {row["peer"]["id"]: row["unread_count"] for row in client.get("/api/conversations").json()}
    assert counts == {2: 0, 4: 1}
    assert client.post("/api/messages/4/read", json={}).status_code == 200
    assert all(row["unread_count"] == 0 for row in client.get("/api/conversations").json())
    assert client.post("/api/messages/2/read", json={"through_id": -1}).status_code == 422


def test_private_messages_block_both_directions_and_require_all_blocks_removed(client):
    login(client, "chen")
    send(client, 3, "before block from chen")
    assert client.put("/api/blocks/3", json={}).status_code == 200
    info = client.get("/api/conversations/3").json()
    assert info["blocked_by_me"] is True
    assert info["can_message"] is False
    assert client.post("/api/messages/3", json={"body": "blocked outgoing"}).status_code == 403
    login(client, "shen")
    info = client.get("/api/conversations/2").json()
    assert info["blocked_by_me"] is False
    assert info["can_message"] is False
    assert client.post("/api/messages/2", json={"body": "blocked incoming"}).status_code == 403
    assert client.get("/api/messages/2").json()[0]["body"] == "before block from chen"
    assert client.put("/api/blocks/2", json={}).status_code == 200
    login(client, "chen")
    assert client.delete("/api/blocks/3").status_code == 200
    assert client.get("/api/conversations/3").json()["can_message"] is False
    assert client.post("/api/messages/3", json={"body": "still blocked"}).status_code == 403
    login(client, "shen")
    assert client.delete("/api/blocks/2").status_code == 200
    assert client.get("/api/conversations/2").json()["can_message"] is True
    send(client, 2, "restored from shen")
    login(client, "chen")
    assert client.get("/api/conversations/3").json()["can_message"] is True
    send(client, 3, "restored from chen", "new-request")
    assert len(client.get("/api/messages/3").json()) == 3


def test_private_message_attachment_send_retry_and_access(client):
    sender = login(client, "chen")
    recipient = login(client, "shen")
    login(client, "chen")
    recipient_url = f"/api/messages/{recipient['id']}"
    content = b"one\ntwo"
    file = {"filename": "notes.txt", "content_base64": base64.b64encode(content).decode()}
    payload = {"client_id": "attachment-request", "attachment": file}
    assert client.post(recipient_url, json={"body": " "}).status_code == 422
    assert client.post(recipient_url, json={"attachment": {**file, "filename": "invalid.pdf"}}).status_code == 422
    sent = client.post(recipient_url, json=payload)
    assert sent.status_code == 201, sent.text
    message_id = sent.json()["id"]
    assert client.post(recipient_url, json=payload).json() == sent.json()
    changed = {**file, "content_base64": base64.b64encode(b"different file").decode()}
    assert client.post(recipient_url, json={**payload, "attachment": changed}).status_code == 409
    url = f"/api/messages/{message_id}/attachment"
    assert client.get(url).content == content

    outsider = login(client, "zhou")
    assert client.get(url, params={"preview": True}).status_code == 404
    login(client, "shen")
    messages = client.get(f"/api/messages/{sender['id']}").json()
    assert [(m["body"], m["attachment_filename"]) for m in messages] == [("", "notes.txt")]
    assert client.get("/api/conversations").json()[0]["last"]["body"] == "[附件]"
    preview = client.get(url, params={"preview": True})
    assert preview.content == content
    assert preview.headers["content-type"] == "text/plain; charset=utf-8"
    assert client.delete(f"/api/messages/{message_id}").status_code == 200
    assert client.get(url).status_code == 404
    assert client.get(url, params={"preview": True}).status_code == 404
    assert client.put(f"/api/blocks/{sender['id']}", json={}).status_code == 200
    login(client, "chen")
    assert client.get(url).content == content
    assert client.post(recipient_url, json={"body": "请查收", "attachment": file}).status_code == 403
    other_url = f"/api/messages/{outsider['id']}"
    other = client.post(other_url, json={"body": "请查收", "attachment": file})
    assert other.status_code == 201
    assert client.get(other_url).json()[-1]["body"] == "请查收"

    login(client, "lin")
    assert client.get(url).status_code == 404


def test_admins_cannot_participate_in_blacklists_and_old_blocks_do_not_restrict_them(client):
    login(client)
    assert client.put("/api/blocks/2", json={}).status_code == 403
    assert client.get("/api/conversations/2").json()["can_block"] is False
    login(client, "chen")
    assert client.put("/api/blocks/1", json={}).status_code == 403
    assert client.get("/api/conversations/1").json()["can_block"] is False
    with connect() as db:
        assert db.execute("SELECT count(*) FROM blocks").fetchone()[0] == 0
    assert client.put("/api/blocks/3", json={}).status_code == 200
    login(client, "shen")
    assert client.put("/api/blocks/2", json={}).status_code == 200
    with connect() as db:
        db.execute("UPDATE users SET is_admin=1 WHERE id=3")
    info = client.get("/api/conversations/2").json()
    assert info["can_block"] is False
    assert info["blocked_by_me"] is False
    assert info["can_message"] is True
    assert client.get("/api/blocks").json() == []
    assert client.put("/api/blocks/2", json={}).status_code == 403
    send(client, 2, "admin can still contact student")
    login(client, "chen")
    info = client.get("/api/conversations/3").json()
    assert info["can_block"] is False
    assert info["blocked_by_me"] is False
    assert info["can_message"] is True
    assert client.get("/api/blocks").json() == []
    assert client.put("/api/blocks/3", json={}).status_code == 403
    send(client, 3, "student can still contact admin")


def test_admin_message_report_attachment_download(client):
    content = b"private-notes"
    login(client, "chen")
    message_id = client.post(
        "/api/messages/3",
        json={
            "body": "附件举报核查",
            "attachment": {
                "filename": "notes.txt",
                "content_base64": base64.b64encode(content).decode(),
            },
        },
    ).json()["id"]
    login(client, "shen")
    report_id = client.post(
        "/api/reports",
        json={"target_type": "message", "target_id": 2, "subject_message_id": message_id, "reason": "附件核查"},
    ).json()["id"]
    login(client)
    download = f"/api/admin/reports/{report_id}/message-attachment/{message_id}"
    assert client.get(download).content == content
    assert client.get(download, params={"preview": True}).content == content
    # 举报对应会话之外的附件不能下载
    login(client, "chen")
    other_id = client.post(
        "/api/messages/4",
        json={
            "body": "另一个会话",
            "attachment": {
                "filename": "other.txt",
                "content_base64": base64.b64encode(b"other").decode(),
            },
        },
    ).json()["id"]
    login(client)
    assert (
        client.get(f"/api/admin/reports/{report_id}/message-attachment/{other_id}").status_code
        == 404
    )


def test_admin_posts_filter_before_pagination_and_hide_inactive(client):
    login(client, 'chen')
    active = new_post(client)
    removed = new_post(client)
    ended = new_post(client)
    login(client, 'shen')
    deleted_owner = new_post(client)
    assert client.get('/api/admin/posts').status_code == 403
    login(client)
    assert client.post(f"/api/admin/posts/{removed['id']}/take-down", json={'reason': '测试下架'}).status_code == 200
    with connect() as db:
        db.execute("UPDATE posts SET status='ended' WHERE id=?", (ended['id'],))
        db.execute("UPDATE users SET deleted_at=? WHERE id=?", (now(), deleted_owner['owner_id']))
    query = {'q': '集成测试招募'}
    rows = client.get('/api/admin/posts', params=query).json()
    assert [row['id'] for row in rows] == [removed['id'], active['id']]
    for state, expected in [('0', active['id']), ('1', removed['id'])]:
        response = client.get('/api/admin/posts', params={**query, 'taken_down': state, 'limit': 1})
        assert response.status_code == 200
        assert [row['id'] for row in response.json()] == [expected]
        assert client.get('/api/admin/posts', params={**query, 'taken_down': state, 'limit': 1, 'offset': 1}).json() == []
    assert client.get('/api/admin/posts', params={'q': '不存在的标题'}).json() == []
    assert client.get('/api/admin/posts', params={'taken_down': 'invalid'}).status_code == 422
