import json
from datetime import datetime, timedelta, timezone
from urllib.parse import quote
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response
from ..db import write_db, get_db_readonly, now, notify
from ..auth import optional_user, current_user, student, avatar_url
from ..schemas import ROLE_OPTIONS, PostCreate, PostEdit, ApplicationCreate, Decision, ApplicationBan, Draft, AttachmentUpload
from ..services import OPEN_POSITIONS_BY_POST, academic_mismatch, require_post, require_owner, require_open, post_view, post_views, decide, legacy_attachment, transition

from ..attachments import attachment_response, decode_attachment
from ..governance import require_visible, require_interaction, blocked
from ..recruitment_embeddings import semantic_scores
from ..recruitment_search import (
    MAX_QUERY_LENGTH, PUBLIC_RECRUITMENT, RELEVANCE_ORDER, every_term, field_contains,
    matching_posts, search_terms, spelling_suggestion, topic_match,
)
from ..topic_service import resolve_post_topic

router = APIRouter(prefix="/api", tags=["招募与申请"])



options_router = APIRouter(prefix="/api")


@options_router.get("/role-options")
def role_options():
    return ROLE_OPTIONS


def attachment_for_post(db, attachment_id, user, post_id=None):
    if attachment_id is None:
        return None
    row = db.execute(
        "SELECT id,post_id FROM attachments WHERE id=? AND owner_id=?",
        (attachment_id, user["id"]),
    ).fetchone()
    if not row or row["post_id"] not in (None, post_id):
        raise HTTPException(422, "附件不存在或已用于其他招募")
    return row


def information_attachment_ids(extras):
    items = extras.get("items", []) if isinstance(extras, dict) else extras.items
    return [
        item["attachment_id"] if isinstance(item, dict) else item.attachment_id
        for item in items if (item.get("type") if isinstance(item, dict) else item.type) == "attachment"
    ]


def validate_attachments(db, extras, user, post_id=None, legacy_id=None):
    ids = information_attachment_ids(extras)
    if legacy_id is not None:
        ids.append(legacy_id)
    if len(ids) != len(set(ids)):
        raise HTTPException(422, "同一附件不能重复用于多个信息项")
    for attachment_id in ids:
        attachment_for_post(db, attachment_id, user, post_id)
    return ids


def copy_draft_attachment(db, table, attachment_id, owner_id, *, attached_only=False):
    columns = "owner_id,filename,content"
    if table == "attachments":
        columns += ",content_type"
    source = " AND post_id IS NOT NULL" if table == "attachments" else " AND topic_id IS NOT NULL"
    cursor = db.execute(
        f"INSERT INTO {table}({columns},created_at) "
        f"SELECT {columns},? FROM {table} WHERE id=? AND owner_id=?" + (source if attached_only else ""),
        (now(), attachment_id, owner_id),
    )
    return cursor.lastrowid if cursor.rowcount == 1 else None


def draft_attachment_items(payload):
    extras = payload.get("extras")
    for table, entries in (
        ("attachments", extras.get("items") if isinstance(extras, dict) else None),
        ("topic_attachments", payload.get("topic_resources")),
    ):
        if isinstance(entries, list):
            for item in entries:
                if isinstance(item, dict) and item.get("type") == "attachment":
                    yield table, item
    yield "attachments", payload


def restore_shared_draft_attachments(db, data, payload, owner_id):
    # Drafts copied by older releases may still reference a file already published by another copy.
    draft_ids = {
        (table, item["attachment_id"])
        for table, item in draft_attachment_items(payload)
        if type(item.get("attachment_id")) is int
    }
    copies = {}

    def restore(table, item):
        key = (table, item.attachment_id)
        if key in draft_ids:
            if key not in copies:
                copies[key] = copy_draft_attachment(db, *key, owner_id, attached_only=True)
            if copies[key] is not None:
                item.attachment_id = copies[key]

    for item in data.extras.items:
        if item.type == "attachment":
            restore("attachments", item)
    for item in data.topic_resources:
        if item.type == "attachment":
            restore("topic_attachments", item)
    restore("attachments", data)


@router.post("/attachments", status_code=201)
def upload_attachment(data: AttachmentUpload, user=Depends(student), db=write_db):
    filename, content_type, content = decode_attachment(data)
    referenced = set()
    for row in db.execute("SELECT payload FROM drafts WHERE user_id=?", (user["id"],)):
        payload = json.loads(row["payload"])
        if isinstance(payload.get("attachment_id"), int):
            referenced.add(payload["attachment_id"])
        extras = payload.get("extras")
        items = extras.get("items", []) if isinstance(extras, dict) else []
        if isinstance(items, list):
            for item in items:
                if isinstance(item, dict) and isinstance(item.get("attachment_id"), int):
                    referenced.add(item["attachment_id"])
    cutoff = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    for row in db.execute(
        "SELECT id FROM attachments WHERE owner_id=? AND post_id IS NULL AND created_at<?",
        (user["id"], cutoff),
    ).fetchall():
        if row["id"] not in referenced:
            db.execute("DELETE FROM attachments WHERE id=?", (row["id"],))
    attachment_id = db.execute(
        "INSERT INTO attachments(owner_id,filename,content_type,content,created_at) VALUES(?,?,?,?,?)",
        (user["id"], filename, content_type, content, now()),
    ).lastrowid
    return {"id": attachment_id, "filename": filename, "size": len(content)}


