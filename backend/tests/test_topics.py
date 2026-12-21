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
    conflict = client.post("/api/posts", json={
        **payload, "topic_name": "思想道德与法治", "topic_period": "2026年秋季学期",
        "topic_description": "有新介绍，不能静默复用已存在的主题",
    })
    assert conflict.status_code == 409 and conflict.json()["detail"]["topic_id"] == first["topic_id"]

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


def test_topic_pagination_archiving_and_merge_keep_recruitment_accessible(client):
    login(client, "chen")
    category = "课程项目"
    first = create_post(client, category=category, title="来源招募", topic_name="来源主题")
    second = create_post(client, category=category, title="目标招募", topic_name="目标主题")
    login(client, "lin")
    source, target = first["topic_id"], second["topic_id"]
    source_path = f"/api/topics/{source}"
    assert client.patch(source_path + "/info", json={
        "description": "来源主题介绍", "official_url": "https://example.test/source",
    }).status_code == 200
    certification = f"/api/admin/topics/{source}/certification"
    assert client.post(certification, json={"certification": "platform", "reason": "核实"}).status_code == 200
    assert client.patch(source_path + "/info", json={"official_url": "", "resources": []}).status_code == 422
    assert client.post(f"/api/admin/topics/{source}/merge", json={"target_topic_id": target}).status_code == 200
    assert client.patch(f"/api/admin/topics/{target}", json={"archived": True}).status_code == 200
    client.cookies.clear()
    query = {"category": category, "include_archived": True, "public_only": True}
    assert next(t for t in client.get("/api/topics", params=query).json() if t["id"] == target)["recruitment_count"] == 2
    assert not any(t["id"] == target for t in client.get("/api/topics", params={**query, "for_posting": True}).json())
    pages = [client.get(f"/api/topics/{target}", params={"limit": 1, "offset": i}).json() for i in range(2)]
    assert all(page["recruitment_count"] == 2 for page in pages)
    assert {page["posts"][0]["id"] for page in pages} == {first["id"], second["id"]}
    assert pages[0]["merged_sources"][0]["description"] == "来源主题介绍"
    assert pages[0]["merged_sources"][0]["official_url"] == "https://example.test/source"


def test_zone_vacancies_include_all_pages_and_only_accepting_roles(client):
    login(client, "chen")
    for index in range(2):
        assert client.post("/api/posts", json={
            "title": f"名单统计 {index}", "description": "岗位名额", "category": "课程项目",
            "deadline": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "roles": [{"name": "开放岗位", "capacity": 2}, {"name": "暂停岗位", "capacity": 4, "accepting": False}],
        }).status_code == 201
    result = client.get("/api/posts", params={
        "category": "课程项目", "public_only": True, "unthemed_only": True, "q": "名单统计",
        "limit": 1, "offset": 1, "include_total": True, "include_open_positions": True,
    }).json()
    assert result["total"] == 2 and result["open_positions"] == 4 and len(result["items"]) == 1


def test_admin_topics_filter_by_certification(client):
    login(client, "chen")
    plain = create_post(client, category="课程项目", title="普通主题招募", topic_name="普通主题")
    login(client, "shen")
    platform = create_post(client, category="课程项目", title="平台主题招募", topic_name="平台主题")
    login(client, "lin")
    assert client.patch(
        f"/api/topics/{platform['topic_id']}/info",
        json={"official_url": "https://example.test/platform"},
    ).status_code == 200
    assert client.post(
        f"/api/admin/topics/{platform['topic_id']}/certification",
        json={"certification": "platform", "reason": "测试"},
    ).status_code == 200

    all_ids = {topic["id"] for topic in client.get("/api/admin/topics").json()}
    plain_ids = {topic["id"] for topic in client.get("/api/admin/topics", params={"certification": ""}).json()}
    platform_ids = {topic["id"] for topic in client.get("/api/admin/topics", params={"certification": "platform"}).json()}
    organizer_topics = client.get("/api/admin/topics", params={"certification": "organizer"}).json()

    assert plain["topic_id"] in all_ids and platform["topic_id"] in all_ids
    assert plain["topic_id"] in plain_ids
    assert platform["topic_id"] not in plain_ids
    assert platform_ids == {platform["topic_id"]}
    assert all(topic["certification"] == "organizer" for topic in organizer_topics)


