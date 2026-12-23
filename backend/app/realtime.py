"""Single-process, post-commit inbox invalidation."""
import asyncio
import logging
import os
from collections import defaultdict
from contextlib import contextmanager

from anyio import CancelScope
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()
connections = defaultdict(set)
loop = None
log = logging.getLogger(__name__)


def allowed_origins():
    defaults = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000"
    return {s.strip() for s in os.getenv("ALLOWED_ORIGINS", defaults).split(",") if s.strip() not in ("", "*")}


def start():
    global loop
    loop = asyncio.get_running_loop()


def stop():
    global loop
    loop = None
    for queues in connections.values():
        for queue in queues:
            interrupt(queue)
    connections.clear()


def interrupt(queue):
    while not queue.empty():
        queue.get_nowait()
    queue.put_nowait(None)


def dispatch(events):
    for uid, kind, subject in events:
        for queue in connections.get(uid, ()):
            if queue.full():
                interrupt(queue)
            else:
                queue.put_nowait((kind, subject))


def publish(events):
    target = loop
    if events and target:
        try:
            target.call_soon_threadsafe(dispatch, events)
        except RuntimeError:
            log.info("WebSocket event loop closed during publish")


# Transaction-scoped events are collected by InnoDB triggers and removed before
# commit. A rollback removes both business writes and their invalidations.
def trigger(name, operation, table, query, condition=""):
    import re
    if query.startswith('VALUES'):
        rows = re.findall(r'\(([^()]*)\)', query)
        query = ' UNION ALL '.join('SELECT CONNECTION_ID(),' + row for row in rows)
    else:
        query = re.sub(r'\bSELECT\b', 'SELECT CONNECTION_ID(),', query)
    condition = condition.replace('old.deleted_at IS NOT new.deleted_at', 'NOT(old.deleted_at <=> new.deleted_at)')
    check = '@campus_write_transaction=1' + (' AND (' + condition + ')' if condition else '')
    sql = f"CREATE TRIGGER `{name}` AFTER {operation} ON `{table}` FOR EACH ROW BEGIN IF {check} THEN INSERT IGNORE INTO realtime_events(connection_id,uid,kind,subject) {query}; END IF; END"
    return name, sql


def group_targets(chat, kind):
    return f"SELECT user_id,'{kind}',chat_id FROM chat_members WHERE chat_id={chat} AND deleted_at IS NULL"


TRIGGERS = [
    trigger("dm", "INSERT", "messages", "VALUES(new.sender_id,'dm.changed',new.recipient_id),(new.recipient_id,'dm.changed',new.sender_id)"),
    trigger("dm_read", "UPDATE", "messages", "VALUES(new.recipient_id,'inbox.changed',0)", "new.is_read<>old.is_read"),
    trigger("dm_recall", "UPDATE", "messages", "VALUES(new.sender_id,'dm.changed',new.recipient_id),(new.recipient_id,'dm.changed',new.sender_id)", "new.recalled_at IS NOT NULL AND old.recalled_at IS NULL"),
    trigger("dm_delete", "INSERT", "message_deletions", "SELECT new.user_id,'dm.info_changed',CASE WHEN sender_id=new.user_id THEN recipient_id ELSE sender_id END FROM messages WHERE id=new.message_id"),
    trigger("group_message", "INSERT", "chat_messages", group_targets("new.chat_id", "group.changed")),
    trigger("group_recall", "UPDATE", "chat_messages", group_targets("new.chat_id", "group.changed"), "new.recalled_at IS NOT NULL AND old.recalled_at IS NULL"),
    trigger("group_delete", "INSERT", "chat_message_deletions", "VALUES(new.user_id,'group.info_changed',new.chat_id)"),
    trigger("group_read", "UPDATE", "chat_members", "VALUES(new.user_id,'inbox.changed',0)", "new.last_read_id<>old.last_read_id"),
    trigger("group_status", "UPDATE", "group_chats", group_targets("new.id", "group.info_changed")),
    trigger("member_update", "UPDATE", "chat_members", group_targets("new.chat_id", "group.info_changed"), "old.deleted_at IS NOT new.deleted_at OR old.muted<>new.muted OR old.role_name<>new.role_name"),
    trigger("member_hidden", "UPDATE", "chat_members", "VALUES(new.user_id,'group.info_changed',new.chat_id)", "old.deleted_at IS NOT new.deleted_at"),
    trigger("member_join", "INSERT", "chat_members", group_targets("new.chat_id", "group.info_changed")),
    trigger("member_leave", "DELETE", "chat_members", group_targets("old.chat_id", "group.info_changed")),
    trigger("removed", "DELETE", "chat_members", "VALUES(old.user_id,'group.info_changed',old.chat_id)"),
    trigger("revoke_session", "DELETE", "sessions", "VALUES(old.user_id,'check',0)"),
    trigger("notice", "INSERT", "notices", "VALUES(new.user_id,'notice.changed',0)"),
    trigger("notice_read", "UPDATE", "notices", "VALUES(new.user_id,'notice.changed',0)", "new.is_read<>old.is_read"),
]
for op, row, condition in (("INSERT", "new", ""),
                            ("UPDATE", "new", "new.status<>old.status"),
                            ("DELETE", "old", "")):
    TRIGGERS.append(trigger(f"application_{op}", op, "applications",
        f"SELECT owner_id,'application.changed',0 FROM posts WHERE id={row}.post_id "
        f"UNION SELECT {row}.user_id,'application.changed',0", condition))