@router.get("/attachments/{attachment_id}/metadata")
def own_attachment_metadata(attachment_id: int, user=Depends(current_user), db=Depends(get_db_readonly)):
    row = db.execute(
        "SELECT filename FROM attachments WHERE id=? AND owner_id=?", (attachment_id, user["id"])
    ).fetchone()
    if not row:
        raise HTTPException(404, "附件不存在")
    return {"filename": row["filename"]}


@router.get("/attachments/{attachment_id}")
def own_attachment(
    attachment_id: int, preview: bool = False, user=Depends(current_user), db=Depends(get_db_readonly),
):
    row = db.execute(
        "SELECT filename,content FROM attachments WHERE id=? AND owner_id=?", (attachment_id, user["id"])
    ).fetchone()
    return attachment_response(row, preview)


@router.get("/posts/{post_id}/attachment")
@router.get("/posts/{post_id}/attachments/{attachment_id}")
def download_attachment(post_id: int, attachment_id: int | None = None, user=Depends(optional_user), db=Depends(get_db_readonly)):
    post = require_post(db, post_id)
    require_visible(db, post, user)
    if attachment_id is None:
        legacy = legacy_attachment(db, post)
        attachment_id = legacy["id"] if legacy else None
    row = db.execute(
        "SELECT filename,content FROM attachments WHERE post_id=? AND id=?", (post_id, attachment_id)
    ).fetchone()
    if not row:
        raise HTTPException(404, "附件不存在")
    return Response(
        content=row["content"],
        media_type="application/octet-stream",
        headers={"Content-Disposition": "attachment; filename*=UTF-8''" + quote(row["filename"]),
                 "X-Content-Type-Options": "nosniff"},
    )


@router.get("/categories")
def categories(db=Depends(get_db_readonly)):
    return [r["name"] for r in db.execute("SELECT name FROM categories ORDER BY id")]


@router.get("/post-tags")
def post_tags(db=write_db):
    rows = db.execute(
        "SELECT value FROM posts p JOIN users u ON u.id=p.owner_id "
        f"JOIN JSON_TABLE(p.tags, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) json_values WHERE {PUBLIC_RECRUITMENT} "
        "AND value<>'' GROUP BY value ORDER BY count(*) DESC,value"
    ).fetchall()
    return [row["value"] for row in rows]


def _post_matches(db, request, q, terms, visibility, *, category="", tag="", fuzzy=False, unthemed_only=False, themed_only=False):
    matches, params = matching_posts(visibility, terms, category, tag, unthemed_only=unthemed_only, themed_only=themed_only)
    if not fuzzy or not terms:
        return matches, params, None

    query = " ".join(q.split())
    if not db.execute(matches + "SELECT 1 FROM matches LIMIT 1", params).fetchone():
        suggestion = spelling_suggestion(db, query, category, tag, unthemed_only=unthemed_only, themed_only=themed_only)
        if suggestion:
            return matches, params, suggestion

    embedder = getattr(request.app.state, "recruitment_embedder", None)
    if len(query) >= (3 if query.isascii() else 2):
        semantic = semantic_scores(db, embedder, query)
        if semantic:
            matches, params = matching_posts(visibility, terms, category, tag, semantic, unthemed_only=unthemed_only, themed_only=themed_only)
    return matches, params, None


@router.get("/search/suggestions")
def search_suggestions(
    request: Request,
    q: str = Query(..., min_length=1, max_length=MAX_QUERY_LENGTH),
    db=Depends(get_db_readonly),
):
    terms = search_terms(db, q)
    if not terms:
        return []

    matches, params, correction = _post_matches(db, request, q, terms, PUBLIC_RECRUITMENT, fuzzy=True)
    suggestions = []
    if correction:
        suggestions.append({"type": "query", "label": correction})
    posts = db.execute(
        matches + f"""
        SELECT m.id,m.title,m.category,t.name AS topic_name FROM matches m
        LEFT JOIN topics t ON t.id=m.topic_id
        ORDER BY {RELEVANCE_ORDER},m.created_at DESC,m.id DESC LIMIT 5
        """,
        params,
    ).fetchall()
    suggestions.extend({
        "type": "post", "id": row["id"], "label": row["title"],
        "description": " · ".join(filter(None, (row["category"], row["topic_name"]))),
    } for row in posts)

    term_cte = "WITH terms(term) AS (SELECT value FROM JSON_TABLE(?, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) json_values) "
    term_params = (params[0],)
    topics = db.execute(
        term_cte + f"""
        SELECT t.id,t.name,t.period,t.category FROM topics t
        WHERE t.status='active' AND {every_term(topic_match())}
        AND EXISTS (
            SELECT 1 FROM posts p JOIN users u ON u.id=p.owner_id
            WHERE p.topic_id=t.id AND {PUBLIC_RECRUITMENT}
        )
        ORDER BY t.category,t.name,t.period,t.id LIMIT 3
        """,
        term_params,
    ).fetchall()
    suggestions.extend({
        "type": "topic", "id": row["id"], "label": row["name"],
        "description": " · ".join(filter(None, (row["category"], row["period"]))),
    } for row in topics)

    categories = db.execute(
        term_cte + f"SELECT name FROM categories WHERE {every_term(field_contains('name'))} ORDER BY id LIMIT 5",
        term_params,
    ).fetchall()
    suggestions.extend({
        "type": "category", "label": row["name"], "description": "进入分区",
    } for row in categories)

    tags = db.execute(
        term_cte + f"""
        SELECT j.value FROM posts p JOIN users u ON u.id=p.owner_id JOIN JSON_TABLE(p.tags, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) j
        WHERE {PUBLIC_RECRUITMENT} AND j.value<>'' AND {every_term(field_contains('j.value'))}
        GROUP BY j.value ORDER BY count(*) DESC,j.value LIMIT 5
        """,
        term_params,
    ).fetchall()
    suggestions.extend({
        "type": "tag", "label": row["value"], "description": "小标签",
    } for row in tags)
    return suggestions


