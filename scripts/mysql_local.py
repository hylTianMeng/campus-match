"""Manage an optional MySQL tarball installation under .run/mysql (macOS)."""
import argparse
import os
from pathlib import Path
import signal
import socket
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
MYSQL = ROOT / '.run/mysql'


def ready():
    try:
        with socket.create_connection(('127.0.0.1', 3307), timeout=1): return True
    except OSError: return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['start', 'stop', 'status'])
    action = parser.parse_args().action
    if action == 'status': print('MySQL 3307: ' + ('running' if ready() else 'stopped')); return
    if action == 'stop':
        pid_file = MYSQL / 'mysql.pid'
        if pid_file.exists():
            pid = int(pid_file.read_text())
            command = subprocess.run(['ps', '-p', str(pid), '-o', 'command='], capture_output=True, text=True).stdout
            if str(MYSQL / 'bin/mysqld') not in command: raise RuntimeError('MySQL PID is not owned by this project')
            os.kill(pid, signal.SIGTERM)
        return
    if ready(): print('MySQL 3307 already running'); return
    if not (MYSQL / 'data').is_dir():
        raise RuntimeError('Install/initialize MySQL or use compose.mysql.yml; see doc/mysql-migration.md')
    subprocess.run([str(MYSQL / 'bin/mysqld'), '--no-defaults', f'--basedir={MYSQL}', f'--datadir={MYSQL / "data"}',
                    '--bind-address=127.0.0.1', '--port=3307', f'--socket={MYSQL / "mysql.sock"}',
                    f'--pid-file={MYSQL / "mysql.pid"}', f'--log-error={MYSQL / "error.log"}',
                    '--mysqlx=OFF', '--log-bin-trust-function-creators=ON', '--innodb-buffer-pool-size=128M', '--daemonize'], check=True)
    for _ in range(40):
        if ready(): print('MySQL 3307 started'); return
        time.sleep(0.25)
    raise RuntimeError('MySQL failed to start; check .run/mysql/error.log')


if __name__ == '__main__': main()
