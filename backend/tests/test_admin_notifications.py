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