@router.get("/posts")
def posts(
    request: Request,
    q: str = Query("", max_length=MAX_QUERY_LENGTH),
    category: str = "",
    tag: list[str] = Query(default=[]),
    sort: str = "",
    public_only: bool = False,
    limit: int = Query(100, ge=1, le=100),
    offset: int = Query(0, ge=0),
    include_total: bool = False,
    include_open_positions: bool = False,
    fuzzy: bool = False,
    unthemed_only: bool = False,
    themed_only: bool = False,
    user=Depends(optional_user),
    db=Depends(get_db_readonly),
):
    if themed_only and unthemed_only:
        raise HTTPException(422, "不能同时筛选已关联和未关联主题")
    terms = search_terms(db, q)
    visibility = PUBLIC_RECRUITMENT
    if user and user["is_admin"] and not public_only:
        visibility = "p.status='open' AND u.banned=0 AND u.deleted_at IS NULL"
    matches, params, suggestion = _post_matches(
        db, request, q, terms, visibility, category=category, tag=tag, fuzzy=fuzzy,
        unthemed_only=unthemed_only, themed_only=themed_only,
    )

    order = "m.created_at DESC,m.id DESC"
    if sort == "deadline":
        order = "m.deadline ASC,m.id DESC"
    elif terms and sort in ("", "relevance"):
        order = RELEVANCE_ORDER + "," + order

    rows = db.execute(
        matches + f"""
        SELECT p.* FROM matches m JOIN posts p ON p.id=m.id
        ORDER BY {order} LIMIT ? OFFSET ?
        """,
        (*params, limit, offset),
    ).fetchall()
    items = post_views(db, rows, user)
    if include_total:
        total = db.execute(matches + "SELECT count(*) FROM matches", params).fetchone()[0]
        result = {"items": items, "total": total}
        if include_open_positions:
            result["open_positions"] = db.execute(
                matches + "SELECT coalesce(sum(r.vacancies),0) FROM matches m "
                f"JOIN ({OPEN_POSITIONS_BY_POST}) r ON r.post_id=m.id",
                params,
            ).fetchone()[0]
        if suggestion and total == 0 and offset == 0:
            result["spelling_suggestion"] = suggestion
        return result
    return items


@router.get("/posts/{post_id}")
def detail(post_id: int, user=Depends(optional_user), db=Depends(get_db_readonly)):
    post = require_post(db, post_id)
    require_visible(db, post, user)
    view = post_view(db, post, user)
    if user:
        view["my_applications"] = [
            dict(row) for row in db.execute(
                """SELECT id,role_id,status FROM applications
                WHERE post_id=? AND user_id=? AND status IN ('pending','accepted')""",
                (post_id, user["id"]),
            )
        ]
    return view


@router.post("/posts", status_code=201)
def create(data: PostCreate, user=Depends(student), db=write_db):
    if not db.execute(
        "SELECT 1 FROM categories WHERE name=?", (data.category,)
    ).fetchone():
        raise HTTPException(422, "请选择系统分类")
    if data.draft_id is not None:
        draft = db.execute("SELECT payload FROM drafts WHERE id=? AND user_id=?", (data.draft_id, user["id"])).fetchone()
        if not draft:
            raise HTTPException(404, "草稿不存在")
        restore_shared_draft_attachments(db, data, json.loads(draft["payload"]), user["id"])
    attachment_ids = validate_attachments(db, data.extras, user, legacy_id=data.attachment_id)
    topic_id = resolve_post_topic(
        db, data.category, topic_id=data.topic_id, name=data.topic_name,
        period=data.topic_period, creator_id=user["id"],
        description=data.topic_description,
        resources=data.topic_resources,
    )
    created_at = now()
    post_id = db.execute(
        "INSERT INTO posts(owner_id,title,category,description,tags,place,deadline,event_time,extras,created_at,updated_at,topic_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            user["id"],
            data.title,
            data.category,
            data.description,
            json.dumps(data.tags, ensure_ascii=False),
            data.place,
            data.deadline.isoformat(),
            data.event_time,
            data.extras.model_dump_json(),
            created_at,
            created_at,
            topic_id,
        ),
    ).lastrowid
    for role in data.roles:
        db.execute(
            "INSERT INTO roles(post_id,name,capacity,description,tags,accepting,grades,schools) VALUES(?,?,?,?,?,?,?,?)",
            (
                post_id,
                role.name,
                role.capacity,
                role.description,
                json.dumps(role.tags, ensure_ascii=False),
                role.accepting, json.dumps(role.grades), json.dumps(role.schools),
            ),
        )
    for attachment_id in attachment_ids:
        db.execute(
            "UPDATE attachments SET post_id=? WHERE id=?", (post_id, attachment_id)
        )
    if data.draft_id is not None:
        db.execute(
            "DELETE FROM drafts WHERE id=? AND user_id=?", (data.draft_id, user["id"])
        )
    return post_view(db, require_post(db, post_id), user)


