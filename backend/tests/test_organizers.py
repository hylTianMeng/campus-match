import base64
import sqlite3
from datetime import datetime, timedelta, timezone
from conftest import login
from app.db import connect, init_db
from app.organizer_service import manages_topic, migrate_organizers


def identity(client, name='chen', organization='课程教学团队'):
    login(client, name)
    r = client.post('/api/organizer/requests', json={
        'organization': organization, 'title': '助教', 'statement': '负责课程项目组织',
        'proof_url': 'https://example.test/team',
        'proof': {'filename': 'proof.txt', 'content_base64': base64.b64encode(b'private evidence').decode()},
    })
    assert r.status_code == 201, r.text
    request_id = r.json()['id']
    login(client, 'lin')
    r = client.post(f'/api/admin/organizer-requests/{request_id}/review', json={'approve': True, 'reason': '已核实身份', 'valid_days': 365})
    assert r.status_code == 200, r.text
    login(client, name)
    return request_id


def topic(client, name='软件工程官方主题', category='课程项目', identity_id=None, period='2026年秋季学期'):
    r = client.post('/api/topics', json={'category': category, 'name': name, 'period': period, 'identity_id': identity_id})
    assert r.status_code == 201, r.text
    return r.json()


def current_identity(client):
    return client.get('/api/organizer').json()['identities'][0]


def test_organizer_validity_expiration_and_admin_renewal(client):
    identity(client)
    official = topic(client, identity_id=current_identity(client)['id'])
    uid = current_identity(client)['id']
    endpoint = f'/api/admin/organizer-identities/{uid}/validity'
    home = client.get('/api/organizer').json()
    assert datetime.fromisoformat(home['identities'][0]['expires_at']) > datetime.now(timezone.utc) + timedelta(days=364)
    assert client.post(endpoint, json={'valid_days': 30, 'reason': '越权'}).status_code == 403
    db = connect()
    expired_at = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
    db.execute('UPDATE organizer_identities SET expires_at=? WHERE id=?', (expired_at, uid))
    db.commit()
    db.close()
    # No login or scheduled cleanup is needed for expiry to take effect.
    assert not client.get('/api/organizer').json()['active']
    detail = client.get(f"/api/topics/{official['id']}").json()
    assert not detail['can_edit']
    assert detail['maintenance_status'] == 'unmaintained'
    assert detail['topic']['certification'] == 'organizer' and detail['topic']['organization'] == '课程教学团队'
    assert client.patch(f"/api/topics/{official['id']}/info", json={'description': '到期后编辑'}).status_code == 403
    ordinary = topic(client, '到期后创建的普通主题')
    assert client.post('/api/topic-merge-requests', json={'source_id': ordinary['id'], 'target_id': official['id'], 'statement': '到期申请'}).status_code == 403
    assert ordinary['certification'] == '' and ordinary['organization'] == ''
    # Repeated startup must not extend an expired grant.
    init_db()
    assert current_identity(client)['expires_at'] == expired_at
    login(client, 'lin')
    entry = next(o for o in client.get('/api/admin/organizers').json()['organizers'] if o['id'] == uid)
    assert entry['expires_at'] == expired_at
    for invalid in [0, -1, 3651, 1.5, True, '30']:
        assert client.post(endpoint, json={'valid_days': invalid, 'reason': '无效时长'}).status_code == 422
    response = client.post(endpoint, json={'valid_days': 30, 'reason': '续期一个月'})
    assert response.status_code == 200
    expires_at = datetime.fromisoformat(response.json()['expires_at'])
    assert timedelta(days=29) < expires_at - datetime.now(timezone.utc) <= timedelta(days=30)
    shortened = client.post(endpoint, json={'valid_days': 1, 'reason': '缩短期限'}).json()
    assert datetime.fromisoformat(shortened['expires_at']) < expires_at
    assert any(e['action'] == 'organizer.validity' for e in client.get('/api/admin/organizers').json()['events'])
    login(client, 'chen')
    assert client.get('/api/organizer').json()['active']
    assert client.get(f"/api/topics/{official['id']}").json()['can_edit']
    assert client.get(f"/api/topics/{official['id']}").json()['topic']['certification'] == 'organizer'
    login(client, 'lin')
    assert client.post(f'/api/admin/organizer-identities/{uid}/revoke', json={'reason': '撤销'}).status_code == 200
    assert client.post(endpoint, json={'valid_days': 30, 'reason': '撤销后不可直接续期'}).status_code == 409
    # New approval requires an explicit duration; rejection does not.
    login(client, 'chen')
    applied = client.post('/api/organizer/requests', json={'organization': '团队', 'title': '助教', 'statement': '重新申请', 'proof_url': 'https://example.test/proof'})
    assert applied.status_code == 201
    login(client, 'lin')
    review_url = f"/api/admin/organizer-requests/{applied.json()['id']}/review"
    assert client.post(review_url, json={'approve': True, 'reason': '缺少有效期'}).status_code == 422
    assert client.post(review_url, json={'approve': False, 'reason': '材料需补充'}).status_code == 200


