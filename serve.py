#!/usr/bin/env python3
"""Static file server for local dev with caching disabled.

python's built-in `http.server` doesn't send cache-control headers, so
browsers can silently serve stale JS/CSS after edits. This wrapper adds
Cache-Control: no-store so every reload picks up the latest files.
"""
import http.server
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        super().end_headers()


if __name__ == '__main__':
    http.server.test(HandlerClass=NoCacheHandler, port=PORT)
