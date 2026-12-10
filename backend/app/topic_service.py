"""Shared topic identity and lifecycle helpers."""

import unicodedata
import sqlite3

from fastapi import HTTPException

from .db import now

TOPIC_CATEGORIES = {"课程项目", "学科竞赛"}


def normalize_topic_part(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    return " ".join(value.split()).casefold()


def topic_key(name: str, period: str) -> tuple[str, str]:
    return normalize_topic_part(name), normalize_topic_part(period)


def canonical_topic(db, topic):
    """Follow merge links and return the surviving topic row."""
    seen = set()
    while topic and topic["status"] == "merged":
        topic_id = topic["id"]
        if topic_id in seen:
            raise HTTPException(409, "主题合并关系异常，请联系管理员")
        seen.add(topic_id)
        topic = db.execute(
            "SELECT * FROM topics WHERE id=?", (topic["merged_into_id"],)
        ).fetchone()
    return topic


def resolve_post_topic(
    db,
    category: str,
    *,
    topic_id: int | None,
    name: str | None,
    period: str | None,
    creator_id: int,
    required: bool = False,
    allow_archived: bool = False,
    description: str = '',
):
    """Resolve an existing topic or create the user's new topic in the post transaction."""
    name = (name or "").strip()
    period = (period or "").strip()
    if category not in TOPIC_CATEGORIES:
        if topic_id is not None or name or period:
            raise HTTPException(422, "只有课程项目和学科竞赛招募可以关联主题")
        return None

    if topic_id is not None:
        topic = db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone()
        if not topic or topic["category"] != category:
            raise HTTPException(422, "所选主题不存在或分类不匹配")
        topic = canonical_topic(db, topic)
        if not topic or topic["category"] != category:
            raise HTTPException(409, "主题合并目标不可用，请重新选择")
        if topic["status"] != "active" and not allow_archived:
            raise HTTPException(409, "该主题已归档，请选择其他主题")
        return topic["id"]

    if not name and not period and not required:
        return None
    if not name or not period:
        raise HTTPException(422, "请填写主题名称和学期/届次")

    normalized_name, normalized_period = topic_key(name, period)
    topic = db.execute(
        "SELECT * FROM topics WHERE category=? AND normalized_name=? AND normalized_period=? "
        "ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'archived' THEN 1 ELSE 2 END,id LIMIT 1",
        (category, normalized_name, normalized_period),
    ).fetchone()
    if not topic:
        topic = db.execute(
            "SELECT t.* FROM topic_aliases a JOIN topics t ON t.id=a.topic_id "
            "WHERE a.category=? AND a.normalized_name=? AND a.normalized_period=?",
            (category, normalized_name, normalized_period),
        ).fetchone()
    if topic:
        topic = canonical_topic(db, topic)
        if not topic or topic["status"] != "active":
            raise HTTPException(409, "该主题已归档，请选择其他主题")
        return topic["id"]

    created = now()
    try:
        topic_id = db.execute(
            "INSERT INTO topics(category,name,period,normalized_name,normalized_period,created_by,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (category, name, period, normalized_name, normalized_period, creator_id, created, created),
        ).lastrowid
        db.execute('UPDATE topics SET description=? WHERE id=?', (description, topic_id))
        from .organizer_service import active_organizer, record
        creator = db.execute('SELECT * FROM users WHERE id=?', (creator_id,)).fetchone()
        if active_organizer(creator):
            db.execute("UPDATE topics SET manager_id=?,certification='organizer',certified_at=?,certified_by=? WHERE id=?", (creator_id, created, creator_id, topic_id))
            record(db, creator, 'topic.certification', '组织者创建官方主题', topic_id=topic_id)
        return topic_id
    except sqlite3.IntegrityError as exc:
        # A concurrent request may have created the same topic after the lookup.
        topic = db.execute(
            "SELECT id,status FROM topics WHERE category=? AND normalized_name=? AND normalized_period=?",
            (category, normalized_name, normalized_period),
        ).fetchone()
        if topic and topic["status"] == "active":
            return topic["id"]
        raise HTTPException(409, "创建主题失败，请刷新后重试") from exc


def topic_payload(topic, db=None):
    from .organizer_service import topic_identity
    return {
        **(topic_identity(db, topic) if db is not None else {}),
        "id": topic["id"],
        "category": topic["category"],
        "name": topic["name"],
        "period": topic["period"],
        "status": topic["status"],
        "merged_into_id": topic["merged_into_id"],
    }
