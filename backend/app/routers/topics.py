"""Topic discovery, topic pages, and administrator lifecycle controls."""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query

from ..auth import admin, optional_user
from ..organizer_service import active_organizer, manages_topic, organizer_identities, record
from ..db import write_db, get_db_readonly, now
from ..schemas import TopicAliasCreate, TopicArchive, TopicBatchMerge, TopicMerge, TopicPeriodEdit
from ..services import post_view
from ..topic_service import (
    PERIOD_REQUIRED_CATEGORIES,
    TOPIC_CATEGORIES,
    canonical_period,
    canonical_topic,
    normalize_topic_part,
    same_period,
    topic_payload,
)

router = APIRouter(prefix="/api", tags=["主题专区"])


def _visible_posts_sql(is_admin: bool) -> tuple[str, list[int]]:
    return (
        "p.status='open' AND u.banned=0 AND u.deleted_at IS NULL "
        "AND (u.public_posts=1 OR ?=1) AND (p.taken_down=0 OR ?=1)",
        [int(is_admin), int(is_admin)],
    )


def _topic_counts(db, category: str, is_admin: bool):
    visibility, parameters = _visible_posts_sql(is_admin)
    rows = db.execute(
        "SELECT p.topic_id,count(DISTINCT p.id) AS recruitment_count,"
        "coalesce(sum(rs.vacancies),0) AS open_positions,max(p.created_at) AS latest_at "
        "FROM posts p JOIN topics t ON t.id=p.topic_id JOIN users u ON u.id=p.owner_id "
        "LEFT JOIN (SELECT r.post_id,sum(CASE WHEN r.accepting=1 "
        "THEN max(r.capacity-coalesce(a.accepted,0),0) ELSE 0 END) AS vacancies "
        "FROM roles r LEFT JOIN (SELECT role_id,count(*) AS accepted FROM applications "
        "WHERE status='accepted' GROUP BY role_id) a ON a.role_id=r.id GROUP BY r.post_id) rs ON rs.post_id=p.id "
        f"WHERE t.category=? AND t.status='active' AND {visibility} GROUP BY p.topic_id",
        [category, *parameters],
    ).fetchall()
    return {row["topic_id"]: dict(row) for row in rows}


def _heat_counts(db, category: str, period: str, is_admin: bool):
    duration_hours = 24 if period == "day" else 24 * 7
    tau_hours = duration_hours
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=duration_hours)).isoformat()
    visibility, parameters = _visible_posts_sql(is_admin)
    posts = db.execute(
        "SELECT p.id,p.topic_id,p.created_at FROM posts p JOIN topics t ON t.id=p.topic_id "
        "JOIN users u ON u.id=p.owner_id "
        f"WHERE t.category=? AND t.status='active' AND {visibility} AND p.created_at>=? "
        "ORDER BY p.created_at DESC,p.id DESC",
        [category, *parameters, cutoff],
    ).fetchall()
    grouped = {}
    now_dt = datetime.now(timezone.utc)
    for post in posts:
        created_at = datetime.fromisoformat(post["created_at"].replace("Z", "+00:00"))
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        age_hours = max(0.0, (now_dt - created_at.astimezone(timezone.utc)).total_seconds() / 3600)
        decay = 1 / (1 + age_hours / tau_hours)
        item = grouped.setdefault(post["topic_id"], {
            "recruitment_count": 0, "open_positions": 0, "favorite_users": set(),
            "weighted_recruitments": 0.0, "weighted_positions": 0.0, "latest_at": post["created_at"],
        })
        item["recruitment_count"] += 1
        item["weighted_recruitments"] += decay
    for role in db.execute(
        "SELECT p.id AS post_id,p.topic_id,p.created_at,r.capacity,r.accepting,count(a.id) AS accepted "
        "FROM roles r JOIN posts p ON p.id=r.post_id JOIN topics t ON t.id=p.topic_id "
        "JOIN users u ON u.id=p.owner_id LEFT JOIN applications a ON a.role_id=r.id AND a.status='accepted' "
        f"WHERE t.category=? AND t.status='active' AND {visibility} AND p.status='open' AND p.created_at>=? "
        "GROUP BY r.id",
        [category, *parameters, cutoff],
    ):
        if not role["accepting"]:
            continue
        vacancies = max(0, role["capacity"] - role["accepted"])
        if not vacancies:
            continue
        created_at = datetime.fromisoformat(role["created_at"].replace("Z", "+00:00"))
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        age_hours = max(0.0, (now_dt - created_at.astimezone(timezone.utc)).total_seconds() / 3600)
        decay = 1 / (1 + age_hours / tau_hours)
        item = grouped.get(role["topic_id"])
        if item:
            item["open_positions"] += vacancies
            item["weighted_positions"] += vacancies * decay

    for favorite in db.execute(
        "SELECT DISTINCT p.topic_id,f.user_id FROM favorites f JOIN posts p ON p.id=f.post_id "
        "JOIN topics t ON t.id=p.topic_id JOIN users u ON u.id=p.owner_id "
        "JOIN users fu ON fu.id=f.user_id "
        f"WHERE t.category=? AND t.status='active' AND {visibility} AND p.status='open' "
        "AND fu.banned=0 AND fu.deleted_at IS NULL",
        [category, *parameters],
    ):
        if favorite["topic_id"] in grouped:
            grouped[favorite["topic_id"]]["favorite_users"].add(favorite["user_id"])

    for item in grouped.values():
        item["favorite_count"] = len(item.pop("favorite_users"))
    return grouped