def test_identity_proof_privacy_review_and_revocation(client):
    request_id = identity(client)
    assert client.get('/api/organizer').json()['active']
    assert client.get(f'/api/organizer/requests/{request_id}/proof').content == b'private evidence'
    assert 'content' not in client.get('/api/organizer').json()['requests'][0]
    official = topic(client, identity_id=current_identity(client)['id'])
    assert official['certification'] == 'organizer'
    assert official['organization'] == '课程教学团队'
    identity_id = current_identity(client)['id']
    login(client, 'zhou')
    assert client.get(f'/api/organizer/requests/{request_id}/proof').status_code == 404
    assert client.get('/api/admin/organizers').status_code == 403
    assert client.patch(f"/api/topics/{official['id']}/info", json={'description': '越权'}).status_code == 403
    assert client.post('/api/organizer/requests', json={'organization': '组织', 'title': '负责人', 'statement': '申请', 'proof_url': 'javascript:alert(1)'}).status_code == 422
    login(client, 'lin')
    assert client.get(f'/api/organizer/requests/{request_id}/proof').status_code == 200
    assert client.post(f'/api/admin/organizer-requests/{request_id}/review', json={'approve': True, 'reason': '重复审核'}).status_code == 409
    assert client.post(f"/api/admin/organizer-identities/{identity_id}/revoke", json={'reason': '身份到期'}).status_code == 200
    login(client, 'chen')
    assert not client.get('/api/organizer').json()['active']
    detail = client.get(f"/api/topics/{official['id']}").json()
    assert detail['topic']['certification'] == 'organizer' and detail['topic']['organization'] == '课程教学团队'
    assert not detail['can_edit']
    assert client.patch(f"/api/topics/{official['id']}/info", json={'description': '撤销后修改'}).status_code == 403
    identity(client, organization='另一个组织')
    detail = client.get(f"/api/topics/{official['id']}").json()
    assert detail['topic']['organization'] == '课程教学团队'
    assert not detail['can_edit']


def test_ordinary_optional_info_and_organizer_no_topic_review(client):
    login(client, 'zhou')
    ordinary = topic(client, '普通主题')
    assert ordinary['organization'] == '' and ordinary['description'] == '' and ordinary['certification'] == ''
    identity(client)
    official = topic(client, identity_id=current_identity(client)['id'])
    duplicate = client.post('/api/topics', json={'category': official['category'], 'name': official['name'], 'period': official['period']})
    assert duplicate.status_code == 409
    assert duplicate.json()['detail']['topic_id'] == official['id']
    edit = client.patch(f"/api/topics/{official['id']}/info", json={'description': '课程介绍\n参与条件', 'official_url': 'https://example.test/course'})
    assert edit.status_code == 200, edit.text
    assert edit.json()['certification'] == 'organizer'
    assert client.patch(f"/api/topics/{ordinary['id']}/info", json={'description': '试图接管'}).status_code == 403
    # Even identical names created through recruitment cannot claim an ordinary topic.
    from app.topic_service import resolve_post_topic
    db = connect()
    resolved = resolve_post_topic(db, ordinary['category'], topic_id=None, name=ordinary['name'], period=ordinary['period'], creator_id=current_identity(client)['user_id'])
    assert resolved == ordinary['id']
    assert db.execute('SELECT organization_key FROM topics WHERE id=?', (resolved,)).fetchone()[0] == ''
    db.close()
    published = client.post('/api/posts', json={'title': '官方课程招募', 'category': '课程项目', 'description': '招募伙伴', 'topic_name': '发布时新建官方主题', 'topic_period': '2026年秋季学期', 'deadline': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(), 'roles': [{'name': '成员', 'capacity': 2}]})
    assert published.status_code == 201, published.text
    assert client.get('/api/topics/' + str(published.json()['topic_id'])).json()['topic']['certification'] == ''
    assert any(t['id'] == official['id'] for t in client.get('/api/topics', params={'category': '课程项目'}).json())
    assert client.patch(f"/api/topics/{official['id']}/info", json={'description': '非法链接', 'official_url': 'javascript:alert(1)'}).status_code == 422


