import os
import pytest
from app.db import init_db
from fastapi.testclient import TestClient
from app.main import app
from app.seed import seed


@pytest.fixture(autouse=True)
def isolated_mysql(monkeypatch, tmp_path):
    from tools.mysql_test_database import temporary_database
    with temporary_database() as url:
        monkeypatch.setenv('DATABASE_URL', url)
        monkeypatch.setenv('SEARCH_MODEL_DIR', str(tmp_path / 'no-model'))
        init_db()
        yield


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("SEARCH_MODEL_DIR", str(tmp_path / "semantic-model"))
    monkeypatch.setenv("SEED_PASSWORD", "test-password")
    seed()
    with TestClient(app) as client:
        yield client


def login(client, name="lin"):
    response = client.post(
        "/api/auth/login",
        json={"email": name + "@example.test", "password": "test-password"},
    )
    assert response.status_code == 200, response.text
    return response.json()
