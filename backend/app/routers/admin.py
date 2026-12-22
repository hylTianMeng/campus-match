"""Administrator endpoints for user management (list / ban / unban)."""

from typing import Literal

from ..academic import display_grade
from fastapi import APIRouter, Body, Depends, Query

from ..auth import admin
from ..db import write_db, get_db_readonly
from ..schemas import BanUser, UnbanUser, TakedownPost
from ..governance import set_user_ban, set_post_restriction

router = APIRouter(prefix="/api/admin", tags=["管理"])


def _avatar_url(user):
    return f"/api/users/{user['id']}/avatar" if user["avatar_path"] else None



@router.get("/pending")
def pending_reviews(user=Depends(admin), db=Depends(get_db_readonly)):
    """Return unresolved review counts, independent of notification read status."""
    counts = {
        key: db.execute(f"SELECT count(*) FROM {table} WHERE status='pending'").fetchone()[0]
        for key, table in (
            ("identity", "organizer_requests"), ("claim", "topic_claim_requests"),
            ("merge", "topic_merge_requests"), ("reports", "reports"),
        )
    }
    counts["organizers"] = counts["identity"] + counts["claim"] + counts["merge"]
    counts["total"] = counts["organizers"] + counts["reports"]
    return counts


@router.post("/notices/read-reviewed")
def read_review_notices(
    kind: Literal["report", "organizer", "claim", "merge"],
    ids: list[int] = Body(..., max_length=200),
    user=Depends(admin),
    db=write_db,
):
    """Mark only this administrator's notifications for displayed review records as read."""
    db.executemany(
        "UPDATE notices SET is_read=1 WHERE user_id=? AND kind='admin_review' AND event_key=? AND is_read=0",
        [(user["id"], f"{kind}-pending:{record_id}:{user['id']}") for record_id in set(ids)],
    )
    return {"ok": True}


@router.get("/users")
def list_users(
    q: str = "",
    banned: str = "",
    limit: int = Query(100, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user=Depends(admin),
    db=write_db,
):
    rows = db.execute(
        "SELECT * FROM users WHERE deleted_at IS NULL AND (?='' OR instr(name,?)>0 OR instr(email,?)>0) AND (?='' OR banned=?) ORDER BY id LIMIT ? OFFSET ?",
        (q, q, q, banned, banned, limit, offset),
    ).fetchall()
    return [
        {
            "id": r["id"],
            "email": r["email"],
            "name": r["name"],
            "dept": r["dept"],
            "year": display_grade(r["year"]),
            "verified": bool(r["verified"]),
            "banned": bool(r["banned"]),
            "is_admin": bool(r["is_admin"]),
            "avatar_url": _avatar_url(r),
        }
        for r in rows
    ]


@router.post("/users/{user_id}/ban")
def ban_user(user_id: int, data: BanUser, user=Depends(admin), db=write_db):
    set_user_ban(db, user, user_id, True, data.reason)
    return {"ok": True}


@router.post("/users/{user_id}/unban")
def unban_user(user_id: int, data: UnbanUser, user=Depends(admin), db=write_db):
    set_user_ban(db, user, user_id, False, data.reason)
    return {"ok": True}


@router.post("/posts/{post_id}/takedown")
def takedown_post(post_id: int, data: TakedownPost, user=Depends(admin), db=write_db):
    # Keep the develop URL while sharing the independent moderation state.
    set_post_restriction(db, user, post_id, True, data.reason)
    return {"ok": True}


@router.post("/posts/{post_id}/restore")
def restore_post(post_id: int, data: UnbanUser = Body(default=UnbanUser()), user=Depends(admin), db=write_db):
    set_post_restriction(db, user, post_id, False, data.reason or "管理员恢复招募")
    return {"ok": True}
