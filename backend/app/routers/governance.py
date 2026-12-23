"""Personal safety tools, reports, and moderation workflows."""

from fastapi import APIRouter, Depends, HTTPException, Query
from ..attachments import attachment_response
from ..auth import current_user, student, admin, public_user
from ..db import write_db, get_db_readonly, now, notify, notify_admins
from ..schemas import ReportCreate, ReportDecision, Reason
from ..governance import require_visible, set_user_ban, set_post_restriction
from ..services import require_post, transition

router = APIRouter(prefix="/api", tags=["消息与治理"])


@router.get("/blocks")
def block_list(user=Depends(current_user), db=Depends(get_db_readonly)):
    if user["is_admin"]:
        return []
    return [
        public_user(row, db)
        for row in db.execute(
            "SELECT u.* FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? AND u.is_admin=0 ORDER BY b.created_at DESC",
            (user["id"],),
        )
    ]


@router.put("/blocks/{person_id}")
def block_person(person_id: int, user=Depends(student), db=write_db):
    if user["is_admin"]:
        raise HTTPException(403, "管理员不能拉黑用户")
    if person_id == user["id"]:
        raise HTTPException(422, "不能拉黑自己")
    target = db.execute(
        "SELECT is_admin FROM users WHERE id=? AND deleted_at IS NULL", (person_id,)
    ).fetchone()
    if not target:
        raise HTTPException(404, "用户不存在")
    if target["is_admin"]:
        raise HTTPException(403, "不能拉黑管理员")
    created = db.insert_ignore(
        "INSERT INTO blocks VALUES(?,?,?)", (user["id"], person_id, now())
    ).rowcount
    if created:
        for app in db.execute(
            "SELECT a.* FROM applications a JOIN posts p ON p.id=a.post_id WHERE p.owner_id=? AND a.user_id=? AND a.status='pending'",
            (user["id"], person_id),
        ).fetchall():
            transition(
                db, app, "rejected", "当前申请无法继续，已结束审核。", user["id"]
            )
    return {"ok": True}


@router.delete("/blocks/{person_id}")
def unblock_person(person_id: int, user=Depends(student), db=write_db):
    db.execute(
        "DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?",
        (user["id"], person_id),
    )
    return {"ok": True}


@router.post("/reports", status_code=201)
def create_report(data: ReportCreate, user=Depends(student), db=write_db):
    post_id = None
    subject_message_id = None
    if data.target_type == "post":
        post = require_post(db, data.target_id)
        require_visible(db, post, user)
        subject_id, summary, post_id = post["owner_id"], post["title"], post["id"]
    elif data.target_type == "message":
        peer = db.execute(
            "SELECT * FROM users WHERE id=? AND deleted_at IS NULL", (data.target_id,)
        ).fetchone()
        if not peer:
            raise HTTPException(404, "用户不存在")
        if peer["id"] == user["id"]:
            raise HTTPException(422, "不能举报自己")
        conv = db.execute(
            "SELECT 1 FROM messages WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?) LIMIT 1",
            (user["id"], peer["id"], peer["id"], user["id"]),
        ).fetchone()
        if not conv:
            raise HTTPException(404, "双方暂无会话，无法举报")
        if data.subject_message_id:
            ok = db.execute(
                "SELECT 1 FROM messages WHERE id=? AND ((sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?))",
                (data.subject_message_id, user["id"], peer["id"], peer["id"], user["id"]),
            ).fetchone()
            if not ok:
                raise HTTPException(404, "消息不存在或不属于该会话")
            subject_message_id = data.subject_message_id
        subject_id, summary = peer["id"], f"私信会话（与 {peer['name']}）"
    else:
        chat = db.execute(
            "SELECT c.id,c.post_id,p.title FROM group_chats c JOIN posts p ON p.id=c.post_id WHERE c.id=? AND c.retention_until IS NULL",
            (data.target_id,),
        ).fetchone()
        if not chat:
            raise HTTPException(404, "群聊不存在")
        member = db.execute(
            "SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=? AND deleted_at IS NULL",
            (data.target_id, user["id"]),
        ).fetchone()
        if not member:
            raise HTTPException(403, "你不在该群聊中")
        if data.subject_user_id is None:
            raise HTTPException(422, "群聊举报需指定被举报人")
        subject = db.execute(
            "SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?",
            (data.target_id, data.subject_user_id),
        ).fetchone()
        if not subject:
            raise HTTPException(404, "被举报人不在该群聊中")
        if data.subject_message_id:
            ok = db.execute(
                "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=?",
                (data.subject_message_id, data.target_id),
            ).fetchone()
            if not ok:
                raise HTTPException(404, "消息不存在或不属于该群聊")
            subject_message_id = data.subject_message_id
        subject_id, summary, post_id = data.subject_user_id, f"群聊「{chat['title']}」", chat["post_id"]
    if subject_id == user["id"]:
        raise HTTPException(422, "不能举报自己的内容")
    old = db.execute(
        "SELECT id FROM reports WHERE reporter_id=? AND target_type=? AND target_id=? AND status='pending'",
        (user["id"], data.target_type, data.target_id),
    ).fetchone()
    if old:
        return {"id": old["id"], "status": "pending"}
    report_id = db.execute(
        "INSERT INTO reports(reporter_id,target_type,target_id,subject_user_id,post_id,subject_message_id,reason,target_summary,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        (
            user["id"],
            data.target_type,
            data.target_id,
            subject_id,
            post_id,
            subject_message_id,
            data.reason,
            summary,
            now(),
        ),
    ).lastrowid
    notify_admins(db, "收到新的举报，请前往举报管理处理。",
                  event_key=f"report-pending:{report_id}", target_path="/admin/reports")
    return {"id": report_id, "status": "pending"}


