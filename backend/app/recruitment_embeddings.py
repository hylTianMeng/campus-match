"""Local E5 inference and the MySQL index of public recruitments."""

import hashlib
import json
import logging
import os
import shutil
from contextlib import closing
from functools import lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from .db import WRITE_LOCK, connect
from .recruitment_search import PUBLIC_RECRUITMENT

LOGGER = logging.getLogger(__name__)
DEFAULT_MODEL_DIR = Path(__file__).resolve().parents[1] / "data" / "semantic-model"
MODEL_BASE = "https://huggingface.co/intfloat/multilingual-e5-small/resolve/ccc66d3/onnx"
MODEL_FILES = ("tokenizer.json", "model.onnx")
BATCH_SIZE = 16
MIN_SIMILARITY = 0.79
REFRESH_SECONDS = 10

PUBLIC_DOCUMENTS = f"""
    SELECT p.id, CAST(JSON_ARRAY(
        p.title,p.category,coalesce(CONCAT(t.name,' ',t.period),''),
        coalesce((SELECT GROUP_CONCAT(value SEPARATOR ' ') FROM JSON_TABLE(p.tags,'$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) tags),''),
        coalesce((SELECT GROUP_CONCAT(CONCAT(r.name,' ',coalesce((
            SELECT GROUP_CONCAT(value SEPARATOR ' ') FROM JSON_TABLE(r.tags,'$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) tags),'')) ORDER BY r.id SEPARATOR ' ')
            FROM roles r WHERE r.post_id=p.id),''), SUBSTRING(p.description,1,1000)
    ) AS CHAR CHARACTER SET utf8mb4) AS source
    FROM posts p JOIN users u ON u.id=p.owner_id LEFT JOIN topics t ON t.id=p.topic_id
    WHERE {PUBLIC_RECRUITMENT}
"""


def model_directory():
    return Path(os.getenv("SEARCH_MODEL_DIR") or DEFAULT_MODEL_DIR)


def download_model():
    directory = model_directory()
    directory.mkdir(parents=True, exist_ok=True)
    for name in MODEL_FILES:
        destination = directory / name
        if destination.is_file():
            continue
        print(f"Downloading {name}", flush=True)
        temporary = None
        try:
            with NamedTemporaryFile(dir=directory, prefix=f"{name}.", suffix=".part", delete=False) as output:
                temporary = Path(output.name)
                with urlopen(f"{MODEL_BASE}/{name}", timeout=60) as response:
                    shutil.copyfileobj(response, output)
                    expected = response.headers.get("Content-Length")
                    if expected and output.tell() != int(expected):
                        raise OSError(f"Incomplete model download: {name}")
            temporary.replace(destination)
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)


class E5Embedder:
    def __init__(self, directory):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.np = np
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=512)
        self.tokenizer.enable_padding(pad_id=self.tokenizer.token_to_id("<pad>"), pad_token="<pad>")
        model_path = directory / "model.onnx"
        model_hash = hashlib.sha256()
        for path in (model_path, directory / "tokenizer.json"):
            with path.open("rb") as model_file:
                for chunk in iter(lambda: model_file.read(1024 * 1024), b""):
                    model_hash.update(chunk)
        self.key = f"e5-small-v2:{model_hash.hexdigest()}"
        options = ort.SessionOptions()
        options.intra_op_num_threads = min(os.cpu_count() or 1, 4)
        self.session = ort.InferenceSession(
            str(model_path), sess_options=options, providers=["CPUExecutionProvider"],
        )
        self.input_names = {value.name for value in self.session.get_inputs()}
        self.query_vector = lru_cache(maxsize=128)(self._query_vector)

    def encode(self, texts, *, query=False):
        np = self.np
        prefix = "query: " if query else "passage: "
        tokens = self.tokenizer.encode_batch([prefix + text for text in texts])
        inputs = {
            "input_ids": np.asarray([value.ids for value in tokens], dtype=np.int64),
            "attention_mask": np.asarray([value.attention_mask for value in tokens], dtype=np.int64),
            "token_type_ids": np.asarray([value.type_ids for value in tokens], dtype=np.int64),
        }
        hidden = self.session.run(None, {name: inputs[name] for name in self.input_names})[0]
        mask = inputs["attention_mask"][..., None]
        vectors = (hidden * mask).sum(axis=1) / mask.sum(axis=1)
        vectors /= np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)
        return [vector.tobytes() for vector in vectors.astype("<f4")]

    def _query_vector(self, text):
        return self.encode([text], query=True)[0]

    def similarity(self, query, document):
        query_vector = self.np.frombuffer(query, "<f4")
        passages = self.np.frombuffer(document, "<f4").reshape(-1, query_vector.size)
        return float((passages @ query_vector).max())

    def encode_documents(self, sources):
        passages = []
        for source in sources:
            title, category, topic, tags, roles, description = json.loads(source)
            # Focused passages keep a short query from being diluted by the full description.
            passages.extend((title, " ".join((roles, tags, topic)).strip() or title,
                             "\n".join((title, category, topic, tags, roles, description))))
        vectors = self.encode(passages)
        return [b"".join(vectors[i:i + 3]) for i in range(0, len(vectors), 3)]


