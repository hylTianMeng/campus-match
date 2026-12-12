"""Shared topic identity and lifecycle helpers."""

import re
import unicodedata
import sqlite3

from fastapi import HTTPException

from .db import now

TOPIC_CATEGORIES = {"课程项目", "学科竞赛", "学术科研", "兴趣活动", "公益实践"}
PERIOD_REQUIRED_CATEGORIES = {"课程项目", "学科竞赛"}


def normalize_topic_part(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    return " ".join(value.split()).casefold()


def topic_key(name: str, period: str) -> tuple[str, str]:
    return normalize_topic_part(name), normalize_topic_part(period)


def canonical_period(value: str) -> str:
    match = re.fullmatch(r'([0-9]{4})\s*年?\s*(秋季学期|春季学期|暑假|夏季学期|寒假)', normalize_topic_part(value))
    if not match or match[1] == '0000':
        raise HTTPException(422, '请填写四位年份和时段，例如 2026年秋季学期')
    return f'{match[1]}年{match[2]}'


def comparable_period(value: str) -> str:
    normalized = normalize_topic_part(value)
    match = re.fullmatch(r'([0-9]{4})\s*年?\s*(秋|秋季|春|春季|夏|夏季)', normalized)
    if match:
        season = {'秋': '秋季学期', '春': '春季学期', '夏': '夏季学期'}[match[2][0]]
        return f'{match[1]}年{season}'
    try:
        return canonical_period(normalized)
    except HTTPException:
        return normalized


def same_period(first: str, second: str) -> bool:
    return comparable_period(first) == comparable_period(second)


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
            raise HTTPException(422, "该分类暂不支持关联主题")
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

    if category in PERIOD_REQUIRED_CATEGORIES:
        if not name and not period and not required:
            return None
        if not name or not period:
            raise HTTPException(422, "请填写主题名称和学期/届次")
    else:
        if not name and not period and not required:
            return None
        if not name:
            raise HTTPException(422, "请填写主题名称")
        if period:
            raise HTTPException(422, "该分类主题无需填写学期或届次")

    try:
        standard_period = canonical_period(period) if category in PERIOD_REQUIRED_CATEGORIES else None
    except HTTPException:
        standard_period = None
    period = standard_period or period
    normalized_name, normalized_period = topic_key(name, period)
    topic = db.execute(
        "SELECT * FROM topics WHERE category=? AND normalized_name=? AND normalized_period=? "
        "AND status<>'merged'",
        (category, normalized_name, normalized_period),
    ).fetchone()
    if not topic:
        topic = db.execute(
            "SELECT t.* FROM topic_aliases a JOIN topics t ON t.id=a.topic_id "
            "WHERE a.category=? AND a.normalized_name=? AND a.normalized_period=?",
            (category, normalized_name, normalized_period),
        ).fetchone()
    if not topic and standard_period:
        candidates = db.execute(
            "SELECT * FROM topics WHERE category=? AND normalized_name=? AND status<>'merged' "
            "UNION SELECT t.* FROM topic_aliases a JOIN topics t ON t.id=a.topic_id "
            "WHERE a.category=? AND a.normalized_name=? AND t.status<>'merged'",
            (category, normalized_name, category, normalized_name),
        ).fetchall()
        matching = [row for row in candidates if same_period(row["period"], period)]
        if len(matching) > 1:
            raise HTTPException(409, "有多个同名同届的历史主题，请选择已有主题")
        topic = matching[0] if matching else None
    if topic:
        target = canonical_topic(db, topic)
        if target and same_period(target["period"], period) and target["status"] != "active":
            raise HTTPException(409, "该主题已归档，请选择其他主题")
        if target and same_period(target["period"], period):
            return target["id"]
    if category in PERIOD_REQUIRED_CATEGORIES and not standard_period:
        canonical_period(period)

    created = now()
    try:
        topic_id = db.execute(
            "INSERT INTO topics(category,name,period,normalized_name,normalized_period,created_by,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (category, name, period, normalized_name, normalized_period, creator_id, created, created),
        ).lastrowid
        db.execute('UPDATE topics SET description=? WHERE id=?', (description, topic_id))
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


def topic_payload(topic):
    return {
        "description": topic["description"],
        "official_url": topic["official_url"],
        "certification": topic["certification"],
        "certified_at": topic["certified_at"],
        "organization": topic["organization_label"],
        "id": topic["id"],
        "category": topic["category"],
        "name": topic["name"],
        "period": topic["period"],
        "status": topic["status"],
        "merged_into_id": topic["merged_into_id"],
    }
