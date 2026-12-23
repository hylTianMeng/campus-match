"""SQLite unit of work. Writes are serialized before business invariants are read."""

import os
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from inspect import signature
from pathlib import Path

from fastapi import Depends



DEFAULT_DB = Path(__file__).resolve().parents[1] / "data" / "campuscrew.sqlite3"

# Serialize every write transaction (schema init, expiry sweeps and request
# writes). SQLite in WAL mode on Windows intermittently raises
# "attempt to write a readonly database" when two connections write at once, so
# all writers are funneled through this single process-local lock. Reads stay
# lock-free and rely on WAL's reader/writer isolation.
WRITE_LOCK = threading.Lock()


def now():
    return datetime.now(timezone.utc).isoformat()


def connect():
    path = os.getenv("DATABASE_PATH", str(DEFAULT_DB))
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(
        path, timeout=15, isolation_level=None, check_same_thread=False
    )
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA busy_timeout=15000")
    return db


def migrate(db):
    """Idempotent additive migration for databases created before the account module.

    Only ``ALTER TABLE ADD COLUMN`` needs guarding because repeating it raises an
    error; new tables and indexes use ``CREATE ... IF NOT EXISTS`` in schema.sql
    and are therefore created on every startup for both fresh and legacy databases.
    """
    from app.academic import GRADES, enrollment_year

    for grade in GRADES:
        db.execute("UPDATE users SET year=? WHERE year=?", (enrollment_year(grade), grade))
    existing = {row["name"] for row in db.execute("PRAGMA table_info(users)")}
    if "resources" not in existing:
        db.execute("ALTER TABLE users ADD COLUMN resources TEXT NOT NULL DEFAULT '[]'")
    if "is_admin" not in existing:
        db.execute("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0")
    if "avatar_path" not in existing:
        db.execute("ALTER TABLE users ADD COLUMN avatar_path TEXT NOT NULL DEFAULT ''")
    if "deleted_at" not in existing:
        db.execute("ALTER TABLE users ADD COLUMN deleted_at TEXT")
    # Keep exactly one schema_version row (version=2). ``schema.sql`` already
    # inserts version 2 with OR IGNORE, so on a legacy DB both 1 and 2 may exist
    # here; remove the stale 1 row instead of UPDATE-ing it into a PK conflict.
    db.execute("DELETE FROM schema_version WHERE version<2")
    db.execute("INSERT OR IGNORE INTO schema_version VALUES(2)")
    # 注册即认证：新流程下账号创建时 verified 恒为 1。存量未注销账号统一补齐，
    # 已注销账号（deleted_at 非空）的 verified 已被置 0，不在此列，保持不动。
    # 幂等：重复执行只是把已为 1 的值再次写成 1，无害。
    db.execute("UPDATE users SET verified=1 WHERE deleted_at IS NULL")
    db.commit()


