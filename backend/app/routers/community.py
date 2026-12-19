import json
from fastapi import APIRouter, Body, Depends, HTTPException, Query
from ..attachments import attachment_response, decode_attachment
from ..db import write_db, get_db_readonly, now
from ..auth import current_user, student, public_user
from ..recall import recall_blocked
from ..schemas import MessageInput
from ..services import post_view
from ..governance import blocked, conversation_blocked, public_post

router = APIRouter(prefix="/api", tags=["同学与消息"])


def verified_viewer(user=Depends(current_user)):
    if not user["verified"]:
        raise HTTPException(403, "请先完成校园认证")
    return user


@router.get("/people")
def people(
    q: str = "", tag: str = "", user=Depends(verified_viewer), db=Depends(get_db_readonly)
):
    return [
        public_user(r, db)
        for r in db.execute(
            "SELECT * FROM users WHERE deleted_at IS NULL AND verified=1 AND banned=0 AND is_admin=0 AND searchable=1 AND instr(name,?)>0 AND instr(tags,?)>0 ORDER BY id LIMIT 100",
            (q, tag),
        )
    ]


@router.get("/people/{person_id}")
def person(person_id: int, user=Depends(verified_viewer), db=Depends(get_db_readonly)):
    person = db.execute(
        "SELECT * FROM users WHERE id=? AND verified=1 AND banned=0 AND deleted_at IS NULL", (person_id,)
    ).fetchone()
    if not person:
        raise HTTPException(404, "同学不存在")
    # Public profile intentionally never includes application records or private material.
    return {
        **public_user(person, db),
        "resources": json.loads(person["resources"]),
        "public_posts": bool(person["public_posts"]),
        "public_teams": bool(person["public_teams"]),
        "posts": [
            post_view(db, p, user)
            for p in db.execute(
                "SELECT * FROM posts WHERE owner_id=? ORDER BY id DESC", (person_id,)
            ) if public_post(db, p, user)
        ]
        if person["public_posts"]
        else None,
        "teams": [
            dict(r)
            for r in db.execute(
                "SELECT p.id AS post_id,p.title,r.name AS role_name FROM applications a JOIN posts p ON p.id=a.post_id JOIN roles r ON r.id=a.role_id JOIN users u ON u.id=p.owner_id WHERE a.user_id=? AND a.status='accepted' AND p.taken_down=0 AND u.deleted_at IS NULL AND (u.banned=0 OR p.status='ended') AND u.public_posts=1",
                (person_id,),
            )
        ]
        if person["public_teams"]
        else None,
        "common_chats": [
            dict(r)
            for r in db.execute(
                """SELECT c.id AS chat_id, c.post_id, p.title
                   FROM chat_members me
                   JOIN chat_members them ON them.chat_id = me.chat_id AND them.user_id = ?
                   JOIN group_chats c ON c.id = me.chat_id AND c.retention_until IS NULL
                   JOIN posts p ON p.id = c.post_id
                   WHERE me.user_id = ? AND me.deleted_at IS NULL
                     AND them.deleted_at IS NULL AND them.user_id <> ?
                   ORDER BY c.id DESC""",
                (person_id, user["id"], user["id"]),
            )
        ]
        if person_id != user["id"]
        else None,
    }


@router.get("/people/{person_id}/attachments/{attachment_id}")
def profile_attachment(
    person_id: int, attachment_id: int, preview: bool = False,
    user=Depends(verified_viewer), db=Depends(get_db_readonly),
):
    person = db.execute(
        "SELECT resources FROM users WHERE id=? AND verified=1 AND banned=0 AND deleted_at IS NULL", (person_id,)
    ).fetchone()
    if not person or not any(
        item["type"] == "attachment" and item["attachment_id"] == attachment_id
        for item in json.loads(person["resources"])
    ):
        raise HTTPException(404, "附件不存在")
    row = db.execute(
        "SELECT filename,content FROM profile_attachments WHERE id=? AND owner_id=?", (attachment_id, person_id)
    ).fetchone()
    return attachment_response(row, preview)


