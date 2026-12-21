"""Topic discovery, topic pages, and administrator lifecycle controls."""

from datetime import datetime, timedelta, timezone
import json
import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from ..auth import admin, optional_user
from ..organizer_service import active_organizer, manages_topic, organizer_identities, record
from ..db import write_db, get_db_readonly, now
from ..schemas import TopicAdminCreate, TopicAdminEdit, TopicAliasCreate, TopicArchive, TopicBatchMerge, TopicMerge, TopicPeriodEdit
from ..services import OPEN_POSITIONS_BY_POST, post_views
from ..topic_service import (
    PERIOD_REQUIRED_CATEGORIES,
    TOPIC_CATEGORIES,
    canonical_period,
    canonical_topic,
    normalize_topic_part,
    resolve_post_topic,
    same_period,
    save_topic_resources,
    topic_payload,
)

router = APIRouter(prefix="/api", tags=["主题专区"])


def _visible_posts_sql(is_admin: bool) -> tuple[str, list[int]]:
    return (
        "p.status='open' AND u.banned=0 AND u.deleted_at IS NULL "
        "AND (u.public_posts=1 OR ?=1) AND (p.taken_down=0 OR ?=1)",
        [int(is_admin), int(is_admin)],
    )


def _topic_counts(db, category: str, is_admin: bool, include_archived: bool = False):
    visibility, parameters = _visible_posts_sql(is_admin)
    rows = db.execute(
        "SELECT p.topic_id,count(DISTINCT p.id) AS recruitment_count,"
        "coalesce(sum(rs.vacancies),0) AS open_positions,max(p.created_at) AS latest_at "
        "FROM posts p JOIN topics t ON t.id=p.topic_id JOIN users u ON u.id=p.owner_id "
        f"LEFT JOIN ({OPEN_POSITIONS_BY_POST}) rs ON rs.post_id=p.id "
        f"WHERE t.category=? AND (t.status='active' OR (? AND t.status='archived')) AND {visibility} GROUP BY p.topic_id",
        [category, include_archived, *parameters],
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
    activity: bool = False,
    include_archived: bool = False,
    user=Depends(optional_user),
    db=Depends(get_db_readonly),
):
    if category not in TOPIC_CATEGORIES:
        raise HTTPException(422, "该分类暂不支持主题专区")
    include_private = bool(user and user["is_admin"] and not public_only)
    include_archived = include_archived and not for_posting
    summaries = _topic_counts(db, category, include_private, include_archived)
    use_heat = category == "学科竞赛" and not for_posting and not activity
    heat = _heat_counts(db, category, period, include_private) if use_heat else {}
    topics = db.execute(
        "SELECT * FROM topics WHERE category=? AND (status='active' OR (? AND status='archived')) ORDER BY name,period,id",
        (category, include_archived),
    ).fetchall()
    result = []
    for topic in topics:
        summary = summaries.get(topic["id"], {})
        hot = heat.get(topic["id"], {})
        if topic["status"] == "archived" and not summary:
            continue
        payload = topic_payload(topic)
        if not for_posting and topic["status"] == "active":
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
def topic_detail(
    topic_id: int,
    limit: int = Query(100, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user=Depends(optional_user),
    db=Depends(get_db_readonly),
):
    topic = db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
    if not topic:
        raise HTTPException(404, "主题不存在")
    if topic["status"] == "merged":
        target = canonical_topic(db, topic)
        return {"topic": topic_payload(topic), "merged_into_id": target["id"] if target else None, "posts": []}
    is_admin = bool(user and user["is_admin"])
    visibility, parameters = _visible_posts_sql(is_admin)
    matching_posts = f" FROM posts p JOIN users u ON u.id=p.owner_id WHERE p.topic_id=? AND {visibility}"
    count = db.execute("SELECT count(*)" + matching_posts, [topic_id, *parameters]).fetchone()[0]
    rows = db.execute(
        "SELECT p.*" + matching_posts + " ORDER BY p.created_at DESC,p.id DESC LIMIT ? OFFSET ?",
        [topic_id, *parameters, limit, offset],
    ).fetchall()
    merged_sources = db.execute(
        """WITH RECURSIVE sources(id) AS (
            SELECT id FROM topics WHERE merged_into_id=?
            UNION SELECT t.id FROM topics t JOIN sources s ON t.merged_into_id=s.id
        )
        SELECT t.* FROM topics t JOIN sources s ON s.id=t.id
        WHERE t.description<>'' OR t.official_url<>'' OR json_array_length(t.resources_json)>0
        ORDER BY t.name,t.id""",
        (topic_id,),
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
    if topic['status'] == 'active' and topic['certification'] == 'platform' and not topic['organization_id'] and user and user['verified']:
        claim_identities = [
            {'id': row['id'], 'organization': row['organization']}
            for row in organizer_identities(db, user, active=True)
            if my_claims.get(row['id'], {}).get('status') != 'pending'
        ]
    organizer = active_organizer(db, topic['organization_id'])
    if organizer and organizer['banned']:
        organizer = None
    return {
        "topic": topic_payload(topic, include_resources=True),
        "organizer": {'id': organizer['user_id'], 'name': organizer['name']} if organizer else None,
        "maintenance_status": 'maintained' if organizer else 'unmaintained' if topic['organization_id'] else 'unassigned',
        "can_edit": bool(user and not user['banned'] and (user['is_admin'] or (
            manages_topic(db, user, topic) and topic['status'] == 'active'))),
        "can_request_merge": manages_topic(db, user, topic) and topic['status'] == 'active',
        "can_claim": bool(claim_identities),
        "claim_identities": claim_identities,
        "my_claims": list(my_claims.values()),
        "merged_into_id": None,
        "recruitment_count": count,
        "posts": post_views(db, rows, user),
        "merged_sources": [topic_payload(source, include_resources=True) for source in merged_sources],
    }


@router.get("/admin/topics")
def admin_topics(
    certification: Optional[str] = Query(default=None, pattern=r'^(|platform|organizer)$'),
    user=Depends(admin),
    db=write_db,
):
    where = ""
    params = []
    if certification is not None:
        where = "WHERE t.certification=?"
        params.append(certification)
    rows = db.execute(
        "SELECT t.*,count(p.id) AS post_count,"
        "count(CASE WHEN p.status='open' THEN 1 END) AS active_post_count FROM topics t "
        "LEFT JOIN posts p ON p.topic_id=t.id "
        f"{where} GROUP BY t.id "
        "ORDER BY CASE t.status WHEN 'active' THEN 0 WHEN 'archived' THEN 1 ELSE 2 END,t.category,t.name,t.period",
        params,
    ).fetchall()
    result = []
    for topic in rows:
        item = {
            **topic_payload(topic),
            "post_count": topic["post_count"],
            "active_post_count": topic["active_post_count"],
            "has_information": bool(topic["description"] or topic["official_url"] or json.loads(topic["resources_json"])),
            "organization_key": topic["organization_key"],
        }
        item["aliases"] = [dict(alias) for alias in db.execute(
            "SELECT id,name,period FROM topic_aliases WHERE topic_id=? ORDER BY name,period", (topic["id"],)
        )]
        result.append(item)
    return result


@router.post("/admin/topics", status_code=201)
def create_admin_topic(data: TopicAdminCreate, user=Depends(admin), db=write_db):
    """管理员直接创建平台认证主题。"""
    if data.category not in TOPIC_CATEGORIES:
        raise HTTPException(422, "该分类暂不支持主题专区")
    period = canonical_period(data.period) if data.category in PERIOD_REQUIRED_CATEGORIES else ""
    before = {row["id"] for row in db.execute("SELECT id FROM topics WHERE category=?", (data.category,))}
    topic_id = resolve_post_topic(
        db, data.category, topic_id=None, name=data.name, period=period,
        creator_id=user["id"], required=True, description=data.description,
    )
    if topic_id in before:
        raise HTTPException(409, {"message": "该主题已存在", "topic_id": topic_id})
    db.execute(
        "UPDATE topics SET official_url=?,certification='platform',certified_at=?,certified_by=?,updated_at=? WHERE id=?",
        (data.official_url, now(), user["id"], now(), topic_id),
    )
    record(db, user, "topic.created", "平台认证", topic_id=topic_id)
    return topic_payload(db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone(), include_resources=True)


@router.patch("/admin/topics/{topic_id}/edit")
def edit_admin_topic(topic_id: int, data: TopicAdminEdit, user=Depends(admin), db=write_db):
    topic = db.execute("SELECT * FROM topics WHERE id=? AND status<>'merged'", (topic_id,)).fetchone()
    if not topic:
        raise HTTPException(404, "主题不存在或已合并")

    new_category = data.category or topic["category"]

    # period 迁移：必填类之间保留；非必填 → 必填须补 period；必填 → 非必填清空。
    if new_category in PERIOD_REQUIRED_CATEGORIES:
        if topic["category"] in PERIOD_REQUIRED_CATEGORIES:
            new_period = topic["period"]
        else:
            if not data.period:
                raise HTTPException(422, "切换到该分类需要填写学期或届次")
            new_period = canonical_period(data.period)
    else:
        new_period = ""

    new_name = (data.name or topic["name"]).strip()
    new_normalized_name = normalize_topic_part(new_name)
    new_normalized_period = normalize_topic_part(new_period)

    changed_key = (new_category, new_normalized_name, new_normalized_period) != (
        topic["category"], topic["normalized_name"], topic["normalized_period"],
    )
    if changed_key:
        if db.execute(
            "SELECT 1 FROM topics WHERE category=? AND normalized_name=? AND normalized_period=? "
            "AND id<>? AND status<>'merged'",
            (new_category, new_normalized_name, new_normalized_period, topic_id),
        ).fetchone() or db.execute(
            "SELECT 1 FROM topic_aliases WHERE category=? AND normalized_name=? AND normalized_period=? "
            "AND topic_id<>?",
            (new_category, new_normalized_name, new_normalized_period, topic_id),
        ).fetchone():
            raise HTTPException(409, "该名称和学期/届次已属于其他主题")

    alias_count = 0
    if new_category != topic["category"]:
        alias_count = db.execute("DELETE FROM topic_aliases WHERE topic_id=?", (topic_id,)).rowcount

    try:
        db.execute(
            "UPDATE topics SET name=?,category=?,period=?,normalized_name=?,normalized_period=?,"
            "description=COALESCE(?,description),updated_at=? WHERE id=?",
            (new_name, new_category, new_period, new_normalized_name, new_normalized_period,
             data.description, now(), topic_id),
        )
    except sqlite3.IntegrityError as exc:
        # 并发兜底：唯一索引 topic_canonical_key 命中时给出更友好的 409。
        raise HTTPException(409, "该名称已属于其他主题，请刷新后重试") from exc

    # 分类变化时，同步回写该主题下所有关联招募的分类，保持帖子分类与所属主题一致。
    if new_category != topic["category"]:
        db.execute(
            "UPDATE posts SET category=?,updated_at=? WHERE topic_id=?",
            (new_category, now(), topic_id),
        )

    # 若新规范名恰好与本主题某条别名重复（仅名称编辑、同分类时可能），删除该冗余别名。
    db.execute(
        "DELETE FROM topic_aliases WHERE topic_id=? AND category=? AND normalized_name=? AND normalized_period=?",
        (topic_id, new_category, new_normalized_name, new_normalized_period),
    )

    record(db, user, "topic.edited",
           f'名称「{topic["name"]}」→「{new_name}」；分类「{topic["category"]}」→「{new_category}」'
           + (f"；清理别名 {alias_count} 条" if alias_count else ""),
           topic_id=topic_id)
    return topic_payload(db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone(), include_resources=True)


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
    if source["organization_id"] and source["organization_id"] != target["organization_id"]:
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
