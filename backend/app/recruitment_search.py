"""Matching rules shared by public suggestions and recruitment results."""

import json

from .topic_service import normalize_topic_part

MAX_QUERY_LENGTH = 80

PUBLIC_RECRUITMENT = """p.status='open' AND u.banned=0 AND u.deleted_at IS NULL
    AND u.public_posts=1 AND p.taken_down=0"""


def search_terms(db, query):
    db.create_function("search_text", 1, normalize_topic_part, deterministic=True)
    return list(dict.fromkeys(normalize_topic_part(query).split()))


def field_contains(field):
    return f"instr(search_text({field}), term)>0"


def topic_match():
    return f"""(
        {field_contains('t.name')} OR {field_contains('t.period')}
        OR EXISTS (
            SELECT 1 FROM topic_aliases a WHERE a.topic_id=t.id
            AND ({field_contains('a.name')} OR {field_contains('a.period')})
        )
    )"""


def every_term(matches):
    return f"NOT EXISTS (SELECT 1 FROM terms WHERE NOT ({matches}))"


# Give each word the weight of its strongest match. A missing word excludes the post.
POST_SCORE = f"""(
    SELECT CASE WHEN min(weight)=0 THEN 0 ELSE coalesce(sum(weight), 0) END
    FROM (
        SELECT CASE
            WHEN search_text(p.title)=term THEN 10
            WHEN instr(search_text(p.title), term)=1 THEN 9
            WHEN EXISTS (SELECT 1 FROM json_each(p.tags) WHERE search_text(value)=term) THEN 8
            WHEN {field_contains('p.title')} THEN 7
            WHEN t.id IS NOT NULL AND {topic_match()} THEN 6
            WHEN EXISTS (SELECT 1 FROM json_each(p.tags) WHERE {field_contains('value')}) THEN 5
            WHEN EXISTS (SELECT 1 FROM roles r WHERE r.post_id=p.id AND {field_contains('r.name')}) THEN 4
            WHEN {field_contains('p.category')} THEN 3
            WHEN {field_contains('p.description')} THEN 2
            ELSE 0
        END AS weight FROM terms
    )
)"""


def matching_posts(visibility, terms, category="", tag=""):
    filters = [visibility]
    params = [json.dumps(terms, ensure_ascii=False)]
    if category:
        filters.append("p.category=?")
        params.append(category)
    if tag:
        filters.append("EXISTS (SELECT 1 FROM json_each(p.tags) WHERE search_text(value)=?)")
        params.append(normalize_topic_part(tag))
    topic_join = "LEFT JOIN topics t ON t.id=p.topic_id" if terms else ""
    score = POST_SCORE if terms else "0"
    query = f"""WITH terms(term) AS (SELECT value FROM json_each(?)),
        candidates AS (
            SELECT p.id, p.title, p.category, p.created_at, p.deadline, {score} AS relevance
            FROM posts p JOIN users u ON u.id=p.owner_id {topic_join}
            WHERE {' AND '.join(filters)}
        ),
        matches AS (
            SELECT * FROM candidates {"WHERE relevance>0" if terms else ""}
        )
    """
    return query, params