@router.get("/me/reports")
def own_reports(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user=Depends(current_user),
    db=Depends(get_db_readonly),
):
    return [
        dict(r)
        for r in db.execute(
            "SELECT id,target_type,target_id,target_summary,status,action,created_at,resolved_at FROM reports WHERE reporter_id=? ORDER BY id DESC LIMIT ? OFFSET ?",
            (user["id"], limit, offset),
        )
    ]


@router.get("/admin/reports")
def reports(
    status: str = "",
    target_type: str = "",
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user=Depends(admin),
    db=write_db,
):
    rows = db.execute(
        "SELECT r.*,u.name AS subject_name,ru.name AS reporter_name FROM reports r JOIN users u ON u.id=r.subject_user_id JOIN users ru ON ru.id=r.reporter_id WHERE (?='' OR r.status=?) AND (?='' OR r.target_type=?) ORDER BY r.id DESC LIMIT ? OFFSET ?",
        (status, status, target_type, target_type, limit, offset),
    ).fetchall()
    def _name(user_id):
        row = db.execute("SELECT name FROM users WHERE id=?", (user_id,)).fetchone()
        return row["name"] if row else None

    result = []
    for row in rows:
        item = dict(row)
        if row["target_type"] == "message":
            first, second = sorted((row["reporter_id"], row["target_id"]))
            item["conversation"] = {
                "first_user_id": first,
                "second_user_id": second,
                "first_name": _name(first),
                "second_name": _name(second),
            }
        elif row["target_type"] == "chat_message":
            chat = db.execute(
                "SELECT c.id AS chat_id, c.post_id, p.title FROM group_chats c JOIN posts p ON p.id=c.post_id WHERE c.id=?",
                (row["target_id"],),
            ).fetchone()
            item["chat"] = dict(chat) if chat else None
        result.append(item)
    return result


@router.post("/admin/reports/{report_id}/resolve")
def resolve_report(
    report_id: int, data: ReportDecision, user=Depends(admin), db=write_db
):
    report = db.execute("SELECT * FROM reports WHERE id=?", (report_id,)).fetchone()
    if not report:
        raise HTTPException(404, "举报不存在")
    if report["status"] != "pending":
        if report["action"] != data.action:
            raise HTTPException(409, "举报已处理，请刷新")
        return {"ok": True}
    if data.action == "ban":
        set_user_ban(
            db, user, report["subject_user_id"], True, data.reason, from_report=True
        )
    elif data.action == "take-down":
        if report["target_type"] != "post":
            raise HTTPException(422, "此举报只能针对用户采取封禁或记录处理")
        set_post_restriction(
            db, user, report["post_id"], True, data.reason, from_report=True
        )
    status = "dismissed" if data.action == "dismiss" else "resolved"
    db.execute(
        "UPDATE reports SET status=?,resolution=?,action=?,admin_id=?,resolved_at=? WHERE id=?",
        (status, data.reason, data.action, user["id"], now(), report_id),
    )
    outcome = {
        "dismiss": "已核实并驳回",
        "resolve": "已核实并记录处理",
        "ban": "已核实并采取封号措施",
        "take-down": "已核实并下架相关招募",
    }[data.action]
    notify(
        db,
        report["reporter_id"],
        f"你的举报 #{report_id} {outcome}。",
        event_key=f"report:{report_id}",
        kind="report",
        target_path="/reports",
    )
    return {"ok": True}