def test_platform_certification_without_manager_archive_and_migration(client):
    login(client, 'zhou')
    ordinary = topic(client, '管理员认证主题')
    tid = ordinary['id']
    login(client, 'lin')
    assert client.post(f'/api/admin/topics/{tid}/certification', json={'certification': 'platform', 'reason': '核实'}).status_code == 422
    assert client.patch(f'/api/topics/{tid}/info', json={'description': '官方介绍', 'official_url': 'https://example.test/official'}).status_code == 200
    r = client.post(f'/api/admin/topics/{tid}/certification', json={'certification': 'platform', 'reason': '来源核实'})
    assert r.status_code == 200 and r.json()['organization'] == ''
    init_db()
    init_db()
    assert client.get(f'/api/topics/{tid}').json()['topic']['description'] == '官方介绍'
    assert client.patch(f'/api/admin/topics/{tid}', json={'archived': True}).status_code == 200
    assert client.get(f'/api/topics/{tid}').json()['topic']['certification'] == 'platform'
    assert all(t['id'] != tid for t in client.get('/api/topics', params={'category': '课程项目'}).json())


def test_reviewed_merge_preserves_target_and_moves_posts(client):
    login(client, 'zhou')
    source = topic(client, '相似课程主题')
    p = client.post('/api/posts', json={'title': '待迁移招募', 'category': '课程项目', 'description': '测试', 'topic_id': source['id'], 'deadline': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(), 'roles': [{'name': '成员', 'capacity': 2}]}).json()
    identity(client)
    target = topic(client, identity_id=current_identity(client)['id'])
    payload = {'source_id': source['id'], 'target_id': target['id'], 'statement': '同一课程，统一官方介绍'}
    r = client.post('/api/topic-merge-requests', json=payload)
    assert r.status_code == 201, r.text
    rid = r.json()['id']
    assert client.post('/api/topic-merge-requests', json=payload).status_code == 409
    assert client.get(f"/api/topics/{source['id']}").json()['merged_into_id'] is None
    assert client.get(f"/api/posts/{p['id']}").json()['topic_id'] == source['id']
    assert client.post(f"/api/admin/topics/{source['id']}/merge", json={'target_topic_id': target['id']}).status_code == 403
    login(client, 'lin')
    review = client.post(f'/api/admin/topic-merge-requests/{rid}/review', json={'approve': True, 'reason': '核实为相同主题'})
    assert review.status_code == 200, review.text
    assert client.post(f'/api/admin/topic-merge-requests/{rid}/review', json={'approve': True, 'reason': '重复'}).status_code == 409
    assert client.get(f"/api/posts/{p['id']}").json()['topic_id'] == target['id']
    assert client.get(f"/api/topics/{source['id']}").json()['merged_into_id'] == target['id']
    detail = client.get(f"/api/topics/{target['id']}").json()['topic']
    assert detail['organization'] == target['organization'] and detail['certification'] == 'organizer'
    db = connect()
    assert db.execute('SELECT 1 FROM topic_aliases WHERE topic_id=? AND name=?', (target['id'], source['name'])).fetchone()
    assert not db.execute('PRAGMA foreign_key_check').fetchall()
    db.close()