for table in ("reports", "organizer_requests", "topic_claim_requests", "topic_merge_requests"):
    for op, condition in (("INSERT", "new.status='pending'"),
                          ("UPDATE", "old.status<>new.status"),
                          ("DELETE", "old.status='pending'")):
        TRIGGERS.append(trigger(f"admin_{table}_{op}", op, table,
            "SELECT id,'admin.changed',0 FROM users WHERE is_admin=1 AND banned=0 AND deleted_at IS NULL", condition))

for op, row in [("INSERT", "new"), ("DELETE", "old")]:
    TRIGGERS.append(trigger("block_" + op, op, "blocks", f"VALUES({row}.blocker_id,'dm.info_changed',{row}.blocked_id),({row}.blocked_id,'dm.info_changed',{row}.blocker_id)"))
for op in ("INSERT", "UPDATE"):
    TRIGGERS.append(trigger("hide_" + op, op, "hidden_conversations", "VALUES(new.user_id,'dm.info_changed',new.peer_id)"))


def install_triggers(db):
    existing = {row['TRIGGER_NAME'] for row in db.execute(
        'SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()')}
    for name, sql in TRIGGERS:
        if name not in existing: db.execute(sql)
    if 'preserve_message_body' not in existing:
        db.execute("""CREATE TRIGGER preserve_message_body BEFORE UPDATE ON messages FOR EACH ROW
            BEGIN IF NOT(new.body <=> old.body) OR new.sender_id<>old.sender_id
                OR new.recipient_id<>old.recipient_id OR new.created_at<>old.created_at THEN
                SIGNAL SQLSTATE '23000' SET MESSAGE_TEXT='message content is immutable';
            END IF; END""")


@contextmanager
def write_transaction(db, lock):
    with lock:
        db.begin_write()
        try:
            yield
            events = [tuple(row.values()) for row in db.execute(
                'SELECT uid,kind,subject FROM realtime_events WHERE connection_id=CONNECTION_ID()')]
            db.commit()
        except BaseException:
            db.rollback()
            raise
    try:
        publish(events)
    except Exception:
        log.exception('Could not schedule committed inbox changes')


def identity(digest, message_chat=None, admin_only=False):
    from .db import connect
    from .auth import session_user, profile_complete
    db = connect()
    try:
        user = session_user(db, digest)
        if not user or not profile_complete(user):
            return None
        if admin_only and (not user["is_admin"] or user["banned"]):
            return False
        if message_chat is not None and not db.execute(
            """SELECT 1 FROM chat_members m JOIN group_chats c ON c.id=m.chat_id
               WHERE m.user_id=? AND m.chat_id=? AND m.deleted_at IS NULL AND c.retention_until IS NULL""",
            (user["id"], message_chat),
        ).fetchone():
            # The message was queued before the membership was withdrawn.
            return False
        return user["id"]
    finally:
        db.close()


@router.websocket("/api/ws")
async def websocket(socket: WebSocket):
    from .auth import token_hash
    token = socket.cookies.get("campus_session")
    if not token or socket.headers.get("origin") not in allowed_origins():
        await socket.close(code=1008)
        return
    digest = token_hash(token)
    uid = await asyncio.to_thread(identity, digest)
    if uid is None:
        await socket.close(code=1008)
        return
    await socket.accept()
    queue = asyncio.Queue(maxsize=64)
    connections[uid].add(queue)

    async def send():
        while True:
            try:
                event = await asyncio.wait_for(queue.get(), 25)
                if event is None:
                    return 1013
            except asyncio.TimeoutError:
                event = ("check", 0)
            kind, subject = event
            authorized = await asyncio.to_thread(identity, digest, subject if kind == "group.changed" else None, kind == "admin.changed")
            if authorized is False:
                continue
            if authorized != uid:
                return 1008
            if kind == "check":
                continue
            data = {"type": kind}
            if subject:
                data["peer_id" if kind.startswith("dm.") else "chat_id"] = subject
            await asyncio.wait_for(socket.send_json(data), 5)

    sender = asyncio.create_task(send())
    receiver = asyncio.create_task(socket.receive())
    try:
        done, _ = await asyncio.wait((sender, receiver), return_when=asyncio.FIRST_COMPLETED)
        if sender in done:
            await socket.close(code=sender.result())
        elif receiver.result()["type"] != "websocket.disconnect":
            await socket.close(code=1008)
    except (WebSocketDisconnect, OSError, asyncio.TimeoutError):
        pass
    finally:
        for task in (sender, receiver):
            task.cancel()
        group = connections.get(uid)
        if group is not None:
            group.discard(queue)
            if not group:
                connections.pop(uid, None)
        with CancelScope(shield=True):
            await asyncio.gather(sender, receiver, return_exceptions=True)
