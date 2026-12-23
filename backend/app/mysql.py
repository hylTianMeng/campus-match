"""Small MySQL DB-API unit-of-work facade; all business SQL runs on MySQL."""
import json
import os
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pymysql

IntegrityError = pymysql.IntegrityError
SCHEMA = json.loads(Path(__file__).with_name('schema_manifest.json').read_text())
INTERNAL_COLUMNS = {'_topic_canonical_key', '_one_accepted_post', '_one_pending_role',
                    '_organizer_pending_organization', '_topic_claim_pending',
                    '_topic_merge_pending', '_one_pending_report'}


def connection_options(url=None):
    url = url or os.getenv('DATABASE_URL', '')
    parsed = urlsplit(url)
    if parsed.scheme not in ('mysql', 'mysql+pymysql') or not parsed.path.strip('/'):
        raise RuntimeError('Set DATABASE_URL=mysql://user:password@host:3306/database')
    return dict(host=parsed.hostname or '127.0.0.1', port=parsed.port or 3306,
                user=unquote(parsed.username or ''), password=unquote(parsed.password or ''),
                database=unquote(parsed.path[1:]), charset='utf8mb4', autocommit=True,
                cursorclass=pymysql.cursors.DictCursor, client_flag=pymysql.constants.CLIENT.FOUND_ROWS, connect_timeout=10,
                read_timeout=60, write_timeout=60)


def parameters(sql):
    """Convert qmark parameters outside SQL literals to PyMySQL placeholders."""
    out = []; quote = None; i = 0
    while i < len(sql):
        char = sql[i]
        if quote:
            out.append('%%' if char == '%' else char)
            if char == '\\' and i + 1 < len(sql):
                i += 1; out.append(sql[i])
            elif char == quote:
                if i + 1 < len(sql) and sql[i + 1] == quote:
                    i += 1; out.append(quote)
                else: quote = None
        elif char in "'\"`":
            quote = char; out.append(char)
        else: out.append('%s' if char == '?' else '%%' if char == '%' else char)
        i += 1
    return ''.join(out)


class Row(dict):
    def __getitem__(self, key):
        return list(self.values())[key] if isinstance(key, int) else super().__getitem__(key)


class Result:
    def __init__(self, cursor):
        self.lastrowid = getattr(cursor, 'lastrowid', None)
        self.rowcount = cursor.rowcount
        self.rows = [Row((key, value) for key, value in row.items() if key not in INTERNAL_COLUMNS)
                     for row in cursor.fetchall()] if cursor.description else []
        self.position = 0

    def fetchone(self):
        if self.position == len(self.rows): return None
        row = self.rows[self.position]; self.position += 1
        return row

    def fetchall(self):
        rows = self.rows[self.position:]; self.position = len(self.rows)
        return rows

    def fetchmany(self, size=1):
        rows = self.rows[self.position:self.position + size]; self.position += len(rows)
        return rows

    def __iter__(self): return iter(self.fetchall())


class Connection:
    def __init__(self, url=None):
        self.raw = pymysql.connect(**connection_options(url))
        self.in_transaction = False
        self.execute('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED')
        self.execute('SET SESSION group_concat_max_len=1048576')
        # MySQL 8.4 semijoin materialization can evaluate correlated JSON_TABLE
        # against an unbound LONGTEXT field. Keep these subqueries correlated.
        self.execute("SET SESSION optimizer_switch='semijoin=off,derived_merge=off'")

    def execute(self, sql, params=()):
        if sql.strip().upper() in ('BEGIN', 'START TRANSACTION'):
            self.begin(); return self.execute('SELECT 1 WHERE FALSE')
        with self.raw.cursor() as cursor:
            cursor.execute(parameters(sql), params)
            return Result(cursor)

    def insert_ignore(self, sql, params=()):
        """Ignore duplicate keys only; foreign keys and invalid data still fail."""
        try:
            return self.execute(sql, params)
        except IntegrityError as error:
            if error.args[0] != 1062: raise
            result = Result.__new__(Result)
            result.lastrowid = None; result.rowcount = 0
            result.rows = []; result.position = 0
            return result

    def executemany(self, sql, values):
        with self.raw.cursor() as cursor:
            cursor.executemany(parameters(sql), values)
            return Result(cursor)

    def executescript(self, sql):
        for statement in sql.split(';'):
            if statement.strip(): self.execute(statement)

    def begin(self):
        if not self.in_transaction:
            self.raw.begin(); self.in_transaction = True

    def begin_write(self):
        self.begin()
        # Cross-process serialization preserves all existing read-before-write
        # invariants (seats, moderation and ownership), not just single-worker locks.
        self.execute('SELECT id FROM transaction_mutex WHERE id=1 FOR UPDATE')
        self.execute('SET @campus_write_transaction=1')

    def commit(self):
        if self.in_transaction: self.execute('DELETE FROM realtime_events WHERE connection_id=CONNECTION_ID()')
        self.raw.commit(); self.in_transaction = False
        self.execute('SET @campus_write_transaction=0')

    def rollback(self):
        self.raw.rollback(); self.in_transaction = False
        self.execute('SET @campus_write_transaction=0')

    def close(self):
        if self.raw.open:
            self.rollback(); self.raw.close()

    def __enter__(self):
        self.begin_write(); return self

    def __exit__(self, kind, value, traceback):
        self.rollback() if kind else self.commit()
