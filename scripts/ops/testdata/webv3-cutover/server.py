#!/usr/bin/env python3
"""Serves stand-in Webv3, Webv2 and account hosts on loopback ports for webv3-cutover_test.sh.

Usage: server.py <sites.json>. The file maps a site name to {path: {status, headers, body}}, or to a list of them
that successive requests cycle through; "{origin}" in a body is replaced with the site's own origin. Prints one
`name=origin` line per site, then serves until killed.
"""
import itertools
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def serve(routes):
    routes = {path: itertools.cycle(r) if isinstance(r, list) else itertools.repeat(r) for path, r in routes.items()}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            route = next(routes.get(self.path, iter([{'status': 404}])))
            body = route.get('body', '').replace('{origin}', origin).encode()
            self.send_response(route['status'])
            for name, value in route.get('headers', {}).items():
                self.send_header(name, value)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    origin = f'http://127.0.0.1:{server.server_port}'
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return origin


sites = json.load(open(sys.argv[1]))
for name, routes in sites.items():
    print(f'{name}={serve(routes)}', flush=True)
threading.Event().wait()
