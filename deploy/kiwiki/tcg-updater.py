"""Termux runit worker: validated builds, atomic releases, and API rollback."""
import datetime
import fcntl
import json
import logging
import logging.handlers
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

os.umask(0o077)
INFRA = Path.home() / 'kiwiki-infra'
BASE = Path(os.environ['PREFIX']) / 'var/lib/proot-distro/containers/debian/rootfs/root/tcg'
STATE = INFRA / 'run/tcg-autoupdate.json'
SERVICE = INFRA / 'supervised/tcg-api'
stop = threading.Event()
logger = logging.getLogger('tcg-updater')
logger.setLevel(logging.INFO)
handler = logging.handlers.RotatingFileHandler(INFRA / 'logs/tcg-updater.log', maxBytes=1024*1024, backupCount=3)
handler.setFormatter(logging.Formatter('%(asctime)s %(message)s'))
logger.addHandler(handler)
MAX_ACTIVATION_ATTEMPTS = 3


def write_state(**fields):
    try:
        data = json.loads(STATE.read_text())
    except (OSError, ValueError):
        data = {}
    data.update(fields, checked_at=datetime.datetime.now(datetime.timezone.utc).isoformat(), interval_seconds=60)
    temporary = STATE.with_suffix('.new')
    temporary.write_text(json.dumps(data, indent=2) + '\n')
    temporary.replace(STATE)


def health(port, revision):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        request = urllib.request.Request(f'http://127.0.0.1:{port}/health', headers={'Host': 'tcg.kw1.com.br'})
        with opener.open(request, timeout=5) as response:
            return response.status == 200 and json.load(response)['revision'] == revision
    except (OSError, ValueError, KeyError):
        return False


def wait_health(port, revision):
    for _ in range(30):
        if health(port, revision):
            return
        time.sleep(1)
    raise RuntimeError('TCG health check failed')


def link_release(revision):
    if not re.fullmatch('[0-9a-f]{40}', revision):
        raise RuntimeError('Invalid revision')
    temp = BASE / 'current.new'
    temp.unlink(missing_ok=True)
    temp.symlink_to('releases/' + revision)
    temp.replace(BASE / 'current')


def restart():
    (SERVICE / 'down').unlink(missing_ok=True)
    subprocess.run(['sv', '-w', '30', 'restart', str(SERVICE)], check=True, capture_output=True, timeout=35)


def prune():
    releases = sorted((BASE / 'releases').iterdir(), key=lambda p: p.stat().st_mtime, reverse=True)
    current = (BASE / 'current').resolve()
    protected = {current, *[p.resolve() for p in releases[:3]]}
    for path in releases:
        if (re.fullmatch('[0-9a-f]{40}', path.name) and not path.is_symlink()
                and path.resolve().parent == (BASE / 'releases').resolve() and path.resolve() not in protected):
            shutil.rmtree(path)


