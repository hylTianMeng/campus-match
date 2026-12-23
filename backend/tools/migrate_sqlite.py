"""Copy a SQLite snapshot into an EMPTY MySQL database, then verify every value.

Run: python -m tools.migrate_sqlite --source /absolute/path/campuscrew.sqlite3
DATABASE_URL selects the destination. The source is opened read-only and never changed.
"""
import argparse
import hashlib
import json
import os
import sqlite3
import tempfile
from pathlib import Path

from dotenv import load_dotenv
from app.db import connect, init_db
from app.mysql import SCHEMA


def digest(rows):
    checksum = hashlib.sha256()
    count = 0
    for row in rows:
        encoded = json.dumps([{'bytes': value.hex()} if isinstance(value, bytes) else value for value in row],
                             ensure_ascii=False, separators=(',', ':')).encode()
        checksum.update(len(encoded).to_bytes(8, 'big')); checksum.update(encoded)
        count += 1
    return count, checksum.hexdigest()


def migrate(source):
    source = Path(source).resolve(strict=True)
    # Refuse before initialization, because startup upgrades can change old rows.
    preflight = connect()
    try:
        existing = {row['TABLE_NAME'] for row in preflight.execute(
            'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()')}
        for table in set(SCHEMA) & existing - {'schema_version'}:
            if preflight.execute(f'SELECT 1 FROM `{table}` LIMIT 1').fetchone():
                raise ValueError(f'Target is not empty: {table}; no data was imported')
    finally:
        preflight.close()
    init_db()
    # Upgrade only a temporary snapshot so historical SQLite schemas remain importable.
    with tempfile.TemporaryDirectory(prefix='campusmatch-migration-') as directory:
        snapshot = Path(directory) / 'source.sqlite3'
        original = sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)
        copy = sqlite3.connect(snapshot)
        try: original.backup(copy)
        finally: original.close(); copy.close()
        from migrations.legacy_sqlite import db as legacy
        previous = os.environ.get('DATABASE_PATH')
        os.environ['DATABASE_PATH'] = str(snapshot)
        try: legacy.init_db()
        finally:
            if previous is None: os.environ.pop('DATABASE_PATH', None)
            else: os.environ['DATABASE_PATH'] = previous
        src = sqlite3.connect(snapshot)
        if src.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or src.execute('PRAGMA foreign_key_check').fetchone():
            src.close(); raise ValueError('Source snapshot failed integrity/foreign-key validation')
        target = connect()
        report = {}
        try:
            target.begin_write()
            for table in SCHEMA:
                if table != 'schema_version' and target.execute(f'SELECT 1 FROM `{table}` LIMIT 1').fetchone():
                    raise ValueError(f'Target is not empty: {table}; no data was imported')
            target.execute('SET FOREIGN_KEY_CHECKS=0')
            for table, metadata in SCHEMA.items():
                if table == 'schema_version': continue
                columns = metadata['columns']
                fields = ','.join('`' + name + '`' for name in columns)
                order = ','.join('`' + name + '`' for name in metadata['primary_key'])
                query = f'SELECT {fields} FROM `{table}` ORDER BY {order}'
                reader = src.execute(query)
                while batch := reader.fetchmany(100):
                    target.executemany(f'INSERT INTO `{table}` ({fields}) VALUES({",".join("?" for _ in columns)})', batch)
                source_digest = digest(src.execute(query))
                target_digest = digest(tuple(row.values()) for row in target.execute(query))
                if source_digest != target_digest: raise ValueError(f'Value verification failed: {table}')
                report[table] = {'rows': source_digest[0], 'sha256': source_digest[1]}
            # MySQL does not revalidate existing rows when FK checks are re-enabled.
            # Explicitly validate every foreign key before committing the import.
            keys = target.execute("""SELECT TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME
                FROM information_schema.KEY_COLUMN_USAGE
                WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL""")
            for key in keys:
                table, col, parent, parent_col = key.values()
                if target.execute(f'SELECT 1 FROM `{table}` child LEFT JOIN `{parent}` parent ON child.`{col}`=parent.`{parent_col}` WHERE child.`{col}` IS NOT NULL AND parent.`{parent_col}` IS NULL LIMIT 1').fetchone():
                    raise ValueError(f'Foreign key verification failed: {table}.{col}')
            target.execute('SET FOREIGN_KEY_CHECKS=1')
            target.commit()
            return report
        except BaseException:
            target.rollback()
            raise
        finally:
            target.execute('SET FOREIGN_KEY_CHECKS=1'); target.close(); src.close()


if __name__ == '__main__':
    load_dotenv()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True)
    args = parser.parse_args()
    print(json.dumps(migrate(args.source), ensure_ascii=False, indent=2))
