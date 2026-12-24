"""Opens Pixlet: the desktop program where the package carries one, otherwise the browser."""

import argparse
import http.client
import os
import subprocess
import sys
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version
from pathlib import Path

HERE = Path(__file__).parent
PROGRAM = HERE / "bin" / "pixlet.exe"
WEB = HERE / "web"
# Browsers keep drafts per address, so the port stays the same between runs.
PORT = 47615


class Handler(SimpleHTTPRequestHandler):
    server_version = "Pixlet"
    # Python takes these from the system, where they are sometimes wrong.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript",
        ".css": "text/css",
        ".wasm": "application/wasm",
        ".svg": "image/svg+xml",
    }

    def end_headers(self):
        # Without this, a browser could keep showing the previous version after an upgrade.
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows, reuse would let two programs share the port.
    allow_reuse_address = os.name != "nt"


def already_running(port):
    try:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
        c.request("HEAD", "/")
        return c.getresponse().getheader("Server", "").startswith("Pixlet")
    except (OSError, http.client.HTTPException):
        return False


def serve(port, browser):
    handler = partial(Handler, directory=str(WEB))
    try:
        server = Server(("127.0.0.1", port), handler)
    except OSError:
        if already_running(port):
            url = f"http://localhost:{port}/"
            print(f"Pixlet is already running at {url}")
            if browser:
                webbrowser.open(url)
            return
        server = Server(("127.0.0.1", 0), handler)
        print(f"Port {port} is in use. Drafts saved there will not be listed this time.")
    url = f"http://localhost:{server.server_port}/"
    print(f"Pixlet is running at {url}\nPress Ctrl+C to stop.", flush=True)
    if browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def main():
    p = argparse.ArgumentParser(prog="pixlet", description="Opens the Pixlet photo and video editor.")
    p.add_argument("--version", action="version", version=f"Pixlet {version('pixlet')}")
    if not PROGRAM.exists():
        p.add_argument("--port", type=int, default=PORT, help=f"port to serve on (default {PORT})")
        p.add_argument("--no-browser", action="store_true", help="only serve, without opening a browser")
    args = p.parse_args()
    if PROGRAM.exists():
        subprocess.Popen([str(PROGRAM)], close_fds=True)
    else:
        serve(args.port, not args.no_browser)


if __name__ == "__main__":
    sys.exit(main())