@router.get("/admin/posts")
def moderation_posts(
    q: str = "",
    taken_down: str = Query("", pattern=r"^(|0|1)$", description="下架状态：空值为全部，0 为未下架，1 为已下架"),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user=Depends(admin),
    db=write_db,
):
    """按标题包含匹配搜索招募；排除已结束及发布者已注销的记录，筛选后分页。"""
    return [
        dict(r)
        for r in db.execute(
            "SELECT p.id,p.title,p.status,p.end_reason,p.taken_down,p.deadline,p.owner_id,u.name AS owner_name,u.banned,u.deleted_at FROM posts p JOIN users u ON u.id=p.owner_id WHERE p.status='open' AND u.deleted_at IS NULL AND instr(p.title,?)>0 AND (?='' OR p.taken_down=?) ORDER BY p.id DESC LIMIT ? OFFSET ?",
            (q.strip(), taken_down, taken_down, limit, offset),
        )
    ]


@router.post("/admin/posts/{post_id}/take-down")
def take_down(post_id: int, data: Reason, user=Depends(admin), db=write_db):
    set_post_restriction(db, user, post_id, True, data.reason)
    return {"ok": True}


@router.get("/admin/actions")
def moderation_history(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    user=Depends(admin),
    db=write_db,
):
    return [
        dict(r)
        for r in db.execute(
            """SELECT * FROM (
               SELECT a.id,'user' AS target_type,a.target_user_id AS target_id,
                      a.admin_id,au.name AS admin_name,tu.name AS target_name,
                      a.action,a.reason,a.created_at
               FROM admin_actions a
               JOIN users au ON au.id=a.admin_id
               JOIN users tu ON tu.id=a.target_user_id
               UNION ALL
               SELECT p.id,'post',p.post_id,p.admin_id,au.name AS admin_name,
                      po.title AS target_name,p.action,p.reason,p.created_at
               FROM post_actions p
               JOIN users au ON au.id=p.admin_id
               LEFT JOIN posts po ON po.id=p.post_id
               UNION ALL
               SELECT ap.id,'post',ap.post_id,ap.admin_id,au.name AS admin_name,
                      po.title AS target_name,ap.action,ap.reason,ap.created_at
               FROM admin_post_actions ap
               JOIN users au ON au.id=ap.admin_id
               LEFT JOIN posts po ON po.id=ap.post_id
            ) actions ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?""",
            (limit, offset),
        )
    ]


def _report_direct_messages(db, first_user_id, second_user_id, after):
    return [
        dict(r)
        for r in db.execute(
            """SELECT m.id,m.sender_id,m.recipient_id,m.body,m.created_at,
               su.name AS sender_name,ru.name AS recipient_name,a.filename AS attachment_filename
               FROM messages m
               JOIN users su ON su.id=m.sender_id
               JOIN users ru ON ru.id=m.recipient_id
               LEFT JOIN message_attachments a ON a.message_id=m.id
            WHERE m.id>? AND ((m.sender_id=? AND m.recipient_id=?) OR (m.sender_id=? AND m.recipient_id=?)) ORDER BY m.id LIMIT 200""",
            (
                after,
                first_user_id,
                second_user_id,
                second_user_id,
                first_user_id,
            ),
        )
    ]