def init_db():
    with WRITE_LOCK:
        db = connect()
        try:
            db.execute("PRAGMA journal_mode=WAL")
            # Commit the journal-mode change before running the schema script: the
            # WAL transition holds a write lock, and leaving it pending makes a
            # concurrent startup fail with "attempt to write a readonly database".
            db.commit()
            db.executescript((Path(__file__).parent / "schema.sql").read_text(encoding="utf-8"))
            # C 模块（招募）迁移：附件索引、角色 accepting 标记、帖子 updated_at。
            db.execute("DROP INDEX IF EXISTS one_attachment_per_post")
            if "accepting" not in {row["name"] for row in db.execute("PRAGMA table_info(roles)")}:
                db.execute("ALTER TABLE roles ADD COLUMN accepting INTEGER NOT NULL DEFAULT 1")
            if "updated_at" not in {
                row["name"] for row in db.execute("PRAGMA table_info(posts)")
            }:
                db.execute("ALTER TABLE posts ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''")
                db.execute("UPDATE posts SET updated_at=created_at WHERE updated_at=''")
            # A 模块（账号）迁移：is_admin / avatar_path / deleted_at + schema_version=2。
            migrate(db)
            from .organizer_service import migrate_organizers
            migrate_organizers(db)
            # 群聊历史：旧库 chat_members 无 history_after_id 列时补齐（D 模块，issue #10）。
            if "history_after_id" not in {r["name"] for r in db.execute("PRAGMA table_info(chat_members)")}:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    db.execute("ALTER TABLE chat_members ADD COLUMN history_after_id INTEGER NOT NULL DEFAULT 0")
                    db.execute("""UPDATE chat_members AS m SET history_after_id=(
                        SELECT coalesce(max(x.id),0) FROM chat_messages x WHERE x.chat_id=m.chat_id
                        AND x.created_at <= coalesce((
                            SELECT a.updated_at FROM applications a JOIN group_chats c ON c.post_id=a.post_id
                            WHERE c.id=m.chat_id AND a.user_id=m.user_id AND a.status='accepted'
                        ), '9999')
                    ) WHERE m.user_id<>(SELECT p.owner_id FROM group_chats c JOIN posts p ON p.id=c.post_id
                                        WHERE c.id=m.chat_id)""")
            # 注册验证码：旧库 email_codes 的 purpose 约束不含 'register'，需整表重建。
            codes_sql = db.execute(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='email_codes'"
            ).fetchone()
            if codes_sql and "register" not in codes_sql["sql"]:
                db.executescript(
                    """
                    CREATE TABLE email_codes_rebuilt(
                        id INTEGER PRIMARY KEY,
                        email TEXT NOT NULL,
                        purpose TEXT NOT NULL CHECK(purpose IN ('verify','reset','register')),
                        code_hash TEXT NOT NULL,
                        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        expires_at TEXT NOT NULL,
                        attempts INTEGER NOT NULL DEFAULT 0,
                        consumed INTEGER NOT NULL DEFAULT 0,
                        created_at TEXT NOT NULL
                    );
                    INSERT INTO email_codes_rebuilt(id,email,purpose,code_hash,user_id,expires_at,attempts,consumed,created_at)
                        SELECT id,email,purpose,code_hash,user_id,expires_at,attempts,consumed,created_at FROM email_codes;
                    DROP TABLE email_codes;
                    ALTER TABLE email_codes_rebuilt RENAME TO email_codes;
                    CREATE INDEX IF NOT EXISTS email_code_lookup ON email_codes(email, purpose, consumed);
                    """
                )
            additions = {
                "roles": {"grades": "TEXT NOT NULL DEFAULT '[]'", "schools": "TEXT NOT NULL DEFAULT '[]'"},
                "posts": {
                    "taken_down": "INTEGER NOT NULL DEFAULT 0",
                    "status": "TEXT NOT NULL DEFAULT 'open'",
                },
                "applications": {"resources": "TEXT NOT NULL DEFAULT '[]'"},
                "messages": {"client_id": "TEXT", "recalled_at": "TEXT"},
                "chat_messages": {"recalled_at": "TEXT"},
                "notices": {"event_key": "TEXT", "kind": "TEXT NOT NULL DEFAULT 'business'",
                            "target_path": "TEXT NOT NULL DEFAULT ''", "actor_id": "INTEGER"},
                "group_chats": {"full_at": "TEXT"},
                "chat_members": {"role_name": "TEXT NOT NULL DEFAULT ''"},
            }
            additions["posts"]["topic_id"] = "INTEGER REFERENCES topics(id) ON DELETE SET NULL"
            for table, columns in additions.items():
                existing = {row["name"] for row in db.execute(f"PRAGMA table_info({table})")}
                for name, definition in columns.items():
                    if name not in existing:
                        db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
            db.execute("CREATE INDEX IF NOT EXISTS posts_topic_status_created ON posts(topic_id,status,created_at)")
            db.execute("CREATE UNIQUE INDEX IF NOT EXISTS message_request_key ON messages(sender_id,client_id) WHERE client_id IS NOT NULL")
            db.execute("CREATE UNIQUE INDEX IF NOT EXISTS notice_event_key ON notices(user_id,event_key) WHERE event_key IS NOT NULL")
            # 举报类型收敛：旧库 reports 无 subject_message_id 列时整表重建，并把
            # message / chat_message 的 target_id 反查成会话 peer / 群聊 chat_id，
            # 原消息 id 落到锚点列 subject_message_id；旧 user 类型举报直接删除
            # （封禁/下架历史已存于 admin_actions / post_actions）。
            reports_sql = db.execute(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='reports'"
            ).fetchone()
            if reports_sql and "subject_message_id" not in {
                row["name"] for row in db.execute("PRAGMA table_info(reports)")
            }:
                db.executescript(
                    """
                    CREATE TABLE reports_rebuilt(
                        id INTEGER PRIMARY KEY,
                        reporter_id INTEGER NOT NULL REFERENCES users(id),
                        target_type TEXT NOT NULL CHECK(target_type IN ('post','message','chat_message')),
                        target_id INTEGER NOT NULL,
                        subject_user_id INTEGER NOT NULL REFERENCES users(id),
                        post_id INTEGER,
                        subject_message_id INTEGER,
                        reason TEXT NOT NULL,
                        target_summary TEXT NOT NULL,
                        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','resolved','dismissed')),
                        resolution TEXT NOT NULL DEFAULT '',
                        action TEXT NOT NULL DEFAULT '',
                        admin_id INTEGER REFERENCES users(id),
                        created_at TEXT NOT NULL,
                        resolved_at TEXT
                    );

                    -- 1) post 原样迁移（subject_message_id 置 NULL）
                    INSERT INTO reports_rebuilt(
                        id,reporter_id,target_type,target_id,subject_user_id,post_id,subject_message_id,
                        reason,target_summary,status,resolution,action,admin_id,created_at,resolved_at)
                    SELECT id,reporter_id,'post',target_id,subject_user_id,post_id,NULL,
                           reason,target_summary,status,resolution,action,admin_id,created_at,resolved_at
                    FROM reports WHERE target_type='post';

                    -- 2) message：旧 target_id=消息id → 新 target_id=会话对方 peer；原消息 id 落到锚点列
                    INSERT INTO reports_rebuilt(
                        id,reporter_id,target_type,target_id,subject_user_id,post_id,subject_message_id,
                        reason,target_summary,status,resolution,action,admin_id,created_at,resolved_at)
                    SELECT r.id,r.reporter_id,'message',
                           CASE WHEN m.sender_id=r.reporter_id THEN m.recipient_id ELSE m.sender_id END,
                           r.subject_user_id,NULL,r.target_id,
                           r.reason,r.target_summary,r.status,r.resolution,r.action,r.admin_id,r.created_at,r.resolved_at
                    FROM reports r JOIN messages m ON m.id=r.target_id
                    WHERE r.target_type='message';

                    -- 3) chat_message：旧 target_id=消息id → 新 target_id=群聊 chat_id；原消息 id 落到锚点列
                    INSERT INTO reports_rebuilt(
                        id,reporter_id,target_type,target_id,subject_user_id,post_id,subject_message_id,
                        reason,target_summary,status,resolution,action,admin_id,created_at,resolved_at)
                    SELECT r.id,r.reporter_id,'chat_message',
                           m.chat_id,r.subject_user_id,r.post_id,r.target_id,
                           r.reason,r.target_summary,r.status,r.resolution,r.action,r.admin_id,r.created_at,r.resolved_at
                    FROM reports r JOIN chat_messages m ON m.id=r.target_id
                    WHERE r.target_type='chat_message';

                    -- 4) 同一会话/群聊的旧 pending 举报合并为最早一条，保证新去重键唯一。
                    DELETE FROM reports_rebuilt WHERE status='pending' AND id NOT IN (
                        SELECT min(id) FROM reports_rebuilt WHERE status='pending'
                        GROUP BY reporter_id,target_type,target_id
                    );

                    DROP TABLE reports;
                    ALTER TABLE reports_rebuilt RENAME TO reports;
                    CREATE UNIQUE INDEX IF NOT EXISTS one_pending_report
                        ON reports(reporter_id,target_type,target_id) WHERE status='pending';
                    """
                )
            db.executescript((Path(__file__).parent / "governance.sql").read_text(encoding="utf-8"))
            # 访问审计机制已移除：旧库中可能仍存在审计表，其 append-only 触发器随表一起删除，
            # 无需单独 DROP TRIGGER。新库由 governance.sql 创建时已不再包含审计表。
            db.execute("DROP TABLE IF EXISTS message_access_audits")
            db.execute("DROP TABLE IF EXISTS chat_access_audits")
            # Normalize the earlier develop representation without discarding applications.
            post_columns = {row["name"] for row in db.execute("PRAGMA table_info(posts)")}
            if {"status", "end_reason"} <= post_columns:
                db.execute("UPDATE posts SET taken_down=1,status='open',end_reason=NULL WHERE end_reason='taken_down'")
        finally:
            db.close()