def refresh_index(embedder):
    with closing(connect()) as db:
        pending = db.execute(
            f"""WITH documents AS ({PUBLIC_DOCUMENTS})
                SELECT d.id,d.source FROM documents d LEFT JOIN post_embeddings e ON e.post_id=d.id
                WHERE NOT(e.model_key <=> ?) OR NOT(e.source <=> d.source)""",
            (embedder.key,),
        ).fetchall()
        obsolete = db.execute(
            f"""WITH documents AS ({PUBLIC_DOCUMENTS})
                SELECT 1 FROM post_embeddings e
                WHERE NOT EXISTS (SELECT 1 FROM documents d WHERE d.id=e.post_id) LIMIT 1"""
        ).fetchone()

    changes = []
    for start in range(0, len(pending), BATCH_SIZE):
        batch = pending[start:start + BATCH_SIZE]
        vectors = embedder.encode_documents([row["source"] for row in batch])
        changes.extend((row["id"], embedder.key, row["source"], vector)
                       for row, vector in zip(batch, vectors, strict=True))
    if not changes and not obsolete:
        return

    # Inference runs outside the write lock. Check the source again before publishing vectors.
    with WRITE_LOCK, closing(connect()) as db, db:
        db.begin_write()
        current = {row["id"]: row["source"] for row in db.execute(PUBLIC_DOCUMENTS)}
        db.executemany(
            """INSERT INTO post_embeddings(post_id,model_key,source,vector) VALUES(?,?,?,?)
               ON DUPLICATE KEY UPDATE
               model_key=VALUES(model_key),source=VALUES(source),vector=VALUES(vector)""",
            (change for change in changes if current.get(change[0]) == change[2]),
        )
        db.execute(
            f"""WITH documents AS ({PUBLIC_DOCUMENTS})
                DELETE FROM post_embeddings WHERE post_id NOT IN (SELECT id FROM documents)"""
        )


def run_embedding_index(app, stop_event):
    directory = model_directory()
    if not all((directory / name).is_file() for name in MODEL_FILES):
        return
    try:
        embedder = E5Embedder(directory)
    except Exception:
        LOGGER.exception("Could not load the recruitment search model from %s", directory)
        return

    while not stop_event.is_set():
        try:
            refresh_index(embedder)
            app.state.recruitment_embedder = embedder
        except Exception:
            LOGGER.exception("Could not refresh the recruitment search index")
        stop_event.wait(REFRESH_SECONDS)


def semantic_scores(db, embedder, query):
    if embedder is None:
        return {}
    rows = db.execute(
        f"""WITH documents AS ({PUBLIC_DOCUMENTS})
            SELECT d.id,e.vector FROM documents d JOIN post_embeddings e
            ON e.post_id=d.id AND e.source=d.source WHERE e.model_key=?""",
        (embedder.key,),
    ).fetchall()
    if not rows:
        return {}
    try:
        query_vector = embedder.query_vector(query)
        scores = {row["id"]: embedder.similarity(query_vector, row["vector"]) for row in rows}
    except Exception:
        LOGGER.exception("Could not rank semantic recruitment search results")
        return {}
    return {post_id: score for post_id, score in scores.items() if score >= MIN_SIMILARITY}


if __name__ == "__main__":
    from dotenv import load_dotenv

    load_dotenv()
    download_model()