@router.patch("/posts/{post_id}")
def edit(post_id: int, data: PostEdit, user=Depends(student), db=write_db):
    post = require_post(db, post_id)
    require_owner(post, user)
    require_interaction(db, post)
    fields = data.model_fields_set
    topic_edit = bool({"topic_id", "topic_name", "topic_period"} & fields or data.topic_resources)
    place = data.place if "place" in fields else post["place"]
    tags = data.tags if "tags" in fields else json.loads(post["tags"])
    extras = data.extras if "extras" in fields else json.loads(post["extras"])
    reopened = False
    if post["status"] == "ended":
        reopen = (
            post["end_reason"] == "expired"
            and "deadline" in fields
            and data.deadline is not None
        )
        if reopen and (
            data.title != post["title"] or place != post["place"]
            or tags != json.loads(post["tags"])
            or topic_edit
            or any(getattr(data, key) is not None for key in ("category", "event_time", "roles"))
        ):
            raise HTTPException(409, "重新开放仅支持延长截止时间，其他信息在结束状态下不可修改")
        if not reopen and (
            data.title != post["title"] or place != post["place"]
            or tags != json.loads(post["tags"])
            or topic_edit
            or any(getattr(data, key) is not None for key in ("category", "deadline", "event_time", "roles"))
        ):
            raise HTTPException(409, "已结束招募仅可修正说明、联系方式和补充资料")
        reopened = reopen
    if data.category is not None and not db.execute("SELECT 1 FROM categories WHERE name=?", (data.category,)).fetchone():
        raise HTTPException(422, "请选择系统类别")
    next_category = data.category if data.category is not None else post["category"]
    if topic_edit:
        topic_id = resolve_post_topic(
            db, next_category, topic_id=data.topic_id, name=data.topic_name,
            period=data.topic_period, creator_id=user["id"],
            description=data.topic_description,
            resources=data.topic_resources,
            allow_archived=data.topic_id is not None and data.topic_id == post["topic_id"],
        )
    elif next_category != post["category"]:
        topic_id = resolve_post_topic(
            db, next_category, topic_id=None, name=None, period=None,
            creator_id=user["id"],
        )
    else:
        topic_id = post["topic_id"]
    deadline = post["deadline"]
    if data.deadline is not None:
        if data.deadline.tzinfo is None:
            raise HTTPException(422, "截止时间必须包含时区")
        if data.deadline < datetime.fromisoformat(post["deadline"]):
            raise HTTPException(409, "截止时间只允许延长；提前截止请使用结束招募")
        if data.deadline <= datetime.now(timezone.utc):
            raise HTTPException(409, "新的截止时间必须晚于当前时间")
        deadline = data.deadline.astimezone(timezone.utc).isoformat()
    if data.roles is not None:
        existing = {row["id"]: row for row in db.execute("SELECT * FROM roles WHERE post_id=?", (post_id,))}
        ids = [role.id for role in data.roles if role.id is not None]
        if len(ids) != len(set(ids)) or any(role_id not in existing for role_id in ids):
            raise HTTPException(422, "岗位不存在、重复或不属于该招募")
        for role_id in set(existing) - set(ids):
            if db.execute("SELECT 1 FROM applications WHERE role_id=?", (role_id,)).fetchone():
                raise HTTPException(409, "有申请记录的岗位不能删除，请停止接收申请")
        for role in data.roles:
            if role.id is None:
                db.execute("INSERT INTO roles(post_id,name,capacity,description,tags,accepting,grades,schools) VALUES(?,?,?,?,?,?,?,?)",
                           (post_id, role.name, role.capacity, role.description, json.dumps(role.tags, ensure_ascii=False), role.accepting, json.dumps(role.grades), json.dumps(role.schools)))
                continue
            old = existing[role.id]
            accepted = db.execute("SELECT count(*) FROM applications WHERE role_id=? AND status='accepted'", (role.id,)).fetchone()[0]
            if role.capacity < accepted:
                raise HTTPException(409, "招募人数不能低于已录取人数")
            changed = (role.name != old["name"] or role.description != old["description"]
                       or role.grades != json.loads(old["grades"]) or role.schools != json.loads(old["schools"])
                       or role.tags != json.loads(old["tags"]) or role.capacity != old["capacity"]
                       or role.accepting != bool(old["accepting"]))
            db.execute("UPDATE roles SET name=?,capacity=?,description=?,tags=?,accepting=?,grades=?,schools=? WHERE id=?",
                       (role.name, role.capacity, role.description, json.dumps(role.tags, ensure_ascii=False), role.accepting, json.dumps(role.grades), json.dumps(role.schools), role.id))
            if changed:
                for row in db.execute("SELECT DISTINCT user_id FROM applications WHERE role_id=?", (role.id,)):
                    notify(db, row["user_id"], f"岗位「{old['name']}」信息已更新，请查看最新岗位要求与名额。", post_id)
            if accepted == role.capacity:
                for application in db.execute("SELECT * FROM applications WHERE role_id=? AND status='pending'", (role.id,)).fetchall():
                    transition(db, application, "rejected", "岗位名额已满", user["id"])
        for role_id in set(existing) - set(ids):
            db.execute("DELETE FROM roles WHERE id=?", (role_id,))
        roles_left = db.execute(
            "SELECT count(*) FROM roles WHERE post_id=?", (post_id,)
        ).fetchone()[0]
        if roles_left and not db.execute("SELECT 1 FROM roles r WHERE r.post_id=? AND r.capacity>(SELECT count(*) FROM applications a WHERE a.role_id=r.id AND a.status='accepted')", (post_id,)).fetchone():
            db.execute("UPDATE posts SET status='ended',end_reason='filled' WHERE id=?", (post_id,))
            notify(db, user["id"], "全部岗位已满，招募结束，结果已锁定。", post_id)
    event_time = data.event_time if data.event_time is not None else post["event_time"]
    if place != post["place"] or event_time != post["event_time"] or deadline != post["deadline"]:
        for row in db.execute("SELECT DISTINCT user_id FROM applications WHERE post_id=? AND status IN ('pending','accepted')", (post_id,)):
            notify(db, row["user_id"], "活动时间、地点或招募截止时间已变更，请查看最新安排。", post_id)
    old_attachment = legacy_attachment(db, post)
    attachment_id = (
        data.attachment_id if "attachment_id" in data.model_fields_set
        else old_attachment["id"] if old_attachment else None
    )
    attachment_ids = validate_attachments(db, extras, user, post_id, attachment_id)
    for row in db.execute("SELECT id FROM attachments WHERE post_id=?", (post_id,)).fetchall():
        if row["id"] not in attachment_ids:
            db.execute("DELETE FROM attachments WHERE id=?", (row["id"],))
    for attachment_id in attachment_ids:
        db.execute(
            "UPDATE attachments SET post_id=? WHERE id=?", (post_id, attachment_id)
        )
    current = db.execute(
        "SELECT status,end_reason FROM posts WHERE id=?", (post_id,)
    ).fetchone()
    db.execute(
        "UPDATE posts SET title=?,description=?,place=?,tags=?,extras=?,updated_at=?,category=?,deadline=?,event_time=?,status=?,end_reason=?,topic_id=? WHERE id=?",
        (
            data.title,
            data.description,
            place,
            json.dumps(tags, ensure_ascii=False),
            extras.model_dump_json() if "extras" in fields else post["extras"],
            now(),
            data.category if data.category is not None else post["category"],
            deadline,
            event_time,
            "open" if reopened else current["status"],
            None if reopened else current["end_reason"],
            topic_id,
            post_id,
        ),
    )
    if reopened:
        for row in db.execute(
            "SELECT DISTINCT user_id FROM applications WHERE post_id=? AND status='expired'",
            (post_id,),
        ):
            notify(db, row["user_id"], "该招募已延长截止时间并重新开放；你的申请已过期，如有意向请重新提交。", post_id)
    return post_view(db, require_post(db, post_id), user)


