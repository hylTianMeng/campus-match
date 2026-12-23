"""Disposable MySQL databases with mandatory explicit test credentials."""
import os
import uuid
from contextlib import contextmanager
from urllib.parse import urlsplit, urlunsplit
import pymysql
from app.mysql import connection_options


@contextmanager
def temporary_database():
    url = os.environ.get('TEST_DATABASE_URL')
    if not url:
        raise RuntimeError('TEST_DATABASE_URL is required; application data is never used for tests')
    name = 'campusmatch_test_' + uuid.uuid4().hex
    opts = connection_options(url); opts.pop('database')
    admin = pymysql.connect(**opts)
    try:
        with admin.cursor() as cursor:
            cursor.execute(f'CREATE DATABASE `{name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin')
        yield urlunsplit(urlsplit(url)._replace(path='/' + name))
    finally:
        with admin.cursor() as cursor: cursor.execute(f'DROP DATABASE IF EXISTS `{name}`')
        admin.close()