@router.get("/topics")
def list_topics(
    category: str = Query(...),
    period: str = Query("week", pattern="^(day|week)$"),
    for_posting: bool = False,
    public_only: bool = False,
    user=Depends(optional_user),
    db=Depends(get_db_readonly),
):
    if category not in TOPIC_CATEGORIES:
        raise HTTPException(422, "该分类暂不支持主题专区")
    include_private = bool(user and user["is_admin"] and not public_only)
    summaries = _topic_counts(db, category, include_private)
    use_heat = category == "学科竞赛" and not for_posting
    heat = _heat_counts(db, category, period, include_private) if use_heat else {}
    topics = db.execute(
        "SELECT * FROM topics WHERE category=? AND status='active' ORDER BY name,period,id",
        (category,),
    ).fetchall()
    result = []
    for topic in topics:
        summary = summaries.get(topic["id"], {})
        hot = heat.get(topic["id"], {})
        payload = topic_payload(topic)
        if not for_posting:
            if use_heat and not hot.get("recruitment_count") and not payload['certification']:
                continue
            if not use_heat and not summary.get("recruitment_count") and not payload['certification']:
                continue
        result.append({
            **payload,
            "recruitment_count": hot.get("recruitment_count", summary.get("recruitment_count", 0)),
            "open_positions": hot.get("open_positions", summary.get("open_positions", 0)),
            "favorite_count": hot.get("favorite_count", 0),
            "latest_at": hot.get("latest_at", summary.get("latest_at")),
            "period": topic["period"],
        })
    if use_heat:
        max_favorites = max((x["favorite_count"] for x in result), default=0)
        max_weighted_recruitments = max((x.get("weighted_recruitments", 0.0) for x in heat.values()), default=0.0)
        max_weighted_positions = max((x.get("weighted_positions", 0.0) for x in heat.values()), default=0.0)
        for item in result:
            metrics = heat.get(item["id"], {})
            recruitment = metrics.get("weighted_recruitments", 0.0)
            positions = metrics.get("weighted_positions", 0.0)
            favorites = item["favorite_count"]
            item["heat_score"] = (
                0.5 * (recruitment / max_weighted_recruitments if max_weighted_recruitments else 0)
                + 0.3 * (positions / max_weighted_positions if max_weighted_positions else 0)
                + 0.2 * (favorites / max_favorites if max_favorites else 0)
            )
        result.sort(key=lambda x: (x.get("heat_score", 0), x["recruitment_count"], x["open_positions"], x["favorite_count"]), reverse=True)
    else:
        result.sort(key=lambda x: (x.get("latest_at") or "", x["name"], x["period"]), reverse=True)
    return result


