from datetime import datetime, timedelta, timezone

from conftest import login


def create_post(client, *, category, title, topic_name, topic_period="2026年秋季学期"):
    response = client.post("/api/posts", json={
        "title": title,
        "description": "主题专区集成测试招募",
        "category": category,
        "topic_name": topic_name,
        "topic_period": topic_period,
        "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
        "roles": [{"name": "测试成员", "capacity": 2}],
    })
    assert response.status_code == 201, response.text
    return response.json()


def test_course_topics_are_optional_normalized_and_listed(client):
    login(client, "chen")
    payload = {
        "title": "暂不关联主题的课程招募",
        "description": "验证课程主题为选填",
        "category": "课程项目",
        "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
        "roles": [{"name": "测试成员", "capacity": 1}],
    }
    missing = client.post("/api/posts", json=payload)
    assert missing.status_code == 201, missing.text
    assert missing.json()["topic_id"] is None
    assert client.get("/api/topics", params={"category": "课程项目"}).json() == []

    first = create_post(
        client, category="课程项目", title="课程招募一",
        topic_name="  思想道德与法治 ", topic_period=" 2026   秋季学期 ",
    )
    second = create_post(
        client, category="课程项目", title="课程招募二",
        topic_name="思想道德与法治", topic_period="2026年秋季学期",
    )
    assert first["topic_id"] == second["topic_id"]

    topics = client.get("/api/topics", params={"category": "课程项目"}).json()
    assert len(topics) == 1
    assert topics[0]["name"] == "思想道德与法治"
    assert topics[0]["period"] == "2026年秋季学期"
    assert topics[0]["recruitment_count"] == 2
    detail = client.get(f"/api/topics/{first['topic_id']}").json()
    assert detail["recruitment_count"] == 2
    assert {post["id"] for post in detail["posts"]} == {first["id"], second["id"]}


def test_competition_topic_has_day_and_week_heat(client):
    login(client, "chen")
    create_post(
        client, category="学科竞赛", title="挑战杯招募一", topic_name="挑战杯",
        topic_period="2026年春季学期",
    )
    create_post(
        client, category="学科竞赛", title="挑战杯招募二", topic_name="挑战杯",
        topic_period="2026年春季学期",
    )

    for period in ("day", "week"):
        topics = client.get(
            "/api/topics", params={"category": "学科竞赛", "period": period}
        ).json()
        assert len(topics) == 1
        assert topics[0]["name"] == "挑战杯"
        assert topics[0]["recruitment_count"] == 2
        assert topics[0]["open_positions"] == 4
        assert 0 <= topics[0]["heat_score"] <= 1


def test_public_competition_metrics_exclude_private_posts_for_admin(client):
    login(client, "chen")
    create_post(client, category="学科竞赛", title="公开主题招募", topic_name="校园挑战赛")
    login(client, "shen")
    create_post(client, category="学科竞赛", title="私密主题招募", topic_name="校园挑战赛")
    assert client.patch("/api/auth/me", json={"name": "沈亦舟", "public_posts": False}).status_code == 200

    login(client, "lin")
    for for_posting in (False, True):
        params = {"category": "学科竞赛", "for_posting": str(for_posting).lower()}
        admin = client.get("/api/topics", params=params).json()[0]
        public = client.get("/api/topics", params={**params, "public_only": "true"}).json()[0]
        assert (admin["recruitment_count"], admin["open_positions"]) == (2, 4)
        assert (public["recruitment_count"], public["open_positions"]) == (1, 2)


def test_admin_can_alias_merge_and_archive_topics(client):
    login(client, "chen")
    source = create_post(
        client, category="课程项目", title="主题源招募",
        topic_name="思政与法治", topic_period="2026年秋季学期",
    )
    target = create_post(
        client, category="课程项目", title="主题目标招募",
        topic_name="思想道德与法治", topic_period="2026年秋季学期",
    )

    login(client, "lin")
    alias = client.post(
        f"/api/admin/topics/{target['topic_id']}/aliases",
        json={"name": "思想政治与法治", "period": "2026年秋季学期"},
    )
    assert alias.status_code == 201, alias.text
    source_alias = client.post(
        f"/api/admin/topics/{source['topic_id']}/aliases",
        json={"name": "思政课程", "period": "2026年秋季学期"},
    )
    assert source_alias.status_code == 201, source_alias.text

    login(client, "chen")
    alias_post = create_post(
        client, category="课程项目", title="别名招募",
        topic_name="思想政治与法治", topic_period="2026年秋季学期",
    )
    assert alias_post["topic_id"] == target["topic_id"]

    login(client, "lin")
    merged = client.post(
        f"/api/admin/topics/{source['topic_id']}/merge",
        json={"target_topic_id": target["topic_id"]},
    )
    assert merged.status_code == 200, merged.text
    topics = client.get("/api/admin/topics").json()
    merged_target = next(topic for topic in topics if topic["id"] == target["topic_id"])
    assert {alias["name"] for alias in merged_target["aliases"]} >= {"思政课程", "思想政治与法治"}
    detail = client.get(f"/api/topics/{target['topic_id']}").json()
    assert detail["recruitment_count"] == 3
    assert {post["id"] for post in detail["posts"]} == {
        source["id"], target["id"], alias_post["id"]
    }

    archived = client.patch(
        f"/api/admin/topics/{target['topic_id']}", json={"archived": True}
    )
    assert archived.status_code == 200
    assert client.get(
        "/api/topics", params={"category": "课程项目"}
    ).json() == []
    restored = client.patch(
        f"/api/admin/topics/{target['topic_id']}", json={"archived": False}
    )
    assert restored.status_code == 200


def test_research_topics_still_do_not_require_a_period(client):
    login(client, "chen")
    post = create_post(
        client, category="学术科研", title="科研组队", topic_name="机器学习课题", topic_period=None
    )
    detail = client.get(f"/api/topics/{post['topic_id']}").json()
    assert detail["topic"]["period"] == ""
    assert detail["posts"][0]["id"] == post["id"]
    login(client, "lin")
    rejected = client.patch(
        f"/api/admin/topics/{post['topic_id']}/period", json={"period": "2026年秋季学期"}
    )
    assert rejected.status_code == 422
