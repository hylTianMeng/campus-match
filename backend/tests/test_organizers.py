import base64
import sqlite3
from datetime import datetime, timedelta, timezone
from conftest import login
from app.db import connect, init_db
from app.organizer_service import manages_topic
from migrations.legacy_sqlite.organizer_service import migrate_organizers


def identity(client, name='chen', organization='课程教学团队'):
    login(client, name)
    r = client.post('/api/organizer/requests', json={
        'organization': organization, 'statement': '负责课程项目组织',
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
    payload = {'category': category, 'name': name, 'period': period, 'identity_id': identity_id}
    if identity_id:
        result = client.post('/api/topics', json=payload)
        assert result.status_code == 201, result.text
        return result.json()
    post = client.post('/api/posts', json={
        'title': name, 'category': category, 'description': '招募说明',
        'topic_name': name, 'topic_period': period,
        'deadline': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(),
        'roles': [{'name': '成员', 'capacity': 2}],
    })
    assert post.status_code == 201, post.text
    return client.get(f"/api/topics/{post.json()['topic_id']}").json()['topic']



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
    applied = client.post('/api/organizer/requests', json={'organization': '团队', 'statement': '重新申请', 'proof_url': 'https://example.test/proof'})
    assert applied.status_code == 201
    login(client, 'lin')
    review_url = f"/api/admin/organizer-requests/{applied.json()['id']}/review"
    assert client.post(review_url, json={'approve': True, 'reason': '缺少有效期'}).status_code == 422
    assert client.post(review_url, json={'approve': False, 'reason': '材料需补充'}).status_code == 200


def test_identity_without_proof(client):
    login(client, 'chen')
    response = client.post('/api/organizer/requests', json={
        'organization': '课程教学团队', 'statement': '负责课程项目组织',
        'proof_url': '', 'proof': None,
    })
    assert response.status_code == 201, response.text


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
    assert client.post('/api/organizer/requests', json={'organization': '组织', 'statement': '申请', 'proof_url': 'javascript:alert(1)'}).status_code == 422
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
    duplicate = client.post('/api/topics', json={'category': official['category'], 'name': official['name'], 'period': official['period'], 'identity_id': current_identity(client)['id']})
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
    source = topic(client, '相似课程主题', '学科竞赛', period='2026年寒假')
    p = client.post('/api/posts', json={'title': '待迁移招募', 'category': '学科竞赛', 'description': '测试', 'topic_id': source['id'], 'deadline': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(), 'roles': [{'name': '成员', 'capacity': 2}]}).json()
    identity(client)
    target = topic(client, identity_id=current_identity(client)['id'])
    second_source = topic(client, '另一个相似课程主题')
    payload = {'source_ids': [source['id'], second_source['id']], 'target_id': target['id'], 'statement': '同一课程，统一官方介绍'}
    r = client.post('/api/topic-merge-requests', json=payload)
    assert r.status_code == 201, r.text
    rid = r.json()['id']
    assert {item['id'] for item in client.get('/api/organizer').json()['merges'][0]['sources']} == set(payload['source_ids'])
    assert client.post('/api/topic-merge-requests', json={**payload, 'source_ids': [second_source['id']]}).status_code == 409
    assert client.get(f"/api/topics/{source['id']}").json()['merged_into_id'] is None
    assert client.get(f"/api/posts/{p['id']}").json()['topic_id'] == source['id']
    assert client.post(f"/api/admin/topics/{source['id']}/merge", json={'target_topic_id': target['id']}).status_code == 403
    login(client, 'lin')
    request = client.get('/api/admin/organizers').json()['merges'][0]
    assert (request['target_category'], request['target_period']) == (target['category'], target['period'])
    item = next(s for s in request['sources'] if s['id'] == source['id'])
    assert (item['category'], item['period']) == ('学科竞赛', '2026年寒假')
    review = client.post(f'/api/admin/topic-merge-requests/{rid}/review', json={'approve': True, 'reason': '核实为相同主题'})
    assert review.status_code == 200, review.text
    assert client.post(f'/api/admin/topic-merge-requests/{rid}/review', json={'approve': True, 'reason': '重复'}).status_code == 409
    moved = client.get(f"/api/posts/{p['id']}").json()
    assert (moved['topic_id'], moved['category']) == (target['id'], target['category'])
    assert client.get(f"/api/topics/{source['id']}").json()['merged_into_id'] == target['id']
    assert client.get(f"/api/topics/{second_source['id']}").json()['merged_into_id'] == target['id']
    detail = client.get(f"/api/topics/{target['id']}").json()['topic']
    assert detail['organization'] == target['organization'] and detail['certification'] == 'organizer'
    db = connect()
    assert db.execute('SELECT 1 FROM topic_aliases WHERE topic_id=? AND name=?', (target['id'], source['name'])).fetchone()
    assert db.execute('SELECT @@foreign_key_checks').fetchone()[0] == 1
    db.close()


def test_merge_reject_stale_and_banned_identity(client):
    identity(client)
    target = topic(client, identity_id=current_identity(client)['id'])
    login(client, 'zhou')
    source = topic(client, '相似主题')
    unrelated = topic(client, '竞赛主题', '学科竞赛')
    login(client, 'chen')
    assert client.post('/api/topic-merge-requests', json={'source_id': unrelated['id'], 'target_id': target['id'], 'statement': '跨分类'}).status_code == 201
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
    assert client.post('/api/topics', json={'category': '课程项目', 'name': '禁止创建', 'period': '2026年秋季学期', 'identity_id': 1}).status_code == 403


def test_multiple_identities_and_claim_preserve_topic_and_posts(client):
    identity(client, organization='组织甲')
    first = current_identity(client)
    identity(client, organization='组织乙')
    home = client.get('/api/organizer').json()
    assert {row['organization'] for row in home['identities'] if row['active']} == {'组织甲', '组织乙'}
    second = next(row for row in home['identities'] if row['organization'] == '组织乙')
    official = topic(client, '组织乙的官方主题', identity_id=second['id'])
    home_topics = client.get('/api/organizer').json()['topics']
    topic_row = next(row for row in home_topics if row['id'] == official['id'])
    assert topic_row['organization'] == second['organization'] == '组织乙'
    assert 'organization_id' not in topic_row and 'organization_key' not in topic_row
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
    assert client.post(claim_path, json={'identity_id': second['id'], 'statement': '普通主题禁止接管'}).status_code == 409
    assert not client.get(detail).json()['claim_identities']
    login(client, 'lin')
    assert client.patch(detail + '/info', json={'official_url': 'https://example.test/course'}).status_code == 200
    certify = '/api/admin/topics/' + str(topic_id) + '/certification'
    assert client.post(certify, json={'certification': 'platform', 'reason': '核实来源'}).status_code == 200
    login(client, 'chen')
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
    maintained = client.get(detail).json()
    assert maintained['maintenance_status'] == 'maintained'
    assert maintained['topic']['certification'] == 'organizer'
    assert maintained['organizer']['id'] == second['user_id']
    assert maintained['organizer']['name']
    assert client.post(certify, json={'certification': '', 'reason': '官方主题不能降级'}).status_code == 409
    claims = client.get('/api/admin/organizers').json()['claims']
    assert next(row for row in claims if row['id'] == other.json()['id'])['status'] == 'rejected'
    assert client.post(f"/api/admin/organizer-identities/{second['id']}/revoke", json={'reason': '离任'}).status_code == 200
    login(client, 'chen')
    claimed = client.get(detail).json()
    assert claimed['topic']['id'] == topic_id and claimed['topic']['organization'] == '组织乙'
    assert post.json()['id'] in {row['id'] for row in claimed['posts']}
    assert claimed['organizer'] is None
    assert not claimed['can_edit']
    assert claimed['maintenance_status'] == 'unmaintained'
    assert {row['status'] for row in claimed['my_claims']} == {'approved', 'rejected'}
    assert client.get('/api/organizer').json()['active']
    identity(client, name='zhou', organization='组织乙')
    assert client.get(detail).json()['can_edit']
    assert client.get(detail).json()['maintenance_status'] == 'maintained'


def test_cross_period_merge_application_and_admin_can_correct_period(client):
    identity(client)
    target = topic(client, identity_id=current_identity(client)['id'])
    source = topic(client, '软件工程课程', period='2026年寒假')
    conflict = topic(client, '软件工程课程', period='2026年春季学期')
    source_id = source['id']
    period_path = f'/api/admin/topics/{source_id}/period'
    merge_request = {'source_id': source_id, 'target_id': target['id'], 'statement': '重复主题'}
    assert client.post('/api/topic-merge-requests', json=merge_request).status_code == 201
    request = client.get('/api/organizer').json()['merges'][0]
    assert request['sources'][0]['period'] == source['period']
    assert request['target_period'] == target['period']
    assert client.patch(period_path, json={'period': target['period']}).status_code == 403
    login(client, 'lin')
    assert client.patch(period_path, json={'period': '寒假'}).status_code == 422
    assert client.patch(period_path, json={'period': conflict['period']}).status_code == 409
    fixed = client.patch(period_path, json={'period': target['period']})
    assert fixed.status_code == 200, fixed.text
    assert fixed.json()['id'] == source_id and fixed.json()['period'] == target['period']
    assert client.post(f'/api/admin/topics/{conflict["id"]}/merge', json={'target_topic_id': target['id']}).status_code == 200


def test_only_one_current_organizer_per_organization(client):
    login(client, 'chen')
    first = client.post('/api/organizer/requests', json={
        'organization': '课程团队', 'statement': '组织者申请',
        'proof_url': 'https://example.test/proof',
    })
    assert first.status_code == 201
    login(client, 'lin')
    review = {'approve': True, 'valid_days': 365, 'reason': '通过'}
    assert client.post(f"/api/admin/organizer-requests/{first.json()['id']}/review", json=review).status_code == 200
    first_identity = client.get('/api/admin/organizers').json()['organizers'][0]
    with connect() as db:
        db.execute('UPDATE organizer_identities SET expires_at=? WHERE id=?',
                   ('2020-01-01T00:00:00+00:00', first_identity['id']))
    payload = {
        'organization': '课程团队', 'statement': '申请组织者身份',
        'proof_url': 'https://example.test/proof',
    }
    login(client, 'zhou')
    second = client.post('/api/organizer/requests', json=payload)
    assert second.status_code == 201, second.text
    assert client.post('/api/organizer/requests', json=payload).status_code == 409
    login(client, 'shen')
    third = client.post('/api/organizer/requests', json=payload)
    assert third.status_code == 201, third.text
    login(client, 'lin')
    second_path = f"/api/admin/organizer-requests/{second.json()['id']}/review"
    third_path = f"/api/admin/organizer-requests/{third.json()['id']}/review"
    assert client.post(second_path, json=review).status_code == 200
    assert client.post(third_path, json=review).status_code == 409
    assert client.post(f"/api/admin/organizer-identities/{first_identity['id']}/validity",
                       json={'valid_days': 30, 'reason': '续期'}).status_code == 409


def test_banned_organizer_can_be_replaced_and_org_survives_rename(client):
    name = '待交接组织'
    identity(client, organization=name)
    first = current_identity(client)
    official = topic(client, identity_id=first['id'])
    login(client, 'lin')
    organization_id = next(
        organization['id'] for organization in client.get('/api/admin/organizers').json()['organizations']
        if organization['name'] == name
    )
    assert client.post(f"/api/admin/users/{first['user_id']}/ban", json={'reason': '管理测试'}).status_code == 200
    entry = next(row for row in client.get('/api/admin/organizers').json()['organizers'] if row['id'] == first['id'])
    assert entry['banned'] and not entry['active'] and 'organization_id' not in entry
    assert client.post(f"/api/admin/organizer-identities/{first['id']}/revoke",
                       json={'reason': '交接给新代表'}).status_code == 200
    assert client.post(f"/api/admin/organizations/{organization_id}/rename",
                       json={'name': '组织新名称', 'reason': '组织更名'}).status_code == 200
    identity(client, name='zhou', organization='组织新名称')
    detail = client.get(f"/api/topics/{official['id']}").json()
    assert detail['topic']['organization'] == '组织新名称'
    assert detail['can_edit'] and 'organization_id' not in detail['topic']
    assert detail['organizer']['id'] == current_identity(client)['user_id']
    init_db()
    assert current_identity(client)['organization'] == '组织新名称'
    assert 'organization_id' not in current_identity(client)
    login(client, 'lin')
    events = client.get('/api/admin/organizers').json()['events']
    assert all('organization_id' not in row for row in events)
    with connect() as db:
        actions = {row[0] for row in db.execute(
            'SELECT action FROM topic_identity_events WHERE organization_id=?', (organization_id,)
        )}
    assert {'organizer.revoked', 'organization.renamed', 'organizer.approved'} <= actions


def test_organizer_multiple_organizations_and_duplicate_names(client):
    login(client, 'chen')
    created = client.post('/api/organizer/requests', json={
        'organization': '同名组织', 'statement': '申请组织者身份',
        'proof_url': 'https://example.test/team',
    })
    assert created.status_code == 201, created.text
    login(client, 'lin')
    before = next(r for r in client.get('/api/admin/organizers').json()['requests']
                  if r['id'] == created.json()['id'])
    assert before['new_organization'] == 1 and 'organization_id' not in before
    assert client.post(f"/api/admin/organizer-requests/{created.json()['id']}/review",
                       json={'approve': True, 'reason': '核实创建', 'valid_days': 30}).status_code == 200
    login(client, 'chen')
    first = current_identity(client)
    assert 'organization_id' not in first
    login(client, 'zhou')
    duplicate = client.post('/api/organizer/requests', json={
        'organization': ' 同名组织 ', 'statement': '重复申请',
        'proof_url': 'https://example.test/team',
    })
    assert duplicate.status_code == 409
    login(client, 'lin')
    assert client.post(f"/api/admin/organizer-identities/{first['id']}/revoke",
                       json={'reason': '交接给新代表'}).status_code == 200
    login(client, 'zhou')
    replacement = client.post('/api/organizer/requests', json={
        'organization': '同名组织', 'statement': '接续组织者身份',
        'proof_url': 'https://example.test/team',
    })
    assert replacement.status_code == 201, replacement.text
    login(client, 'lin')
    admin_requests = client.get('/api/admin/organizers').json()['requests']
    replacement_request = next(r for r in admin_requests if r['id'] == replacement.json()['id'])
    assert replacement_request['new_organization'] == 0 and 'organization_id' not in replacement_request
    assert client.post(f"/api/admin/organizer-requests/{replacement.json()['id']}/review",
                       json={'approve': True, 'reason': '核实接续', 'valid_days': 30}).status_code == 200
    login(client, 'zhou')
    assert current_identity(client)['organization'] == '同名组织'
    other = client.post('/api/organizer/requests', json={
        'organization': '另一组织', 'statement': '申请另一个组织',
        'proof_url': 'https://example.test/team',
    })
    assert other.status_code == 201, other.text
    login(client, 'lin')
    assert client.post(f"/api/admin/organizer-requests/{other.json()['id']}/review",
                       json={'approve': True, 'reason': '核实创建', 'valid_days': 30}).status_code == 200
    login(client, 'zhou')
    home = client.get('/api/organizer').json()
    assert {item['organization'] for item in home['identities']} == {'同名组织', '另一组织'}
    assert all(item['active'] and 'organization_id' not in item for item in home['identities'])
    login(client, 'lin')
    organizations = client.get('/api/admin/organizers').json()['organizations']
    assert sum(organization['name'] == '同名组织' for organization in organizations) == 1
    other_id = next(organization['id'] for organization in organizations if organization['name'] == '另一组织')
    assert client.post(f'/api/admin/organizations/{other_id}/rename',
                       json={'name': '同名组织', 'reason': '冲突重命名'}).status_code == 409
    assert client.post(f'/api/admin/organizations/{other_id}/rename',
                       json={'name': '另一个新名称', 'reason': '正常更名'}).status_code == 200


def test_topic_resources_creation_edit_and_attachment_visibility(client):
    identity(client)
    organizer = current_identity(client)
    payload = {'filename': 'topic.txt', 'content_base64': base64.b64encode(b'topic resource').decode()}
    uploaded = client.post('/api/topic-attachments', json=payload)
    assert uploaded.status_code == 201, uploaded.text
    attachment_id = uploaded.json()['id']
    resources = [
        {'type': 'link', 'title': '参考网页', 'content': 'https://example.test/reference'},
        {'type': 'attachment', 'title': '资料', 'attachment_id': attachment_id},
    ]
    download_path = f'/api/topic-attachments/{attachment_id}'
    assert client.get(download_path).content == b'topic resource'
    login(client, 'zhou')
    assert client.get(download_path).status_code == 404
    publish = {
        'title': '发布普通主题', 'category': '课程项目', 'description': '招募说明',
        'topic_name': '随招募创建的主题', 'topic_period': '2026年秋季学期',
        'deadline': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(),
        'roles': [{'name': '成员', 'capacity': 2}],
        'topic_resources': resources,
    }
    assert client.post('/api/posts', json=publish).status_code == 422
    own = client.post('/api/topic-attachments', json=payload).json()['id']
    publish['topic_resources'] = [{**resources[1], 'attachment_id': own}]
    with connect() as db:
        db.execute('UPDATE topic_attachments SET created_at=? WHERE id=?', ('2020-01-01T00:00:00+00:00', own))
    assert client.post('/api/drafts', json={'payload': publish}).status_code == 201
    assert client.post('/api/topic-attachments', json=payload).status_code == 201
    assert client.get(f'/api/topic-attachments/{own}').content == b'topic resource'
    ordinary = client.post('/api/posts', json=publish)
    assert ordinary.status_code == 201, ordinary.text
    ordinary_id = ordinary.json()['topic_id']
    assert client.get(f'/api/topics/{ordinary_id}').json()['topic']['resources'][0]['attachment_id'] == own
    assert client.post('/api/posts', json=publish).status_code == 409
    assert client.post('/api/topics', json={
        'category': '课程项目', 'name': '直接创建普通主题', 'period': '2026年秋季学期',
    }).status_code == 422

    login(client, 'chen')
    official = client.post('/api/topics', json={
        'identity_id': organizer['id'], 'category': '课程项目', 'name': '附带资料的官方主题',
        'period': '2026年秋季学期', 'resources': resources,
    })
    assert official.status_code == 201, official.text
    path = f"/api/topics/{official.json()['id']}"
    assert official.json()['resources'][1]['filename'] == 'topic.txt'
    assert client.patch(path + '/info', json={'name': '新名称', 'category': '兴趣活动'}).status_code == 422
    login(client, 'zhou')
    assert client.get(download_path + '?preview=true').content == b'topic resource'
    assert client.patch(path + '/info', json={'resources': []}).status_code == 403
    login(client, 'chen')
    assert client.patch(path + '/info', json={'description': '修改介绍', 'resources': resources[:1]}).status_code == 200
    assert client.get(path).json()['topic']['description'] == '修改介绍'
    assert client.get(download_path).status_code == 404


def test_admin_batch_merge_rolls_back_if_one_source_is_incompatible(client):
    login(client, 'zhou')
    target = topic(client, '软件工程项目')
    source = topic(client, '软件工程课程项目')
    other = topic(client, '软件工程暑期项目', period='2026年暑假')
    login(client, 'lin')
    path = '/api/admin/topics/merge'
    data = {'target_topic_id': target['id'], 'source_ids': [source['id'], other['id']]}
    assert client.post(path, json={**data, 'source_ids': [source['id'], target['id']]}).status_code == 422
    assert client.get(f"/api/topics/{source['id']}").json()['merged_into_id'] is None
    assert client.post(path, json=data).status_code == 200
    for item in (source, other):
        assert client.get(f"/api/topics/{item['id']}").json()['merged_into_id'] == target['id']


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
        db.execute("INSERT INTO users VALUES(2,0,NULL,0,'','','')")
        db.execute(
            "INSERT INTO organizer_identities(user_id,organization_key,organization,title,expires_at) "
            "VALUES(2,'组织乙','组织乙','旧职务','2099-01-01T00:00:00+00:00')"
        )
        db.execute("UPDATE topics SET certification='platform' WHERE id=1")
        migrate_organizers(db)
        migrate_organizers(db)
        assert [r['user_id'] for r in db.execute('SELECT user_id FROM organizer_identities WHERE revoked_at IS NULL')] == [1]
        assert db.execute("SELECT certification FROM topics WHERE id=1").fetchone()['certification'] == 'organizer'
        assert db.execute("SELECT count(*) FROM topic_identity_events WHERE action='organizer.deduplicated'").fetchone()[0] == 1
    finally:
        db.close()