@router.delete("/posts/{post_id}")
def delete(post_id: int, force: bool = False, user=Depends(student), db=write_db):
    post = require_post(db, post_id)
    require_owner(post, user)
    if db.execute("SELECT 1 FROM applications WHERE post_id=?", (post_id,)).fetchone():
        if not force:
            raise HTTPException(409, "已有申请历史，不能删除")
        for row in db.execute(
            "SELECT DISTINCT user_id FROM applications WHERE post_id=?", (post_id,)
        ):
            notify(db, row["user_id"], "发布者已删除该招募，相关申请记录一并移除。", None)
        db.execute(
            "DELETE FROM application_events WHERE application_id IN "
            "(SELECT id FROM applications WHERE post_id=?)",
            (post_id,),
        )
        db.execute("DELETE FROM applications WHERE post_id=?", (post_id,))
    db.execute("DELETE FROM posts WHERE id=?", (post_id,))
    return {"ok": True}


@router.post("/posts/{post_id}/copy-draft", status_code=201)
def copy_draft(post_id: int, user=Depends(student), db=write_db):
    post = require_post(db, post_id)
    require_owner(post, user)
    payload = {key: post[key] for key in ("title", "category", "description", "place")}
    payload.update(tags=json.loads(post["tags"]), extras=json.loads(post["extras"]), deadline="", event_time="")
    topic = (
        db.execute("SELECT id,name,period,status FROM topics WHERE id=?", (post["topic_id"],)).fetchone()
        if post["topic_id"] is not None else None
    )
    payload.update(
        topic_id=topic["id"] if topic and topic["status"] == "active" else None,
        topic_name=topic["name"] if topic and topic["status"] == "active" else None,
        topic_period=topic["period"] if topic and topic["status"] == "active" else None,
    )
    ids = {}
    for row in db.execute("SELECT * FROM attachments WHERE post_id=?", (post_id,)).fetchall():
        ids[row["id"]] = db.execute(
            "INSERT INTO attachments(owner_id,filename,content_type,content,created_at) VALUES(?,?,?,?,?)",
            (user["id"], row["filename"], row["content_type"], row["content"], now()),
        ).lastrowid
    legacy = legacy_attachment(db, post)
    payload["attachment_id"] = ids.get(legacy["id"]) if legacy else None
    payload["attachment_name"] = legacy["filename"] if legacy else ""
    for item in payload["extras"].get("items", []):
        if item["type"] == "attachment":
            item["attachment_id"] = ids[item["attachment_id"]]
    payload["roles"] = [{"name": role["name"], "capacity": role["capacity"], "description": role["description"],
                         "tags": json.loads(role["tags"]), "grades": json.loads(role["grades"]), "schools": json.loads(role["schools"]), "accepting": True}
                        for role in db.execute("SELECT * FROM roles WHERE post_id=? ORDER BY id", (post_id,))]
    draft_id = db.execute("INSERT INTO drafts(user_id,payload,updated_at) VALUES(?,?,?)",
                          (user["id"], json.dumps(payload, ensure_ascii=False), now())).lastrowid
    return {"id": draft_id}


