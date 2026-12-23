"""MySQL unit of work and application lifecycle helpers."""
import threading
from datetime import datetime, timedelta, timezone
from inspect import signature
from pathlib import Path
from fastapi import Depends
from .mysql import Connection, IntegrityError
from .realtime import write_transaction

# FastAPI may resume a yield dependency on a different worker thread.
# Lock supports that handoff; RLock would require the original owning thread.
WRITE_LOCK = threading.Lock()


def now():
    return datetime.now(timezone.utc).isoformat()


def connect():
    return Connection()


def init_db():
    from .realtime import install_triggers
    from .search_normalization import install_search_function
    db = connect()
    try:
        if db.execute("SELECT GET_LOCK(CONCAT(DATABASE(), ':schema'),30)").fetchone()[0] != 1:
            raise RuntimeError('Could not acquire schema initialization lock')
        db.executescript(Path(__file__).with_name('schema.sql').read_text())
        # Idempotent upgrades for databases created by earlier application versions.
        for table in ('users', 'applications'):
            if not db.execute("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME='resources'", (table,)).fetchone():
                db.execute(f"ALTER TABLE `{table}` ADD COLUMN resources LONGTEXT NOT NULL DEFAULT ('[]')")
        from .academic import GRADES, enrollment_year
        with db:
            for grade in GRADES:
                db.execute('UPDATE users SET year=? WHERE year=?', (enrollment_year(grade), grade))
            db.execute("UPDATE posts SET taken_down=1,status='open',end_reason=NULL WHERE end_reason='taken_down'")
        install_triggers(db)
        install_search_function(db)
    finally:
        db.execute("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':schema'))")
        db.close()


def get_db():
    db = connect()
    try:
        with write_transaction(db, WRITE_LOCK):
            expire_posts(db)
            sweep_group_chats(db)
            yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


# FastAPI 0.115 closes yield dependencies before sending the response.
# Newer releases require explicit function scope for the same commit guarantee.
write_db = Depends(get_db, scope="function") if "scope" in signature(Depends).parameters else Depends(get_db)


def get_db_reader():
    """Read-only autocommit connection used only for authentication lookups.

    Resolving the current user is a single ``SELECT``; it must never open a
    write transaction, otherwise every authenticated request would contend with
    concurrent writers in autocommit mode (the original cause of intermittent
    "服务暂不可用" on the lobby).
    """
    db = connect()
    try:
        yield db
    finally:
        db.close()


def get_db_readonly():
    """Read transaction for read-only endpoints, with lazy expiry on the side.

    The common path is a plain ``BEGIN`` (DEFERRED) so GET requests never take
    the business write lock and therefore never contend with writers (avatar uploads,
    expiry sweeps, ``--reload``). Expiry is only performed when an open post has
    actually passed its deadline, and then it is serialized under ``WRITE_LOCK``
    just like every other write; ``deadline_worker`` in ``main.py`` remains the
    periodic fallback sweeper.
    """
    db = connect()
    try:
        if db.execute(
            "SELECT 1 FROM posts WHERE status='open' AND deadline<=?", (now(),)
        ).fetchone() or db.execute(
            "SELECT 1 FROM group_chats WHERE retention_until IS NOT NULL AND retention_until<=?", (now(),)
        ).fetchone() or db.execute(
            """SELECT 1 FROM group_chats c JOIN posts p ON p.id=c.post_id
               WHERE c.read_only=0 AND c.dissolved_at IS NULL AND c.retention_until IS NULL
               AND p.status='ended' AND p.updated_at<>'' AND p.updated_at<=?""",
            ((datetime.now(timezone.utc) - timedelta(days=7)).isoformat(),),
        ).fetchone():
            with write_transaction(db, WRITE_LOCK):
                expire_posts(db)
                sweep_group_chats(db)
        db.execute("BEGIN")
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def notify(db, user_id, text, post_id=None, *, event_key=None, kind="business", target_path=None, actor_id=None):
    """Persist the inbox event in the caller's business transaction.

    ``actor_id`` records the administrator who performed a moderation action so
    the affected user can be routed to the right person (e.g. to appeal a ban).
    """
    if target_path is None:
        target_path = f"/detail/{post_id}" if post_id else "/settings"
    db.insert_ignore(
        "INSERT INTO notices(user_id,body,post_id,created_at,event_key,kind,target_path,actor_id) VALUES(?,?,?,?,?,?,?,?)",
        (user_id, text, post_id, now(), event_key, kind, target_path, actor_id),
    )


