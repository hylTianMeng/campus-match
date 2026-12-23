import os
import secrets
import json
from pathlib import PurePath
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException, Response, Request
from ..db import write_db, get_db_readonly, now
from ..auth import (
    current_user,
    student,
    own_user,
    hash_password,
    verify_password,
    token_hash,
)
from ..academic import GRADES, PROFILE_GRADES, display_grade, enrollment_year
from ..schemas import ROLE_OPTIONS
from ..schemas import Login, Profile, ChangePassword, AttachmentUpload
from ..attachments import attachment_response, decode_attachment

router = APIRouter(prefix="/api/auth", tags=["账户"])
DUMMY_HASH = hash_password("constant-time-fallback")
PROFILE_RESOURCE_LIMITS = {"link": 3, "image": 4, "document": 3}
PROFILE_RESOURCE_TOTAL_LIMIT = 10


def profile_resource_category(resource, filename=""):
    if resource.get("type") == "link":
        return "link"
    suffix = PurePath(filename or resource.get("filename", "")).suffix.lower()
    return "image" if suffix in (".png", ".jpg", ".jpeg") else "document"


def profile_resource_counts(resources, db=None, owner_id=None):
    counts = {category: 0 for category in PROFILE_RESOURCE_LIMITS}
    for item in resources:
        filename = item.get("filename", "")
        if item.get("type") == "attachment" and not filename and db and owner_id:
            row = db.execute(
                "SELECT filename FROM profile_attachments WHERE id=? AND owner_id=?",
                (item.get("attachment_id"), owner_id),
            ).fetchone()
            filename = row["filename"] if row else ""
        counts[profile_resource_category(item, filename)] += 1
    return counts


def start_session(db, response: Response, user):
    """Create a session row and set the httponly session cookie for a user."""
    token = secrets.token_urlsafe(32)
    expires = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
    db.execute("DELETE FROM sessions WHERE expires_at<=?", (now(),))
    db.execute(
        "INSERT INTO sessions VALUES(?,?,?)", (token_hash(token), user["id"], expires)
    )
    response.set_cookie(
        "campus_session",
        token,
        httponly=True,
        samesite="lax",
        secure=os.getenv("COOKIE_SECURE", "0") == "1",
        max_age=604800,
        path="/",
    )


@router.post("/login")
def login(data: Login, response: Response, db=write_db):
    email = data.email.lower()
    attempt = db.execute(
        "SELECT * FROM login_attempts WHERE email=?", (email,)
    ).fetchone()
    if attempt and attempt["reset_at"] > now() and attempt["attempts"] >= 10:
        raise HTTPException(429, "尝试次数过多，请 15 分钟后再试")
    user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if user and user["deleted_at"]:
        raise HTTPException(401, "该账号已注销")
    valid = verify_password(
        data.password, user["password_hash"] if user else DUMMY_HASH
    )
    if not user or not valid:
        reset = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()
        count = (
            attempt["attempts"] + 1 if attempt and attempt["reset_at"] > now() else 1
        )
        db.execute(
            "INSERT INTO login_attempts VALUES(?,?,?) ON DUPLICATE KEY UPDATE attempts=VALUES(attempts),reset_at=VALUES(reset_at)",
            (email, count, attempt["reset_at"] if count > 1 else reset),
        )
        db.commit()  # Persist failed attempts even though the request raises.
        raise HTTPException(401, "邮箱或密码错误")
    db.execute("DELETE FROM login_attempts WHERE email=?", (email,))
    start_session(db, response, user)
    return own_user(user, db)


@router.post("/logout")
def logout(request: Request, response: Response, db=write_db):
    db.execute(
        "DELETE FROM sessions WHERE token_hash=?",
        (token_hash(request.cookies.get("campus_session", "")),),
    )
    response.delete_cookie("campus_session", path="/")
    return {"ok": True}


@router.get("/me")
def me(user=Depends(current_user), db=Depends(get_db_readonly)):
    return own_user(user, db)


@router.post("/password")
def change_password(
    data: ChangePassword,
    request: Request,
    user=Depends(current_user),
    db=write_db,
):
    """修改登录密码：校验旧密码，更新为新密码，并使其他设备的会话失效。

    保留当前会话（当前设备继续登录），删除该用户其他所有 session，防止旧密码
    泄露后其他已登录设备仍可继续操作。
    """
    if not verify_password(data.current_password, user["password_hash"]):
        raise HTTPException(401, "当前密码错误")
    db.execute(
        "UPDATE users SET password_hash=? WHERE id=?",
        (hash_password(data.new_password), user["id"]),
    )
    current_token_hash = token_hash(request.cookies.get("campus_session", ""))
    db.execute(
        "DELETE FROM sessions WHERE user_id=? AND token_hash<>?",
        (user["id"], current_token_hash),
    )
    return {"ok": True}