def test_merge_reject_stale_and_banned_identity(client):
    identity(client)
    target = topic(client, identity_id=current_identity(client)['id'])
    login(client, 'zhou')
    source = topic(client, '相似主题')
    unrelated = topic(client, '竞赛主题', '学科竞赛')
    login(client, 'chen')
    assert client.post('/api/topic-merge-requests', json={'source_id': unrelated['id'], 'target_id': target['id'], 'statement': '跨分类'}).status_code == 422
    rid = client.post('/api/topic-merge-requests', json={'source_id': source['id'], 'target_id': target['id'], 'statement': '合并'}).json()['id']
    login(client, 'lin')
    assert client.post(f'/api/admin/topics/{source["id"]}/merge', json={'target_topic_id': target['id']}).status_code == 200
    assert client.post(f'/api/admin/topic-merge-requests/{rid}/review', json={'approve': True, 'reason': '已变更'}).status_code == 409
    assert client.post(f'/api/admin/topic-merge-requests/{rid}/review', json={'approve': False, 'reason': '已合并，关闭申请'}).status_code == 200
    db = connect()
    db.execute('UPDATE users SET banned=1 WHERE id=?', (client.get('/api/admin/organizers').json()['organizers'][0]['user_id'],))
    db.close()
    detail = client.get(f'/api/topics/{target["id"]}').json()
    assert detail['topic']['organization'] == '课程教学团队'
    login(client, 'chen')
    assert client.post('/api/topics', json={'category': '课程项目', 'name': '禁止创建', 'period': '2026年秋季学期'}).status_code == 403


def test_multiple_identities_and_claim_preserve_topic_and_posts(client):
    identity(client, organization='组织甲')
    first = current_identity(client)
    identity(client, organization='组织乙')
    home = client.get('/api/organizer').json()
    assert {row['organization'] for row in home['identities'] if row['active']} == {'组织甲', '组织乙'}
    second = next(row for row in home['identities'] if row['organization'] == '组织乙')
    official = topic(client, '组织乙的官方主题', identity_id=second['id'])
    home_topics = client.get('/api/organizer').json()['topics']
    assert next(row for row in home_topics if row['id'] == official['id'])['organization_key'] == second['organization_key']
    login(client, 'zhou')
    ordinary = topic(client, '已有普通主题')
    topic_id = ordinary['id']
    detail = f'/api/topics/{topic_id}'
    post = client.post('/api/posts', json={
        'title': '已有招募', 'category': '课程项目', 'description': '保留关联', 'topic_id': topic_id,
        'deadline': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(),
        'roles': [{'name': '成员', 'capacity': 2}],
    })
    assert post.status_code == 201, post.text
    assert client.post(detail + '/claim-requests', json={'identity_id': second['id'], 'statement': '接管'}).status_code == 403
    login(client, 'chen')
    claim_path = detail + '/claim-requests'
    claim = client.post(claim_path, json={'identity_id': second['id'], 'statement': '负责该课程'})
    assert claim.status_code == 201, claim.text
    page = client.get(detail).json()
    assert page['maintenance_status'] == 'unassigned'
    assert [row['id'] for row in page['claim_identities']] == [first['id']]
    assert page['my_claims'] == [{
        'identity_id': second['id'], 'organization': '组织乙', 'status': 'pending', 'reason': '',
    }]
    other = client.post(claim_path, json={'identity_id': first['id'], 'statement': '竞争申请'})
    assert other.status_code == 201, other.text
    assert not client.get(detail).json()['claim_identities']
    login(client, 'zhou')
    assert not client.get(detail).json()['my_claims']
    login(client, 'lin')
    review_endpoint = f"/api/admin/topic-claim-requests/{claim.json()['id']}/review"
    review = {'approve': True, 'reason': '核实负责组织'}
    stale = client.post(review_endpoint, json={**review, 'competing_request_ids': []})
    assert stale.status_code == 409
    assert client.get(detail).json()['topic']['organization'] == ''
    approved = client.post(review_endpoint, json={**review, 'competing_request_ids': [other.json()['id']]})
    assert approved.status_code == 200, approved.text
    assert client.get(detail).json()['maintenance_status'] == 'maintained'
    claims = client.get('/api/admin/organizers').json()['claims']
    assert next(row for row in claims if row['id'] == other.json()['id'])['status'] == 'rejected'
    assert client.post(f"/api/admin/organizer-identities/{second['id']}/revoke", json={'reason': '离任'}).status_code == 200
    login(client, 'chen')
    claimed = client.get(detail).json()
    assert claimed['topic']['id'] == topic_id and claimed['topic']['organization'] == '组织乙'
    assert [row['id'] for row in claimed['posts']] == [post.json()['id']]
    assert not claimed['can_edit']
    assert claimed['maintenance_status'] == 'unmaintained'
    assert {row['status'] for row in claimed['my_claims']} == {'approved', 'rejected'}
    assert client.get('/api/organizer').json()['active']
    identity(client, name='zhou', organization='组织乙')
    assert client.get(detail).json()['can_edit']
    assert client.get(detail).json()['maintenance_status'] == 'maintained'


