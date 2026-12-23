from datetime import datetime, timedelta, timezone
from fastapi import HTTPException
from .db import now
from .topic_service import normalize_topic_part


def active_organizer(db, organization_id):
    if organization_id is None:
        return None
    return next((row for row in db.execute(
        'SELECT i.*,u.name,u.banned,u.deleted_at FROM organizer_identities i '
        'JOIN users u ON u.id=i.user_id WHERE i.organization_id=? AND i.revoked_at IS NULL '
        'AND u.deleted_at IS NULL ORDER BY i.id', (organization_id,),
    ) if identity_active(row)), None)


def organizer_identities(db, user, *, active=False):
    if not user or user['banned'] or user['deleted_at']:
        return []
    rows = db.execute('SELECT * FROM organizer_identities WHERE user_id=? ORDER BY id', (user['id'],)).fetchall()
    if active:
        return [row for row in rows if row['organization_id'] is not None and identity_active(row)]
    return rows


def identity_active(identity):
    if not identity or identity['revoked_at']:
        return False
    try:
        expires = datetime.fromisoformat(identity['expires_at'])
        return expires.tzinfo is not None and expires > datetime.now(timezone.utc)
    except ValueError:
        return False


def require_identity(db, user, identity_id):
    for identity in organizer_identities(db, user, active=True):
        if identity['id'] == identity_id:
            return identity
    raise HTTPException(403, '需要所选组织的有效身份')


def manages_topic(db, user, topic):
    return bool(topic['organization_id'] and any(
        identity['organization_id'] == topic['organization_id']
        for identity in organizer_identities(db, user, active=True)
    ))


def record(db, actor, action, detail, *, topic_id=None, user_id=None, organization_id=None):
    if organization_id is None and topic_id is not None:
        topic = db.execute('SELECT organization_id FROM topics WHERE id=?', (topic_id,)).fetchone()
        organization_id = topic['organization_id'] if topic else None
    db.execute(
        'INSERT INTO topic_identity_events(actor_id,user_id,topic_id,organization_id,action,detail,created_at) VALUES(?,?,?,?,?,?,?)',
        (actor['id'], user_id, topic_id, organization_id, action, detail, now()),
    )