@router.patch("/me")
def update_profile(data: Profile, user=Depends(student), db=write_db):
    dept = data.dept if "dept" in data.model_fields_set else user["dept"]
    year = data.year if "year" in data.model_fields_set else display_grade(user["year"])
    if dept not in ROLE_OPTIONS["schools"]:
        raise HTTPException(422, "请选择配置中的院系")
    if year not in PROFILE_GRADES:
        raise HTTPException(422, "请选择大一至大四或研究生")
    stored_year = enrollment_year(year) if year in GRADES else year
    tags = user["tags"]
    if "tags" in data.model_fields_set:
        # Existing custom tags can be kept or removed, but cannot be added again.
        allowed_tags = set(ROLE_OPTIONS["profile_tags"]) | set(json.loads(tags))
        if any(tag not in allowed_tags for tag in data.tags):
            raise HTTPException(422, "请从预设选项中选择个人标签")
        tags = json.dumps(data.tags, ensure_ascii=False)
    if data.resources is not None:
        resources = []
        ids = set()
        previous_resources = json.loads(user["resources"] or "[]")
        previous_counts = profile_resource_counts(previous_resources, db, user["id"])
        for item in data.resources:
            resource = item.model_dump()
            if item.type == "attachment":
                row = db.execute(
                    "SELECT filename FROM profile_attachments WHERE id=? AND owner_id=?",
                    (item.attachment_id, user["id"]),
                ).fetchone()
                if not row or item.attachment_id in ids:
                    raise HTTPException(422, "附件不存在、无权使用或被重复引用")
                ids.add(item.attachment_id)
                resource["filename"] = row["filename"]
            resources.append(resource)
        current_counts = profile_resource_counts(resources)
        category_names = {"link": "网页链接", "image": "图片作品", "document": "文档资料"}
        for category, limit in PROFILE_RESOURCE_LIMITS.items():
            if current_counts[category] > limit and current_counts[category] > previous_counts[category]:
                raise HTTPException(
                    422,
                    f"{category_names[category]}最多添加 {limit} 项；现有超限资料需先移除后才能继续添加",
                )
        previous_total = sum(previous_counts.values())
        current_total = sum(current_counts.values())
        if current_total > PROFILE_RESOURCE_TOTAL_LIMIT and current_total > previous_total:
            raise HTTPException(422, f"个人主页资料最多添加 {PROFILE_RESOURCE_TOTAL_LIMIT} 项")
        previous_ids = {
            item["attachment_id"] for item in previous_resources
            if item["type"] == "attachment"
        }
        for attachment_id in previous_ids - ids:
            db.execute("DELETE FROM profile_attachments WHERE id=? AND owner_id=?", (attachment_id, user["id"]))
        db.execute("UPDATE users SET resources=? WHERE id=?", (json.dumps(resources, ensure_ascii=False), user["id"]))
    db.execute(
        "UPDATE users SET name=?,dept=?,year=?,bio=?,tags=?,searchable=?,public_posts=?,public_teams=? WHERE id=?",
        (
            data.name,
            dept,
            stored_year,
            data.bio,
            tags,
            data.searchable,
            data.public_posts,
            data.public_teams,
            user["id"],
        ),
    )
    return own_user(
        db.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone(), db
    )


@router.post("/me/attachments", status_code=201)
def upload_profile_attachment(data: AttachmentUpload, user=Depends(student), db=write_db):
    filename, content_type, content = decode_attachment(data)
    saved_ids = {
        item["attachment_id"] for item in json.loads(user["resources"])
        if item["type"] == "attachment"
    }
    cutoff = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    for row in db.execute(
        "SELECT id FROM profile_attachments WHERE owner_id=? AND created_at<?", (user["id"], cutoff)
    ).fetchall():
        if row["id"] not in saved_ids:
            db.execute("DELETE FROM profile_attachments WHERE id=?", (row["id"],))
    attachment_id = db.execute(
        "INSERT INTO profile_attachments(owner_id,filename,content_type,content,created_at) VALUES(?,?,?,?,?)",
        (user["id"], filename, content_type, content, now()),
    ).lastrowid
    return {"id": attachment_id, "filename": filename, "size": len(content)}


@router.get("/me/attachments/{attachment_id}")
def own_profile_attachment(
    attachment_id: int, preview: bool = False, user=Depends(current_user), db=Depends(get_db_readonly),
):
    row = db.execute(
        "SELECT filename,content FROM profile_attachments WHERE id=? AND owner_id=?",
        (attachment_id, user["id"]),
    ).fetchone()
    return attachment_response(row, preview)