def test_cross_period_merge_rejected_and_admin_can_correct_period(client):
    identity(client)
    target = topic(client, identity_id=current_identity(client)['id'])
    source = topic(client, '软件工程课程', period='2026年寒假')
    conflict = topic(client, '软件工程课程', period='2026年春季学期')
    source_id = source['id']
    period_path = f'/api/admin/topics/{source_id}/period'
    merge_request = {'source_id': source_id, 'target_id': target['id'], 'statement': '重复主题'}
    assert client.post('/api/topic-merge-requests', json=merge_request).status_code == 422
    assert client.patch(period_path, json={'period': target['period']}).status_code == 403
    login(client, 'lin')
    assert client.post(f'/api/admin/topics/{source_id}/merge', json={'target_topic_id': target['id']}).status_code == 422
    assert client.patch(period_path, json={'period': '寒假'}).status_code == 422
    assert client.patch(period_path, json={'period': conflict['period']}).status_code == 409
    fixed = client.patch(period_path, json={'period': target['period']})
    assert fixed.status_code == 200, fixed.text
    assert fixed.json()['id'] == source_id and fixed.json()['period'] == target['period']
    login(client, 'chen')
    assert client.post('/api/topic-merge-requests', json=merge_request).status_code == 201


def test_legacy_topic_migration_recovers_historical_organization():
    db = sqlite3.connect(':memory:', isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        db.executescript("""
            CREATE TABLE users(id INTEGER PRIMARY KEY, banned INTEGER NOT NULL DEFAULT 0, deleted_at TEXT,
                is_organizer INTEGER, organization TEXT, organizer_title TEXT, organizer_expires_at TEXT);
            CREATE TABLE topics(id INTEGER PRIMARY KEY, manager_id INTEGER, certification TEXT, certified_at TEXT);
            CREATE TABLE organizer_requests(id INTEGER PRIMARY KEY, user_id INTEGER, organization TEXT,
                status TEXT, reviewed_at TEXT);
            INSERT INTO users VALUES(1,0,NULL,1,'组织乙','负责人','2099-01-01T00:00:00+00:00');
            INSERT INTO organizer_requests VALUES(1,1,'组织甲','approved','2026-03-01');
            INSERT INTO organizer_requests VALUES(2,1,'组织乙','approved','2026-12-01');
            INSERT INTO topics VALUES(1,1,'organizer','2026-05-01');
        """)
        migrate_organizers(db)
        migrate_organizers(db)
        topic_row = db.execute('SELECT * FROM topics WHERE id=1').fetchone()
        user = db.execute('SELECT * FROM users WHERE id=1').fetchone()
        assert topic_row['organization_label'] == '组织甲'
        assert not manages_topic(db, user, topic_row)
        assert db.execute('SELECT organization FROM organizer_identities').fetchone()['organization'] == '组织乙'
    finally:
        db.close()