@router.post("/drafts/{draft_id}/copy", status_code=201)
def duplicate_draft(draft_id: int, user=Depends(student), db=write_db):
    row = db.execute(
        "SELECT * FROM drafts WHERE id=? AND user_id=?", (draft_id, user["id"])
    ).fetchone()
    if not row:
        raise HTTPException(404, "草稿不存在")
    payload = json.loads(row["payload"])
    title = payload.get("title") or ""
    suffix = "（副本）"
    payload["title"] = (title.strip()[:160 - len(suffix)] or "未命名招募") + suffix
    copies = {}
    for table, item in draft_attachment_items(payload):
        attachment_id = item.get("attachment_id")
        if type(attachment_id) is not int:
            continue
        key = (table, attachment_id)
        if key not in copies:
            copies[key] = copy_draft_attachment(db, table, attachment_id, user["id"])
        item["attachment_id"] = copies[key]
        if copies[key] is None:
            item.pop("filename", None)
            item.pop("attachment_name", None)
    new_id = db.execute(
        "INSERT INTO drafts(user_id,payload,updated_at) VALUES(?,?,?)",
        (user["id"], json.dumps(payload, ensure_ascii=False), now()),
    ).lastrowid
    return {"id": new_id}


@router.post("/posts/{post_id}/end")
def end(post_id: int, user=Depends(student), db=write_db):
    post = require_post(db, post_id)
    require_owner(post, user)
    require_open(post)
    require_interaction(db, post)
    # TD-03 is unresolved: do not silently invent a terminal state for pending apps.
    if db.execute(
        "SELECT 1 FROM applications WHERE post_id=? AND status='pending'", (post_id,)
    ).fetchone():
        raise HTTPException(409, "请先处理待审核申请，再提前结束招募")
    db.execute(
        "UPDATE posts SET status='ended',end_reason='manual' WHERE id=?", (post_id,)
    )
    for row in db.execute(
        "SELECT DISTINCT user_id FROM applications WHERE post_id=?", (post_id,)
    ):
        notify(db, row["user_id"], "发布者提前结束了招募，结果已锁定。", post_id)
    return {"ok": True}


@router.get("/me/posts")
def mine(user=Depends(current_user), db=Depends(get_db_readonly)):
    posts = db.execute(
        "SELECT * FROM posts WHERE owner_id=? ORDER BY id DESC", (user["id"],)
    ).fetchall()
    return post_views(db, posts, user)