@router.get("/topics/{topic_id}")
def topic_detail(topic_id: int, user=Depends(optional_user), db=Depends(get_db_readonly)):
    topic = db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
    if not topic:
        raise HTTPException(404, "主题不存在")
    if topic["status"] == "merged":
        target = canonical_topic(db, topic)
        return {"topic": topic_payload(topic), "merged_into_id": target["id"] if target else None, "posts": []}
    is_admin = bool(user and user["is_admin"])
    visibility, parameters = _visible_posts_sql(is_admin)
    rows = db.execute(
        "SELECT p.* FROM posts p JOIN users u ON u.id=p.owner_id "
        f"WHERE p.topic_id=? AND {visibility} ORDER BY p.created_at DESC,p.id DESC LIMIT 100",
        [topic_id, *parameters],
    ).fetchall()
    my_claims = {}
    if user and not user['banned']:
        for claim in db.execute(
            'SELECT r.identity_id,i.organization,r.status,r.reason FROM topic_claim_requests r '
            'JOIN organizer_identities i ON i.id=r.identity_id '
            'WHERE r.topic_id=? AND i.user_id=? ORDER BY r.id DESC',
            (topic_id, user['id']),
        ):
            my_claims.setdefault(claim['identity_id'], dict(claim))
    claim_identities = []
    if topic['status'] == 'active' and topic['certification'] == 'platform' and not topic['organization_key'] and user and user['verified']:
        claim_identities = [
            {'id': row['id'], 'organization': row['organization']}
            for row in organizer_identities(db, user, active=True)
            if my_claims.get(row['id'], {}).get('status') != 'pending'
        ]
    organizer = active_organizer(db, topic['organization_key'])
    if organizer and organizer['banned']:
        organizer = None
    return {
        "topic": topic_payload(topic, include_resources=True),
        "organizer": {'id': organizer['user_id'], 'name': organizer['name']} if organizer else None,
        "maintenance_status": 'maintained' if organizer else 'unmaintained' if topic['organization_key'] else 'unassigned',
        "can_edit": bool(user and not user['banned'] and (user['is_admin'] or (
            manages_topic(db, user, topic) and topic['status'] == 'active'))),
        "can_request_merge": manages_topic(db, user, topic) and topic['status'] == 'active',
        "can_claim": bool(claim_identities),
        "claim_identities": claim_identities,
        "my_claims": list(my_claims.values()),
        "merged_into_id": None,
        "recruitment_count": len(rows),
        "posts": [post_view(db, post, user) for post in rows],
    }


@router.get("/admin/topics")
def admin_topics(user=Depends(admin), db=write_db):
    rows = db.execute(
        "SELECT t.*,count(DISTINCT p.id) AS post_count FROM topics t "
        "LEFT JOIN posts p ON p.topic_id=t.id GROUP BY t.id "
        "ORDER BY CASE t.status WHEN 'active' THEN 0 WHEN 'archived' THEN 1 ELSE 2 END,t.category,t.name,t.period"
    ).fetchall()
    result = []
    for topic in rows:
        item = {**topic_payload(topic), "post_count": topic["post_count"], "organization_key": topic["organization_key"]}
        item["aliases"] = [dict(alias) for alias in db.execute(
            "SELECT id,name,period FROM topic_aliases WHERE topic_id=? ORDER BY name,period", (topic["id"],)
        )]
        result.append(item)
    return result


@router.post("/admin/topics/{topic_id}/aliases", status_code=201)
def add_topic_alias(topic_id: int, data: TopicAliasCreate, user=Depends(admin), db=write_db):
    topic = db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
    if not topic or topic["status"] == "merged":
        raise HTTPException(404, "主题不存在或已合并")
    name = data.name.strip()
    period = data.period.strip()
    if topic["category"] in PERIOD_REQUIRED_CATEGORIES and not period:
        raise HTTPException(422, "请填写别名对应的学期或届次")
    if topic["category"] not in PERIOD_REQUIRED_CATEGORIES and period:
        raise HTTPException(422, "该分类主题别名无需填写学期或届次")
    normalized_name = normalize_topic_part(name)
    normalized_period = normalize_topic_part(period)
    if (normalized_name, normalized_period) == (topic["normalized_name"], topic["normalized_period"]):
        return {"ok": True}
    canonical = db.execute(
        "SELECT id FROM topics WHERE category=? AND normalized_name=? AND normalized_period=? AND status<>'merged'",
        (topic["category"], normalized_name, normalized_period),
    ).fetchone()
    alias = db.execute(
        "SELECT topic_id FROM topic_aliases WHERE category=? AND normalized_name=? AND normalized_period=?",
        (topic["category"], normalized_name, normalized_period),
    ).fetchone()
    if (canonical and canonical["id"] != topic_id) or (alias and alias["topic_id"] != topic_id):
        raise HTTPException(409, "该名称和学期/届次已属于其他主题")
    db.execute(
        "INSERT OR IGNORE INTO topic_aliases(topic_id,category,name,period,normalized_name,normalized_period,created_at) VALUES(?,?,?,?,?,?,?)",
        (topic_id, topic["category"], name, period, normalized_name, normalized_period, now()),
    )
    return {"ok": True}


@router.patch("/admin/topics/{topic_id}")
def set_topic_archived(topic_id: int, data: TopicArchive, user=Depends(admin), db=write_db):
    topic = db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
    if not topic or topic["status"] == "merged":
        raise HTTPException(404, "主题不存在或已合并")
    status = "archived" if data.archived else "active"
    db.execute("UPDATE topics SET status=?,updated_at=? WHERE id=?", (status, now(), topic_id))
    return {"ok": True, "status": status}


