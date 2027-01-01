#!/usr/bin/env bash
# Exercise the post-promotion check over HTTP. Stand in for the candidate image and skip the five-second sleeps.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat >"$tmp/docker" <<'DOCKER'
#!/usr/bin/env bash
[[ ${*: -2} == "$image /app/public/webv3-release.txt" ]] || exit 1
echo "${marker-123}"
DOCKER
chmod +x "$tmp/docker"
ln -s "$(type -P true)" "$tmp/sleep"
image=example.test/webv3@sha256:$(printf '%064d' 1)
export image
PATH="$tmp:$PATH" python3 - <<'PY'
import os
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        global checks
        if self.path.startswith('/webv3-release.txt'):
            checks += 1
            if case == 'disconnect' and checks == 1:
                return
            self.send_response(200)
            self.end_headers()
            if case == 'binary' and checks <= 2:
                self.wfile.write(b'\x00' * 300_000 if checks == 1 else b'1\x0023\n')
                return
            self.wfile.write(b'122\n' if case == 'stale' or (case == 'gap' and checks == 1) else b'123\n')
        elif self.path == '/healthz':
            if case == 'disconnect' and checks == 2:
                return
            self.send_response(503 if case == 'gap' and checks == 5 else 200)
            self.end_headers()
            self.wfile.write(b'o\x00k\n' if case == 'health-nul' and checks == 5 else b'ok\n')
        elif self.path.startswith('/admin/contests?log='):
            if case == 'disconnect' and checks == 3:
                return
            self.send_response(307)
            self.send_header('Location', 'https://account.tadoku.app/' + ('error' if case == 'wrong' else 'login?return_to=guest'))
            self.end_headers()
        else:
            self.send_error(404)

    def log_message(self, *args):
        pass

with HTTPServer(('127.0.0.1', 0), Site) as site:
    threading.Thread(target=site.serve_forever, daemon=True).start()
    for case in ('disconnect', 'binary', 'health-nul', 'gap', 'stale', 'wrong', 'missing'):
        checks = 0
        result = subprocess.run(['scripts/webv3-release-gate.sh', 'serving', os.environ['image']],
            env=dict(os.environ, GATE_PROD_URL=f'http://127.0.0.1:{site.server_port}',
                     marker='' if case == 'missing' else '123'),
            capture_output=True, text=True, timeout=15)
        if case == 'disconnect':
            assert result.returncode == 0 and checks == 12, (checks, result)
            paths = [line.split()[1] for line in result.stderr.splitlines() if line.startswith('GET ')]
            assert paths == ['/webv3-release.txt', '/healthz', '/admin/contests'], result.stderr
        elif case == 'binary':
            assert result.returncode == 0 and checks == 11 and not result.stderr, (checks, result)
        elif case == 'health-nul':
            assert result.returncode == 0 and checks == 14 and not result.stderr, (checks, result)
        elif case == 'gap':
            assert result.returncode == 0 and checks >= 14 and '::warning::' in result.stdout, (checks, result)
        elif case == 'missing':
            assert result.returncode and 'release marker' in result.stderr and not checks, result
        else:
            assert result.returncode and 'did not serve' in result.stderr, result
    site.shutdown()
PY
echo "webv3-release-gate serving: all checks passed"