def smoke_test(revision):
    with (BASE / 'logs/api-smoke.log').open('ab') as output:
        smoke = subprocess.Popen(['proot-distro', 'login', '--minimal', 'debian', '--', 'env',
                                  'TCG_PORT=15051', 'TCG_RELEASE=/root/tcg/releases/' + revision,
                                  '/root/tcg/node/bin/node', '/root/tcg/server.mjs'],
                                 stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            wait_health(15051, revision)
        finally:
            os.killpg(smoke.pid, signal.SIGTERM)
            smoke.wait(timeout=20)


def cycle():
    if (INFRA / 'MAINTENANCE').exists() or (INFRA / 'DISABLE_TCG_AUTO_UPDATE').exists():
        write_state(state='paused')
        return
    recover()
    try:
        previous_state = json.loads(STATE.read_text())
    except (OSError, ValueError):
        previous_state = {}
    write_state(state='checking', error=None)
    command = ['proot-distro', 'login', '--minimal', 'debian', '--', 'python3', '/root/tcg/build.py']
    if '--retry' in sys.argv:
        command.append('--retry')
    result = subprocess.run(command, capture_output=True, text=True, timeout=6200)
    if result.returncode:
        raise RuntimeError('Build helper failed; see private logs')
    plan = json.loads(result.stdout)
    if plan.get('error') == 'activation_failed_requires_new_commit_or_retry':
        attempts = previous_state.get('activation_attempts', 0) if previous_state.get('activation_revision') == plan['revision'] else 0
        if '--retry' not in sys.argv:
            if attempts >= MAX_ACTIVATION_ATTEMPTS:
                write_state(**plan, activation_attempts=attempts, next_retry_at=None)
                return
            retry_at = previous_state.get('next_retry_epoch', 0) or 0
            if retry_at > time.time():
                write_state(state='retry_wait', revision=plan['revision'], error='activation_retry_scheduled')
                return
        result = subprocess.run(command + ['--retry'], capture_output=True, text=True, timeout=6200)
        if result.returncode:
            raise RuntimeError('Build helper failed; see private logs')
        plan = json.loads(result.stdout)
    if plan.get('revision'):
        plan['log'] = '/root/tcg/logs/' + plan['revision'] + '.build.log'
    write_state(**plan)
    if plan['state'] == 'current':
        # Matching files alone do not prove the backend loaded that revision.
        if not health(5051, plan['revision']):
            restart()
            wait_health(5051, plan['revision'])
        wait_health(8083, plan['revision'])
        write_state(running_revision=plan['revision'], failed_revision=None, activation_attempts=0,
                    next_retry_at=None, next_retry_epoch=None)
        return
    if plan['state'] != 'prepared':
        return
    revision = plan['revision']
    attempts = previous_state.get('activation_attempts', 0) if previous_state.get('activation_revision') == revision else 0
    if '--retry' in sys.argv:
        attempts = 0
    attempts += 1
    write_state(activation_revision=revision, activation_attempts=attempts)
    previous = (BASE / 'current/REVISION').read_text().strip() if (BASE / 'current').exists() else None
    journal = BASE / 'transaction.json'
    try:
        # Validate privately before changing the active link or restarting production.
        smoke_test(revision)
        write_state(state='deploying', revision=revision, previous=previous)
        journal.write_text(json.dumps({'previous': previous, 'revision': revision}))
        link_release(revision)
        restart()
        wait_health(5051, revision)
        wait_health(8083, revision)
        (BASE / 'releases' / revision / 'ACTIVATION_FAILED').unlink(missing_ok=True)
        journal.unlink()
        write_state(state='deployed', revision=revision, previous=previous, error=None,
                    running_revision=revision, activation_attempts=0, next_retry_at=None, next_retry_epoch=None,
                    failed_revision=None,
                    deployed_at=datetime.datetime.now(datetime.timezone.utc).isoformat())
        logger.info('Deployed %s', revision)
    except Exception:
        (BASE / 'releases' / revision / 'ACTIVATION_FAILED').write_text('activation_failed\n')
        try:
            if previous and journal.exists():
                link_release(previous)
                restart()
                wait_health(5051, previous)
                wait_health(8083, previous)
                journal.unlink(missing_ok=True)
        except Exception:
            write_state(state='recovery_required', revision=previous, failed_revision=revision, error='rollback_failed')
            raise
        retry_at = time.time() + min(60 * 2 ** (attempts - 1), 300)
        write_state(state='retry_wait' if attempts < MAX_ACTIVATION_ATTEMPTS else 'failed',
                    revision=previous, running_revision=previous, failed_revision=revision, error='activation_failed',
                    next_retry_epoch=retry_at if attempts < MAX_ACTIVATION_ATTEMPTS else None,
                    next_retry_at=datetime.datetime.fromtimestamp(retry_at, datetime.timezone.utc).isoformat() if attempts < MAX_ACTIVATION_ATTEMPTS else None)
        raise
    try:
        prune()
    except OSError:
        logger.exception('Old release cleanup deferred; deployed release remains active')


def recover():
    journal = BASE / 'transaction.json'
    if not journal.exists():
        return
    transaction = json.loads(journal.read_text())
    # An interrupted switch is restored to the last validated version.
    revision = transaction['previous'] or transaction['revision']
    link_release(revision)
    restart()
    wait_health(5051, revision)
    wait_health(8083, revision)
    journal.unlink()
    write_state(state='recovered', revision=revision, running_revision=revision)


def main():
    with (INFRA / 'run/tcg-updater.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('TCG updater already active')
        while not stop.is_set():
            try:
                cycle()
            except Exception as error:
                logger.exception('Update failed')
                try:
                    state = json.loads(STATE.read_text()).get('state')
                except (OSError, ValueError):
                    state = None
                if state not in ('retry_wait', 'failed', 'recovery_required'):
                    write_state(state='error', error=type(error).__name__)
                if '--once' in sys.argv:
                    raise
            if '--once' in sys.argv:
                return
            stop.wait(60)


if __name__ == '__main__':
    # Finish an in-progress transaction before a requested supervisor restart.
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    main()
