import asyncio
from contextlib import closing

import pytest
from starlette.websockets import WebSocketDisconnect

from app import realtime
from app.db import connect, notify, WRITE_LOCK
from conftest import login

ORIGIN = {"origin": "http://localhost:5173"}


def test_socket_authentication(client):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/api/ws", headers=ORIGIN):
            pass
    login(client)
    for headers in ({}, {"origin": "https://invalid.example"}):
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/api/ws", headers=headers):
                pass
    with closing(connect()) as db:
        db.execute("UPDATE sessions SET expires_at='2000-01-01'")
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/api/ws", headers=ORIGIN):
            pass


def test_committed_delivery_multiple_tabs_rollback_and_session_revocation(client):
    recipient = login(client, "shen")
    with client.websocket_connect("/api/ws", headers=ORIGIN) as tab:
        with client.websocket_connect("/api/ws", headers=ORIGIN) as another:
            with closing(connect()) as db:
                with pytest.raises(ValueError), realtime.write_transaction(db, WRITE_LOCK):
                    notify(db, recipient["id"], "rolled back")
                    raise ValueError()
            sender = login(client, "chen")
            with client.websocket_connect("/api/ws", headers=ORIGIN) as own:
                url = "/api/messages/" + str(recipient["id"])
                data = {"body": "committed", "client_id": "integration-test-1"}
                assert client.post(url, json=data).status_code == 201
                for sock in (tab, another):
                    assert sock.receive_json() == {"type": "dm.changed", "peer_id": sender["id"]}
                assert own.receive_json() == {"type": "dm.changed", "peer_id": recipient["id"]}
                assert client.get(url).json()[-1]["body"] == "committed"
                assert client.post(url, json=data).status_code == 201
                client.post("/api/auth/logout", json={})
                with pytest.raises(WebSocketDisconnect):
                    own.receive_json()
        with closing(connect()) as db, realtime.write_transaction(db, WRITE_LOCK):
            notify(db, recipient["id"], "still connected")
        assert tab.receive_json() == {"type": "notice.changed"}


def test_slow_connection_does_not_block_other_connections():
    slow, fast, unrelated = (asyncio.Queue(maxsize=1) for _ in range(3))
    slow.put_nowait(("check", 0))
    realtime.connections[1].update((slow, fast))
    realtime.connections[2].add(unrelated)
    try:
        realtime.dispatch([(1, "dm.changed", 12)])
        assert slow.get_nowait() is None
        assert fast.get_nowait() == ("dm.changed", 12)
        assert unrelated.empty()
    finally:
        realtime.connections.clear()


def test_group_targets_and_read_cursor(client, monkeypatch):
    from test_api import accept_into, group_of
    accept_into(client)
    chat = group_of(client)["id"]
    owner = client.get("/api/auth/me").json()["id"]
    member = login(client, "shen")["id"]
    captured = []
    monkeypatch.setattr(realtime, "publish", lambda rows: captured.extend(map(tuple, rows)))
    url = f"/api/chats/{chat}"
    first = client.post(url, json={"body": "first"}).json()["id"]
    client.post(url, json={"body": "second"})
    assert set(captured) == {(u, "group.changed", chat) for u in (owner, member)}
    login(client, "chen")
    captured.clear()
    client.post(url + "/read", params={"through_id": first}, json={})
    assert group_of(client)["unread_count"] == 1
    assert captured == [(owner, "inbox.changed", 0)]
    captured.clear()
    client.post(url + "/read", params={"through_id": first}, json={})
    assert not captured


def test_failed_commit_does_not_publish(client, monkeypatch):
    import sqlite3
    captured = []
    monkeypatch.setattr(realtime, "publish", captured.extend)
    with closing(connect()) as db:
        with pytest.raises(sqlite3.IntegrityError), realtime.write_transaction(db, WRITE_LOCK):
            db.execute("PRAGMA defer_foreign_keys=ON")
            notify(db, -1, "invalid recipient")
    assert not captured


def test_delivery_failure_cannot_undo_committed_data(client, monkeypatch):
    def unavailable(_):
        raise RuntimeError("event loop unavailable")

    recipient = login(client)["id"]
    monkeypatch.setattr(realtime, "publish", unavailable)
    with closing(connect()) as db, realtime.write_transaction(db, WRITE_LOCK):
        notify(db, recipient, "committed without delivery")
    assert any(n["body"] == "committed without delivery" for n in client.get("/api/notices").json())


def test_private_deletions_and_block_changes(client, monkeypatch):
    actor = login(client, "chen")["id"]
    peer = login(client, "shen")["id"]
    data = {"body": "one", "client_id": "stable-key"}
    url = f"/api/messages/{actor}"
    message = client.post(url, json=data).json()["id"]
    events = []
    monkeypatch.setattr(realtime, "publish", lambda rows: events.extend(map(tuple, rows)))
    client.post(url, json=data)
    assert events == []
    assert client.delete(f"/api/messages/{message}").is_success
    assert events == [(peer, "dm.info_changed", actor)]
    events.clear()
    with closing(connect()) as db, realtime.write_transaction(db, WRITE_LOCK):
        db.execute("INSERT INTO blocks VALUES(?,?,?)", (actor, peer, "now"))
    assert set(events) == {(actor, "dm.info_changed", peer), (peer, "dm.info_changed", actor)}
