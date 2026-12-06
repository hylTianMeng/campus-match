from contextlib import closing
from datetime import datetime, timedelta, timezone

from app.db import connect
from app.recruitment_embeddings import refresh_index
from conftest import login


class StubEmbedder:
    key = "test-embedder"

    def encode_documents(self, texts):
        return [text.encode() for text in texts]

    def query_vector(self, text):
        return text.encode()

    def similarity(self, query, document):
        return 0.94 if query == b"frontend campus" and "前端项目".encode() in document else 0.50


def create_post(client, title, tags, category="课程项目"):
    response = client.post("/api/posts", json={
        "title": title,
        "category": category,
        "description": "演示招募",
        "tags": tags,
        "roles": [{"name": "开发", "capacity": 1, "tags": ["TypeScript"]}],
        "deadline": (datetime.now(timezone.utc) + timedelta(days=3)).isoformat(),
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


def search(client, query, **filters):
    response = client.get("/api/posts", params={
        "q": query, "fuzzy": True, "public_only": True, "include_total": True, **filters,
    })
    assert response.status_code == 200, response.text
    return response.json()


def test_semantic_search_respects_ranking_filters_and_current_visibility(client):
    login(client, "chen")
    literal = create_post(client, "frontend campus", ["React"], "学科竞赛")
    translated = create_post(client, "校园前端项目", ["React"])
    login(client, "zhou")
    hidden = create_post(client, "前端项目交流", ["React"])

    embedder = StubEmbedder()
    refresh_index(embedder)
    # A second refresh should work with vectors that are already current.
    refresh_index(embedder)
    client.app.state.recruitment_embedder = embedder
    assert client.patch("/api/auth/me", json={"name": "周子涵", "public_posts": False}).status_code == 200
    assert client.post("/api/auth/logout", json={}).status_code == 200

    response = search(client, "frontend campus", limit=1)
    assert response["total"] == 2
    assert [item["id"] for item in response["items"]] == [literal]
    assert [item["id"] for item in search(client, "frontend campus", offset=1)["items"]] == [translated]
    assert [item["id"] for item in search(client, "frontend campus", sort="latest")["items"]] == [translated, literal]
    assert [item["id"] for item in search(client, "frontend campus", category="课程项目", tag="React")["items"]] == [translated]
    assert search(client, "frontend campus", tag="非匹配标签")["total"] == 0
    suggestions = client.get("/api/search/suggestions", params={"q": "frontend campus"}).json()
    assert [item["id"] for item in suggestions if item["type"] == "post"] == [literal, translated]

    login(client, "chen")
    response = client.patch(f"/api/posts/{translated}", json={"title": "校园海报", "description": "改为设计项目"})
    assert response.status_code == 200, response.text
    assert search(client, "frontend campus")["total"] == 1
    suggestions = client.get("/api/search/suggestions", params={"q": "frontend campus"}).json()
    assert [item["id"] for item in suggestions if item["type"] == "post"] == [literal]
    refresh_index(embedder)
    with closing(connect()) as db:
        assert db.execute("SELECT 1 FROM post_embeddings WHERE post_id=?", (hidden,)).fetchone() is None


def test_spelling_suggestion_requires_zero_results_and_preserves_other_terms(client):
    login(client, "chen")
    post = create_post(client, "组队纠错检索", ["Python"])
    response = search(client, "组队纠错检索 pythno", category="课程项目")
    assert response == {"items": [], "total": 0, "spelling_suggestion": "组队纠错检索 Python"}
    assert client.get("/api/search/suggestions", params={"q": "组队纠错检索 pythno"}).json() == [
        {"type": "query", "label": response["spelling_suggestion"]},
    ]
    corrected = search(client, response["spelling_suggestion"], category="课程项目")
    assert [item["id"] for item in corrected["items"]] == [post]
    assert "spelling_suggestion" not in corrected
    assert "spelling_suggestion" not in search(client, "组队纠错检索 pythno", category="学科竞赛")
    assert "spelling_suggestion" not in search(client, "不存在 pythno")
    assert "spelling_suggestion" not in search(client, "pythno", offset=1)