@router.get('/notices')
def notices(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
            user=Depends(current_user), db=Depends(get_db_readonly)):
    return [dict(r) for r in db.execute('SELECT * FROM notices WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?',
                                      (user['id'], limit, offset))]


@router.post('/notices/read')
def read_notices(user=Depends(current_user), db=write_db):
    db.execute('UPDATE notices SET is_read=1 WHERE user_id=?', (user['id'],))
    return {'ok': True}


@router.post('/notices/read-displayed')
def read_displayed_notices(ids: list[int], user=Depends(current_user), db=write_db):
    db.executemany('UPDATE notices SET is_read=1 WHERE id=? AND user_id=? AND is_read=0',
                   ((notice_id, user['id']) for notice_id in ids))
    return {'ok': True}


@router.post('/notices/{notice_id}/read')
def read_notice(notice_id: int, user=Depends(current_user), db=write_db):
    if not db.execute('UPDATE notices SET is_read=1 WHERE id=? AND user_id=?', (notice_id, user['id'])).rowcount:
        raise HTTPException(404, '通知不存在')
    return {'ok': True}


@router.get('/unread')
def unread(user=Depends(current_user), db=Depends(get_db_readonly)):
    count = db.execute('''SELECT count(*) FROM messages m WHERE m.recipient_id=? AND m.is_read=0
        AND NOT EXISTS(SELECT 1 FROM message_deletions d WHERE d.user_id=? AND d.message_id=m.id)
        AND m.id>coalesce((SELECT h.through_id FROM hidden_conversations h WHERE h.user_id=? AND h.peer_id=m.sender_id),0)''',
                       (user['id'], user['id'], user['id'])).fetchone()[0]
    notices = db.execute('SELECT count(*) FROM notices WHERE user_id=? AND is_read=0', (user['id'],)).fetchone()[0]
    chats = db.execute('''SELECT count(*) FROM chat_messages x
        JOIN chat_members m ON m.chat_id=x.chat_id AND m.user_id=? AND m.deleted_at IS NULL
        JOIN group_chats c ON c.id=m.chat_id AND c.retention_until IS NULL
        WHERE x.id>max(m.last_read_id,m.history_after_id) AND x.sender_id<>m.user_id
          AND x.id NOT IN (
              SELECT d.message_id FROM chat_message_deletions d
              WHERE d.chat_id=m.chat_id AND d.user_id=m.user_id
          )''',
                       (user['id'],)).fetchone()[0]
    return {'messages': count, 'notices': notices, 'chats': chats, 'total': count + notices + chats}


@router.get('/conversations')
def conversations(user=Depends(current_user), db=Depends(get_db_readonly)):
    rows = db.execute('''WITH visible AS (
        SELECT m.*, CASE WHEN sender_id=? THEN recipient_id ELSE sender_id END AS peer
        FROM messages m WHERE (sender_id=? OR recipient_id=?)
        AND NOT EXISTS(SELECT 1 FROM message_deletions d WHERE d.user_id=? AND d.message_id=m.id)
    ), latest AS (
        SELECT v.peer,max(v.id) AS last_id,
            sum(CASE WHEN v.recipient_id=? AND v.is_read=0
                AND v.id>coalesce(h.through_id,0) THEN 1 ELSE 0 END) AS unread_count
        FROM visible v LEFT JOIN hidden_conversations h ON h.user_id=? AND h.peer_id=v.peer
        GROUP BY v.peer
    )
    SELECT v.*,l.unread_count FROM latest l JOIN visible v ON v.id=l.last_id
    WHERE l.last_id>coalesce((SELECT through_id FROM hidden_conversations h WHERE h.user_id=? AND h.peer_id=l.peer),0)
    ORDER BY v.id DESC''', (user['id'], user['id'], user['id'], user['id'], user['id'], user['id'], user['id'])).fetchall()
    result = []
    for row in rows:
        peer = db.execute('SELECT * FROM users WHERE id=?', (row['peer'],)).fetchone()
        result.append({'peer': {'id': peer['id'], 'name': peer['name']},
                       'last': {'body': '[已撤回]' if row['recalled_at'] else (row['body'] or '[附件]'),
                                'created_at': row['created_at'],
                                'sender_id': row['sender_id'],
                                'recalled_at': row['recalled_at']},
                       'unread_count': row['unread_count']})
    return result


