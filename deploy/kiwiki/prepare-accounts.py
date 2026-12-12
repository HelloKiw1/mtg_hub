"""Run in Termux after placing tcg-server.mjs beside this file. No app release is published."""
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.request


def main():
    base = Path(os.environ['PREFIX']) / 'var/lib/proot-distro/containers/debian/rootfs/root/tcg'
    service = Path.home() / 'kiwiki-infra/supervised/tcg-api'
    source = Path(__file__).resolve().with_name('tcg-server.mjs')
    server = base / 'server.mjs'
    nginx = base / 'nginx-tcg.conf'
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    saved = base / 'config-backups' / ('accounts-' + stamp)
    saved.mkdir(parents=True, mode=0o700)
    for path in [server, nginx]:
        shutil.copy2(path, saved / path.name)
    config = nginx.read_text()
    if 'zone=tcg_account_rate:' not in config:
        config = 'limit_req_zone $http_cf_connecting_ip zone=tcg_account_rate:1m rate=60r/m;\n' + config
    if 'location = /api/account {' not in config:
        anchor = '    location /api/ { return 404; }'
        if config.count(anchor) != 1:
            raise RuntimeError('Unexpected Nginx layout; original configuration preserved')
        config = config.replace(anchor, '''    location = /api/account {
        limit_req zone=tcg_account_rate burst=10 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:5051;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $http_cf_connecting_ip;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 65s;
    }
''' + anchor)
    # The live Nginx has its own config and PID under this bind mount.
    # /etc/nginx/nginx.conf belongs to an inactive, separate instance.
    infra = Path.home() / 'kiwiki-infra'
    debian = ['proot-distro', 'login', 'debian', '--bind', str(infra) + ':/kiwiki-infra', '--']
    nginx_command = debian + ['nginx', '-c', '/kiwiki-infra/nginx-local.conf']

    def run(args):
        result = subprocess.run(args, capture_output=True, text=True, timeout=45)
        if result.returncode:
            raise RuntimeError((result.stderr or result.stdout)[-1000:])

    revision = (base / 'current/REVISION').read_text().strip()
    try:
        temporary = server.with_name('server.accounts-new.mjs')
        temporary.write_bytes(source.read_bytes())
        run(debian + ['/root/tcg/node/bin/node', '--check', '/root/tcg/server.accounts-new.mjs'])
        temporary.replace(server)
        nginx.write_text(config)
        run(nginx_command + ['-t'])
        run(nginx_command + ['-s', 'reload'])
        run(['sv', '-w', '30', 'restart', str(service)])
        for _ in range(30):
            try:
                with urllib.request.urlopen('http://127.0.0.1:5051/health', timeout=3) as response:
                    if json.load(response)['revision'] == revision:
                        break
            except OSError:
                pass
            time.sleep(1)
        else:
            raise RuntimeError('API health did not return the current revision')
        for port in [5000, 8080, 8083]:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=8) as response:
                if response.status != 200:
                    raise RuntimeError('Health failed on port ' + str(port))
    except Exception:
        for path in [server, nginx]:
            shutil.copy2(saved / path.name, path)
        run(nginx_command + ['-t'])
        run(nginx_command + ['-s', 'reload'])
        run(['sv', '-w', '30', 'restart', str(service)])
        raise
    print(json.dumps({'status': 'prepared', 'revision': revision, 'backup': str(saved),
                      'health': ['TCG API', 'TCG Nginx', 'Flask', 'Kiwiki Nginx']}))


if __name__ == '__main__':
    main()