def notify_admins(db, text, *, event_key, target_path):
    """Create private review alerts in the same transaction as the request."""
    for row in db.execute("SELECT id FROM users WHERE is_admin=1 AND banned=0 AND deleted_at IS NULL").fetchall():
        notify(db, row["id"], text, event_key=f"{event_key}:{row['id']}",
               kind="admin_review", target_path=target_path)


def expire_posts(db):
    for post in db.execute(
        "SELECT id,owner_id,title FROM posts WHERE status='open' AND deadline<=?", (now(),)
    ).fetchall():
        for app in db.execute(
            "SELECT id,user_id FROM applications WHERE post_id=? AND status='pending'",
            (post["id"],),
        ).fetchall():
            notify(db, app["user_id"], "招募已截止，待审核申请已过期。", post["id"], event_key=f"application-expired:{app['id']}", kind="application", target_path="/applications")
            db.execute(
                "INSERT INTO application_events(application_id,actor_id,status,reason,created_at) VALUES(?,NULL,?,?,?)",
                (app["id"], "expired", "招募已截止", now()),
            )
        db.execute(
            "UPDATE applications SET status='expired',reason='招募已截止',updated_at=? WHERE post_id=? AND status='pending'",
            (now(), post["id"]),
        )
        db.execute(
            "UPDATE posts SET status='ended',end_reason='expired' WHERE id=?",
            (post["id"],),
        )
        notify(
            db,
            post["owner_id"],
            f"招募「{post['title']}」已到截止时间，自动结束；可延长截止时间重新开放。",
            post["id"],
        )


CHAT_COUNTDOWN_DAYS = 7
CHAT_RETENTION_DAYS = 7


def sweep_group_chats(db):
    """群聊生命周期：招募结束满 7 天遣散转只读；全员删除满 7 天物理清库。

    - 发布者手动解散（dissolved_at 非空）的群聊只转只读、不重置；
    - 招募到期重开（status 回到 open）时，未解散的群聊恢复可发言；
    - 保留期（retention_until）内普通成员不可见，仅管理员可查，到期后级联清库。
    """
    timestamp = now()
    # 0) 满员时间：招募结束（ended）时未记录 full_at 的群聊补记（以招募结束时间为准）。
    db.execute(
        """UPDATE group_chats SET full_at=(
               SELECT p.updated_at FROM posts p WHERE p.id=group_chats.post_id
           )
           WHERE full_at IS NULL
             AND post_id IN (SELECT id FROM posts WHERE status='ended' AND updated_at<>'')""",
    )
    # 1) 遣散：招募结束（ended）满 7 天且未被发布者解散的群聊转为只读。
    scattered_cutoff = (
        datetime.now(timezone.utc) - timedelta(days=CHAT_COUNTDOWN_DAYS)
    ).isoformat()
    for chat in db.execute(
        """SELECT c.id,p.title FROM group_chats c JOIN posts p ON p.id=c.post_id
           WHERE c.read_only=0 AND c.dissolved_at IS NULL AND c.retention_until IS NULL
           AND p.status='ended' AND p.updated_at<>'' AND p.updated_at<=?""",
        (scattered_cutoff,),
    ).fetchall():
        db.execute("UPDATE group_chats SET read_only=1 WHERE id=?", (chat["id"],))
        for member in db.execute(
            "SELECT user_id FROM chat_members WHERE chat_id=? AND deleted_at IS NULL",
            (chat["id"],),
        ).fetchall():
            notify(
                db,
                member["user_id"],
                f"「{chat['title']}」的群聊已遣散，转为只读；你可删除该群聊。",
                event_key=f"chat-scattered:{chat['id']}",
                kind="chat",
                target_path="/chats",
            )
    # 2) 招募到期重开时，未解散的群聊恢复活跃（解除只读）。
    for chat in db.execute(
        """SELECT c.id FROM group_chats c JOIN posts p ON p.id=c.post_id
           WHERE c.read_only=1 AND c.dissolved_at IS NULL AND c.retention_until IS NULL
           AND p.status='open' AND p.taken_down=0""",
    ).fetchall():
        db.execute("UPDATE group_chats SET read_only=0 WHERE id=?", (chat["id"],))
    # 3) 保留期到期：全员删除满 7 天，物理清库（级联删除成员与消息）。
    for chat in db.execute(
        "SELECT id FROM group_chats WHERE retention_until IS NOT NULL AND retention_until<=?",
        (timestamp,),
    ).fetchall():
        db.execute("DELETE FROM group_chats WHERE id=?", (chat["id"],))
