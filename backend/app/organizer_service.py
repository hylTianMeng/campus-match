from datetime import datetime, timedelta, timezone
from fastapi import HTTPException
from .db import now


def migrate_organizers(db):
    from pathlib import Path
    for table, columns in {
        'users': {'is_organizer': 'INTEGER NOT NULL DEFAULT 0', 'organization': "TEXT NOT NULL DEFAULT ''", 'organizer_title': "TEXT NOT NULL DEFAULT ''", 'organizer_expires_at': 'TEXT'},
        'topics': {'description': "TEXT NOT NULL DEFAULT ''", 'official_url': "TEXT NOT NULL DEFAULT ''", 'manager_id': 'INTEGER REFERENCES users(id)', 'certification': "TEXT NOT NULL DEFAULT ''", 'certified_at': 'TEXT', 'certified_by': 'INTEGER REFERENCES users(id)'},
    }.items():
        existing = {r['name'] for r in db.execute(f'PRAGMA table_info({table})')}
        for name, definition in columns.items():
            if name not in existing:
                db.execute(f'ALTER TABLE {table} ADD COLUMN {name} {definition}')
    db.execute('UPDATE users SET organizer_expires_at=? WHERE is_organizer=1 AND organizer_expires_at IS NULL',
               ((datetime.now(timezone.utc) + timedelta(days=365)).isoformat(),))
    db.executescript((Path(__file__).parent / 'organizers.sql').read_text(encoding='utf-8'))


def active_organizer(user):
    if not user or not user['is_organizer'] or user['banned'] or user['deleted_at'] or not user['organizer_expires_at']:
        return False
    try:
        expires = datetime.fromisoformat(user['organizer_expires_at'])
        return expires.tzinfo is not None and expires > datetime.now(timezone.utc)
    except ValueError:
        return False


def require_organizer(user):
    if not active_organizer(user):
        raise HTTPException(403, '需要有效的组织者身份')


def record(db, actor, action, detail, *, topic_id=None, user_id=None):
    db.execute('INSERT INTO topic_identity_events(actor_id,user_id,topic_id,action,detail,created_at) VALUES(?,?,?,?,?,?)',
               (actor['id'], user_id, topic_id, action, detail, now()))


def topic_identity(db, topic):
    manager = db.execute('SELECT * FROM users WHERE id=?', (topic['manager_id'],)).fetchone() if topic['manager_id'] else None
    valid = active_organizer(manager)
    certification = topic['certification']
    if certification == 'organizer' and not valid:
        certification = ''
    return {
        'description': topic['description'], 'official_url': topic['official_url'],
        'certification': certification, 'certified_at': topic['certified_at'] if certification else None,
        'manager': {'id': manager['id'], 'name': manager['name'], 'organization': manager['organization'], 'title': manager['organizer_title']} if valid else None,
    }