def _report_conversation(db, first_user_id, second_user_id):
    row = db.execute(
        "SELECT u.name AS first_name,v.name AS second_name FROM users u JOIN users v ON v.id=? WHERE u.id=?",
        (second_user_id, first_user_id),
    ).fetchone()
    return {
        "first_user_id": first_user_id,
        "second_user_id": second_user_id,
        "first_name": row["first_name"] if row else None,
        "second_name": row["second_name"] if row else None,
    }


def _report_chat_messages(db, chat_id, after):
    return [
        dict(row)
        for row in db.execute(
            """SELECT m.id,m.sender_id,u.name AS sender_name,m.body,m.created_at,
                      a.filename AS attachment_filename
               FROM chat_messages m JOIN users u ON u.id=m.sender_id
               LEFT JOIN chat_message_attachments a ON a.message_id=m.id
               WHERE m.chat_id=? AND m.id>? ORDER BY m.id LIMIT 200""",
            (chat_id, after),
        )
    ]


@router.get("/admin/reports/{report_id}/messages")
def report_direct_messages(
    report_id: int,
    after: int = Query(0, ge=0),
    user=Depends(admin),
    db=write_db,
):
    report = db.execute(
        "SELECT * FROM reports WHERE id=? AND target_type='message'", (report_id,)
    ).fetchone()
    if not report:
        raise HTTPException(404, "举报不存在或不是消息举报")
    first, second = sorted((report["reporter_id"], report["target_id"]))
    return {
        "conversation": _report_conversation(db, first, second),
        "messages": _report_direct_messages(db, first, second, after),
        "subject_message_id": report["subject_message_id"],
    }


@router.get("/admin/reports/{report_id}/message-attachment/{message_id}")
def report_direct_message_attachment(
    report_id: int,
    message_id: int,
    preview: bool = False,
    user=Depends(admin),
    db=write_db,
):
    report = db.execute(
        "SELECT * FROM reports WHERE id=? AND target_type='message'", (report_id,)
    ).fetchone()
    if not report:
        raise HTTPException(404, "举报不存在或不是消息举报")
    first, second = sorted((report["reporter_id"], report["target_id"]))
    row = db.execute(
        """SELECT a.filename,a.content FROM message_attachments a JOIN messages m ON m.id=a.message_id
           WHERE m.id=? AND ((m.sender_id=? AND m.recipient_id=?) OR (m.sender_id=? AND m.recipient_id=?))""",
        (message_id, first, second, second, first),
    ).fetchone()
    return attachment_response(row, preview)


@router.get("/admin/reports/{report_id}/chat-messages")
def report_chat_messages(
    report_id: int,
    after: int = Query(0, ge=0),
    user=Depends(admin),
    db=write_db,
):
    report = db.execute(
        "SELECT * FROM reports WHERE id=? AND target_type='chat_message'", (report_id,)
    ).fetchone()
    if not report:
        raise HTTPException(404, "举报不存在或不是群聊消息举报")
    chat = db.execute(
        "SELECT c.*,p.owner_id,p.title FROM group_chats c JOIN posts p ON p.id=c.post_id WHERE c.id=?",
        (report["target_id"],),
    ).fetchone()
    if not chat:
        raise HTTPException(404, "群聊不存在")
    return {
        "chat": {
            "chat_id": chat["id"],
            "post_id": chat["post_id"],
            "title": chat["title"],
            "owner_id": chat["owner_id"],
            "dissolved_at": chat["dissolved_at"],
            "read_only": bool(chat["read_only"]),
        },
        "messages": _report_chat_messages(db, chat["id"], after),
        "subject_message_id": report["subject_message_id"],
    }


@router.get("/admin/reports/{report_id}/chat-message-attachment/{message_id}")
def report_chat_message_attachment(
    report_id: int,
    message_id: int,
    preview: bool = False,
    user=Depends(admin),
    db=write_db,
):
    report = db.execute(
        "SELECT * FROM reports WHERE id=? AND target_type='chat_message'", (report_id,)
    ).fetchone()
    if not report:
        raise HTTPException(404, "举报不存在或不是群聊消息举报")
    row = db.execute(
        """SELECT a.filename,a.content FROM chat_message_attachments a
           JOIN chat_messages m ON m.id=a.message_id WHERE m.id=? AND m.chat_id=?""",
        (message_id, report["target_id"]),
    ).fetchone()
    return attachment_response(row, preview)
