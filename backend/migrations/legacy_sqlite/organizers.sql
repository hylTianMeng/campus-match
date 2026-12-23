CREATE TABLE IF NOT EXISTS organizations(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL, legacy_key TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS organizations_name_key ON organizations(name_key);
CREATE TABLE IF NOT EXISTS organizer_requests(
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 organization TEXT NOT NULL, organization_key TEXT NOT NULL, title TEXT NOT NULL, statement TEXT NOT NULL, proof_url TEXT NOT NULL DEFAULT '',
 filename TEXT, content BLOB,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewer_id INTEGER REFERENCES users(id), reason TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL, reviewed_at TEXT
);
DROP INDEX IF EXISTS organizer_pending;
CREATE TABLE IF NOT EXISTS organizer_identities(
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 organization_key TEXT NOT NULL, organization TEXT NOT NULL, title TEXT NOT NULL,
 expires_at TEXT NOT NULL, revoked_at TEXT, UNIQUE(user_id,organization_key)
);
CREATE INDEX IF NOT EXISTS organizer_identity_org ON organizer_identities(organization_key);
CREATE TABLE IF NOT EXISTS topic_claim_requests(
 id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL REFERENCES topics(id),
 identity_id INTEGER NOT NULL REFERENCES organizer_identities(id),
 statement TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewer_id INTEGER REFERENCES users(id), reason TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL, reviewed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS topic_claim_pending ON topic_claim_requests(topic_id,identity_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS topic_merge_requests(
 id INTEGER PRIMARY KEY, applicant_id INTEGER NOT NULL REFERENCES users(id),
 source_id INTEGER NOT NULL REFERENCES topics(id), target_id INTEGER NOT NULL REFERENCES topics(id),
 statement TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewer_id INTEGER REFERENCES users(id), reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, reviewed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS topic_merge_pending ON topic_merge_requests(source_id,target_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS topic_merge_sources(
 request_id INTEGER NOT NULL REFERENCES topic_merge_requests(id) ON DELETE CASCADE,
 topic_id INTEGER NOT NULL REFERENCES topics(id),
 PRIMARY KEY(request_id,topic_id)
);
CREATE TABLE IF NOT EXISTS topic_attachments(
 id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id),
 topic_id INTEGER REFERENCES topics(id) ON DELETE CASCADE,
 filename TEXT NOT NULL, content BLOB NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS topic_attachments_topic ON topic_attachments(topic_id);
CREATE TABLE IF NOT EXISTS topic_identity_events(
 id INTEGER PRIMARY KEY, actor_id INTEGER REFERENCES users(id), user_id INTEGER REFERENCES users(id),
 topic_id INTEGER REFERENCES topics(id), action TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL
);
