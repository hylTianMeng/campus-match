CREATE TABLE IF NOT EXISTS organizer_requests(
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 organization TEXT NOT NULL, title TEXT NOT NULL, statement TEXT NOT NULL, proof_url TEXT NOT NULL DEFAULT '',
 filename TEXT, content BLOB,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewer_id INTEGER REFERENCES users(id), reason TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL, reviewed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS organizer_pending ON organizer_requests(user_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS topic_merge_requests(
 id INTEGER PRIMARY KEY, applicant_id INTEGER NOT NULL REFERENCES users(id),
 source_id INTEGER NOT NULL REFERENCES topics(id), target_id INTEGER NOT NULL REFERENCES topics(id),
 statement TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewer_id INTEGER REFERENCES users(id), reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, reviewed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS topic_merge_pending ON topic_merge_requests(source_id,target_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS topic_identity_events(
 id INTEGER PRIMARY KEY, actor_id INTEGER REFERENCES users(id), user_id INTEGER REFERENCES users(id),
 topic_id INTEGER REFERENCES topics(id), action TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL
);
