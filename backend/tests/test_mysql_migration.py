import hashlib
import sqlite3
from contextlib import closing

import pytest
from pymysql import IntegrityError

from app.db import connect, init_db, now
from tools.migrate_sqlite import migrate


def sqlite_source(tmp_path, monkeypatch):
    from migrations.legacy_sqlite import db as legacy
    path = tmp_path / 'source.sqlite3'
    monkeypatch.setenv('DATABASE_PATH', str(path))
    legacy.init_db()
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO categories(id,name) VALUES(1,'兴趣活动')")
        for uid in (1, 2):
            db.execute("INSERT INTO users(id,email,password_hash,name,dept,year,verified) VALUES(?,?,?,'中文同学','建筑学院','2026',1)", (uid, f'user{uid}@example.test', 'unchanged-password-hash'))
        db.execute("INSERT INTO posts(id,owner_id,title,category,description,deadline,created_at,updated_at) VALUES(7,1,'组乐队 🎵','兴趣活动','中文正文',?,?,?)", (now(), now(), now()))
        db.execute("INSERT INTO attachments(id,owner_id,post_id,filename,content_type,content,created_at) VALUES(9,1,7,'中文资料.txt','text/plain',?,?)", (b'\x00\xffbinary attachment', now()))
        db.execute("INSERT INTO messages(id,sender_id,recipient_id,body,created_at) VALUES(8,1,2,'私有消息',?)", (now(),))
    return path


def test_mysql_import_verifies_source_unchanged_and_preserves_binary_and_relations(tmp_path, monkeypatch):
    source = sqlite_source(tmp_path, monkeypatch)
    before = hashlib.sha256(source.read_bytes()).digest()
    report = migrate(source)
    assert report['users']['rows'] == 2
    assert report['posts']['rows'] == 1
    assert hashlib.sha256(source.read_bytes()).digest() == before
    with closing(connect()) as db:
        assert db.execute('SELECT password_hash FROM users WHERE id=1').fetchone()[0] == 'unchanged-password-hash'
        assert db.execute('SELECT content FROM attachments WHERE id=9').fetchone()[0] == b'\x00\xffbinary attachment'
        assert db.execute('SELECT title FROM posts WHERE id=7').fetchone()[0] == '组乐队 🎵'
        assert db.execute('SELECT body FROM messages WHERE id=8').fetchone()[0] == '私有消息'
        with pytest.raises(IntegrityError):
            db.execute("INSERT INTO roles(post_id,name,capacity) VALUES(999,'不存在',1)")
    with pytest.raises(ValueError, match='not empty'):
        migrate(source)
    with closing(connect()) as db:
        assert db.execute('SELECT count(*) FROM users').fetchone()[0] == 2


def test_mysql_partial_unique_constraints_and_duplicate_only_insert(client):
    from conftest import login
    login(client, 'chen')
    with closing(connect()) as db, db:
        before = db.execute('SELECT count(*) FROM notices').fetchone()[0]
        # Duplicate-only helper must never swallow FK errors like INSERT IGNORE can.
        with pytest.raises(IntegrityError):
            db.insert_ignore('INSERT INTO notices(user_id,body,created_at) VALUES(?,?,?)', (-1, 'invalid', now()))
        assert db.execute('SELECT count(*) FROM notices').fetchone()[0] == before
        for status in ('pending', 'withdrawn', 'withdrawn'):
            db.execute("INSERT INTO reports(reporter_id,target_type,target_id,subject_user_id,reason,target_summary,status,created_at) VALUES(1,'post',2,2,'test','test',?,?)", ('pending' if status == 'pending' else 'dismissed', now()))
        with pytest.raises(IntegrityError):
            db.execute("INSERT INTO reports(reporter_id,target_type,target_id,subject_user_id,reason,target_summary,status,created_at) VALUES(1,'post',2,2,'test','test','pending',?)", (now(),))


def test_business_mutex_serializes_independent_connections(client):
    from concurrent.futures import ThreadPoolExecutor
    import time
    with closing(connect()) as first:
        first.begin_write()
        with ThreadPoolExecutor() as pool:
            def enter_second():
                with closing(connect()) as second:
                    second.begin_write()
                    second.rollback()
                    return True
            future = pool.submit(enter_second)
            time.sleep(0.1)
            try:
                assert not future.done()
            finally:
                first.commit()
            assert future.result(timeout=5)

def test_failed_import_rolls_back_all_rows(tmp_path, monkeypatch):
    from pymysql import DataError
    source = sqlite_source(tmp_path, monkeypatch)
    with sqlite3.connect(source) as db:
        db.execute('UPDATE users SET email=? WHERE id=2', ('x' * 300 + '@example.test',))
    before = hashlib.sha256(source.read_bytes()).digest()
    with pytest.raises(DataError):
        migrate(source)
    assert hashlib.sha256(source.read_bytes()).digest() == before
    with closing(connect()) as db:
        assert db.execute('SELECT count(*) FROM users').fetchone()[0] == 0
        assert db.execute('SELECT count(*) FROM posts').fetchone()[0] == 0