@router.post("/posts/{post_id}/applications", status_code=201)
def apply(
    post_id: int, data: ApplicationCreate, user=Depends(student), db=write_db
):
    post = require_post(db, post_id)
    require_open(post)
    require_visible(db, post, user)
    require_interaction(db, post)
    if blocked(db, user["id"], post["owner_id"]):
        raise HTTPException(403, "当前无法向此招募提交申请")
    if post["owner_id"] == user["id"]:
        raise HTTPException(409, "不能申请自己的招募")
    if db.execute(
        "SELECT banned FROM users WHERE id=?", (post["owner_id"],)
    ).fetchone()[0]:
        raise HTTPException(409, "招募当前不可申请")
    if db.execute(
        "SELECT 1 FROM application_bans WHERE post_id=? AND user_id=?",
        (post_id, user["id"]),
    ).fetchone():
        raise HTTPException(403, "抱歉，您的再次申请未得到发布者同意")
    if not db.execute(
        "SELECT 1 FROM roles WHERE post_id=?", (post_id,)
    ).fetchone():
        raise HTTPException(409, "该招募未设置岗位，无法申请")
    role = db.execute(
        "SELECT * FROM roles WHERE id=? AND post_id=?", (data.role_id, post_id)
    ).fetchone()
    if not role:
        raise HTTPException(404, "岗位不存在")
    mismatch = academic_mismatch(user, json.loads(role["grades"]), json.loads(role["schools"]))
    if mismatch:
        raise HTTPException(403, mismatch + "，请核对个人资料")
    if not role["accepting"]:
        raise HTTPException(409, "该岗位已停止接收申请")
    if db.execute(
        "SELECT 1 FROM applications WHERE post_id=? AND user_id=? AND (status='accepted' OR (role_id=? AND status='pending'))",
        (post_id, user["id"], role["id"]),
    ).fetchone():
        raise HTTPException(409, "已申请此岗位或已被该招募录取")
    count = db.execute(
        "SELECT count(*) FROM applications WHERE role_id=? AND status='accepted'",
        (role["id"],),
    ).fetchone()[0]
    if count >= role["capacity"]:
        raise HTTPException(409, "岗位已满")
    resources = []
    attachment_ids = set()
    for item in data.resources:
        resource = item.model_dump()
        if item.type == "attachment":
            row = db.execute(
                "SELECT filename FROM application_attachments WHERE id=? AND owner_id=? AND application_id IS NULL",
                (item.attachment_id, user["id"]),
            ).fetchone()
            if not row or item.attachment_id in attachment_ids:
                raise HTTPException(422, "附件不存在、无权使用或已用于其他申请")
            attachment_ids.add(item.attachment_id)
            resource["filename"] = row["filename"]
        resources.append(resource)
    app_id = db.execute(
        "INSERT INTO applications(post_id,role_id,user_id,message,experience,portfolio,resources,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
        (
            post_id,
            role["id"],
            user["id"],
            data.message,
            data.experience,
            data.portfolio,
            json.dumps(resources, ensure_ascii=False),
            now(),
            now(),
        ),
    ).lastrowid
    for attachment_id in attachment_ids:
        db.execute("UPDATE application_attachments SET application_id=? WHERE id=?", (app_id, attachment_id))
    db.execute(
        "INSERT INTO application_events(application_id,actor_id,status,reason,created_at) VALUES(?,?,?,?,?)",
        (app_id, user["id"], "pending", "提交申请", now()),
    )
    notify(
        db, post["owner_id"], user["name"] + "申请了「" + role["name"] + "」。", post_id,
        event_key=f"application-submitted:{app_id}", kind="application", target_path=f"/posts/{post_id}/applications"
    )
    return {"id": app_id, "status": "pending"}


def application_rows(db, where, args):
    rows = db.execute(
        "SELECT a.*,r.name AS role_name,p.title,p.status AS post_status,(p.taken_down OR owner.banned OR owner.deleted_at IS NOT NULL) AS post_paused,u.name AS applicant_name,u.avatar_path AS _avatar_path,p.owner_id,owner.name AS owner_name,owner.avatar_path AS _owner_avatar_path FROM applications a JOIN roles r ON r.id=a.role_id JOIN posts p ON p.id=a.post_id JOIN users u ON u.id=a.user_id JOIN users owner ON owner.id=p.owner_id WHERE "
        + where
        + " ORDER BY a.id DESC",
        args,
    ).fetchall()
    return [
        {
            **{key: row[key] for key in row.keys() if key not in ("_avatar_path", "_owner_avatar_path")},
            "applicant_avatar_url": avatar_url({"id": row["user_id"], "avatar_path": row["_avatar_path"]}),
            "owner_avatar_url": avatar_url({"id": row["owner_id"], "avatar_path": row["_owner_avatar_path"]}),
            "resources": json.loads(row["resources"]),
            "reapply_banned": bool(
                db.execute(
                    "SELECT 1 FROM application_bans WHERE post_id=? AND user_id=?",
                    (row["post_id"], row["user_id"]),
                ).fetchone()
            ),
            "events": [
                dict(e)
                for e in db.execute(
                    "SELECT status,reason,created_at FROM application_events WHERE application_id=? ORDER BY id",
                    (row["id"],),
                )
            ],
        }
        for row in rows
    ]


@router.get("/posts/{post_id}/applications")
def applicants(post_id: int, user=Depends(current_user), db=Depends(get_db_readonly)):
    require_owner(require_post(db, post_id), user)
    return application_rows(db, "a.post_id=?", (post_id,))


@router.get("/me/applications")
def my_applications(user=Depends(current_user), db=Depends(get_db_readonly)):
    return application_rows(db, "a.user_id=?", (user["id"],))


@router.post("/application-attachments", status_code=201)
def upload_application_attachment(data: AttachmentUpload, user=Depends(student), db=write_db):
    filename, content_type, content = decode_attachment(data)
    cutoff = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    db.execute(
        "DELETE FROM application_attachments WHERE owner_id=? AND application_id IS NULL AND created_at<?",
        (user["id"], cutoff),
    )
    attachment_id = db.execute(
        "INSERT INTO application_attachments(owner_id,filename,content_type,content,created_at) VALUES(?,?,?,?,?)",
        (user["id"], filename, content_type, content, now()),
    ).lastrowid
    return {"id": attachment_id, "filename": filename, "size": len(content)}