@router.get('/conversations/{peer_id}')
def conversation_info(peer_id: int, user=Depends(current_user), db=Depends(get_db_readonly)):
    peer = db.execute('SELECT * FROM users WHERE id=?', (peer_id,)).fetchone()
    if not peer:
        raise HTTPException(404, '同学不存在')
    can_message = (
        user['verified']
        and not user['banned']
        and peer['verified']
        and not peer['banned']
        and not peer['deleted_at']
        and not conversation_blocked(db, user['id'], peer_id)
        and peer_id != user['id']
    ) or (
        # 被封禁用户仅可私信管理员申诉；其余私信能力保持关闭。
        user['banned']
        and peer['is_admin']
        and not peer['banned']
        and peer['verified']
        and not peer['deleted_at']
        and peer_id != user['id']
    ) or (
        # 管理员可回复被封禁用户的申诉；普通用户仍不可私信被封禁用户。
        user['is_admin']
        and not user['banned']
        and peer['banned']
        and not peer['deleted_at']
        and not conversation_blocked(db, user['id'], peer_id)
        and peer_id != user['id']
    )
    return {'id': peer_id, 'name': peer['name'], 'blocked_by_me': blocked(db, peer_id, user['id']),
            'can_block': bool(user['verified'] and not user['banned'] and not user['is_admin']
                              and not peer['is_admin'] and not peer['deleted_at'] and peer_id != user['id']),
            'can_message': bool(can_message)}


@router.post('/conversations/{peer_id}/hide')
def hide_conversation(peer_id: int, user=Depends(student), db=write_db):
    last_id = db.execute('SELECT max(id) FROM messages WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?)',
                         (user['id'], peer_id, peer_id, user['id'])).fetchone()[0]
    if last_id is None:
        raise HTTPException(404, '会话不存在')
    db.execute('INSERT INTO hidden_conversations(user_id,peer_id,through_id) VALUES(?,?,?) ON CONFLICT(user_id,peer_id) DO UPDATE SET through_id=excluded.through_id',
               (user['id'], peer_id, last_id))
    db.execute('UPDATE messages SET is_read=1 WHERE recipient_id=? AND sender_id=? AND id<=?', (user['id'], peer_id, last_id))
    return {'ok': True}


@router.get('/messages/{peer_id}')
def messages(peer_id: int, after: int = Query(0, ge=0), user=Depends(current_user), db=Depends(get_db_readonly)):
    return [dict(r) for r in db.execute('''SELECT m.id,m.sender_id,m.recipient_id,
        CASE WHEN m.recalled_at IS NULL OR m.sender_id=? THEN m.body ELSE '' END AS body,
        CASE WHEN m.recalled_at IS NULL THEN a.filename END AS attachment_filename,
        m.created_at,m.recalled_at FROM messages m
        LEFT JOIN message_attachments a ON a.message_id=m.id
        WHERE m.id>? AND ((sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?))
        AND NOT EXISTS(SELECT 1 FROM message_deletions d WHERE d.user_id=? AND d.message_id=m.id)
        ORDER BY m.id LIMIT 200''', (user['id'], after, user['id'], peer_id, peer_id, user['id'], user['id']))]


@router.get('/messages/{message_id}/attachment')
def direct_message_attachment(
    message_id: int, preview: bool = False, user=Depends(current_user), db=Depends(get_db_readonly),
):
    row = db.execute('''SELECT a.filename,a.content FROM message_attachments a
        JOIN messages m ON m.id=a.message_id
        WHERE m.id=? AND (m.sender_id=? OR m.recipient_id=?) AND m.recalled_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM message_deletions d WHERE d.user_id=? AND d.message_id=m.id)''',
                     (message_id, user['id'], user['id'], user['id'])).fetchone()
    return attachment_response(row, preview)


