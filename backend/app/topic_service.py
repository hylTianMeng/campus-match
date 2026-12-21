"""Shared topic identity and lifecycle helpers."""

import re
import json
import unicodedata
import sqlite3

from fastapi import HTTPException

from .db import now

TOPIC_CATEGORIES = {"课程项目", "学科竞赛", "学术科研", "兴趣活动", "公益实践"}
PERIOD_REQUIRED_CATEGORIES = {"课程项目", "学科竞赛"}


def save_topic_resources(db, topic_id, user_id, resources):
    items = []
    attached = set()
    for resource in resources:
        item = resource.model_dump()
        if resource.type == 'attachment':
            attachment_id = resource.attachment_id
            row = db.execute(
                'SELECT filename FROM topic_attachments WHERE id=? AND '
                '(topic_id=? OR (topic_id IS NULL AND owner_id=?))',
                (attachment_id, topic_id, user_id),
            ).fetchone()
            if not row or attachment_id in attached:
                raise HTTPException(422, '主题附件不存在、重复或无权使用')
            item['filename'] = row['filename']
            attached.add(attachment_id)
        items.append(item)
    for row in db.execute('SELECT id FROM topic_attachments WHERE topic_id=?', (topic_id,)).fetchall():
        if row['id'] not in attached:
            db.execute('DELETE FROM topic_attachments WHERE id=?', (row['id'],))
    db.executemany('UPDATE topic_attachments SET topic_id=? WHERE id=?',
                   [(topic_id, attachment_id) for attachment_id in attached])
    db.execute('UPDATE topics SET resources_json=? WHERE id=?', (json.dumps(items, ensure_ascii=False), topic_id))


def normalize_topic_part(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    return " ".join(value.split()).casefold()


def topic_key(name: str, period: str) -> tuple[str, str]:
    return normalize_topic_part(name), normalize_topic_part(period)


def canonical_period(value: str, category: str = "课程项目") -> str:
    if category == "学科竞赛":
        compact = re.sub(r"\s+", "", normalize_topic_part(value))
        year = re.fullmatch(r"([0-9]{4})年?", compact)
        if year and year[1] != "0000":
            return f"{year[1]}年"
        if re.fullmatch(r"第([1-9][0-9]*|[一二三四五六七八九十百千万两][零〇一二三四五六七八九十百千万两]*)届", compact):
            return compact
        # 兼容已有竞赛主题和旧客户端的学期格式。
        try:
            return canonical_period(value)
        except HTTPException:
            raise HTTPException(422, "请填写赛事届次或年份，例如第十五届、2026年")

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
    resources=(),
):
    """Resolve an existing topic or create the user's new topic in the post transaction."""
    name = (name or "").strip()
    period = (period or "").strip()
    if resources and (topic_id is not None or not name):
        raise HTTPException(422, '主题资料只能随新主题一起创建')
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
        standard_period = canonical_period(period, category) if category in PERIOD_REQUIRED_CATEGORIES else None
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
        if target and (target["category"] != category or not same_period(target["period"], period)):
            raise HTTPException(409, "该名称已合并至其他分类或学期的主题，请选择目标主题或更换名称")
        if target and target["status"] != "active":
            raise HTTPException(409, "该主题已归档，请选择其他主题")
        if target:
            if resources or description.strip():
                raise HTTPException(409, {
                    'message': '已有同名主题。可选择该主题发布，或修改新主题名称以保留介绍和资料。',
                    'topic_id': target['id'],
                })
            return target["id"]
    if category in PERIOD_REQUIRED_CATEGORIES and not standard_period:
        canonical_period(period, category)

    created = now()
    try:
        topic_id = db.execute(
            "INSERT INTO topics(category,name,period,normalized_name,normalized_period,created_by,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (category, name, period, normalized_name, normalized_period, creator_id, created, created),
        ).lastrowid
        db.execute('UPDATE topics SET description=? WHERE id=?', (description, topic_id))
    except sqlite3.IntegrityError as exc:
        # A concurrent request may have created the same topic after the lookup.
        topic = db.execute(
            "SELECT id,status FROM topics WHERE category=? AND normalized_name=? AND normalized_period=?",
            (category, normalized_name, normalized_period),
        ).fetchone()
        if topic and topic["status"] == "active":
            if resources or description.strip():
                raise HTTPException(409, {
                    'message': '已有同名主题。可选择该主题发布，或修改新主题名称以保留介绍和资料。',
                    'topic_id': topic['id'],
                }) from exc
            return topic["id"]
        raise HTTPException(409, "创建主题失败，请刷新后重试") from exc
    if resources:
        save_topic_resources(db, topic_id, creator_id, resources)
    return topic_id


def topic_payload(topic, *, include_resources=False):
    payload = {
        "description": topic["description"],
        "official_url": topic["official_url"],
        "certification": topic["certification"],
        "certified_at": topic["certified_at"],
        "organization": topic["organization_label"],
        "organization_id": topic["organization_id"],
        "id": topic["id"],
        "category": topic["category"],
        "name": topic["name"],
        "period": topic["period"],
        "status": topic["status"],
        "merged_into_id": topic["merged_into_id"],
    }
    if include_resources:
        payload['resources'] = json.loads(topic['resources_json'])
    return payload
