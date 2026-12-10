import base64
from datetime import datetime, timedelta, timezone
from conftest import login
from app.db import connect, init_db


def identity(client, name='chen'):
    login(client, name)
    r = client.post('/api/organizer/requests', json={
        'organization': '课程教学团队', 'title': '助教', 'statement': '负责课程项目组织',
        'proof_url': 'https://example.test/team',
        'proof': {'filename': 'proof.txt', 'content_base64': base64.b64encode(b'private evidence').decode()},
    })
    assert r.status_code == 201, r.text
    request_id = r.json()['id']
    login(client, 'lin')
    r = client.post(f'/api/admin/organizer-requests/{request_id}/review', json={'approve': True, 'reason': '已核实身份'})
    assert r.status_code == 200, r.text
    login(client, name)
    return request_id


def topic(client, name='软件工程官方主题', category='课程项目'):
    r = client.post('/api/topics', json={'category': category, 'name': name, 'period': '2026 秋'})
    assert r.status_code == 201, r.text
    return r.json()


def test_identity_proof_privacy_review_and_revocation(client):
    request_id = identity(client)
    assert client.get('/api/organizer').json()['active']
    assert client.get(f'/api/organizer/requests/{request_id}/proof').content == b'private evidence'
    assert 'content' not in client.get('/api/organizer').json()['requests'][0]
    official = topic(client)
    assert official['certification'] == 'organizer'
    assert official['manager']['organization'] == '课程教学团队'
    login(client, 'zhou')
    assert client.get(f'/api/organizer/requests/{request_id}/proof').status_code == 404
    assert client.get('/api/admin/organizers').status_code == 403
    assert client.patch(f"/api/topics/{official['id']}/info", json={'description': '越权'}).status_code == 403
    assert client.post('/api/organizer/requests', json={'organization': '组织', 'title': '负责人', 'statement': '申请', 'proof_url': 'javascript:alert(1)'}).status_code == 422
    login(client, 'lin')
    assert client.get(f'/api/organizer/requests/{request_id}/proof').status_code == 200
    assert client.post(f'/api/admin/organizer-requests/{request_id}/review', json={'approve': True, 'reason': '重复审核'}).status_code == 409
    assert client.post(f"/api/admin/organizers/{official['manager']['id']}/revoke", json={'reason': '身份到期'}).status_code == 200
    login(client, 'chen')
    assert not client.get('/api/organizer').json()['active']
    detail = client.get(f"/api/topics/{official['id']}").json()
    assert detail['topic']['certification'] == '' and detail['topic']['manager'] is None
    assert not detail['can_edit']
    assert client.patch(f"/api/topics/{official['id']}/info", json={'description': '撤销后修改'}).status_code == 403
    assert client.post(f"/api/topics/{official['id']}/organizer-certification", json={}).status_code == 403
    identity(client)
    assert client.get(f"/api/topics/{official['id']}").json()['topic']['certification'] == ''
    restored = client.post(f"/api/topics/{official['id']}/organizer-certification", json={})
    assert restored.status_code == 200 and restored.json()['certification'] == 'organizer'


def test_ordinary_optional_info_and_organizer_no_topic_review(client):
    login(client, 'zhou')
    ordinary = topic(client, '普通主题')
    assert ordinary['manager'] is None and ordinary['description'] == '' and ordinary['certification'] == ''
    identity(client)
    official = topic(client)
    assert client.post('/api/topics', json={'category': official['category'], 'name': official['name'], 'period': official['period']}).status_code == 409
    edit = client.patch(f"/api/topics/{official['id']}/info", json={'description': '课程介绍\n参与条件', 'official_url': 'https://example.test/course'})
    assert edit.status_code == 200, edit.text
    assert edit.json()['certification'] == 'organizer'
    assert client.patch(f"/api/topics/{ordinary['id']}/info", json={'description': '试图接管'}).status_code == 403
    assert client.post(f"/api/topics/{ordinary['id']}/organizer-certification", json={}).status_code == 403
    # Even identical names created through recruitment cannot claim an ordinary topic.
    from app.topic_service import resolve_post_topic
    db = connect()
    resolved = resolve_post_topic(db, ordinary['category'], topic_id=None, name=ordinary['name'], period=ordinary['period'], creator_id=official['manager']['id'])
    assert resolved == ordinary['id']
    assert db.execute('SELECT manager_id FROM topics WHERE id=?', (resolved,)).fetchone()[0] is None
    db.close()
    published = client.post('/api/posts', json={'title': '官方课程招募', 'category': '课程项目', 'description': '招募伙伴', 'topic_name': '发布时新建官方主题', 'topic_period': '2026 秋', 'deadline': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(), 'roles': [{'name': '成员', 'capacity': 2}]})
    assert published.status_code == 201, published.text
    assert client.get('/api/topics/' + str(published.json()['topic_id'])).json()['topic']['certification'] == 'organizer'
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
    assert r.status_code == 200 and r.json()['manager'] is None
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
    target = topic(client)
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
    assert detail['manager'] == target['manager'] and detail['certification'] == 'organizer'
    db = connect()
    assert db.execute('SELECT 1 FROM topic_aliases WHERE topic_id=? AND name=?', (target['id'], source['name'])).fetchone()
    assert not db.execute('PRAGMA foreign_key_check').fetchall()
    db.close()


def test_merge_reject_stale_and_banned_identity(client):
    identity(client)
    target = topic(client)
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
    db.execute('UPDATE users SET banned=1 WHERE id=?', (target['manager']['id'],))
    db.close()
    detail = client.get(f'/api/topics/{target["id"]}').json()
    assert detail['topic']['certification'] == '' and detail['topic']['manager'] is None
    login(client, 'chen')
    assert client.post('/api/topics', json={'category': '课程项目', 'name': '禁止创建', 'period': '2026 秋'}).status_code == 403
