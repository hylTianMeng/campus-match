from app import realtime
from app.db import connect
from conftest import login
from test_api import new_post


def test_admin_review_counts_notifications_and_refresh(client, monkeypatch):
    captured = []
    monkeypatch.setattr(realtime, 'publish', lambda events: captured.extend(map(tuple, events)))
    login(client, 'chen')
    post = new_post(client)
    assert client.get('/api/admin/pending').status_code == 403
    login(client, 'shen')
    payload = {'target_type': 'post', 'target_id': post['id'], 'reason': 'private report evidence'}
    report = client.post('/api/reports', json=payload)
    assert report.status_code == 201
    report_id = report.json()['id']
    assert (1, 'admin.changed', 0) in captured
    assert (1, 'notice.changed', 0) in captured
    assert all(uid == 1 for uid, kind, _ in captured if kind == 'admin.changed')
    captured.clear()
    assert client.post('/api/reports', json=payload).json()['id'] == report_id
    assert not captured
    applied = client.post('/api/organizer/requests', json={
        'organization': '测试组织', 'statement': 'private identity evidence', 'proof_url': 'https://example.test/proof',
    })
    assert applied.status_code == 201, applied.text
    request_id = applied.json()['id']
    assert (1, 'admin.changed', 0) in captured
    assert not [n for n in client.get('/api/notices').json() if n['kind'] == 'admin_review']
    login(client)
    counts = client.get('/api/admin/pending').json()
    assert counts == {'identity': 1, 'claim': 0, 'merge': 0, 'organizers': 1, 'reports': 1, 'total': 2}
    notices = [n for n in client.get('/api/notices').json() if n['kind'] == 'admin_review']
    assert len(notices) == 2
    assert {n['target_path'] for n in notices} == {'/admin/reports', '/admin/organizers?view=identity'}
    assert all('private' not in n['body'] for n in notices)
    client.post('/api/notices/read', json={})
    assert client.get('/api/admin/pending').json() == counts
    captured.clear()
    assert client.post(f'/api/admin/reports/{report_id}/resolve', json={'action': 'dismiss', 'reason': '核实后驳回'}).status_code == 200
    assert (1, 'admin.changed', 0) in captured
    assert client.get('/api/admin/pending').json()['total'] == 1
    captured.clear()
    assert client.post(f'/api/admin/organizer-requests/{request_id}/review', json={'approve': False, 'reason': '证明不足'}).status_code == 200
    assert (1, 'admin.changed', 0) in captured
    assert client.get('/api/admin/pending').json()['total'] == 0


def test_review_notifications_exclude_banned_admins(client):
    with connect() as db:
        db.execute("UPDATE users SET is_admin=1,banned=1 WHERE id=2")
    login(client, 'shen')
    response = client.post('/api/organizer/requests', json={
        'organization': '另一个组织', 'statement': '申请身份', 'proof_url': 'https://example.test/proof',
    })
    assert response.status_code == 201
    with connect() as db:
        assert {r[0] for r in db.execute("SELECT user_id FROM notices WHERE kind='admin_review'")} == {1}
    login(client, 'chen')
    assert client.get('/api/admin/pending').status_code == 403


def test_application_alerts_refresh_both_sides_and_preserve_unread_semantics(client, monkeypatch):
    captured = []
    monkeypatch.setattr(realtime, 'publish', lambda events: captured.extend(map(tuple, events)))
    owner = login(client, 'chen')
    post = new_post(client)
    applicant = login(client, 'shen')
    response = client.post(f"/api/posts/{post['id']}/applications", json={
        'role_id': post['roles'][0]['id'], 'message': '希望加入',
    })
    assert response.status_code == 201, response.text
    application_id = response.json()['id']
    assert {uid for uid, kind, _ in captured if kind == 'application.changed'} == {owner['id'], applicant['id']}
    login(client, 'chen')
    notices = [n for n in client.get('/api/notices').json() if n['event_key'] == f'application-submitted:{application_id}']
    assert len(notices) == 1
    assert notices[0]['target_path'] == f"/posts/{post['id']}/applications"
    client.post('/api/notices/read', json={})
    assert next(p for p in client.get('/api/me/posts').json() if p['id'] == post['id'])['pending_count'] == 1
    captured.clear()
    assert client.post(f'/api/applications/{application_id}/decision', json={'action': 'reject', 'reason': '暂不符合'}).status_code == 200
    assert {uid for uid, kind, _ in captured if kind == 'application.changed'} == {owner['id'], applicant['id']}
    assert next(p for p in client.get('/api/me/posts').json() if p['id'] == post['id'])['pending_count'] == 0
    login(client, 'shen')
    assert next(a for a in client.get('/api/me/applications').json() if a['id'] == application_id)['status'] == 'rejected'
    assert any(n['kind'] == 'application' and n['target_path'] == '/applications' for n in client.get('/api/notices').json())


def test_read_review_notices_only_marks_own_displayed_kind(client, monkeypatch):
    from app.db import notify
    from app import realtime
    captured = []
    monkeypatch.setattr(realtime, 'publish', lambda events: captured.extend(map(tuple, events)))
    with connect() as db:
        db.execute('UPDATE users SET is_admin=1 WHERE id=3')
        for uid in (1, 3):
            for kind, record in [('report', 11), ('report', 12), ('organizer', 11), ('claim', 11), ('merge', 11)]:
                notify(db, uid, '审核提醒', kind='admin_review', event_key=f'{kind}-pending:{record}:{uid}', target_path='/admin/reports')
            notify(db, uid, '其他通知', event_key=f'other:{uid}')
    login(client, 'chen')
    assert client.post('/api/admin/notices/read-reviewed?kind=report', json=[11]).status_code == 403
    login(client)
    before = client.get('/api/admin/pending').json()
    captured.clear()
    assert client.post('/api/admin/notices/read-reviewed?kind=report', json=[11, 11]).status_code == 200
    assert captured == [(1, 'notice.changed', 0)]
    with connect() as db:
        read = {r[0] for r in db.execute('SELECT event_key FROM notices WHERE is_read=1')}
    assert read == {'report-pending:11:1'}
    for kind in ('organizer', 'claim', 'merge'):
        assert client.post(f'/api/admin/notices/read-reviewed?kind={kind}', json=[11]).status_code == 200
    with connect() as db:
        assert db.execute('SELECT count(*) FROM notices WHERE user_id=3 AND is_read=1').fetchone()[0] == 0
        assert db.execute("SELECT is_read FROM notices WHERE event_key='report-pending:12:1'").fetchone()[0] == 0
    assert client.get('/api/admin/pending').json() == before
    assert client.post('/api/admin/notices/read-reviewed?kind=invalid', json=[11]).status_code == 422
    assert client.post('/api/admin/notices/read-reviewed?kind=report', json=list(range(201))).status_code == 422
