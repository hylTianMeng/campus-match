from concurrent.futures import ThreadPoolExecutor
import base64
import sqlite3
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient
from app.main import app
from app.db import connect, init_db, now
from conftest import login


def new_post(client, capacities=(1, 1)):
    response = client.post(
        "/api/posts",
        json={
            "title": "集成测试招募",
            "category": "课程项目",
            "description": "协作完成真实项目",
            "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "roles": [
                {"name": "岗位" + str(i), "capacity": n}
                for i, n in enumerate(capacities)
            ],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_post_tags_can_be_published_edited_and_searched(client):
    login(client, "chen")
    post = client.post(
        "/api/posts",
        json={
            "title": "小标签招募",
            "category": "课程项目",
            "description": "一起做项目",
            "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "tags": [" 零基础友好 ", "周末活动", "零基础友好"],
            "roles": [{"name": "成员", "capacity": 1}],
        },
    )
    assert post.status_code == 201, post.text
    post_id = post.json()["id"]
    assert post.json()["tags"] == ["零基础友好", "周末活动"]
    assert "零基础友好" in client.get("/api/post-tags").json()
    assert post_id in [p["id"] for p in client.get("/api/posts", params={"tag": "零基础友好"}).json()]
    assert post_id not in [p["id"] for p in client.get("/api/posts", params={"tag": "零基础"}).json()]
    edited = client.patch(
        f"/api/posts/{post_id}",
        json={"title": "小标签招募", "description": "一起做项目", "tags": ["设计协作"]},
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["tags"] == ["设计协作"]
    assert post_id not in [p["id"] for p in client.get("/api/posts", params={"tag": "零基础友好"}).json()]
    assert post_id in [p["id"] for p in client.get("/api/posts", params={"tag": "设计协作"}).json()]


def test_post_search_sorts_before_pagination_and_filters_category(client):
    login(client, "chen")
    categories = client.get("/api/categories").json()
    created = []
    for index, tags in enumerate([["检索标记"], ["检索标记扩展"], []]):
        response = client.post("/api/posts", json={
            "title": "检索标记" if not tags else "协作招募",
            "category": categories[index % 2],
            "description": "一起完成项目",
            "tags": tags,
            "deadline": (datetime.now(timezone.utc) + timedelta(days=[1, 3, 2][index])).isoformat(),
            "roles": [{"name": "成员", "capacity": 1}],
        })
        assert response.status_code == 201, response.text
        created.append(response.json()["id"])
    for sort, indices in {
        "relevance": [2, 0, 1],
        "latest": [2, 1, 0],
        "deadline": [0, 2, 1],
    }.items():
        results = client.get("/api/posts", params={"q": "检索标记", "sort": sort}).json()
        assert [p["id"] for p in results] == [created[index] for index in indices]
        first = client.get("/api/posts", params={"q": "检索标记", "sort": sort, "limit": 1}).json()
        assert first[0]["id"] == created[indices[0]]
    second = client.get("/api/posts", params={
        "q": "检索标记", "limit": 1, "offset": 1, "include_total": True,
    }).json()
    assert second["total"] == 3
    assert [p["id"] for p in second["items"]] == [created[0]]
    beyond_end = client.get("/api/posts", params={
        "q": "检索标记", "offset": 3, "include_total": True,
    }).json()
    assert beyond_end == {"items": [], "total": 3}
    filtered = client.get("/api/posts", params={"q": "检索标记", "category": categories[1]}).json()
    assert [p["id"] for p in filtered] == [created[1]]


def test_post_search_and_suggestions_match_terms_across_fields(client):
    login(client, "chen")
    response = client.post("/api/posts", json={
        "title": "用户体验招募",
        "category": "课程项目",
        "description": "做一个日历",
        "topic_name": "软件工程实践课",
        "topic_period": "2039年春季学期",
        "tags": ["React", "前端"],
        "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
        "roles": [{"name": "交互设计", "capacity": 1}],
    })
    assert response.status_code == 201, response.text
    post = response.json()

    login(client, "lin")
    response = client.post(f"/api/admin/topics/{post['topic_id']}/aliases", json={
        "name": "软工实训", "period": "春季班",
    })
    assert response.status_code == 201, response.text

    for query in ("软件工程实践课 ＲＥＡＣＴ", "软工实训 春季班", "2039年春季学期", "交互设计 日历"):
        results = client.get("/api/posts", params={"q": query, "public_only": True}).json()
        assert [p["id"] for p in results] == [post["id"]]
        suggestions = client.get("/api/search/suggestions", params={"q": query}).json()
        assert any(s["type"] == "post" and s["id"] == post["id"] for s in suggestions)
    alias_suggestions = client.get("/api/search/suggestions", params={"q": "软工实训"}).json()
    assert any(s["type"] == "topic" and s["id"] == post["topic_id"] for s in alias_suggestions)
    for query in ("招募课程项目", "软件工程 不存在"):
        assert client.get("/api/posts", params={"q": query}).json() == []
        assert client.get("/api/search/suggestions", params={"q": query}).json() == []
    query = "x" * 81
    assert client.get("/api/posts", params={"q": query}).status_code == 422
    assert client.get("/api/search/suggestions", params={"q": query}).status_code == 422


def test_search_suggestions_and_results_match_topics_and_only_return_public_posts(client):
    login(client, "chen")
    visible = client.post("/api/posts", json={
        "title": "算法协作招募",
        "category": "课程项目",
        "description": "一起完成课程项目",
        "topic_name": "思想道德与法治",
        "topic_period": "2026年秋季学期",
        "tags": ["零基础友好"],
        "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
        "roles": [{"name": "成员", "capacity": 2}],
    })
    assert visible.status_code == 201, visible.text
    visible_id = visible.json()["id"]
    unthemed = new_post(client)

    login(client, "zhou")
    hidden = new_post(client)
    hidden_id = hidden["id"]
    privacy = client.patch(
        "/api/auth/me", json={"name": "周子涵", "public_posts": False}
    )
    assert privacy.status_code == 200, privacy.text

    login(client, "chen")
    taken_down = new_post(client)
    taken_down_id = taken_down["id"]
    login(client, "lin")
    removal = client.post(
        f"/api/admin/posts/{taken_down_id}/takedown",
        json={"reason": "搜索建议可见性测试"},
    )
    assert removal.status_code == 200, removal.text

    post_suggestions = client.get(
        "/api/search/suggestions", params={"q": "算法协作"}
    ).json()
    assert next(item["description"] for item in post_suggestions
                if item["type"] == "post" and item["id"] == visible_id) == "课程项目 · 思想道德与法治"
    unthemed_suggestions = client.get("/api/search/suggestions", params={"q": unthemed["title"]}).json()
    assert next(item["description"] for item in unthemed_suggestions
                if item["type"] == "post" and item["id"] == unthemed["id"]) == "课程项目"

    topic_suggestions = client.get(
        "/api/search/suggestions", params={"q": "思想道德与法治"}
    ).json()
    assert any(item["type"] == "topic" and item["label"] == "思想道德与法治" for item in topic_suggestions)
    assert visible_id in {
        item["id"]
        for item in client.get(
            "/api/posts",
            params={"q": "思想道德与法治", "public_only": "true"},
        ).json()
    }

    category_suggestions = client.get(
        "/api/search/suggestions", params={"q": "公益"}
    ).json()
    assert any(item["type"] == "category" and item["label"] == "公益实践" for item in category_suggestions)
    tag_suggestions = client.get(
        "/api/search/suggestions", params={"q": "零基础"}
    ).json()
    assert any(item["type"] == "tag" and item["label"] == "零基础友好" for item in tag_suggestions)

    for query, excluded_id in [("集成测试招募", hidden_id), ("集成测试招募", taken_down_id)]:
        suggestions = client.get(
            "/api/search/suggestions", params={"q": query}
        ).json()
        assert all(item.get("id") != excluded_id for item in suggestions)
        results = client.get(
            "/api/posts", params={"q": query, "public_only": "true"}
        ).json()
        assert excluded_id not in {item["id"] for item in results}
        page = client.get(
            "/api/posts", params={"q": query, "public_only": True, "include_total": True},
        ).json()
        assert [item["id"] for item in page["items"]] == [unthemed["id"]]
        assert page["total"] == 1


def test_custom_information_and_multiple_attachments(client):
    login(client, "chen")
    uploaded = []
    for name in ["资料一.txt", "资料二.txt", "原有附件.txt"]:
        response = client.post("/api/attachments", json={
            "filename": name, "content_base64": base64.b64encode(b"public information").decode(),
        })
        assert response.status_code == 201, response.text
        uploaded.append(response.json()["id"])
    items = [
        {"title": "参与说明", "type": "text", "content": "每周讨论一次"},
        {"title": "项目主页", "type": "link", "content": "https://example.com/project"},
        *[{"title": f"资料 {index}", "type": "attachment", "attachment_id": value}
          for index, value in enumerate(uploaded[:2])],
    ]
    body = {
        "title": "自定义信息招募", "description": "协作项目", "category": "课程项目",
        "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
        "roles": [{"name": "成员", "capacity": 1}],
        "extras": {"items": items}, "attachment_id": uploaded[2],
    }
    draft = client.post("/api/drafts", json={"payload": body})
    assert draft.status_code == 201
    assert client.get("/api/drafts").json()[0]["payload"]["extras"]["items"] == items
    # An uploader cannot claim another user's file.
    login(client, "lin")
    assert client.post("/api/posts", json=body).status_code == 422
    login(client, "chen")
    response = client.post("/api/posts", json=body)
    assert response.status_code == 201, response.text
    post = response.json()
    assert len(post["attachments"]) == 3
    assert post["attachment"]["id"] == uploaded[2]
    assert post["extras"]["items"][0]["title"] == "参与说明"
    for value in uploaded[:2]:
        assert client.get(f"/api/posts/{post['id']}/attachments/{value}").content == b"public information"
    other = new_post(client)
    assert client.get(f"/api/posts/{other['id']}/attachments/{uploaded[0]}").status_code == 404
    edited = {"title": body["title"], "description": body["description"], "extras": {"items": items[:3]}}
    assert client.patch(f"/api/posts/{post['id']}", json=edited).status_code == 200
    assert client.get(f"/api/posts/{post['id']}/attachments/{uploaded[1]}").status_code == 404
    assert client.get(f"/api/posts/{post['id']}/attachment").status_code == 200
    edited["extras"]["items"] = [{"title": "不安全链接", "type": "link", "content": "javascript:alert(1)"}]
    assert client.patch(f"/api/posts/{post['id']}", json=edited).status_code == 422
    edited["extras"]["items"] = [{"title": "未上传文件", "type": "attachment"}]
    assert client.patch(f"/api/posts/{post['id']}", json=edited).status_code == 422


def test_partial_post_edit_preserves_omitted_fields_and_attachments(client):
    login(client, "chen")
    upload = client.post("/api/attachments", json={
        "filename": "资料.txt", "content_base64": base64.b64encode(b"keep me").decode(),
    })
    attachment_id = upload.json()["id"]
    legacy_id = client.post("/api/attachments", json={
        "filename": "说明.txt", "content_base64": base64.b64encode(b"legacy file").decode(),
    }).json()["id"]
    post = new_post(client, (2,))
    path = f"/api/posts/{post['id']}"
    details = client.patch(path, json={
        "title": post["title"], "description": post["description"],
        "place": "图书馆", "tags": ["协作"],
        "extras": {"items": [{"title": "资料", "type": "attachment", "attachment_id": attachment_id}]},
        "attachment_id": legacy_id,
    })
    assert details.status_code == 200, details.text
    updated = client.patch(path, json={"title": post["title"], "description": "更新说明"})
    assert updated.status_code == 200, updated.text
    assert updated.json()["place"] == "图书馆"
    assert updated.json()["tags"] == ["协作"]
    assert updated.json()["extras"] == details.json()["extras"]
    assert updated.json()["attachment"]["id"] == legacy_id
    assert client.get(f"{path}/attachments/{attachment_id}").content == b"keep me"
    assert client.get(f"{path}/attachment").content == b"legacy file"
    assert client.post(f"{path}/end", json={}).status_code == 200
    ended = client.patch(path, json={"title": post["title"], "description": "截止后更正"})
    assert ended.status_code == 200, ended.text
    assert ended.json()["place"] == "图书馆"
    assert ended.json()["tags"] == ["协作"]
    assert ended.json()["extras"] == details.json()["extras"]


def apply(client, post, role=0):
    response = client.post(
        f"/api/posts/{post['id']}/applications",
        json={
            "role_id": post["roles"][role]["id"],
            "message": "private-note",
            "portfolio": "https://example.com/private-cv",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def decision(client, app_id, action="accept"):
    return client.post(
        f"/api/applications/{app_id}/decision",
        json={"action": action, "reason": "测试操作"},
    )


def test_post_attachment_upload_publish_replace_and_download(client):
    login(client, "chen")
    content = b"%PDF-1.4\nattachment test\n"
    uploaded = client.post(
        "/api/attachments",
        json={"filename": "项目说明.pdf", "content_base64": base64.b64encode(content).decode()},
    )
    assert uploaded.status_code == 201, uploaded.text
    attachment_id = uploaded.json()["id"]
    own_url = f"/api/attachments/{attachment_id}"
    metadata_url = own_url + "/metadata"
    preview_url = own_url + "?preview=true"
    assert client.get(metadata_url).json() == {"filename": "项目说明.pdf"}
    preview = client.get(preview_url)
    assert preview.status_code == 200
    assert preview.content == content
    assert preview.headers["content-type"] == "application/pdf"
    assert preview.headers["content-disposition"].startswith("inline;")
    assert preview.headers["cache-control"] == "no-store"
    assert client.get(own_url).headers["content-disposition"].startswith("attachment;")
    with TestClient(app) as guest:
        assert guest.get(metadata_url).status_code == 401
        assert guest.get(preview_url).status_code == 401
    draft = client.post(
        "/api/drafts", json={"payload": {"attachment_id": attachment_id, "attachment_name": "项目说明.pdf"}}
    )
    assert draft.status_code == 201
    assert client.get("/api/drafts").json()[0]["payload"]["attachment_id"] == attachment_id
    post_data = {
        "title": "带附件的招募", "category": "课程项目", "description": "一起完成项目",
        "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
        "roles": [{"name": "开发", "capacity": 1}],
        "attachment_id": attachment_id, "draft_id": draft.json()["id"],
    }
    login(client, "lin")
    assert client.get(metadata_url).status_code == 404
    assert client.get(preview_url).status_code == 404
    assert client.get(own_url).status_code == 404
    denied = client.post("/api/posts", json={**post_data, "draft_id": None})
    assert denied.status_code == 422
    login(client, "chen")
    post = client.post("/api/posts", json=post_data)
    assert post.status_code == 201, post.text
    post_id = post.json()["id"]
    assert post.json()["attachment"]["filename"] == "项目说明.pdf"
    assert client.get(preview_url).content == content
    assert client.get(f"/api/posts/{post_id}/attachment").content == content
    assert "attachment" in client.get(f"/api/posts/{post_id}/attachment").headers["content-disposition"]
    replacement = client.post(
        "/api/attachments",
        json={"filename": "新说明.txt", "content_base64": base64.b64encode("更新版".encode()).decode()},
    )
    assert replacement.status_code == 201
    edited = client.patch(
        f"/api/posts/{post_id}",
        json={"title": "带附件的招募", "description": "一起完成项目", "attachment_id": replacement.json()["id"]},
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["attachment"]["filename"] == "新说明.txt"
    assert client.get(f"/api/posts/{post_id}/attachment").content == "更新版".encode()
    removed = client.patch(
        f"/api/posts/{post_id}",
        json={"title": "带附件的招募", "description": "一起完成项目", "attachment_id": None},
    )
    assert removed.status_code == 200
    assert removed.json()["attachment"] is None
    assert client.get(f"/api/posts/{post_id}/attachment").status_code == 404


def test_attachment_rejects_bad_format_and_size(client):
    login(client, "chen")
    for filename, content in [("bad.pdf", b"not a PDF"), ("bad.exe", b"run")]:
        response = client.post(
            "/api/attachments",
            json={"filename": filename, "content_base64": base64.b64encode(content).decode()},
        )
        assert response.status_code == 422
    too_large = client.post(
        "/api/attachments",
        json={"filename": "large.txt", "content_base64": base64.b64encode(b"x" * (5 * 1024 * 1024 + 1)).decode()},
    )
    assert too_large.status_code == 422


def test_public_search_auth_and_csrf(client):
    posts = client.get("/api/posts").json()
    assert len(posts) == 7
    assert set(posts[0]["owner"]) == {"id", "name", "avatar_url"}
    assert len(client.get("/api/posts", params={"q": "碳足迹"}).json()) == 1
    assert client.get("/api/me/applications").status_code == 401
    assert (
        client.post(
            "/api/auth/login", json={"email": "lin@example.test", "password": "wrong"}
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login", json={}, headers={"origin": "https://evil.example"}
        ).status_code
        == 403
    )
    assert client.post("/api/auth/login", content="x=y").status_code == 415
    login(client)
    assert client.get("/api/auth/me").json()["name"] == "林知夏"
    client.post("/api/auth/logout", json={})
    assert client.get("/api/auth/me").status_code == 401


def test_multirole_acceptance_and_full_lock(client):
    login(client, "chen")
    post = new_post(client)
    login(client, "lin")
    first = apply(client, post, 0)
    other = apply(client, post, 1)
    assert (
        client.post(
            f"/api/posts/{post['id']}/applications",
            json={"role_id": post["roles"][0]["id"]},
        ).status_code
        == 409
    )
    assert client.get(f"/api/posts/{post['id']}/applications").status_code == 403
    assert "private-note" not in client.get(f"/api/posts/{post['id']}").text
    assert decision(client, first).status_code == 403
    login(client, "shen")
    competing = apply(client, post, 0)
    final = apply(client, post, 1)
    login(client, "chen")
    assert decision(client, first).status_code == 200
    apps = {
        a["id"]: a for a in client.get(f"/api/posts/{post['id']}/applications").json()
    }
    assert apps[other]["status"] == "withdrawn"
    assert apps[competing]["status"] == "rejected"
    assert decision(client, final).status_code == 200
    ended = client.get(f"/api/posts/{post['id']}").json()
    assert ended["status"] == "ended" and ended["end_reason"] == "filled"
    assert decision(client, first, "revoke").status_code == 409
    assert post["id"] not in [p["id"] for p in client.get("/api/posts").json()]
    login(client, "lin")
    assert decision(client, first, "give-up").status_code == 409
    assert client.get("/api/notices").json()


def test_drafts_ownership_edit_locks_and_reapply(client):
    login(client)
    draft = client.post("/api/drafts", json={"payload": {"title": "尚未完成"}}).json()
    login(client, "chen")
    assert client.get("/api/drafts").json() == []
    assert client.delete(f"/api/drafts/{draft['id']}").status_code == 404
    post = new_post(client, (2,))
    assert post["updated_at"] == post["created_at"]
    edited = client.patch(
        f"/api/posts/{post['id']}",
        json={"title": "修改", "description": "描述", "extras": {"contact": "公开邮箱@example.test"}},
    )
    assert edited.status_code == 200
    assert edited.json()["updated_at"] > post["created_at"]
    assert edited.json()["created_at"] == post["created_at"]
    assert edited.json()["extras"]["contact"] == "公开邮箱@example.test"
    assert (
        client.patch(
            f"/api/posts/{post['id']}",
            json={"title": "修改", "description": "描述", "deadline": now()},
        ).status_code
        == 409
    )
    login(client)
    app_id = apply(client, post)
    assert (
        client.patch(
            f"/api/posts/{post['id']}", json={"title": "越权", "description": "描述"}
        ).status_code
        == 403
    )
    assert decision(client, app_id, "withdraw").status_code == 200
    assert apply(client, post) != app_id
    login(client, "chen")
    assert client.delete(f"/api/posts/{post['id']}").status_code == 409
    assert client.post(f"/api/posts/{post['id']}/end", json={}).status_code == 409


def test_ended_post_cannot_be_edited(client):
    login(client, "chen")
    post = new_post(client, (2,))
    assert client.post(f"/api/posts/{post['id']}/end", json={}).status_code == 200
    assert client.patch(
        f"/api/posts/{post['id']}",
        json={"title": "结束后改写", "description": "描述"},
    ).status_code == 409
    updated = client.patch(f"/api/posts/{post['id']}", json={
        "title": post["title"], "description": "结束后补充说明", "extras": {"contact": "新联系方式"},
    })
    assert updated.status_code == 200, updated.text
    assert updated.json()["status"] == "ended"
    assert updated.json()["extras"]["contact"] == "新联系方式"


def test_edit_roles_capacity_history_and_notifications(client):
    login(client, "chen")
    post = new_post(client, (3, 2))
    role_id = post["roles"][0]["id"]
    login(client, "lin")
    first = apply(client, post)
    login(client, "shen")
    second = apply(client, post)
    login(client, "chen")
    assert decision(client, first).status_code == 200
    assert decision(client, second).status_code == 200
    roles = [{key: role[key] for key in ("id", "name", "capacity", "description", "tags", "accepting")}
             for role in post["roles"]]
    body = {"title": post["title"], "description": post["description"], "roles": roles}
    roles[0]["capacity"] = 1
    assert client.patch(f"/api/posts/{post['id']}", json=body).status_code == 409
    roles[0].update(capacity=3, name="调整后的岗位", description="新职责", accepting=False)
    body.update(place="新地点", event_time=(datetime.now(timezone.utc) + timedelta(days=7)).isoformat(),
                category=client.get("/api/categories").json()[-1],
                deadline=(datetime.now(timezone.utc) + timedelta(days=5)).isoformat())
    changed = client.patch(f"/api/posts/{post['id']}", json=body)
    assert changed.status_code == 200, changed.text
    assert changed.json()["roles"][0]["accepted"] == 2
    assert changed.json()["created_at"] == post["created_at"]
    login(client, "lin")
    notices = client.get("/api/notices").json()
    assert any("岗位" in n["body"] and "更新" in n["body"] for n in notices)
    assert any("安排" in n["body"] for n in notices)
    login(client, "zhou")
    assert client.post(f"/api/posts/{post['id']}/applications", json={"role_id": role_id}).status_code == 409
    login(client, "chen")
    # Removing a role with history is rejected, including after an applicant leaves.
    assert client.patch(f"/api/posts/{post['id']}", json={**body, "roles": roles[1:]}).status_code == 409
    # Remove the unused role and add another without changing existing role IDs.
    body["roles"] = [roles[0], {"name": "新岗位", "capacity": 2}]
    changed = client.patch(f"/api/posts/{post['id']}", json=body)
    assert changed.status_code == 200, changed.text
    assert changed.json()["roles"][0]["id"] == role_id
    assert changed.json()["roles"][1]["id"] != post["roles"][1]["id"]
    foreign = new_post(client)
    assert client.patch(f"/api/posts/{post['id']}", json={**body, "roles": [{"id": foreign["roles"][0]["id"], "name": "越权", "capacity": 2}]}).status_code == 422


def test_reduce_capacity_settles_pending_and_locks_filled_post(client):
    login(client, "chen")
    post = new_post(client, (3,))
    login(client, "lin")
    first = apply(client, post)
    login(client, "shen")
    second = apply(client, post)
    login(client, "chen")
    assert decision(client, first).status_code == 200
    response = client.patch(f"/api/posts/{post['id']}", json={
        "title": post["title"], "description": post["description"],
        "roles": [{"id": post["roles"][0]["id"], "name": "成员", "capacity": 1}],
    })
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "ended"
    assert response.json()["end_reason"] == "filled"
    with connect() as db:
        assert db.execute("SELECT status FROM applications WHERE id=?", (second,)).fetchone()[0] == "rejected"
        assert db.execute("SELECT status FROM applications WHERE id=?", (first,)).fetchone()[0] == "accepted"
    assert client.patch(f"/api/posts/{post['id']}", json={
        "title": post["title"], "description": "新说明", "roles": [{"id": post["roles"][0]["id"], "name": "成员", "capacity": 5}],
    }).status_code == 409


def test_copy_recruitment_to_draft_preserves_source_and_copies_files(client):
    login(client, "chen")
    attachment = client.post("/api/attachments", json={"filename": "资料.txt", "content_base64": base64.b64encode(b"copy me").decode()}).json()
    post = new_post(client)
    items = [{"title": "资料", "type": "attachment", "attachment_id": attachment["id"]}]
    assert client.patch(f"/api/posts/{post['id']}", json={"title": post["title"], "description": post["description"], "extras": {"items": items}}).status_code == 200
    response = client.post(f"/api/posts/{post['id']}/copy-draft", json={})
    assert response.status_code == 201, response.text
    draft = next(d for d in client.get("/api/drafts").json() if d["id"] == response.json()["id"])["payload"]
    assert draft["deadline"] == ""
    assert "id" not in draft["roles"][0]
    assert draft["extras"]["items"][0]["attachment_id"] != attachment["id"]
    assert client.get(f"/api/posts/{post['id']}/attachments/{attachment['id']}").content == b"copy me"
    login(client, "lin")
    assert client.post(f"/api/posts/{post['id']}/copy-draft", json={}).status_code == 403


def test_existing_posts_receive_updated_at(tmp_path, monkeypatch):
    from migrations.legacy_sqlite.db import connect, init_db
    path = tmp_path / "legacy.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE posts(id INTEGER PRIMARY KEY, created_at TEXT NOT NULL)")
        db.execute("INSERT INTO posts(created_at) VALUES('2026-01-01T00:00:00+00:00')")
    monkeypatch.setenv("DATABASE_PATH", str(path))
    init_db()
    with connect() as db:
        row = db.execute("SELECT created_at,updated_at FROM posts").fetchone()
        assert row["updated_at"] == row["created_at"]


def test_expiry_and_favorites(client):
    login(client, "chen")
    post = new_post(client)
    login(client)
    apply(client, post)
    client.put(f"/api/posts/{post['id']}/favorite", json={})
    with connect() as db:
        db.execute(
            "UPDATE posts SET deadline=? WHERE id=?",
            (
                (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(),
                post["id"],
            ),
        )
    assert client.get(f"/api/posts/{post['id']}").json()["end_reason"] == "expired"
    assert client.get("/api/me/applications").json()[0]["status"] == "expired"
    assert (
        client.get("/api/me/applications").json()[0]["events"][-1]["status"]
        == "expired"
    )
    assert client.get("/api/me/favorites").json()[0]["id"] == post["id"]
    assert (
        client.post(
            f"/api/posts/{post['id']}/applications",
            json={"role_id": post["roles"][0]["id"]},
        ).status_code
        == 409
    )


def test_people_excludes_administrators_from_lists_and_search(client):
    admin = login(client)
    classmates = client.get('/api/people').json()
    assert admin['id'] not in {person['id'] for person in classmates}
    assert {person['name'] for person in classmates} >= {'陈书宁', '沈亦舟'}

    login(client, 'chen')
    for query in ['', '?q=林知夏', '?tag=React', '?q=林知夏&tag=React']:
        response = client.get('/api/people' + query)
        assert response.status_code == 200
        assert admin['id'] not in {person['id'] for person in response.json()}
    assert client.get('/api/people?q=林知夏').json() == []
    assert [person['name'] for person in client.get('/api/people?q=沈亦舟').json()] == ['沈亦舟']


def test_profile_privacy_and_messages(client):
    lin = login(client)
    response = client.patch(
        "/api/auth/me",
        json={
            "name": "林知夏",
            "searchable": False,
            "public_posts": False,
            "public_teams": False,
        },
    )
    assert response.status_code == 200
    assert "password_hash" not in response.text
    assert (
        client.post("/api/messages/2", json={"body": "private-chat"}).status_code == 201
    )
    login(client, "shen")
    assert lin["id"] not in [p["id"] for p in client.get("/api/people").json()]
    profile = client.get("/api/people/1").json()
    assert profile["posts"] is None and profile["teams"] is None
    assert "email" not in profile
    assert client.get("/api/messages/2").json() == []
    login(client, "chen")
    assert client.get("/api/unread").json()["messages"] == 1
    assert client.get("/api/messages/1").json()[0]["body"] == "private-chat"
    assert "is_read" not in client.get("/api/messages/1").json()[0]
    client.post("/api/messages/1/read", json={})
    assert client.get("/api/unread").json()["messages"] == 0


def test_public_only_post_listing_excludes_private_and_taken_down_posts(client):
    login(client, "chen")
    private_post = new_post(client)
    taken_down_post = new_post(client)
    login(client, "lin")
    takedown = client.post(
        f"/api/admin/posts/{taken_down_post['id']}/takedown",
        json={"reason": "测试公开列表过滤"},
    )
    assert takedown.status_code == 200

    login(client, "chen")
    privacy = client.patch(
        "/api/auth/me",
        json={"name": "陈书宁", "public_posts": False},
    )
    assert privacy.status_code == 200

    login(client, "shen")
    ordinary_list = client.get("/api/posts", params={"category": "课程项目"}).json()
    assert {private_post["id"], taken_down_post["id"]}.isdisjoint(
        {item["id"] for item in ordinary_list}
    )

    login(client, "lin")
    admin_list = client.get("/api/posts", params={"category": "课程项目"}).json()
    assert {private_post["id"], taken_down_post["id"]} <= {
        item["id"] for item in admin_list
    }
    for unthemed_only in (False, True):
        public_list = client.get("/api/posts", params={
            "category": "课程项目", "public_only": True, "unthemed_only": unthemed_only,
        }).json()
        assert {private_post["id"], taken_down_post["id"]}.isdisjoint(
            {item["id"] for item in public_list}
        )


def test_unthemed_post_listing_filters_before_pagination(client):
    login(client, "chen")
    unthemed = new_post(client)
    body = {
        "title": "专区招募",
        "category": "课程项目",
        "description": "一起完成课程项目",
        "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
        "roles": [{"name": "成员", "capacity": 2}],
    }
    for extra in (
        {"topic_name": "专区测试课程", "topic_period": "2026年秋季学期"},
        {"category": "学科竞赛"},
    ):
        response = client.post("/api/posts", json={**body, **extra})
        assert response.status_code == 201, response.text

    response = client.get("/api/posts", params={
        "category": "课程项目", "public_only": True, "unthemed_only": True, "limit": 1,
    })
    assert response.status_code == 200, response.text
    assert [(post["id"], post["topic_id"]) for post in response.json()] == [(unthemed["id"], None)]


def test_concurrent_last_slot_is_never_overbooked(client):
    login(client, "chen")
    post = new_post(client, (1,))
    owner_cookie = client.cookies.get("campus_session")
    login(client)
    first = apply(client, post)
    login(client, "shen")
    second = apply(client, post)

    def approve(app_id):
        with TestClient(app) as other:
            other.cookies.set("campus_session", owner_cookie)
            return decision(other, app_id).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(approve, [first, second]))
    assert sorted(statuses) == [200, 409]
    with connect() as db:
        count = db.execute(
            "SELECT count(*) FROM applications WHERE post_id=? AND status='accepted'",
            (post["id"],),
        ).fetchone()[0]
    assert count == 1


def test_banned_unverified_and_safe_links(client):
    login(client)
    with connect() as db:
        db.execute("UPDATE users SET verified=0 WHERE id=1")
    assert client.post("/api/drafts", json={"payload": {}}).status_code == 403
    with connect() as db:
        db.execute("UPDATE users SET verified=1,banned=1 WHERE id=1")
    assert client.post("/api/drafts", json={"payload": {}}).status_code == 403
    assert client.get("/api/me/applications").status_code == 200
    login(client, "chen")
    post = new_post(client)
    response = client.patch(
        f"/api/posts/{post['id']}",
        json={
            "title": "标题",
            "description": "内容",
            "extras": {"activityLink": "javascript:alert(1)"},
        },
    )
    assert response.status_code == 422


def test_post_without_roles_can_be_published_edited_and_rejected(client):
    login(client, "chen")
    post = client.post(
        "/api/posts",
        json={
            "title": "无岗位招募",
            "category": "课程项目",
            "description": "先收集意向，稍后补充岗位",
            "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "roles": [],
        },
    )
    assert post.status_code == 201, post.text
    post_id = post.json()["id"]
    assert post.json()["roles"] == []
    assert post.json()["status"] == "open"
    login(client, "shen")
    apply = client.post(f"/api/posts/{post_id}/applications", json={"role_id": 1})
    assert apply.status_code == 409
    assert "未设置岗位" in apply.json()["detail"]
    login(client, "chen")
    edited = client.patch(
        f"/api/posts/{post_id}",
        json={"title": "无岗位招募", "description": "先收集意向", "roles": []},
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["status"] == "open"
    added = client.patch(
        f"/api/posts/{post_id}",
        json={
            "title": "无岗位招募",
            "description": "先收集意向",
            "roles": [{"name": "成员", "capacity": 1}],
        },
    )
    assert added.status_code == 200, added.text
    assert added.json()["roles"][0]["name"] == "成员"
    assert added.json()["status"] == "open"


def test_reject_can_ban_reapply(client):
    login(client, "chen")
    post = new_post(client, (2,))
    role_id = post["roles"][0]["id"]
    login(client, "shen")
    app_id = apply(client, post)
    login(client, "chen")
    banned = client.post(
        f"/api/applications/{app_id}/decision",
        json={"action": "reject", "reason": "不合适", "allow_reapply": False},
    )
    assert banned.status_code == 200, banned.text
    login(client, "shen")
    blocked = client.post(
        f"/api/posts/{post['id']}/applications", json={"role_id": role_id}
    )
    assert blocked.status_code == 403
    assert "未得到发布者同意" in blocked.json()["detail"]
    login(client, "chen")
    other = new_post(client, (1,))
    login(client, "shen")
    other_app = apply(client, other)
    login(client, "chen")
    assert decision(client, other_app, "reject").status_code == 200
    login(client, "shen")
    assert client.post(
        f"/api/posts/{other['id']}/applications",
        json={"role_id": other["roles"][0]["id"], "message": "再次尝试"},
    ).status_code == 201


def test_withdraw_ban_toggle_flow(client):
    login(client, "chen")
    post = new_post(client, (2,))
    detail_url = f"/api/posts/{post['id']}"
    login(client, "shen")
    app_id = apply(client, post)
    assert client.get(detail_url).json()["my_applications"] == [{
        "id": app_id, "role_id": post["roles"][0]["id"], "status": "pending",
    }]
    with TestClient(app) as guest:
        assert "my_applications" not in guest.get(detail_url).json()
    login(client, "chen")
    assert client.get(detail_url).json()["my_applications"] == []
    assert decision(client, app_id, "withdraw").status_code == 403
    login(client, "shen")
    assert decision(client, app_id, "withdraw").status_code == 200
    assert client.get(detail_url).json()["my_applications"] == []
    login(client, "chen")
    apps = client.get(f"/api/posts/{post['id']}/applications").json()
    target = next(a for a in apps if a["id"] == app_id)
    assert target["status"] == "withdrawn"
    assert target["reapply_banned"] is False
    notices = client.get("/api/notices").json()
    assert any("撤回了申请" in n["body"] and target["applicant_name"] in n["body"] for n in notices)
    assert client.put(
        f"/api/posts/{post['id']}/application-ban",
        json={"user_id": target["user_id"], "banned": True},
    ).status_code == 200
    login(client, "shen")
    assert client.post(
        f"/api/posts/{post['id']}/applications",
        json={"role_id": post["roles"][0]["id"]},
    ).status_code == 403
    assert client.put(
        f"/api/posts/{post['id']}/application-ban",
        json={"user_id": target["user_id"], "banned": False},
    ).status_code == 403
    login(client, "chen")
    assert client.put(
        f"/api/posts/{post['id']}/application-ban",
        json={"user_id": target["user_id"], "banned": False},
    ).status_code == 200
    login(client, "shen")
    assert client.post(
        f"/api/posts/{post['id']}/applications",
        json={"role_id": post["roles"][0]["id"]},
    ).status_code == 201


def test_expired_post_reopens_by_extending_deadline(client):
    login(client, "chen")
    post = new_post(client, (2,))
    login(client, "shen")
    app_id = apply(client, post)
    with connect() as db:
        db.execute(
            "UPDATE posts SET deadline=? WHERE id=?",
            (
                (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(),
                post["id"],
            ),
        )
    assert client.get(f"/api/posts/{post['id']}").json()["end_reason"] == "expired"
    login(client, "chen")
    future = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()
    ended = new_post(client, (1,))
    assert client.post(f"/api/posts/{ended['id']}/end", json={}).status_code == 200
    assert client.patch(
        f"/api/posts/{ended['id']}",
        json={"title": ended["title"], "description": ended["description"], "deadline": future},
    ).status_code == 409
    past = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
    assert client.patch(
        f"/api/posts/{post['id']}",
        json={"title": post["title"], "description": post["description"], "deadline": past},
    ).status_code == 409
    reopened = client.patch(
        f"/api/posts/{post['id']}",
        json={"title": post["title"], "description": post["description"], "deadline": future},
    )
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["status"] == "open"
    assert reopened.json()["end_reason"] is None
    login(client, "chen")
    owner_notices = client.get("/api/notices").json()
    assert any("已到截止时间" in n["body"] for n in owner_notices)
    login(client, "shen")
    mine = next(
        a for a in client.get("/api/me/applications").json() if a["id"] == app_id
    )
    assert mine["status"] == "expired"
    notices = client.get("/api/notices").json()
    assert any("重新开放" in n["body"] for n in notices)
    assert client.post(
        f"/api/posts/{post['id']}/applications",
        json={"role_id": post["roles"][0]["id"]},
    ).status_code == 201


def test_force_delete_post_with_application_history(client):
    login(client, "chen")
    post = new_post(client, (2,))
    login(client, "shen")
    app_id = apply(client, post)
    login(client, "chen")
    assert (
        client.delete(f"/api/posts/{post['id']}").status_code == 409
    )
    assert client.delete(f"/api/posts/{post['id']}?force=true").status_code == 200
    assert client.get(f"/api/posts/{post['id']}").status_code == 404
    with connect() as db:
        assert (
            db.execute("SELECT 1 FROM applications WHERE id=?", (app_id,)).fetchone()
            is None
        )
        assert db.execute(
            "SELECT 1 FROM application_events WHERE application_id=?", (app_id,)
        ).fetchone() is None
    login(client, "shen")
    notices = client.get("/api/notices").json()
    assert any("已删除该招募" in n["body"] for n in notices)


def test_admin_can_takedown_and_restore_post(client):
    login(client, "chen")
    post = new_post(client, (2,))
    login(client, "shen")
    app_id = apply(client, post)
    # 普通管理员（lin）下架，需填写理由
    login(client, "lin")
    assert (
        client.post(f"/api/admin/posts/{post['id']}/takedown", json={}).status_code == 422
    )
    assert (
        client.post(
            f"/api/admin/posts/{post['id']}/takedown",
            json={"reason": "内容不符合社区规范"},
        ).status_code == 200
    )
    # 发布者收到带招募名与理由的通知；申请者收到下架不可见效果
    login(client, "chen")
    notices = client.get("/api/notices").json()
    assert any(
        f"您的「{post['title']}」招募已被下架" in n["body"]
        and "内容不符合社区规范" in n["body"]
        for n in notices
    )
    # 大厅列表不再展示该招募（普通用户）
    login(client, "shen")
    ids = [p["id"] for p in client.get("/api/posts").json()]
    assert post["id"] not in ids
    # 管理员大厅列表仍可见已下架招募（带已下架标记），以便撤回下架
    login(client, "lin")
    admin_list = {p["id"]: p for p in client.get("/api/posts").json()}
    assert admin_list[post["id"]]["taken_down"] == 1
    assert admin_list[post["id"]]["status"] == "open"
    # 普通用户访问详情 404；发布者与管理员仍可见
    login(client, "shen")
    assert client.get(f"/api/posts/{post['id']}").status_code == 404
    login(client, "chen")
    assert client.get(f"/api/posts/{post['id']}").json()["taken_down"] == 1
    login(client, "lin")
    assert client.get(f"/api/posts/{post['id']}").status_code == 200
    # 重复恢复或下架保持幂等，不重新产生状态变更
    other = new_post(client, (1,))
    assert client.post(f"/api/admin/posts/{other['id']}/restore", json={}).status_code == 200
    assert (
        client.post(
            f"/api/admin/posts/{post['id']}/takedown", json={"reason": "重复下架"}
        ).status_code == 200
    )
    # 恢复上架后重新可见，发布者收到恢复通知，申请者收到解除通知，申请记录保留
    assert client.post(f"/api/admin/posts/{post['id']}/restore", json={}).status_code == 200
    login(client, "chen")
    notices = client.get("/api/notices").json()
    assert any("已恢复上架" in n["body"] for n in notices)
    login(client, "shen")
    assert client.get(f"/api/posts/{post['id']}").status_code == 200
    assert any(
        "独立下架限制已解除" in n["body"]
        for n in client.get("/api/notices").json()
    )
    mine = [a for a in client.get("/api/me/applications").json() if a["id"] == app_id]
    assert mine and mine[0]["status"] == "pending"


def test_draft_copy_duplicates_payload_with_suffix(client):
    login(client, "chen")
    post = new_post(client, (2,))
    login(client, "chen")
    draft = client.post(f"/api/posts/{post['id']}/copy-draft", json={}).json()
    listed = client.get("/api/drafts").json()
    original = next(d for d in listed if d["id"] == draft["id"])
    copied = client.post(f"/api/drafts/{draft['id']}/copy", json={})
    assert copied.status_code == 201, copied.text
    listed = client.get("/api/drafts").json()
    replica = next(d for d in listed if d["id"] == copied.json()["id"])
    assert replica["payload"]["title"] == original["payload"]["title"] + "（副本）"
    assert replica["payload"]["description"] == original["payload"]["description"]
    assert replica["payload"]["roles"] == original["payload"]["roles"]
    # 不能复制他人的草稿
    login(client, "shen")
    assert client.post(f"/api/drafts/{draft['id']}/copy", json={}).status_code == 404


def test_draft_attachments_can_be_published_from_each_copy(client):
    login(client, "chen")
    file = {"filename": "draft.txt", "content_base64": base64.b64encode(b"draft file").decode()}
    old_file = client.post("/api/attachments", json=file).json()["id"]
    new_file = client.post("/api/attachments", json=file).json()["id"]
    topic_file = client.post("/api/topic-attachments", json=file).json()["id"]
    payload = {
        "title": "附件副本", "description": "说明", "category": "课程项目", "roles": [],
        "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
        "attachment_id": old_file,
        "extras": {"items": [{"type": "attachment", "title": "招募文档", "attachment_id": new_file}]},
        "topic_name": "原主题", "topic_period": "2030年秋季学期",
        "topic_resources": [{"type": "attachment", "title": "主题文档", "attachment_id": topic_file}],
    }
    draft_id = client.post("/api/drafts", json={"payload": payload}).json()["id"]
    legacy_copy_id = client.post("/api/drafts", json={"payload": payload}).json()["id"]
    copy_id = client.post(f"/api/drafts/{draft_id}/copy", json={}).json()["id"]
    copy = next(d["payload"] for d in client.get("/api/drafts").json() if d["id"] == copy_id)
    assert copy["attachment_id"] != old_file
    assert copy["extras"]["items"][0]["attachment_id"] != new_file
    assert copy["topic_resources"][0]["attachment_id"] != topic_file
    for index, (draft, contents) in enumerate(((draft_id, payload), (copy_id, copy), (legacy_copy_id, payload))):
        response = client.post("/api/posts", json={**contents, "draft_id": draft, "topic_name": f"主题副本 {index}"})
        assert response.status_code == 201, response.text
        post = response.json()
        assert all(client.get(f"/api/posts/{post['id']}/attachments/{a['id']}").content == b"draft file"
                   for a in post["attachments"])


def test_accept_rechecks_current_role_restrictions(client):
    login(client, "chen")
    post = new_post(client, (2,))
    applicant = login(client, "shen")
    application = apply(client, post)
    school = next(s for s in client.get("/api/role-options").json()["schools"] if s != applicant["dept"])
    login(client, "chen")
    role = {"id": post["roles"][0]["id"], "name": "岗位", "capacity": 2, "schools": [school]}
    path = f"/api/posts/{post['id']}"
    patch = {"title": post["title"], "description": post["description"], "roles": [role]}
    assert client.patch(path, json=patch).status_code == 200
    rejected = decision(client, application)
    assert rejected.status_code == 409 and "学院" in rejected.json()["detail"]
    assert client.get(path + "/applications").json()[0]["status"] == "pending"
    role["schools"] = []
    assert client.patch(path, json=patch).status_code == 200
    assert decision(client, application).status_code == 200


# ---------------------------------------------------------------------------
# D 模块扩展：组队成功后的临时群聊
# ---------------------------------------------------------------------------


def accept_into(client, owner="chen", applicant="shen"):
    """发布招募 → 申请 → 录取，返回 (post, application_id)。"""
    login(client, owner)
    post = new_post(client)
    login(client, applicant)
    app_id = apply(client, post)
    login(client, owner)
    result = decision(client, app_id, "accept")
    assert result.status_code == 200, result.text
    return post, app_id


def group_of(client):
    chats = client.get("/api/chats").json()
    assert chats, "应已创建群聊"
    return chats[0]


def test_group_chat_created_on_accept_and_messaging_flow(client):
    login(client, "shen")
    applicant_id = client.get("/api/auth/me").json()["id"]
    with connect() as db:
        db.execute("UPDATE users SET avatar_path=? WHERE id=?", ("test-avatar.png", applicant_id))
    post, _app = accept_into(client)
    # 发布者与录取者都进入群聊
    login(client, "chen")
    chat = group_of(client)
    assert chat["title"] == post["title"] and chat["unread_count"] == 0
    login(client, "shen")
    chat = group_of(client)
    chat_id = chat["id"]
    info = client.get(f"/api/chats/{chat_id}/info").json()
    assert info["post_id"] == post["id"] and info["can_delete"] is False
    assert len(info["members"]) == 2
    applicant = next(m for m in info["members"] if m["id"] == applicant_id)
    assert applicant["avatar_url"] == f"/api/users/{applicant_id}/avatar"
    assert next(m for m in info["members"] if m["is_owner"])["avatar_url"] is None
    assert any(m["is_owner"] and m["name"] == "陈书宁" for m in info["members"])
    # 成员互发消息、已读水位、未读计数
    assert client.post(f"/api/chats/{chat_id}", json={"body": "大家好"}).status_code == 201
    login(client, "chen")
    chats = client.get("/api/chats").json()
    assert chats[0]["unread_count"] == 1 and chats[0]["last_body"] == "大家好"
    unread = client.get("/api/unread").json()
    assert unread["chats"] == 1 and unread["total"] >= 1
    messages = client.get(f"/api/chats/{chat_id}/messages").json()
    assert len(messages) == 1 and messages[0]["sender_name"] == "沈亦舟"
    assert client.post(f"/api/chats/{chat_id}/read", json={}).status_code == 200
    assert client.get("/api/unread").json()["chats"] == 0
    # 非成员与未登录不可见
    login(client, "zhou")
    assert client.get(f"/api/chats/{chat_id}/info").status_code == 403
    assert client.post(f"/api/chats/{chat_id}", json={"body": "蹭"}).status_code == 403
    assert client.get("/api/chats").json() == []


def test_group_chat_attachment_visibility_and_retry(client):
    accept_into(client)
    login(client, "shen")
    chat_id = group_of(client)["id"]
    path = f"/api/chats/{chat_id}"
    content = "会议纪要".encode()
    payload = {"client_id": "attachment-retry", "attachment": {
        "filename": "纪要.txt", "content_base64": base64.b64encode(content).decode(),
    }}
    assert client.post(path, json={"body": "  "}).status_code == 422
    assert client.post(path, json={"attachment": {**payload["attachment"], "filename": "fake.pdf"}}).status_code == 422
    sent = client.post(path, json=payload)
    assert sent.status_code == 201
    message_id = sent.json()["id"]
    assert client.post(path, json=payload).json() == sent.json()
    assert client.post(path, json={**payload, "body": "👍"}).status_code == 409
    download = f"{path}/messages/{message_id}/attachment"

    login(client, "zhou")
    assert client.get(download).status_code == 403
    assert client.get(download, params={"preview": True}).status_code == 403
    assert client.post(path, json=payload).status_code == 403

    login(client, "chen")
    assert group_of(client)["last_body"] == "[附件]"
    messages = client.get(f"{path}/messages").json()
    assert [(m["body"], m["attachment_filename"]) for m in messages] == [("", "纪要.txt")]
    response = client.get(download)
    assert response.content == content
    assert response.headers["content-disposition"].startswith("attachment;")
    assert response.headers["cache-control"] == "no-store"
    assert client.delete(f"{path}/messages/{message_id}").status_code == 200
    assert client.get(download).status_code == 404
    assert client.get(download, params={"preview": True}).status_code == 404

    login(client, "shen")
    assert client.get(download).content == content
    user_id = client.get("/api/auth/me").json()["id"]
    with connect() as db:
        db.execute("UPDATE chat_members SET muted=1,history_after_id=? WHERE chat_id=? AND user_id=?", (message_id, chat_id, user_id))
    assert client.get(download).status_code == 404
    assert client.get(download, params={"preview": True}).status_code == 404
    assert client.post(path, json={**payload, "client_id": "muted-send"}).status_code == 403


def test_group_chat_attachment_preview_formats(client):
    accept_into(client)
    chat_id = group_of(client)["id"]
    path = f"/api/chats/{chat_id}"
    formats = [
        ("sample.PNG", b"\x89PNG\r\n\x1a\n", "image/png"),
        ("sample.jpg", b"\xff\xd8\xff", "image/jpeg"),
        ("sample.jpeg", b"\xff\xd8\xff", "image/jpeg"),
        ("sample.pdf", b"%PDF-1.7\n", "application/pdf"),
        ("sample.txt", b"First line\n<script>test</script>", "text/plain; charset=utf-8"),
        ("sample.docx", b"PK\x03\x04", None),
    ]
    for filename, content, media_type in formats:
        sent = client.post(path, json={"attachment": {
            "filename": filename,
            "content_base64": base64.b64encode(content).decode(),
        }})
        assert sent.status_code == 201, sent.text
        url = f"{path}/messages/{sent.json()['id']}/attachment"
        download = client.get(url)
        assert download.content == content
        assert download.headers["content-type"] == "application/octet-stream"
        assert download.headers["content-disposition"].startswith("attachment;")
        preview = client.get(url, params={"preview": True})
        if not media_type:
            assert preview.status_code == 415
        else:
            assert preview.status_code == 200
            assert preview.content == content
            assert preview.headers["content-type"] == media_type
            assert preview.headers["content-disposition"].startswith("inline;")
            assert preview.headers["x-content-type-options"] == "nosniff"
            assert preview.headers["cache-control"] == "no-store"
            if media_type == "application/pdf":
                assert preview.headers["content-security-policy"] == "frame-ancestors 'self'"


def test_group_chat_delete_requires_ended_recruitment(client):
    accept_into(client)
    login(client, "shen")
    chat_id = group_of(client)["id"]
    # 招募未结束：删除入口存在但未生效，返回固定提示
    result = client.delete(f"/api/chats/{chat_id}")
    assert result.status_code == 409
    assert result.json()["detail"] == "由于该群聊对应招募还未结束，无法删除"
    # 群聊仍在列表中
    assert client.get("/api/chats").json()


def end_recruitment(client, post_id):
    """把截止时间改到过去，触发到期清扫使招募结束。"""
    with connect() as db:
        db.execute(
            "UPDATE posts SET deadline=? WHERE id=?",
            ((datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(), post_id),
        )
    assert client.get(f"/api/posts/{post_id}").json()["end_reason"] == "expired"


def test_group_chat_full_delete_retention_and_purge(client):
    post, _app = accept_into(client)
    login(client, "chen")
    chat_id = group_of(client)["id"]
    content = b"Team notes"
    sent = client.post(f"/api/chats/{chat_id}", json={"body": "欢迎加入", "attachment": {
        "filename": "notes.txt", "content_base64": base64.b64encode(content).decode(),
    }})
    assert sent.status_code == 201
    message_id = sent.json()["id"]
    end_recruitment(client, post["id"])
    login(client, "shen")
    assert client.get(f"/api/chats/{chat_id}/info").json()["can_delete"] is True
    assert client.delete(f"/api/chats/{chat_id}").status_code == 200
    login(client, "chen")
    # 发布者不能删除群聊，只能解散（解散等效于发布者这边的删除）
    result = client.delete(f"/api/chats/{chat_id}")
    assert result.status_code == 409 and "解散" in result.json()["detail"]
    assert client.post(f"/api/chats/{chat_id}/dissolve", json={}).status_code == 200
    # 全员删除：普通成员不可见，进入 7 天保留期
    for name in ("chen", "shen"):
        login(client, name)
        assert client.get("/api/chats").json() == []
        assert client.get(f"/api/chats/{chat_id}/info").status_code == 404
        assert client.get(f"/api/chats/{chat_id}/messages/{message_id}/attachment").status_code == 404
    # 保留期到期 → 清库
    with connect() as db:
        db.execute(
            "UPDATE group_chats SET retention_until=? WHERE id=?",
            ((datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(), chat_id),
        )
    assert client.get("/api/posts").status_code == 200  # 触发清扫
    with connect() as db:
        assert db.execute("SELECT count(*) FROM chat_messages WHERE chat_id=?", (chat_id,)).fetchone()[0] == 0
        assert db.execute("SELECT 1 FROM chat_message_attachments WHERE message_id=?", (message_id,)).fetchone() is None


def test_revoke_give_up_and_ban_update_membership(client):
    post, app_id = accept_into(client)
    login(client, "shen")
    chat_id = group_of(client)["id"]
    # 撤销录取 → 移出群聊
    login(client, "chen")
    history = f"/api/chats/{chat_id}/messages"
    assert client.post(f"/api/chats/{chat_id}", json={"body": "退出前"}).status_code == 201
    assert decision(client, app_id, "revoke").status_code == 200
    assert client.post(f"/api/chats/{chat_id}", json={"body": "离群期间"}).status_code == 201
    login(client, "shen")
    assert client.get("/api/chats").json() == []
    assert client.get(f"/api/chats/{chat_id}/info").status_code == 403
    # 重新录取恢复成员资格；封禁自动禁言、解封恢复
    login(client, "shen")
    app_id2 = apply(client, post)
    assert client.get(history).status_code == 403
    login(client, "chen")
    assert decision(client, app_id2, "accept").status_code == 200
    assert len(client.get(history).json()) == 2
    login(client, "shen")
    assert client.get(history).json() == []
    assert group_of(client)["last_body"] is None
    assert client.get("/api/unread").json()["chats"] == 0
    assert client.post(f"/api/chats/{chat_id}", json={"body": "重新加入后"}).status_code == 201
    assert [m["body"] for m in client.get(history).json()] == ["重新加入后"]
    with connect() as db:
        user_id = db.execute("SELECT id FROM users WHERE email='shen@example.test'").fetchone()["id"]
    login(client, "lin")
    assert client.post(f"/api/admin/users/{user_id}/ban", json={"reason": "测试封禁"}).status_code == 200
    with connect() as db:
        assert db.execute(
            "SELECT muted FROM chat_members WHERE chat_id=? AND user_id=?", (chat_id, user_id)
        ).fetchone()["muted"] == 1
    assert client.post(f"/api/admin/users/{user_id}/unban", json={"reason": "测试解封"}).status_code == 200
    with connect() as db:
        assert db.execute(
            "SELECT muted FROM chat_members WHERE chat_id=? AND user_id=?", (chat_id, user_id)
        ).fetchone()["muted"] == 0
    # 放弃录取同样退群
    login(client, "shen")
    assert client.post(f"/api/applications/{app_id2}/decision", json={"action": "give-up", "reason": "测试放弃"}).status_code == 200
    assert client.get("/api/chats").json() == []


def test_owner_dissolve_and_scatter_after_countdown(client):
    post, _app = accept_into(client)
    login(client, "shen")
    chat_id = group_of(client)["id"]
    # 发布者解散后群聊转只读；解散对发布者等效于删除（从其消息中心移除）
    login(client, "chen")
    assert client.post(f"/api/chats/{chat_id}/dissolve", json={}).status_code == 200
    assert client.get("/api/chats").json() == []
    assert client.post(f"/api/chats/{chat_id}/dissolve", json={}).status_code == 403
    assert client.get(f"/api/chats/{chat_id}/info").status_code == 403
    login(client, "shen")
    info = client.get(f"/api/chats/{chat_id}/info").json()
    assert info["dissolved"] is True and info["read_only"] is True and info["can_send"] is False
    assert client.post(f"/api/chats/{chat_id}", json={"body": "还想说"}).status_code == 409
    notices = client.get("/api/notices").json()
    assert any("已由发布者解散" in n["body"] for n in notices)
    # 招募结束满 7 天：自动遣散（未解散的群聊走 sweep）
    post2, _app2 = accept_into(client)
    chat2_id = group_of(client)["id"]
    end_recruitment(client, post2["id"])
    with connect() as db:
        db.execute(
            "UPDATE posts SET updated_at=? WHERE id=?",
            ((datetime.now(timezone.utc) - timedelta(days=8)).isoformat(), post2["id"]),
        )
    assert client.get("/api/posts").status_code == 200  # 触发清扫
    login(client, "shen")
    info = client.get(f"/api/chats/{chat2_id}/info").json()
    assert info["read_only"] is True and info["dissolved"] is False
    notices = client.get("/api/notices").json()
    assert any("已遣散" in n["body"] for n in notices)


def test_chat_message_report_direct_evidence(client):
    post, _app = accept_into(client)
    login(client, "chen")
    chat_id = group_of(client)["id"]
    assert client.post(f"/api/chats/{chat_id}", json={"body": "违规内容示例"}).status_code == 201
    login(client, "shen")
    message_id = client.get(f"/api/chats/{chat_id}/messages").json()[0]["id"]
    report = client.post(
        "/api/reports",
        json={
            "target_type": "chat_message",
            "target_id": chat_id,
            "subject_user_id": 2,
            "subject_message_id": message_id,
            "reason": "群聊中发布不当内容",
        },
    )
    assert report.status_code == 201, report.text
    login(client, "lin")
    reports = client.get("/api/admin/reports").json()
    target = next(r for r in reports if r["target_type"] == "chat_message")
    # 举报列表直接返回真实 reason
    assert target["reason"] == "群聊中发布不当内容"
    evidence = client.get(f"/api/admin/reports/{target['id']}/chat-messages")
    assert evidence.status_code == 200
    body = evidence.json()
    assert body["chat"]["chat_id"] == chat_id and body["chat"]["title"] == post["title"]
    assert body["messages"][0]["body"] == "违规内容示例"
    assert body["subject_message_id"] == message_id


def test_chat_report_from_profile_and_subject_validation(client):
    _post, _app = accept_into(client)
    login(client, "shen")
    chat_id = group_of(client)["id"]
    # 主页「群聊」入口：target_id 是群聊 id，subject 是对方（群主 chen）。
    report = client.post(
        "/api/reports",
        json={
            "target_type": "chat_message",
            "target_id": chat_id,
            "subject_user_id": 2,
            "reason": "主页群聊举报",
        },
    )
    assert report.status_code == 201, report.text
    # 被举报人必须是群聊成员。
    assert (
        client.post(
            "/api/reports",
            json={"target_type": "chat_message", "target_id": chat_id, "subject_user_id": 4, "reason": "非成员"},
        ).status_code
        == 404
    )
    # 群聊举报必须显式指定被举报人。
    assert (
        client.post(
            "/api/reports",
            json={"target_type": "chat_message", "target_id": chat_id, "reason": "缺 subject"},
        ).status_code
        == 422
    )
    # 非群聊成员不可举报该群聊。
    login(client, "zhou")
    assert (
        client.post(
            "/api/reports",
            json={"target_type": "chat_message", "target_id": chat_id, "subject_user_id": 2, "reason": "外人举报"},
        ).status_code
        == 403
    )


def test_chat_message_report_direct_view_and_attachment(client):
    post, _app = accept_into(client)
    login(client, "chen")
    chat_id = group_of(client)["id"]
    content = b"chat-attachment"
    sent = client.post(
        f"/api/chats/{chat_id}",
        json={
            "body": "群聊附件",
            "attachment": {
                "filename": "notes.txt",
                "content_base64": base64.b64encode(content).decode(),
            },
        },
    )
    assert sent.status_code == 201, sent.text
    message_id = sent.json()["id"]
    login(client, "shen")
    report = client.post(
        "/api/reports",
        json={
            "target_type": "chat_message",
            "target_id": chat_id,
            "subject_user_id": 2,
            "subject_message_id": message_id,
            "reason": "群聊附件核查",
        },
    )
    assert report.status_code == 201, report.text
    report_id = report.json()["id"]
    # 非管理员不能查看
    login(client, "chen")
    assert client.get(f"/api/admin/reports/{report_id}/chat-messages").status_code == 403
    # 管理员直查群聊消息与附件
    login(client)
    evidence = client.get(f"/api/admin/reports/{report_id}/chat-messages").json()
    assert evidence["chat"]["chat_id"] == chat_id
    assert [m["body"] for m in evidence["messages"]] == ["群聊附件"]
    assert evidence["messages"][0]["attachment_filename"] == "notes.txt"
    download = f"/api/admin/reports/{report_id}/chat-message-attachment/{message_id}"
    assert client.get(download).content == content
    assert client.get(download, params={"preview": True}).content == content
    # 非 chat_message 类型举报不能走群聊直查
    login(client, "shen")
    post_report = client.post(
        "/api/reports",
        json={"target_type": "post", "target_id": post["id"], "reason": "不是群聊举报"},
    ).json()["id"]
    login(client)
    assert client.get(f"/api/admin/reports/{post_report}/chat-messages").status_code == 404


def test_dm_recall_masks_body_and_expires_after_window(client):
    """私信撤回：只有发送者能在 2 分钟内撤回；对方只看到占位，发送者保留原文用于重新编辑。"""
    me = login(client)
    assert client.post("/api/messages/2", json={"body": "待撤回的私信"}).status_code == 201
    first = client.get("/api/messages/2").json()[0]
    # 直插一条两分钟以前的历史消息（正文不可修改，只能新增旧记录）。
    with connect() as db:
        db.execute(
            "INSERT INTO messages(sender_id,recipient_id,body,is_read,created_at) VALUES(?,?,?,?,?)",
            (me["id"], 2, "已过期的私信", 0, "2020-01-01T00:00:00+00:00"),
        )
        second_id = db.execute("SELECT max(id) FROM messages").fetchone()[0]
    # 接收方不能撤回发送者的消息
    login(client, "chen")
    assert client.post(f"/api/messages/{first['id']}/recall", json={}).status_code == 404
    login(client)
    assert client.post(f"/api/messages/{first['id']}/recall", json={}).status_code == 200
    assert client.post(f"/api/messages/{first['id']}/recall", json={}).status_code == 200
    expired = client.post(f"/api/messages/{second_id}/recall", json={})
    assert expired.status_code == 400 and "2 分钟" in expired.json()["detail"]
    rows = client.get("/api/messages/2").json()
    # 发送者仍可取回原文（前端据此提供「重新编辑」），但对方拿不到正文。
    assert rows[0]["body"] == "待撤回的私信" and rows[0]["recalled_at"]
    assert rows[1]["body"] == "已过期的私信" and rows[1]["recalled_at"] is None
    login(client, "chen")
    rows = client.get(f"/api/messages/{me['id']}").json()
    assert rows[0]["body"] == "" and rows[0]["recalled_at"]
    # 会话摘要带上发送者与撤回标记，供前端显示「你/某某 撤回了一条消息」。
    summary = client.get("/api/conversations").json()[0]["last"]
    assert summary["sender_id"] == me["id"] and "recalled_at" in summary



def test_group_recall_only_sender_and_masks_for_members(client):
    """群聊撤回：仅发送者本人可撤回；其他成员看到占位，发送者保留原文用于重新编辑。"""
    accept_into(client)
    login(client, "chen")
    chat_id = group_of(client)["id"]
    assert client.post(f"/api/chats/{chat_id}", json={"body": "群里的待撤回消息"}).status_code == 201
    login(client, "shen")
    message_id = client.get(f"/api/chats/{chat_id}/messages").json()[0]["id"]
    assert (
        client.post(f"/api/chats/{chat_id}/messages/{message_id}/recall", json={}).status_code
        == 403
    )
    assert client.get(f"/api/chats/{chat_id}/messages").json()[0]["body"] == "群里的待撤回消息"
    login(client, "chen")
    assert (
        client.post(f"/api/chats/{chat_id}/messages/{message_id}/recall", json={}).status_code
        == 200
    )
    sender_row = client.get(f"/api/chats/{chat_id}/messages").json()[0]
    assert sender_row["body"] == "群里的待撤回消息" and sender_row["recalled_at"]
    login(client, "shen")
    other_row = client.get(f"/api/chats/{chat_id}/messages").json()[0]
    assert other_row["body"] == "" and other_row["recalled_at"]
    # 群聊会话摘要带发送者与撤回标记，前端据此显示「你/某某 撤回了一条消息」。
    summary = client.get("/api/chats").json()[0]
    assert summary["last_recalled_at"] and summary["last_sender_id"] == sender_row["sender_id"]
    assert summary["last_sender_name"] == "陈书宁"


def test_chat_message_single_side_delete(client):
    """成员单方面删除消息：仅自己不可见，他人与管理员举报直查视角不受影响。"""
    post, _app = accept_into(client)
    login(client, "chen")
    chat_id = group_of(client)["id"]
    assert client.post(f"/api/chats/{chat_id}", json={"body": "待删除消息"}).status_code == 201
    login(client, "shen")
    message_id = client.get(f"/api/chats/{chat_id}/messages").json()[0]["id"]
    assert client.delete(f"/api/chats/{chat_id}/messages/{message_id}").status_code == 200
    # 本人不再看到
    assert client.get(f"/api/chats/{chat_id}/messages").json() == []
    # 重复删除幂等
    assert client.delete(f"/api/chats/{chat_id}/messages/{message_id}").status_code == 200
    # 未读计数与最后一条消息预览均排除本人已删消息（与铃铛 /unread 同口径）
    unread = client.get("/api/unread").json()
    assert unread["chats"] == 0
    chats = client.get("/api/chats").json()
    assert chats[0]["last_body"] is None and chats[0]["unread_count"] == 0
    # 其他成员仍可见
    login(client, "chen")
    rows = client.get(f"/api/chats/{chat_id}/messages").json()
    assert [m["id"] for m in rows] == [message_id]
    # 管理员通过举报直查视角仍可见全部
    login(client, "shen")
    report = client.post(
        "/api/reports",
        json={
            "target_type": "chat_message",
            "target_id": chat_id,
            "subject_user_id": 2,
            "subject_message_id": message_id,
            "reason": "核查",
        },
    )
    assert report.status_code == 201, report.text
    login(client, "lin")
    evidence = client.get(f"/api/admin/reports/{report.json()['id']}/chat-messages")
    assert [m["id"] for m in evidence.json()["messages"]] == [message_id]
    # 不存在的消息（成员视角 404）
    login(client, "shen")
    assert client.delete(f"/api/chats/{chat_id}/messages/99999").status_code == 404


def test_chat_full_time_and_admin_force_dissolve(client):
    """满员时间在招募结束后由清扫补记；管理员可直接强制解散。"""
    post, _app = accept_into(client)
    login(client, "chen")
    chat_id = group_of(client)["id"]
    info = client.get(f"/api/chats/{chat_id}/info").json()
    assert info["full_at"] is None and info["scatter_at"] is None
    assert info["members"][0]["role_name"] == "发布者" and info["members"][0]["is_owner"]
    assert info["members"][1]["role_name"] == "岗位0"
    end_recruitment(client, post["id"])
    info = client.get(f"/api/chats/{chat_id}/info").json()
    assert info["full_at"] and info["scatter_at"]
    # 管理员可直接强制解散（访问审计已移除）；重复解散返回 409
    login(client, "lin")
    assert client.post(f"/api/admin/chats/{chat_id}/dissolve", json={}).status_code == 200
    assert client.post(f"/api/admin/chats/{chat_id}/dissolve", json={}).status_code == 409
    login(client, "shen")
    info = client.get(f"/api/chats/{chat_id}/info").json()
    assert info["dissolved"] is True and info["read_only"] is True
    assert client.post(f"/api/chats/{chat_id}", json={"body": "x"}).status_code == 409
    notices = client.get("/api/notices").json()
    assert any("管理员解散" in n["body"] for n in notices)

def test_role_restrictions(client):
    login(client, "chen")
    options = client.get("/api/role-options").json()
    school = options["schools"][0]
    role = {"name": "岗位", "capacity": 2, "grades": ["大一"], "schools": ["自定义学院"]}
    payload = {"title": "限制测试", "description": "岗位申请限制", "category": "课程项目",
               "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(), "roles": [role]}
    assert client.post("/api/posts", json=payload).status_code == 422
    role["schools"] = [options["schools"][-1], school]
    response = client.post("/api/posts", json=payload)
    assert response.status_code == 201, response.text
    post = response.json()
    assert post["roles"][0]["schools"] == [options["schools"][-1], school]
    login(client, "shen")
    user_id = client.get("/api/auth/me").json()["id"]
    other = options["schools"][1]
    for year, dept, reason in [
        ("大二", school, "年级"), ("大一", other, "学院"), ("大二", other, "年级和学院"), ("大一", school, ""),
    ]:
        with connect() as db:
            db.execute("UPDATE users SET year=?,dept=? WHERE id=?", (year, dept, user_id))
        detail = client.get(f"/api/posts/{post['id']}").json()
        mismatch = detail["roles"][0]["academic_mismatch"]
        assert mismatch == (f"你的{reason}不符合岗位要求" if reason else "")
        result = client.post(f"/api/posts/{post['id']}/applications",
                             json={"role_id": post["roles"][0]["id"], "message": "申请"})
        if reason:
            assert mismatch in result.json()["detail"]
        assert result.status_code == (201 if year == "大一" and dept == school else 403), result.text


def test_profile_tags_allow_presets_and_preserve_existing_tags(client):
    user = login(client, "chen")
    preset = client.get("/api/role-options").json()["profile_tags"][0]
    legacy = "历史自定义标签"
    with connect() as db:
        db.execute("UPDATE users SET tags=? WHERE id=?", ('["历史自定义标签"]', user["id"]))

    path = "/api/auth/me"
    profile = {"name": user["name"]}
    assert client.patch(path, json={**profile, "searchable": False}).json()["tags"] == [legacy]
    rejected = client.patch(path, json={**profile, "tags": [legacy, "新的自定义标签"]})
    assert rejected.status_code == 422
    assert client.get(path).json()["tags"] == [legacy]

    saved = client.patch(path, json={**profile, "tags": [legacy, f" {preset} ", preset]})
    assert saved.status_code == 200
    assert saved.json()["tags"] == [legacy, preset]
    assert client.patch(path, json={**profile, "tags": []}).json()["tags"] == []
    assert client.patch(path, json={**profile, "tags": [legacy]}).status_code == 422


def test_profile_academic_choices_and_rollover(client, monkeypatch):
    from datetime import date
    from app import academic

    monkeypatch.setattr(academic, "academic_year", lambda day=None: 2026)
    login(client, "chen")
    profile = {"name": "测试学生", "dept": "环境学院", "year": "大三"}
    for year in ("大一", "大二", "大三", "大四", "研究生"):
        response = client.patch("/api/auth/me", json={**profile, "year": year})
        assert response.status_code == 200, response.text
        assert response.json()["year"] == year
        saved = client.get("/api/auth/me").json()
        assert saved["year"] == year
        assert saved["profile_complete"]
    assert client.get("/api/people").status_code == 200
    assert client.patch("/api/auth/me", json={"name": profile["name"]}).json()["year"] == "研究生"
    for key, invalid in (("year", "大五"), ("dept", "自定义学院")):
        assert client.patch("/api/auth/me", json={**profile, key: invalid}).status_code == 422
    uid = client.get("/api/auth/me").json()["id"]
    with connect() as db:
        # Reproduce a legacy literal grade and verify startup normalizes it only once.
        db.execute("UPDATE users SET year='大三' WHERE id=?", (uid,))
        db.commit()
    init_db()
    with connect() as db:
        assert db.execute("SELECT year FROM users WHERE id=?", (uid,)).fetchone()[0] == "2024"
    monkeypatch.setattr(academic, "academic_year", lambda day=None: 2027)
    init_db()
    assert client.get("/api/auth/me").json()["year"] == "大四"
    monkeypatch.undo()
    assert academic.display_grade("2024 级", date(2026, 8, 31)) == "大二"
    assert academic.display_grade("2024", date(2026, 9, 1)) == "大三"
    assert academic.display_grade("2024", date(2028, 9, 1)) == "已毕业"


def test_profile_gate_on_session_and_business_routes(client):
    uid = login(client, "lin")["id"]
    with connect() as db:
        db.execute("UPDATE users SET dept='历史无效院系' WHERE id=?", (uid,))
    assert not client.get("/api/auth/me").json()["profile_complete"]
    for route in ("posts", "people", "admin/users", "chats", "unread"):
        response = client.get("/api/" + route)
        assert response.status_code == 403
        assert response.json()["detail"]["code"] == "PROFILE_INCOMPLETE"
    assert client.post("/api/drafts", json={"payload": {}}).status_code == 403
    assert client.get("/api/role-options").status_code == 200
    profile = {"name": "测试学生", "dept": "环境学院", "year": "大二"}
    assert client.patch("/api/auth/me", json=profile).json()["profile_complete"]
    for field in profile:
        assert client.patch("/api/auth/me", json={**profile, field: " "}).status_code == 422
    assert client.get("/api/admin/users").status_code == 200
