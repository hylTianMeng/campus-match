from datetime import datetime, timedelta, timezone
from pathlib import Path
from fastapi import HTTPException
from .db import now
from .topic_service import normalize_topic_part


def migrate_organizers(db):
    with db:
        db.execute('BEGIN IMMEDIATE')
        migrate_organizer_tables(db)


def migrate_organizer_tables(db):
    legacy_topics = False
    for table, columns in {
        'users': {'is_organizer': 'INTEGER NOT NULL DEFAULT 0', 'organization': "TEXT NOT NULL DEFAULT ''", 'organizer_title': "TEXT NOT NULL DEFAULT ''", 'organizer_expires_at': 'TEXT'},
        'topics': {'description': "TEXT NOT NULL DEFAULT ''", 'official_url': "TEXT NOT NULL DEFAULT ''", 'manager_id': 'INTEGER REFERENCES users(id)', 'certification': "TEXT NOT NULL DEFAULT ''", 'certified_at': 'TEXT', 'certified_by': 'INTEGER REFERENCES users(id)', 'organization_key': "TEXT NOT NULL DEFAULT ''", 'organization_label': "TEXT NOT NULL DEFAULT ''"},
    }.items():
        existing = {r['name'] for r in db.execute(f'PRAGMA table_info({table})')}
        for name, definition in columns.items():
            if name not in existing:
                db.execute(f'ALTER TABLE {table} ADD COLUMN {name} {definition}')
                legacy_topics |= table == 'topics' and name == 'organization_key'
    if not any(row['name'] == 'resources_json' for row in db.execute('PRAGMA table_info(topics)')):
        db.execute("ALTER TABLE topics ADD COLUMN resources_json TEXT NOT NULL DEFAULT '[]'")
    request_columns = {r['name'] for r in db.execute('PRAGMA table_info(organizer_requests)')}
    if request_columns and 'organization_key' not in request_columns:
        db.execute("ALTER TABLE organizer_requests ADD COLUMN organization_key TEXT NOT NULL DEFAULT ''")
        for row in db.execute('SELECT id,organization FROM organizer_requests').fetchall():
            db.execute('UPDATE organizer_requests SET organization_key=? WHERE id=?', (normalize_topic_part(row['organization']), row['id']))
    sql = (Path(__file__).parent / 'organizers.sql').read_text(encoding='utf-8')
    for statement in sql.split(';'):
        if statement.strip():
            db.execute(statement)
    if legacy_topics:
        for user in db.execute("SELECT * FROM users WHERE organization<>''").fetchall():
            key = normalize_topic_part(user['organization'])
            if user['is_organizer']:
                expires = user['organizer_expires_at'] or (datetime.now(timezone.utc) + timedelta(days=365)).isoformat()
                db.execute('INSERT OR IGNORE INTO organizer_identities(user_id,organization_key,organization,title,expires_at) VALUES(?,?,?,?,?)',
                           (user['id'], key, user['organization'], user['organizer_title'], expires))
        topics = db.execute(
            "SELECT t.id, coalesce((SELECT r.organization FROM organizer_requests r "
            "WHERE r.user_id=t.manager_id AND r.status='approved' AND r.reviewed_at<=t.certified_at "
            "ORDER BY r.reviewed_at DESC,r.id DESC LIMIT 1),u.organization) AS organization "
            "FROM topics t JOIN users u ON u.id=t.manager_id"
        ).fetchall()
        for topic in topics:
            db.execute('UPDATE topics SET organization_key=?,organization_label=? WHERE id=?',
                       (normalize_topic_part(topic['organization']), topic['organization'], topic['id']))
    for table in ('topics', 'organizer_identities', 'organizer_requests', 'topic_identity_events'):
        columns = {row['name'] for row in db.execute(f'PRAGMA table_info({table})')}
        if 'organization_id' not in columns:
            db.execute(f'ALTER TABLE {table} ADD COLUMN organization_id INTEGER REFERENCES organizations(id)')
        if table == 'organizer_requests' and 'new_organization' not in columns:
            db.execute('ALTER TABLE organizer_requests ADD COLUMN new_organization INTEGER NOT NULL DEFAULT 0')
    for table, label in (('organizer_identities', 'organization'), ('topics', 'organization_label')):
        db.execute(f"""
            INSERT OR IGNORE INTO organizations(name,name_key,legacy_key)
            SELECT {label},organization_key,organization_key FROM {table}
            WHERE organization_id IS NULL AND organization_key<>'' ORDER BY id
        """)
    for table in ('topics', 'organizer_identities', 'organizer_requests'):
        db.execute(f"""
            UPDATE {table} SET organization_id=(
                SELECT id FROM organizations WHERE legacy_key={table}.organization_key
            ) WHERE organization_id IS NULL AND organization_key<>''
            """ + (' AND new_organization=0' if table == 'organizer_requests' else ''))
    db.execute('DROP INDEX IF EXISTS organizer_pending_org')
    db.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS organizer_pending_organization
        ON organizer_requests(user_id,organization_key,new_organization) WHERE status='pending'
    """)
    db.execute('CREATE INDEX IF NOT EXISTS organizer_identity_organization ON organizer_identities(organization_id)')
    db.execute("UPDATE topics SET certification='organizer' WHERE organization_id IS NOT NULL AND certification<>'organizer'")
    occupied = set()
    for identity in db.execute(
        'SELECT i.* FROM organizer_identities i JOIN users u ON u.id=i.user_id '
        'WHERE i.revoked_at IS NULL ORDER BY (u.deleted_at IS NOT NULL OR u.banned<>0), i.id'
    ).fetchall():
        key = identity['organization_id']
        if key is None or not identity_active(identity):
            continue
        if key in occupied:
            migrated_at = now()
            db.execute('UPDATE organizer_identities SET revoked_at=? WHERE id=?', (migrated_at, identity['id']))
            db.execute(
                'INSERT INTO topic_identity_events(user_id,organization_id,action,detail,created_at) VALUES(?,?,?,?,?)',
                (identity['user_id'], key, 'organizer.deduplicated', identity['organization'], migrated_at),
            )
        else:
            occupied.add(key)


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