@router.post("/admin/topics/{topic_id}/merge")
def merge_topic(topic_id: int, data: TopicMerge, user=Depends(admin), db=write_db):
    source = db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
    target = db.execute("SELECT * FROM topics WHERE id=?", (data.target_topic_id,)).fetchone()
    if not source or not target or source["status"] == "merged":
        raise HTTPException(404, "主题不存在或已合并")
    if source["id"] == target["id"] or source["category"] != target["category"]:
        raise HTTPException(422, "只能将主题合并到同分类的其他主题")
    target = canonical_topic(db, target)
    if not target or target["status"] != "active":
        raise HTTPException(409, "合并目标必须是有效主题")
    if source["id"] == target["id"]:
        raise HTTPException(422, "主题不能合并到自身或自己的合并目标")
    if not same_period(source["period"], target["period"]):
        raise HTTPException(422, "只能合并同学期或同届次的主题")
    if source["organization_key"] and source["organization_key"] != target["organization_key"]:
        raise HTTPException(409, "有负责组织的主题只能合并至同一组织的主题")

    source_key = (source["normalized_name"], source["normalized_period"])
    target_key = (target["normalized_name"], target["normalized_period"])
    if source_key != target_key:
        db.execute(
            "UPDATE topic_aliases SET topic_id=? WHERE category=? AND normalized_name=? AND normalized_period=?",
            (target["id"], source["category"], *source_key),
        )
        db.execute(
            "INSERT OR IGNORE INTO topic_aliases(topic_id,category,name,period,normalized_name,normalized_period,created_at) VALUES(?,?,?,?,?,?,?)",
            (target["id"], source["category"], source["name"], source["period"], *source_key, now()),
        )
    db.execute("UPDATE topic_aliases SET topic_id=? WHERE topic_id=?", (target["id"], source["id"]))
    db.execute("UPDATE posts SET topic_id=? WHERE topic_id=?", (target["id"], source["id"]))
    db.execute("UPDATE topics SET status='merged',merged_into_id=?,updated_at=? WHERE id=?", (target["id"], now(), source["id"]))
    db.execute("UPDATE topics SET updated_at=? WHERE id=?", (now(), target["id"]))
    record(db, user, 'topic.merged', f'来源主题 #{source["id"]}；目标主题 #{target["id"]}', topic_id=target['id'])
    return {"ok": True, "topic_id": target["id"]}


@router.post("/admin/topics/merge")
def merge_topics(data: TopicBatchMerge, user=Depends(admin), db=write_db):
    if len(data.source_ids) != len(set(data.source_ids)):
        raise HTTPException(422, "每个来源主题只可选择一次")
    for source_id in data.source_ids:
        merge_topic(source_id, data, user, db)
    return {"ok": True, "topic_id": data.target_topic_id}


@router.patch("/admin/topics/{topic_id}/period")
def edit_topic_period(topic_id: int, data: TopicPeriodEdit, user=Depends(admin), db=write_db):
    topic = db.execute("SELECT * FROM topics WHERE id=? AND status<>'merged'", (topic_id,)).fetchone()
    if not topic:
        raise HTTPException(404, "主题不存在或已合并")
    if topic["category"] not in PERIOD_REQUIRED_CATEGORIES:
        raise HTTPException(422, "该分类主题没有学期或届次")
    period = canonical_period(data.period)
    if period == topic["period"]:
        return topic_payload(topic)
    key = normalize_topic_part(period)
    aliases = [
        row for row in db.execute("SELECT * FROM topic_aliases WHERE topic_id=?", (topic_id,))
        if same_period(row["period"], topic["period"])
    ]
    names = {topic["normalized_name"], *(alias["normalized_name"] for alias in aliases)}
    for name in names:
        matching = db.execute(
            "SELECT period FROM topics WHERE category=? AND normalized_name=? AND id<>? AND status<>'merged' "
            "UNION ALL SELECT period FROM topic_aliases WHERE category=? AND normalized_name=? AND topic_id<>?",
            (topic["category"], name, topic_id, topic["category"], name, topic_id),
        )
        if any(same_period(row["period"], period) for row in matching):
            raise HTTPException(409, "更正后的学期或届次与另一主题或别名冲突")
    db.execute("UPDATE topics SET period=?,normalized_period=?,updated_at=? WHERE id=?", (period, key, now(), topic_id))
    db.executemany("DELETE FROM topic_aliases WHERE id=?", [(alias["id"],) for alias in aliases])
    for alias in aliases:
        if alias["normalized_name"] != topic["normalized_name"]:
            db.execute(
                "INSERT OR IGNORE INTO topic_aliases(topic_id,category,name,period,normalized_name,normalized_period,created_at) VALUES(?,?,?,?,?,?,?)",
                (topic_id, topic["category"], alias["name"], period, alias["normalized_name"], key, alias["created_at"]),
            )
    record(db, user, 'topic.period_edited', f'{topic["period"]} → {period}', topic_id=topic_id)
    return topic_payload(db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone())