@router.get("/applications/{app_id}/attachments/{attachment_id}")
def download_application_attachment(app_id: int, attachment_id: int, user=Depends(current_user), db=Depends(get_db_readonly)):
    application = db.execute(
        "SELECT a.user_id,p.owner_id FROM applications a JOIN posts p ON p.id=a.post_id WHERE a.id=?", (app_id,)
    ).fetchone()
    if not application or user["id"] not in (application["user_id"], application["owner_id"]):
        raise HTTPException(404, "附件不存在")
    row = db.execute(
        "SELECT filename,content FROM application_attachments WHERE application_id=? AND id=?", (app_id, attachment_id)
    ).fetchone()
    if not row:
        raise HTTPException(404, "附件不存在")
    return Response(content=row["content"], media_type="application/octet-stream", headers={
        "Content-Disposition": "attachment; filename*=UTF-8''" + quote(row["filename"]),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
    })


@router.post("/applications/{app_id}/decision")
def decision(app_id: int, data: Decision, user=Depends(student), db=write_db):
    decide(db, app_id, user, data.action, data.reason, data.allow_reapply)
    return {"ok": True}


@router.put("/posts/{post_id}/application-ban")
def application_ban(post_id: int, data: ApplicationBan, user=Depends(student), db=write_db):
    post = require_post(db, post_id)
    require_owner(post, user)
    require_interaction(db, post)
    if not db.execute(
        "SELECT 1 FROM applications WHERE post_id=? AND user_id=?",
        (post_id, data.user_id),
    ).fetchone():
        raise HTTPException(404, "该用户没有此招募的申请记录")
    banned = db.execute(
        "SELECT 1 FROM application_bans WHERE post_id=? AND user_id=?",
        (post_id, data.user_id),
    ).fetchone()
    if data.banned and not banned:
        db.execute(
            "INSERT INTO application_bans(post_id,user_id,reason,created_at) VALUES(?,?,?,?)",
            (post_id, data.user_id, "发布者不允许再次申请", now()),
        )
        notify(db, data.user_id, "抱歉，您的再次申请未得到发布者同意。", post_id)
    elif not data.banned and banned:
        db.execute(
            "DELETE FROM application_bans WHERE post_id=? AND user_id=?",
            (post_id, data.user_id),
        )
        notify(db, data.user_id, "发布者已同意您再次申请此招募。", post_id)
    return {"ok": True, "banned": bool(data.banned)}


@router.get("/me/favorites")
def favorites(user=Depends(current_user), db=Depends(get_db_readonly)):
    return [
        post_view(db, p, user)
        for p in db.execute(
            "SELECT p.* FROM posts p JOIN favorites f ON f.post_id=p.id JOIN users u ON u.id=p.owner_id WHERE f.user_id=? ORDER BY p.id DESC",
            (user["id"],),
        )
    ]


@router.put("/posts/{post_id}/favorite")
def favorite(post_id: int, user=Depends(student), db=write_db):
    require_post(db, post_id)
    db.insert_ignore("INSERT INTO favorites VALUES(?,?)", (user["id"], post_id))
    return {"ok": True}


@router.delete("/posts/{post_id}/favorite")
def unfavorite(post_id: int, user=Depends(student), db=write_db):
    db.execute(
        "DELETE FROM favorites WHERE user_id=? AND post_id=?", (user["id"], post_id)
    )
    return {"ok": True}


@router.get("/drafts")
def drafts(user=Depends(current_user), db=Depends(get_db_readonly)):
    return [
        {**dict(d), "payload": json.loads(d["payload"])}
        for d in db.execute(
            "SELECT * FROM drafts WHERE user_id=? ORDER BY updated_at DESC",
            (user["id"],),
        )
    ]


def draft_payload(data):
    value = json.dumps(data.payload, ensure_ascii=False)
    if len(value) > 60000:
        raise HTTPException(422, "草稿内容过长")
    return value


@router.post("/drafts", status_code=201)
def save_draft(data: Draft, user=Depends(student), db=write_db):
    draft_id = db.execute(
        "INSERT INTO drafts(user_id,payload,updated_at) VALUES(?,?,?)",
        (user["id"], draft_payload(data), now()),
    ).lastrowid
    return {"id": draft_id}


@router.put("/drafts/{draft_id}")
def update_draft(draft_id: int, data: Draft, user=Depends(student), db=write_db):
    if not db.execute(
        "UPDATE drafts SET payload=?,updated_at=? WHERE id=? AND user_id=?",
        (draft_payload(data), now(), draft_id, user["id"]),
    ).rowcount:
        raise HTTPException(404, "草稿不存在")
    return {"id": draft_id}


@router.delete("/drafts/{draft_id}")
def delete_draft(draft_id: int, user=Depends(student), db=write_db):
    if not db.execute(
        "DELETE FROM drafts WHERE id=? AND user_id=?", (draft_id, user["id"])
    ).rowcount:
        raise HTTPException(404, "草稿不存在")
    return {"ok": True}