def test_admin_can_edit_topic_name_and_reject_conflicts(client):
    login(client, "chen")
    topic = create_post(client, category="课程项目", title="主题招募", topic_name="原主题")
    other = create_post(client, category="课程项目", title="另一招募", topic_name="另一主题")
    login(client, "lin")
    assert client.post(
        f"/api/admin/topics/{topic['topic_id']}/aliases",
        json={"name": "原主题别名", "period": "2026年秋季学期"},
    ).status_code == 201

    edited = client.patch(
        f"/api/admin/topics/{topic['topic_id']}/edit",
        json={"name": "改名主题", "description": "新的介绍"},
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["name"] == "改名主题"
    assert edited.json()["category"] == "课程项目"
    assert edited.json()["period"] == "2026年秋季学期"
    assert edited.json()["description"] == "新的介绍"

    item = next(t for t in client.get("/api/admin/topics").json() if t["id"] == topic["topic_id"])
    assert {alias["name"] for alias in item["aliases"]} == {"原主题别名"}
    assert item["post_count"] == 1

    conflict = client.patch(
        f"/api/admin/topics/{topic['topic_id']}/edit",
        json={"name": "另一主题"},
    )
    assert conflict.status_code == 409

    cleared = client.patch(
        f"/api/admin/topics/{topic['topic_id']}/edit",
        json={"description": ""},
    )
    assert cleared.status_code == 200
    assert cleared.json()["description"] == ""


def test_admin_topic_edit_migrates_period_and_clears_aliases(client):
    login(client, "chen")
    research = create_post(client, category="学术科研", title="科研招募", topic_name="科研主题", topic_period=None)
    course = create_post(client, category="课程项目", title="课程招募", topic_name="课程主题")

    login(client, "lin")
    assert client.post(
        f"/api/admin/topics/{research['topic_id']}/aliases",
        json={"name": "科研别名"},
    ).status_code == 201

    assert client.patch(
        f"/api/admin/topics/{research['topic_id']}/edit",
        json={"category": "课程项目"},
    ).status_code == 422

    moved = client.patch(
        f"/api/admin/topics/{research['topic_id']}/edit",
        json={"category": "课程项目", "period": "2026年秋季学期"},
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["category"] == "课程项目"
    assert moved.json()["period"] == "2026年秋季学期"
    item = next(t for t in client.get("/api/admin/topics").json() if t["id"] == research["topic_id"])
    assert item["aliases"] == []
    # 分类变化时，该主题下关联招募的分类应同步回写，保持帖子与主题分类一致。
    detail = client.get(f"/api/topics/{research['topic_id']}").json()
    assert detail["posts"][0]["category"] == "课程项目"

    back = client.patch(
        f"/api/admin/topics/{research['topic_id']}/edit",
        json={"category": "学术科研"},
    )
    assert back.status_code == 200, back.text
    assert back.json()["category"] == "学术科研"
    assert back.json()["period"] == ""

    kept = client.patch(
        f"/api/admin/topics/{course['topic_id']}/edit",
        json={"category": "学科竞赛", "period": "第十五届"},
    )
    assert kept.status_code == 200, kept.text
    assert kept.json()["category"] == "学科竞赛"
    assert kept.json()["period"] == "第十五届"


def test_admin_can_create_platform_topic(client):
    login(client, "lin")
    created = client.post("/api/admin/topics", json={
        "category": "课程项目",
        "name": "平台认证课程",
        "period": "2026年秋季学期",
        "description": "平台认证主题介绍",
        "official_url": "https://example.com/course",
    })
    assert created.status_code == 201, created.text
    payload = created.json()
    assert payload["name"] == "平台认证课程"
    assert payload["category"] == "课程项目"
    assert payload["certification"] == "platform"

    listed = client.get("/api/admin/topics", params={"certification": "platform"}).json()
    assert any(t["id"] == payload["id"] for t in listed)

    # 官方来源链接为选填，缺链接也能创建
    missing_url = client.post("/api/admin/topics", json={
        "category": "学科竞赛", "name": "无来源主题", "period": "2026年春季学期",
    })
    assert missing_url.status_code == 201, missing_url.text

    # 重复创建同名同学期主题应 409
    duplicate = client.post("/api/admin/topics", json={
        "category": "课程项目", "name": "平台认证课程", "period": "2026年秋季学期",
        "official_url": "https://example.com/dup",
    })
    assert duplicate.status_code == 409


def test_zone_filters_totals_and_heat(client):
    login(client, "chen")
    for category, period in [("学术科研", None), ("兴趣活动", None), ("公益实践", None),
                             ("课程项目", "2026年寒假"), ("学科竞赛", "2026")]:
        post = create_post(client, category=category, title="主题招募", topic_name="测试主题", topic_period=period)
        create_post(client, category=category, title="独立招募", topic_name=None, topic_period=None)
        params = {"category": category, "public_only": True}
        topics = client.get("/api/topics", params={**params, "sort_by_heat": True}).json()
        topic = next(t for t in topics if t["id"] == post["topic_id"])
        assert topic["heat_score"] > 0
        if category == "学科竞赛":
            assert topic["period"] == "2026年"
        params.update(include_total=True, include_open_positions=True, limit=1)
        all_posts = client.get("/api/posts", params=params).json()
        themed = client.get("/api/posts", params={**params, "themed_only": True}).json()
        plain = client.get("/api/posts", params={**params, "unthemed_only": True}).json()
        assert themed["items"][0]["id"] == post["id"]
        assert plain["items"][0]["topic_id"] is None
        for key in ("total", "open_positions"):
            assert all_posts[key] == themed[key] + plain[key]
    assert client.get("/api/posts", params={"themed_only": True, "unthemed_only": True}).status_code == 422


def test_competition_topic_periods(client):
    login(client, "chen")
    def publish(period):
        return create_post(client, category="学科竞赛", title="组队参赛",
                           topic_name="校园创新赛", topic_period=period)["topic_id"]

    year = publish("2026")
    assert publish("2026年") == year
    edition = publish("第十五届")
    assert edition != year
    assert publish("第 十五 届") == edition
    login(client, "lin")
    path = f"/api/admin/topics/{edition}/period"
    assert client.patch(path, json={"period": "2026"}).status_code == 409
    assert client.patch(path, json={"period": "待定"}).status_code == 422
    assert client.patch(path, json={"period": "第16届"}).json()["period"] == "第16届"