@router.post('/messages/{message_id}/recall')
def recall_message(message_id: int, user=Depends(student), db=write_db):
    message = db.execute(
        'SELECT id,sender_id,created_at,recalled_at FROM messages WHERE id=? AND sender_id=?',
        (message_id, user['id']),
    ).fetchone()
    if not message:
        raise HTTPException(404, '消息不存在')
    if message['recalled_at']:
        return {'ok': True}
    if recall_blocked(message['created_at']):
        raise HTTPException(400, '已超过 2 分钟，无法撤回')
    db.execute('UPDATE messages SET recalled_at=? WHERE id=?', (now(), message_id))
    return {'ok': True}


@router.delete('/messages/{message_id}')
def delete_message(message_id: int, user=Depends(student), db=write_db):
    if not db.execute('SELECT 1 FROM messages WHERE id=? AND (sender_id=? OR recipient_id=?)', (message_id, user['id'], user['id'])).fetchone():
        raise HTTPException(404, '消息不存在')
    db.execute('INSERT OR IGNORE INTO message_deletions VALUES(?,?,?)', (user['id'], message_id, now()))
    return {'ok': True}


@router.post('/messages/{peer_id}/read')
def read_messages(peer_id: int, through_id: int | None = Body(default=None, embed=True, ge=0),
                  user=Depends(current_user), db=write_db):
    db.execute('UPDATE messages SET is_read=1 WHERE sender_id=? AND recipient_id=? AND (? IS NULL OR id<=?)',
               (peer_id, user['id'], through_id, through_id))
    return {'ok': True}


@router.post('/messages/{peer_id}', status_code=201)
def send_message(peer_id: int, data: MessageInput, user=Depends(current_user), db=write_db):
    # 在写事务内重新读取用户，避免并发封禁后的过期身份绕过校验；随后应用自定义权限：
    # 被封禁用户仅可私信管理员申诉，其余写操作仍被禁止。
    user = db.execute(
        "SELECT * FROM users WHERE id=? AND deleted_at IS NULL", (user["id"],)
    ).fetchone()
    if user is None:
        raise HTTPException(401, "登录已失效")
    if not user["verified"]:
        raise HTTPException(403, "请先完成校园认证")
    attachment = None
    if data.attachment:
        filename, _, content = decode_attachment(data.attachment)
        attachment = (filename, content)
    if peer_id == user['id']:
        raise HTTPException(422, '不能给自己发送私信')
    peer = db.execute('SELECT * FROM users WHERE id=? AND deleted_at IS NULL', (peer_id,)).fetchone()
    if not peer:
        raise HTTPException(404, '收件人当前不可接收私信')
    if user['banned']:
        # 被封禁用户仅保留私信管理员申诉的能力。
        if not (peer['is_admin'] and not peer['banned']):
            raise HTTPException(403, '账号当前只读')
    elif peer['banned']:
        # 管理员可回复被封禁用户的申诉；普通用户仍不可私信被封禁用户。
        if not user['is_admin']:
            raise HTTPException(404, '收件人当前不可接收私信')
    elif not peer['verified']:
        raise HTTPException(404, '收件人当前不可接收私信')
    if conversation_blocked(db, user['id'], peer_id):
        raise HTTPException(403, '当前无法向该用户发送私信')
    if data.client_id:
        existing = db.execute('''SELECT m.id,m.recipient_id,m.body,a.filename,a.content FROM messages m
                              LEFT JOIN message_attachments a ON a.message_id=m.id
                              WHERE m.sender_id=? AND m.client_id=?''',
                              (user['id'], data.client_id)).fetchone()
        if existing:
            saved_attachment = (existing['filename'], existing['content']) if existing['filename'] else None
            if existing['recipient_id'] != peer_id or existing['body'] != data.body or saved_attachment != attachment:
                raise HTTPException(409, '请求标识已用于其他消息')
            return {'id': existing['id']}
    message_id = db.execute('INSERT INTO messages(sender_id,recipient_id,body,created_at,client_id) VALUES(?,?,?,?,?)',
                            (user['id'], peer_id, data.body, now(), data.client_id)).lastrowid
    if attachment:
        db.execute('INSERT INTO message_attachments(message_id,filename,content) VALUES(?,?,?)',
                   (message_id, *attachment))
    return {'id': message_id}
