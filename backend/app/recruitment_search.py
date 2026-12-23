"""Matching rules shared by public suggestions and recruitment results."""

import json
import re

from .topic_service import normalize_topic_part

MAX_QUERY_LENGTH = 80
SPELLING_WORD = re.compile(r"(?<![a-zA-Z0-9_.+#-])[a-zA-Z]{5,}(?![a-zA-Z0-9_.+#-])")
RELEVANCE_ORDER = "m.relevance DESC,CASE WHEN m.relevance=0 THEN m.semantic ELSE 0 END DESC"

PUBLIC_RECRUITMENT = """p.status='open' AND u.banned=0 AND u.deleted_at IS NULL
    AND u.public_posts=1 AND p.taken_down=0"""


def search_terms(db, query):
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
            WHEN EXISTS (SELECT 1 FROM JSON_TABLE(p.tags, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) json_values WHERE search_text(value)=term) THEN 8
            WHEN {field_contains('p.title')} THEN 7
            WHEN t.id IS NOT NULL AND {topic_match()} THEN 6
            WHEN EXISTS (SELECT 1 FROM JSON_TABLE(p.tags, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) json_values WHERE {field_contains('value')}) THEN 5
            WHEN EXISTS (
                SELECT 1 FROM roles r WHERE r.post_id=p.id AND (
                    {field_contains('r.name')}
                    OR EXISTS (SELECT 1 FROM JSON_TABLE(r.tags, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) json_values WHERE {field_contains('value')})
                )
            ) THEN 4
            WHEN {field_contains('p.category')} THEN 3
            WHEN {field_contains('p.description')} THEN 2
            ELSE 0
        END AS weight FROM terms
    ) weights
)"""


def matching_posts(visibility, terms, category="", tag="", semantic=None, *, unthemed_only=False, themed_only=False):
    filters = [visibility]
    params = [json.dumps(terms, ensure_ascii=False)]
    if category:
        filters.append("p.category=?")
        params.append(category)
    if themed_only:
        filters.append("p.topic_id IS NOT NULL")
    if unthemed_only:
        filters.append("p.topic_id IS NULL")
    tag_values = tag if isinstance(tag, (list, tuple, set)) else [tag]
    tag_values = list(dict.fromkeys(
        normalize_topic_part(value) for value in tag_values if isinstance(value, str) and value.strip()
    ))
    if tag_values:
        placeholders = ",".join("?" for _ in tag_values)
        filters.append(
            f"EXISTS (SELECT 1 FROM JSON_TABLE(p.tags, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) json_values WHERE search_text(value) IN ({placeholders}))"
        )
        params.extend(tag_values)
    topic_join = "LEFT JOIN topics t ON t.id=p.topic_id" if terms else ""
    score = POST_SCORE if terms else "0"
    if semantic:
        matches = """SELECT c.*,coalesce(s.value, 0) AS semantic
            FROM candidates c LEFT JOIN JSON_TABLE(?, '$[*]' COLUMNS(`key` BIGINT PATH '$.id', value DOUBLE PATH '$.score')) s ON c.id=CAST(s.`key` AS SIGNED)
            WHERE c.relevance>0 OR s.value IS NOT NULL"""
        params.append(json.dumps([{'id': key, 'score': value} for key, value in semantic.items()]))
    else:
        matches = "SELECT *,0 AS semantic FROM candidates"
        if terms:
            matches += " WHERE relevance>0"
    query = f"""WITH terms(term) AS (SELECT value FROM JSON_TABLE(?, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) json_values),
        candidates AS (
            SELECT p.id, p.title, p.category, p.topic_id, p.created_at, p.deadline, {score} AS relevance
            FROM posts p JOIN users u ON u.id=p.owner_id {topic_join}
            WHERE {' AND '.join(filters)}
        ),
        matches AS ({matches})
    """
    return query, params


def one_edit_apart(left, right):
    """Damerau–Levenshtein distance of exactly one."""
    if len(left) == len(right):
        different = [i for i, (a, b) in enumerate(zip(left, right)) if a != b]
        if len(different) != 2:
            return len(different) == 1
        first, second = different
        return second == first + 1 and left[first] == right[second] and left[second] == right[first]

    short, long = sorted((left, right), key=len)
    if len(long) != len(short) + 1:
        return False
    first = next((i for i, (a, b) in enumerate(zip(short, long)) if a != b), len(short))
    return short[first:] == long[first + 1:]


def spelling_suggestion(db, query, category, tag, *, unthemed_only=False, themed_only=False):
    query = " ".join(query.split())
    words = list(SPELLING_WORD.finditer(query))
    if not words:
        return None
    matches, params = matching_posts(PUBLIC_RECRUITMENT, [], category, tag, unthemed_only=unthemed_only, themed_only=themed_only)
    rows = db.execute(matches + """
        SELECT value,count(*) AS uses FROM (
            SELECT j.value FROM matches m JOIN posts p ON p.id=m.id JOIN JSON_TABLE(p.tags, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) j
            UNION ALL
            SELECT j.value FROM matches m JOIN roles r ON r.post_id=m.id JOIN JSON_TABLE(r.tags, '$[*]' COLUMNS(value VARCHAR(5000) PATH '$')) j
        ) tag_values
        GROUP BY value ORDER BY uses DESC, value
        """, params)
    tags = [row["value"] for row in rows if SPELLING_WORD.fullmatch(row["value"])]
    for word in words:
        if any(word[0].casefold() == tag_word.casefold() for tag_word in tags):
            continue
        for candidate in tags:
            if not one_edit_apart(word[0].casefold(), candidate.casefold()):
                continue
            corrected = query[:word.start()] + candidate + query[word.end():]
            if len(corrected) > MAX_QUERY_LENGTH:
                continue
            matches, params = matching_posts(
                PUBLIC_RECRUITMENT, search_terms(db, corrected), category, tag,
                unthemed_only=unthemed_only, themed_only=themed_only,
            )
            if db.execute(matches + "SELECT 1 FROM matches LIMIT 1", params).fetchone():
                return corrected
    return None
